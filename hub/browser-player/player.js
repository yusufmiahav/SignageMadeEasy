/* oxlint-disable no-unused-vars -- `catch {` without a name is newer than ES2017 */
// Player for screens that are only a web browser — IAdea signboards, Android boxes, smart
// TVs. Shows images, videos, booked events' names and the announcement ticker; there's no local agent here to
// render the rest (PDF, NDI, clock, TfL).
//
// Has to run in Chrome 68, over plain HTTP. So: ES2017 syntax only (no ?. or ??, no bare
// `catch {`), no AbortSignal.timeout, and nothing that needs a secure context (service
// workers, Cache Storage). hub/test/browserPlayer.test.ts checks what it can of this.
(function () {
  'use strict';

  const POLL_INTERVAL_MS = 5000;
  const FETCH_TIMEOUT_MS = 8000;
  const PAGE_REFRESH_MS = 10 * 60 * 1000;
  const DEFAULT_IMAGE_SECONDS = 8;
  // A video whose position hasn't moved for this long is stuck, not just buffering.
  const VIDEO_STALL_MS = 20000;
  const KEEP_UNUSED_MEDIA_MS = 7 * 24 * 60 * 60 * 1000;

  const deviceId = location.pathname.split('/').filter(Boolean).pop();
  const LAST_STATE_KEY = 'signageBrowserPlayer.lastState.' + deviceId;
  const BUILD = document.querySelector('meta[name="player-build"]').content;

  const byId = (id) => document.getElementById(id);
  const connectingScreen = byId('connecting-screen');
  const playerScreen = byId('player-screen');
  const stage = byId('stage');
  const ticker = byId('ticker');
  const tickerText = byId('ticker-text');

  function showConnecting(lead, detail) {
    byId('connecting-lead').textContent = lead;
    byId('connecting-detail').textContent = detail;
    connectingScreen.hidden = false;
    playerScreen.hidden = true;
  }

  function showPlayer() {
    connectingScreen.hidden = true;
    playerScreen.hidden = false;
  }

  /** fetch that always settles. The timeout covers reading the body too, via `read`. */
  function fetchWithTimeout(url, options, ms, read) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), ms);
    const done = () => clearTimeout(timer);
    const result = fetch(url, Object.assign({ signal: controller.signal }, options)).then(read);
    result.then(done, done);
    return result;
  }

  // --- Last known state ------------------------------------------------------------
  // Lets the screen come back on its own after a reboot with the hub unreachable.
  let savedState = null;

  function saveState(state) {
    const json = JSON.stringify(state);
    if (json === savedState) return; // every 5s for years otherwise, onto the board's flash
    try {
      localStorage.setItem(LAST_STATE_KEY, json);
      savedState = json;
    } catch (e) { /* full or unavailable: carry on without it */ }
  }

  function loadState() {
    try {
      return JSON.parse(localStorage.getItem(LAST_STATE_KEY));
    } catch (e) {
      return null;
    }
  }

  // --- Media store -----------------------------------------------------------------
  // IndexedDB rather than Cache Storage, which doesn't exist over plain HTTP. Keyed by
  // URL; the hub never reuses an upload's URL for different content.
  let dbPromise = null;

  function openDb() {
    if (!dbPromise) {
      dbPromise = new Promise((resolve, reject) => {
        const request = indexedDB.open('signage-media', 1);
        request.onupgradeneeded = () => request.result.createObjectStore('media');
        request.onsuccess = () => {
          // Android can close it under us when short of space; reopen next time.
          request.result.onclose = () => { dbPromise = null; };
          resolve(request.result);
        };
        request.onerror = () => reject(request.error);
        request.onblocked = () => reject(new Error('blocked'));
      });
      dbPromise.catch(() => { dbPromise = null; });
    }
    return dbPromise;
  }

  async function mediaStore(mode, action) {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('media', mode);
      const request = action(tx.objectStore('media'));
      tx.oncomplete = () => resolve(request.result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error); // how running out of space is reported
    });
  }

  let warming = false;

  /** Downloads whatever the playlist needs that isn't stored yet. One run at a time — a long video takes many polls to arrive. */
  async function warmMedia(items) {
    if (warming) return;
    warming = true;
    try {
      const wanted = items.filter((item) => item.url).map((item) => item.url);
      const now = Date.now();
      // Kept for a while after leaving the playlist: a live room swaps between the same
      // two playlists several times a day.
      for (const url of await mediaStore('readonly', (store) => store.getAllKeys())) {
        if (wanted.indexOf(url) !== -1) continue;
        const lastWanted = Number(localStorage.getItem('signageBrowserPlayer.used.' + url)) || 0;
        if (now - lastWanted > KEEP_UNUSED_MEDIA_MS) await forgetMedia(url);
      }
      for (const url of wanted) {
        const usedKey = 'signageBrowserPlayer.used.' + url;
        if (now - (Number(localStorage.getItem(usedKey)) || 0) > 60 * 60 * 1000) localStorage.setItem(usedKey, String(now));
        if (await mediaStore('readonly', (store) => store.getKey(url))) continue;
        const blob = await fetchWithTimeout(url, {}, 10 * 60 * 1000, (res) => (res.ok ? res.blob() : null));
        if (!blob) continue;
        try {
          await mediaStore('readwrite', (store) => store.put(blob, url));
        } catch (e) {
          // Out of space: drop everything not in use now, and try again next poll.
          for (const key of await mediaStore('readonly', (store) => store.getAllKeys())) {
            if (wanted.indexOf(key) === -1) await forgetMedia(key);
          }
        }
      }
    } catch (e) {
      // No storage, or the network went. Playback falls back to the hub's own URLs.
    } finally {
      warming = false;
    }
  }

  function forgetMedia(url) {
    localStorage.removeItem('signageBrowserPlayer.used.' + url);
    return mediaStore('readwrite', (store) => store.delete(url));
  }

  async function resolveSrc(item) {
    try {
      const blob = await mediaStore('readonly', (store) => store.get(item.url));
      if (blob) return URL.createObjectURL(blob);
    } catch (e) { /* fall through to the live URL */ }
    return item.url;
  }

  // --- Playback --------------------------------------------------------------------
  let playlistKey = null;
  let items = [];
  let index = 0;
  let generation = 0; // bumped whenever what's on stage changes; anything older is stale
  let advanceTimer = null;
  let videoWatch = null;
  let objectUrl = null;

  function clearStage() {
    generation++;
    clearTimeout(advanceTimer);
    clearInterval(videoWatch);
    const video = stage.querySelector('video');
    if (video) {
      // Frees the hardware decoder now; an Android board may only have one.
      video.pause();
      video.removeAttribute('src');
      video.load();
    }
    stage.textContent = '';
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    objectUrl = null;
  }

  function showMessage(text) {
    clearStage();
    const message = document.createElement('div');
    message.className = 'message';
    message.textContent = text;
    stage.appendChild(message);
  }

  function showBooking(item) {
    const door = document.createElement('div');
    door.className = 'door';
    for (const part of ['title', 'subtitle']) {
      const box = document.createElement('div');
      const words = document.createElement('div');
      box.className = 'door-' + part;
      words.textContent = item[part] || '';
      box.appendChild(words);
      door.appendChild(box);
    }
    stage.appendChild(door);
    fitDoor();
  }

  /** Each line as large as fits its part of the screen, up to a limit that keeps short names in proportion. */
  function fitDoor() {
    const door = stage.querySelector('.door');
    if (!door) return;
    const limits = [0.15, 0.1];
    for (let i = 0; i < door.children.length; i++) {
      const box = door.children[i];
      const words = box.firstChild;
      let size = Math.round(window.innerHeight * limits[i]);
      do {
        words.style.fontSize = size + 'px';
        size = Math.floor(size * 0.95);
      } while (size > 12 && (words.offsetHeight > box.clientHeight || words.scrollWidth > box.clientWidth));
    }
  }

  async function play(nextIndex) {
    clearStage();
    const mine = generation;
    index = nextIndex % items.length;
    const item = items[index];
    if (item.type === 'booking') return showBooking(item);
    const next = () => { if (mine === generation) play(index + 1); };
    const nextAfter = (seconds) => {
      if (mine !== generation) return;
      clearTimeout(advanceTimer);
      advanceTimer = setTimeout(next, seconds * 1000);
    };

    const src = await resolveSrc(item);
    if (mine !== generation) {
      if (src !== item.url) URL.revokeObjectURL(src);
      return;
    }
    if (src !== item.url) objectUrl = src;

    if (item.type === 'image') {
      const img = document.createElement('img');
      // A lone image just stays up; reloading it every few seconds would only flicker.
      img.onload = () => { if (items.length > 1) nextAfter(item.duration || DEFAULT_IMAGE_SECONDS); };
      img.onerror = () => nextAfter(DEFAULT_IMAGE_SECONDS);
      img.src = src;
      stage.appendChild(img);
      return;
    }

    const video = document.createElement('video');
    // Muted, always: browsers refuse to start a video with sound until someone touches
    // the screen, which on a signboard means it would never start at all.
    video.muted = true;
    video.setAttribute('muted', '');
    video.setAttribute('playsinline', '');
    video.autoplay = true;
    video.onerror = () => nextAfter(3);
    const start = () => {
      const started = video.play();
      if (started) started.catch(() => nextAfter(3));
    };
    video.onended = () => {
      if (items.length > 1) return next();
      // The only item: rewind in place, which avoids a black flash on every loop.
      video.currentTime = 0;
      start();
    };
    let lastTime = -1;
    let lastMoved = Date.now();
    videoWatch = setInterval(() => {
      if (video.currentTime !== lastTime) {
        lastTime = video.currentTime;
        lastMoved = Date.now();
      } else if (Date.now() - lastMoved > VIDEO_STALL_MS) {
        next();
      }
    }, 1000);
    video.src = src;
    stage.appendChild(video);
    start();
  }

  function render(state) {
    showPlayer();
    ticker.hidden = !state.announcement.on;
    const text = state.announcement.text || '';
    if (tickerText.textContent !== text) tickerText.textContent = text;

    const playable = state.items.filter((item) => item.type === 'booking' || ((item.type === 'image' || item.type === 'video') && item.url));
    items = playable; // picks up a new duration or re-encoded file without interrupting
    const key = state.kind + ':' + state.items.length + ':' + playable.map((item) => (item.type === 'booking' ? JSON.stringify([item.title, item.subtitle]) : item.id)).join(',');
    if (key === playlistKey) return;
    playlistKey = key;

    if (playable.length > 0) play(0);
    else if (state.kind === 'blackout') clearStage();
    else if (state.items.length > 0) showMessage('This screen can only show images and videos, and there are none in its current playlist.');
    else showMessage('No content scheduled');
  }

  // --- Polling ---------------------------------------------------------------------
  let safetyHold = true;

  function onHubUnreachable() {
    const showingSomething = playlistKey !== null;
    if (!showingSomething) {
      const last = loadState();
      if (last) safetyHold = last.safetyHold;
      if (last && last.safetyHold) return render(last);
    }
    if (!safetyHold) {
      // The hub's "Safety hold" setting is off: go blank rather than risk showing
      // something out of date.
      playlistKey = null;
      clearStage();
      ticker.hidden = true;
      showPlayer();
    } else if (!showingSomething) {
      showConnecting('Connecting to the hub…', 'No answer from ' + location.host + ' yet. Still trying.');
    }
  }

  async function poll() {
    let response;
    try {
      response = await fetchWithTimeout('/api/player/' + deviceId + '/state', { cache: 'no-store' }, FETCH_TIMEOUT_MS, async (res) => {
        if (res.status === 404) return { removed: true };
        if (!res.ok) throw new Error('hub responded ' + res.status);
        return { state: await res.json() };
      });
    } catch (e) {
      onHubUnreachable();
      return;
    }
    if (response.removed) {
      playlistKey = null;
      clearStage();
      showConnecting('This screen was removed from the control app.', 'Add it again there, then open the new link on this screen.');
      savedState = null;
      localStorage.removeItem(LAST_STATE_KEY);
      return;
    }
    const state = response.state;
    safetyHold = state.safetyHold;
    saveState(state);
    render(state);
    if (safetyHold) warmMedia(items);
    // No `ip`: a page can't tell, so the hub uses the address the request came from.
    fetchWithTimeout('/api/devices/' + deviceId + '/heartbeat', { method: 'POST' }, FETCH_TIMEOUT_MS, () => {}).catch(() => {});
  }

  // Whatever goes wrong in one round, there's always a next one.
  function pollForever() {
    const again = () => setTimeout(pollForever, POLL_INTERVAL_MS);
    poll().then(again, again);
  }

  // The hub serves this page to be cached for a year, so a reboot works with the hub off.
  // This renews that cached copy while the hub is up, and moves on to a new version.
  function refreshPage() {
    fetchWithTimeout(location.pathname, { cache: 'reload' }, FETCH_TIMEOUT_MS, (res) => (res.ok ? res.text() : ''))
      .then((html) => {
        const match = /name="player-build" content="([^"]+)"/.exec(html);
        if (match && match[1] !== BUILD) location.reload();
      })
      .catch(() => {});
  }

  window.addEventListener('resize', fitDoor);
  window.playerStarted = true;
  pollForever();
  setTimeout(refreshPage, 30 * 1000);
  setInterval(refreshPage, PAGE_REFRESH_MS);
})();

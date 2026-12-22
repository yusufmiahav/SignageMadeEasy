#!/usr/bin/env node
// End-to-end smoke test for the hub's REST API.
//
// Exercises every management endpoint the control app uses, plus the Pi-facing
// player/heartbeat routes and the security guards. Run it ONLY against a throwaway
// hub with its own empty data directory — it creates, edits, restores and deletes
// data freely:
//
//   PORT=4100 SIGNAGE_DATA_DIR=/tmp/sme-test SIGNAGE_PIN=Test4321 node hub/dist/index.js &
//   node hub/scripts/smoke-test.mjs http://localhost:4100 Test4321 ./fixtures
//
// The fixtures directory needs t.png, t.mp4 and t.pdf (any small valid files).
// Exits non-zero if any check fails.

import fs from 'node:fs';
import path from 'node:path';

const BASE = process.argv[2] ?? 'http://localhost:4100';
const PIN = process.argv[3] ?? 'Test4321';
const FIX = process.argv[4] ?? '.';

let cookie = '';
let pass = 0;
const failures = [];

function check(name, ok, detail = '') {
  if (ok) { pass++; console.log(`  ok   ${name}`); }
  else { failures.push(`${name} ${detail}`); console.log(`  FAIL ${name} ${detail}`); }
}

async function call(method, url, body, { auth = true, raw = false, headers = {} } = {}) {
  const init = { method, headers: { ...headers } };
  if (auth && cookie) init.headers.cookie = cookie;
  if (body instanceof FormData) init.body = body;
  else if (body !== undefined) { init.body = JSON.stringify(body); init.headers['content-type'] = 'application/json'; }
  const res = await fetch(BASE + url, init);
  const setCookie = res.headers.get('set-cookie');
  if (setCookie && setCookie.startsWith('signage_session=')) cookie = setCookie.split(';')[0];
  if (raw) return res;
  const text = await res.text();
  let json; try { json = text ? JSON.parse(text) : undefined; } catch { json = text; }
  return { status: res.status, json, headers: res.headers };
}

function file(name, type) {
  const fd = new FormData();
  fd.append('file', new Blob([fs.readFileSync(path.join(FIX, name))], { type }), name);
  return fd;
}

console.log(`Smoke-testing ${BASE}\n`);

console.log('Auth');
check('management API rejects anonymous calls', (await call('GET', '/api/library', undefined, { auth: false })).status === 401);
check('wrong PIN rejected', (await call('POST', '/api/auth/login', { pin: 'nope' })).status === 401);
check('right PIN accepted', (await call('POST', '/api/auth/login', { pin: PIN })).status === 204);
check('status reports logged in', (await call('GET', '/api/auth/status')).json?.authenticated === true);
check('status hides PIN info when logged out', (await call('GET', '/api/auth/status', undefined, { auth: false })).json?.defaultPin === undefined);
check('version endpoint', (await call('GET', '/api/version')).status === 200);

console.log('Library');
const img = await call('POST', '/api/library/image', file('t.png', 'image/png'));
check('upload image', img.status === 201, JSON.stringify(img.json));
const vid = await call('POST', '/api/library/video', file('t.mp4', 'video/mp4'));
check('upload video', vid.status === 201 && !!vid.json?.duration, JSON.stringify(vid.json));
const pdf = await call('POST', '/api/library/pdf', file('t.pdf', 'application/pdf'));
check('upload PDF (page count read)', pdf.status === 201 && pdf.json?.pageCount === 2, JSON.stringify(pdf.json));
const ann = await call('POST', '/api/library/announcement', { name: 'Fire drill', text: 'Fire drill at 3pm' });
check('add announcement', ann.status === 201);
check('announcement needs text', (await call('POST', '/api/library/announcement', { name: 'x', text: ' ' })).status === 400);
const clock = await call('POST', '/api/library/clock', { name: 'Lobby clock' });
check('add clock', clock.status === 201);
const ndi = await call('POST', '/api/library/ndi', { name: 'Cam 1', ndiSourceName: 'STUDIO (Cam 1)' });
check('add NDI source', ndi.status === 201);
const tfl = await call('POST', '/api/library/tfl-status', { name: 'Tube', tflModes: ['tube'] });
check('add TfL status', tfl.status === 201);
check('TfL status rejects bad mode', (await call('POST', '/api/library/tfl-status', { tflModes: ['rocket'] })).status === 400);
const arr = await call('POST', '/api/library/tfl-arrivals', { tflStations: [{ stopPointId: '940GZZLUKSX', stopPointName: "King's Cross" }] });
check('add TfL arrivals', arr.status === 201);
check('rename item', (await call('PATCH', `/api/library/${img.json.id}`, { name: 'Logo' })).status === 204);
check('set duration', (await call('PATCH', `/api/library/${img.json.id}`, { durationSec: 12 })).status === 204);
check('reject bad duration', (await call('PATCH', `/api/library/${img.json.id}`, { durationSec: -1 })).status === 400);
check('set tags', (await call('PATCH', `/api/library/${img.json.id}`, { tags: ['brand'] })).status === 204);
const lib = (await call('GET', '/api/library')).json;
check('library lists all 8 items', Array.isArray(lib) && lib.length === 8, `got ${lib?.length}`);
const logo = lib.find((i) => i.id === img.json.id);
check('rename/duration/tags persisted', logo?.name === 'Logo' && logo?.durationSec === 12 && logo?.tags?.[0] === 'brand', JSON.stringify(logo));
check('reorder library', (await call('PUT', '/api/library/reorder', { ids: lib.map((i) => i.id).reverse() })).status === 204);
const up = await call('GET', img.json.thumb, undefined, { raw: true });
check('uploaded file is served', up.status === 200);
check('uploads send nosniff', up.headers.get('x-content-type-options') === 'nosniff');

console.log('Folders');
const folder = await call('POST', '/api/folders', { name: 'Branding', parentId: null });
check('create folder', folder.status === 201);
const sub = await call('POST', '/api/folders', { name: 'Logos', parentId: folder.json.id });
check('create sub-folder', sub.status === 201);
check('rename folder', (await call('PATCH', `/api/folders/${sub.json.id}`, { name: 'Logo files' })).status === 204);
check('move item into folder', (await call('PATCH', `/api/library/${img.json.id}`, { folderId: sub.json.id })).status === 204);
check('folder cannot move into its own child', (await call('PATCH', `/api/folders/${folder.json.id}`, { parentId: sub.json.id })).status >= 400);

console.log('Locations & groups');
const loc = await call('POST', '/api/locations', { name: 'Main building' });
check('create location', loc.status === 201);
check('rename location', (await call('PATCH', `/api/locations/${loc.json.id}`, { name: 'HQ' })).status === 204);
const grp = await call('POST', '/api/groups', { name: 'Reception', locationId: loc.json.id });
check('create group', grp.status === 201);
const g = grp.json.id;
check('rename group', (await call('PATCH', `/api/groups/${g}`, { name: 'Reception screens' })).status === 204);
check('set group playlist', (await call('PUT', `/api/groups/${g}/playlist`, { libIds: [img.json.id, vid.json.id] })).status === 204);
check('add to group playlist', (await call('POST', `/api/groups/${g}/playlist`, { libIds: [pdf.json.id] })).status === 204);
check('reorder playlist item', (await call('POST', `/api/groups/${g}/playlist/${pdf.json.id}/reorder`, { direction: 'up' })).status === 204);
check('remove from playlist', (await call('DELETE', `/api/groups/${g}/playlist/${vid.json.id}`)).status === 204);
const today = new Date().toISOString().slice(0, 10);
const ev = await call('POST', `/api/groups/${g}/events`, { name: 'Open day', start: today, end: today, libIds: [clock.json.id] });
check('add schedule event', ev.status === 201);
check('edit event', (await call('PUT', `/api/groups/${g}/events/${ev.json.id}`, { name: 'Open evening', start: today, end: today, libIds: [clock.json.id], startTime: '17:00', endTime: '20:00' })).status === 204);
const edited = (await call('GET', '/api/groups')).json.find((x) => x.id === g).events.find((e) => e.id === ev.json.id);
check('edit saved in place', edited?.name === 'Open evening' && edited.startTime === '17:00', JSON.stringify(edited));
check('editing a missing event is a 404', (await call('PUT', `/api/groups/${g}/events/nope`, { name: 'x', start: today, end: today, libIds: [] })).status === 404);
check('edit rejects missing fields', (await call('PUT', `/api/groups/${g}/events/${ev.json.id}`, { name: 'x' })).status === 400);
check('event rejects missing fields', (await call('POST', `/api/groups/${g}/events`, { name: 'x' })).status === 400);
const as = await call('POST', `/api/groups/${g}/announcement-schedules`, { announcementId: ann.json.id, startDate: today, endDate: today, startTime: '09:00', endTime: '17:00' });
check('add announcement schedule', as.status === 201, JSON.stringify(as.json));
check('force content', (await call('PUT', `/api/groups/${g}/forced`, { libId: ann.json.id })).status === 204);
check('force playlist', (await call('PUT', `/api/groups/${g}/forced-playlist`, { libIds: [img.json.id, clock.json.id] })).status === 204);
check('clear forced playlist', (await call('PUT', `/api/groups/${g}/forced-playlist`, { libIds: [] })).status === 204);
check('force announcement', (await call('PUT', `/api/groups/${g}/forced-announcement`, { announcementId: ann.json.id })).status === 204);
check('clear announcement', (await call('PUT', `/api/groups/${g}/forced-announcement`, { announcementId: null })).status === 204);
check('blackout group', (await call('PUT', `/api/groups/${g}/blackout`, { blackout: true })).status === 204);
check('un-blackout group', (await call('PUT', `/api/groups/${g}/blackout`, { blackout: false })).status === 204);

console.log('Screens');
const dev = await call('POST', '/api/devices/pair', { name: 'Lobby TV', ip: '192.0.2.10', groupId: g, skipHandshake: true });
check('pair screen (manual)', dev.status === 201, JSON.stringify(dev.json));
const d = dev.json.id;
check('duplicate IP rejected', (await call('POST', '/api/devices/pair', { ip: '192.0.2.10', groupId: g, skipHandshake: true })).status === 409);
const solo = await call('POST', '/api/devices/pair', { name: 'Canteen', ip: '192.0.2.11', groupId: null, locationId: loc.json.id, skipHandshake: true });
check('pair standalone screen', solo.status === 201);
const s = solo.json.id;
check('rename screen', (await call('PATCH', `/api/devices/${d}`, { name: 'Lobby TV 1' })).status === 204);
check('set video quality', (await call('PATCH', `/api/devices/${s}`, { videoQuality: 'full' })).status === 204);
check('mute offline alerts', (await call('PATCH', `/api/devices/${s}`, { offlineAlertsMuted: true })).status === 204);
check('standalone playlist', (await call('PUT', `/api/devices/${s}/playlist`, { libIds: [img.json.id] })).status === 204);
check('standalone add to playlist', (await call('POST', `/api/devices/${s}/playlist`, { libIds: [clock.json.id] })).status === 204);
check('standalone reorder', (await call('POST', `/api/devices/${s}/playlist/${clock.json.id}/reorder`, { direction: 'up' })).status === 204);
check('standalone remove', (await call('DELETE', `/api/devices/${s}/playlist/${clock.json.id}`)).status === 204);
const dev2ev = await call('POST', `/api/devices/${s}/events`, { name: 'Lunch', start: today, end: today, libIds: [clock.json.id], startTime: '12:00', endTime: '13:00', daysOfWeek: [1, 2, 3, 4, 5] });
check('standalone event', dev2ev.status === 201);
check('standalone event edit', (await call('PUT', `/api/devices/${s}/events/${dev2ev.json.id}`, { name: 'Late lunch', start: today, end: today, libIds: [clock.json.id], startTime: '13:00', endTime: '14:00' })).status === 204);
check('standalone event delete', (await call('DELETE', `/api/devices/${s}/events/${dev2ev.json.id}`)).status === 204);
check('standalone force', (await call('PUT', `/api/devices/${s}/forced`, { libId: img.json.id })).status === 204);
check('standalone unforce', (await call('PUT', `/api/devices/${s}/forced`, { libId: null })).status === 204);
check('standalone blackout', (await call('PUT', `/api/devices/${s}/blackout`, { blackout: true })).status === 204);
check('standalone unblackout', (await call('PUT', `/api/devices/${s}/blackout`, { blackout: false })).status === 204);
check('standalone announcement', (await call('PUT', `/api/devices/${s}/announcement`, { announcementId: ann.json.id })).status === 204);
check('announcement toggle', (await call('POST', `/api/devices/${s}/announcement/toggle`)).status === 204);
const ps = await call('POST', `/api/devices/${s}/power-schedules`, { onTime: '07:00', offTime: '19:00', daysOfWeek: [1, 2, 3, 4, 5] });
check('power schedule add', ps.status === 201);
check('power schedule delete', (await call('DELETE', `/api/devices/${s}/power-schedules/${ps.json.id}`)).status === 204);
check('move screen to another group', (await call('PATCH', `/api/devices/${s}`, { groupId: g })).status === 204);
check('move screen back to standalone', (await call('PATCH', `/api/devices/${s}`, { groupId: null })).status === 204);
check('reorder screens', (await call('PUT', '/api/devices/reorder', { ids: [s] })).status === 204);
// Offline-screen actions should fail cleanly (502), never 500 or hang
for (const [label, url] of [['restart', 'restart'], ['identify', 'identify-flash'], ['update', 'update']]) {
  const r = await call('POST', `/api/devices/${d}/${url}`);
  check(`${label} offline screen fails cleanly`, r.status === 502, `got ${r.status}`);
}
check('preview offline screen fails cleanly', (await call('GET', `/api/devices/${d}/preview`)).status === 502);
check('update log', Array.isArray((await call('GET', '/api/devices/update-log')).json));

console.log('Player (Pi-facing)');
const hb = await call('POST', `/api/devices/${d}/heartbeat`, { ip: '192.0.2.10', tempC: 50, version: '1' }, { auth: false });
check('heartbeat accepted without login', hb.status === 204);
const st = await call('GET', `/api/player/${d}/state`, undefined, { auth: false });
check('player state resolves', st.status === 200 && Array.isArray(st.json?.items), JSON.stringify(st.json).slice(0, 200));
check('player state for unknown id 404s', (await call('GET', '/api/player/nope/state', undefined, { auth: false })).status === 404);
check('screen online after heartbeat', (await call('GET', '/api/devices')).json.find((x) => x.id === d)?.status === 'online');

console.log('Settings');
const set = await call('GET', '/api/settings');
check('read settings', set.status === 200);
check('settings never returns the Tapo password', !JSON.stringify(set.json).includes('tapoPassword'));
check('safety hold on', (await call('PATCH', '/api/settings', { safetyHold: true })).status === 204);
check('safety hold off', (await call('PATCH', '/api/settings', { safetyHold: false })).status === 204);
check('offline alert minutes', (await call('PATCH', '/api/settings', { offlineAlertMinutes: 10 })).status === 204);
check('hub networks', (await call('PUT', '/api/settings/hub-networks', { networks: [{ id: 'a', name: 'LAN', url: 'http://192.0.2.1:4000' }] })).status === 204);
check('blackout all on', (await call('PUT', '/api/settings/blackout-all', { active: true })).status === 204);
check('blackout all off', (await call('PUT', '/api/settings/blackout-all', { active: false })).status === 204);
check('action log', Array.isArray((await call('GET', '/api/settings/action-log')).json));

console.log('Backup');
const bk = await call('GET', '/api/backup');
check('export backup', bk.status === 200 && bk.json.library.length === 8);
check('restore rejects junk', (await call('POST', '/api/backup/restore', { nope: 1 })).status === 400);
check('restore backup', (await call('POST', '/api/backup/restore', bk.json)).status === 204);
check('restore kept everything', (await call('GET', '/api/library')).json.length === 8 && (await call('GET', '/api/groups')).json.length === 1);

console.log('Security');
const evil = new FormData();
evil.append('file', new Blob(['<script>alert(1)</script>'], { type: 'text/html' }), 'evil.html');
check('HTML upload disguised as image is rejected', (await call('POST', '/api/library/image', evil)).status === 400);
const svg = new FormData();
svg.append('file', new Blob(['<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>'], { type: 'image/svg+xml' }), 'x.svg');
const svgRes = await call('POST', '/api/library/image', svg);
check('SVG logos can still be uploaded', svgRes.status === 201);
if (svgRes.status === 201) {
  const served = await call('GET', svgRes.json.thumb, undefined, { raw: true });
  check('uploaded SVG is served sandboxed (no script access)', /\bsandbox\b/.test(served.headers.get('content-security-policy') ?? ''));
  await call('DELETE', `/api/library/${svgRes.json.id}`);
}
const pdfServed = await call('GET', pdf.json.thumb, undefined, { raw: true });
check('PDF still frameable by the app for previews', pdfServed.headers.get('x-frame-options') === 'SAMEORIGIN');
const spoof = await call('POST', `/api/devices/${d}/heartbeat`, { ip: 'evil.example.com' }, { auth: false });
check('heartbeat ignores a non-IP address', spoof.status === 204 && (await call('GET', '/api/devices')).json.find((x) => x.id === d)?.ip !== 'evil.example.com');
const corsRes = await call('GET', '/api/library', undefined, { raw: true, headers: { origin: 'http://evil.example' } });
check('foreign origins get no CORS access', corsRes.headers.get('access-control-allow-origin') !== 'http://evil.example');
const page = await call('GET', '/', undefined, { raw: true, auth: false });
check('app page forbids framing', /frame-ancestors 'none'/.test(page.headers.get('content-security-policy') ?? '') || page.headers.get('x-frame-options') === 'DENY');
check('path traversal in uploads blocked', (await call('GET', '/uploads/..%2f..%2fsignage.db', undefined, { raw: true })).status !== 200);

console.log('Clean-up & delete paths');
check('delete screen', (await call('DELETE', `/api/devices/${s}`)).status === 204);
check('delete event', (await call('DELETE', `/api/groups/${g}/events/${ev.json.id}`)).status === 204);
check('delete announcement schedule', (await call('DELETE', `/api/groups/${g}/announcement-schedules/${as.json.id}`)).status === 204);
check('delete folder', (await call('DELETE', `/api/folders/${folder.json.id}`)).status === 204);
check('delete library item', (await call('DELETE', `/api/library/${vid.json.id}`)).status === 204);
const gdel = await call('DELETE', `/api/groups/${g}`);
check('delete group (with screens) handled', gdel.status === 204 || gdel.status === 409, `got ${gdel.status}`);
check('delete location', (await call('DELETE', `/api/locations/${loc.json.id}`)).status === 204);
check('logout', (await call('POST', '/api/auth/logout')).status === 204);

// Brute-force guard last: it locks this client out for a while.
let locked = false;
for (let i = 0; i < 15; i++) {
  const r = await call('POST', '/api/auth/login', { pin: `wrong${i}` }, { auth: false });
  if (r.status === 429) { locked = true; break; }
}
check('repeated wrong PINs get rate-limited', locked);

console.log(`\n${pass} passed, ${failures.length} failed`);
if (failures.length) { console.log('\nFailures:\n - ' + failures.join('\n - ')); process.exit(1); }

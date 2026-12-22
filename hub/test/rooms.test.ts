import './helpers.js';
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { londonDate, type IvvySession } from '../src/ivvyFeed.js';

const { db } = await import('../src/db.js');
const store = await import('../src/store.js');
const roomStatus = await import('../src/roomStatus.js');
const { createApp } = await import('../src/app.js');

const HOUR = 60 * 60 * 1000;
function session(space: string, over: Partial<IvvySession> = {}): IvvySession {
  return {
    sessionId: space, spaceId: space === 'Abbey Room' ? '22193' : `id-${space}`, space, sessionName: 'Main Meeting', company: 'Example Ltd', event: 'Example Event',
    startDate: londonDate(Date.now()), startTime: '', endDate: '', endTime: '', startMs: Date.now() - HOUR, endMs: Date.now() + HOUR, visible: true, ...over,
  };
}
const roomNamed = (name: string) => store.listRooms().find((r) => r.name === name)!;
const liveRooms = () => store.listRooms().filter((r) => store.roomStatusFor(r).live).map((r) => r.name).sort();
const image = (name: string) => store.addLibraryItem({ name, type: 'image' } as Parameters<typeof store.addLibraryItem>[0]).id;

const seeded = store.exportBackup();
beforeEach(() => {
  store.restoreBackup(structuredClone(seeded));
  roomStatus.setSessionsForTest([]);
});

test('seeds 28 spaces and 23 rooms', () => {
  assert.equal(store.listIvvySpaces().length, 28);
  assert.equal(store.listRooms().length, 23);
  assert.equal(store.listIvvySpaces().find((s) => s.name === 'Abbey Room')?.spaceId, '22193');
  assert.deepEqual(store.listIvvySpaces().filter((s) => s.ignored).map((s) => s.name), ['Exclusive First Floor Hire', 'Exclusive Whole Venue Hire']);
});

test('which rooms each booking makes live', () => {
  const cases: [string, string[]][] = [
    ['Abbey Room', ['Abbey Room']],
    ['Temple Room', ['Temple Room', 'Temple Room 1', 'Temple Room 2']],
    ['Temple Room 1', ['Temple Room 1']],
    ['Harvey Goodwin Suite & Robert Runcie Room', ['Harvey Goodwin Suite', 'Robert Runcie Room']],
    ['Harvey Goodwin, Robert Runcie & Temple', ['Harvey Goodwin Suite', 'Robert Runcie Room', 'Temple Room', 'Temple Room 1', 'Temple Room 2']],
    ['Temple Room & Hospitality Suite', ['Hospitality Suite', 'Temple Room', 'Temple Room 1', 'Temple Room 2']],
    ['Exclusive Whole Venue Hire', []],
  ];
  for (const [space, rooms] of cases) {
    roomStatus.setSessionsForTest([session(space)]);
    assert.deepEqual(liveRooms(), rooms, space);
  }
});

test('learns ids from the feed, survives a rename, and only flags genuinely new spaces', () => {
  store.recordSeenSpaces([session('Council Room'), session('Exclusive Whole Venue Hire'), session('Cloister Tent')]);
  store.recordSeenSpaces([session('Cloister Tent')]);
  const spaces = store.listIvvySpaces();
  assert.equal(spaces.length, 29);
  assert.equal(spaces.find((s) => s.name === 'Council Room')?.spaceId, 'id-Council Room');
  assert.equal(spaces.find((s) => s.name === 'Exclusive Whole Venue Hire')?.ignored, true);
  roomStatus.setSessionsForTest([session('The New Council Room', { spaceId: 'id-Council Room' })]);
  assert.deepEqual(liveRooms(), ['Council Room']);
});

test('priority: blackout, forced, group blackout, group forced, room, event, default', () => {
  const [def, ev, live, gForced, dForced] = ['default', 'event', 'live', 'group forced', 'forced'].map(image);
  const group = store.addGroup('G');
  const device = store.pairDevice({ name: 'S', ip: '', groupId: group.id, kind: 'browser' });
  const room = roomNamed('Abbey Room');
  store.setDeviceRoom(device.id, room.id);
  store.setDefaultPlaylist(group.id, [def]);
  store.addEvent(group.id, { name: 'E', start: '2000-01-01', end: '2999-01-01', libIds: [ev] });
  const shown = () => { const s = store.getPlayerState(device.id)!; return [s.kind, s.items.map((i) => i.id).join()]; };

  assert.deepEqual(shown(), ['event', ev], 'not live');
  roomStatus.setSessionsForTest([session('Abbey Room')]);
  assert.deepEqual(shown(), ['event', ev], 'live, but no playlist chosen');
  store.updateRoom(room.id, { livePlaylist: [live] });
  assert.deepEqual(shown(), ['room', live]);
  store.setForcedPlaylist(group.id, [gForced]);
  assert.deepEqual(shown(), ['forced', gForced]);
  store.setGroupBlackout(group.id, true);
  assert.deepEqual(shown(), ['blackout', '']);
  store.setDeviceForcedPlaylist(device.id, [dForced]);
  assert.deepEqual(shown(), ['forced', dForced], "a screen's own forced content beats its group's blackout");
  store.setDeviceBlackout(device.id, true);
  assert.deepEqual(shown(), ['blackout', '']);
});

test('a screen in no group follows the same order, and one in no room is untouched', () => {
  const [def, live, forced] = ['default', 'live', 'forced'].map(image);
  const device = store.pairDevice({ name: 'S', ip: '10.0.0.9', groupId: null });
  store.setDeviceDefaultPlaylist(device.id, [def]);
  const room = roomNamed('Abbey Room');
  store.updateRoom(room.id, { livePlaylist: [live] });
  roomStatus.setSessionsForTest([session('Abbey Room')]);
  const kind = () => store.getPlayerState(device.id)!.kind;
  assert.equal(kind(), 'default');
  store.setDeviceRoom(device.id, room.id);
  assert.equal(kind(), 'room');
  store.setDeviceForcedPlaylist(device.id, [forced]);
  assert.equal(kind(), 'forced');
  store.setDeviceForcedPlaylist(device.id, []);
  store.removeLibraryItem(live);
  assert.equal(kind(), 'default', 'deleting the only live item falls back to normal content');
  store.removeRoom(room.id);
  assert.equal(store.getDevice(device.id)!.roomId, null);
});

test('backup round-trips rooms, leaves out bookings and the feed URL', () => {
  const lib = image('live');
  const room = roomNamed('Abbey Room');
  store.updateRoom(room.id, { livePlaylist: [lib], leadMinutes: 5 });
  const device = store.pairDevice({ name: 'S', ip: '', groupId: null, kind: 'browser' });
  store.setDeviceRoom(device.id, room.id);
  store.setIvvyFeedUrl('https://feed.example/secret-code');
  roomStatus.setSessionsForTest([session('Abbey Room')]);
  const json = JSON.stringify(store.exportBackup());
  store.setIvvyFeedUrl(null);
  assert.ok(!json.includes('secret-code') && !json.includes('Example Ltd'));

  store.removeRoom(room.id);
  store.restoreBackup(JSON.parse(json));
  assert.deepEqual(store.getRoom(room.id), { ...room, livePlaylist: [lib], leadMinutes: 5 });
  assert.equal(store.getDevice(device.id)!.roomId, room.id);
  assert.equal(store.getDevice(device.id)!.kind, 'browser');
});

test('a backup from before rooms existed still restores, keeping the current rooms', () => {
  const lib = image('live');
  store.updateRoom(roomNamed('Abbey Room').id, { livePlaylist: [lib] });
  store.pairDevice({ name: 'Old', ip: '10.0.0.2', groupId: null });
  const old = JSON.parse(JSON.stringify(store.exportBackup()));
  delete old.rooms; delete old.ivvySpaces;
  old.library = [];
  for (const d of old.devices) { delete d.kind; delete d.roomId; delete d.roomStatus; }
  store.restoreBackup(old);
  assert.equal(store.listRooms().length, 23);
  assert.deepEqual(roomNamed('Abbey Room').livePlaylist, []);
  assert.deepEqual([store.listDevices()[0].kind, store.listDevices()[0].roomId], ['pi', null]);
});

test('a bad response keeps the cached sessions; the URL stays out of errors', async (t) => {
  const xml = (items: string) => `<rss><channel>${items}</channel></rss>`;
  let reply: () => Response = () => new Response(xml(''));
  t.mock.method(globalThis, 'fetch', async () => reply());
  const logged = t.mock.method(console, 'error', () => {});
  const url = 'https://feed.example/secret-code';
  store.setIvvyFeedUrl(url);
  t.mock.timers.enable({ apis: ['setInterval'] });
  roomStatus.startPolling({ getUrl: store.getIvvyFeedUrl, onFetched: store.recordSeenSpaces });
  const tick = async () => { t.mock.timers.tick(60_000); await new Promise((r) => setImmediate(r)); await new Promise((r) => setImmediate(r)); };
  await tick();

  roomStatus.setSessionsForTest([session('Abbey Room')]);
  for (const bad of [() => new Response('nope', { status: 500 }), () => new Response('<html></html>'), () => { throw new Error(`failed ${url}`); }]) {
    reply = bad;
    await tick();
    assert.deepEqual(liveRooms(), ['Abbey Room']);
    assert.ok(store.getRoomFeedStatus().lastError);
  }
  assert.ok(!JSON.stringify(store.getRoomFeedStatus()).includes('secret'));
  assert.ok(!JSON.stringify(logged.mock.calls.map((c) => c.arguments)).includes('secret'));

  reply = () => new Response(xml(''));
  await tick();
  assert.deepEqual(liveRooms(), [], 'a valid empty feed means nothing is booked');
  store.setIvvyFeedUrl(null);
});

test('HTTP: rooms need a login, the screen pages do not, and Pi-only actions are refused', async (t) => {
  const server = createApp().listen(0);
  t.after(() => server.close());
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  assert.equal((await fetch(`${base}/api/rooms`)).status, 401);
  const login = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ pin: 'Abc123' }) });
  const headers = { cookie: login.headers.get('set-cookie')!.split(';')[0], 'content-type': 'application/json' };
  const send = (method: string, path: string, body?: unknown) => fetch(base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });

  assert.equal(((await (await send('GET', '/api/rooms')).json()) as { rooms: unknown[] }).rooms.length, 23);
  assert.equal((await send('PUT', '/api/rooms/feed', { url: 'not a url' })).status, 400);

  const paired = (await (await send('POST', '/api/devices/pair-browser', { name: 'Board', groupId: null, hubUrl: 'http://10.0.0.5:4000/' })).json()) as { device: { id: string; kind: string }; screenUrl: string; qrDataUrl: string };
  assert.equal(paired.screenUrl, `http://10.0.0.5:4000/screen/${paired.device.id}`);
  assert.match(paired.qrDataUrl, /^data:image\/png/);
  for (const action of ['restart', 'identify-flash', 'update', 'reprovision', 'clear-usb-override']) {
    assert.equal((await send('POST', `/api/devices/${paired.device.id}/${action}`)).status, 400, action);
  }
  assert.equal((await send('PATCH', `/api/devices/${paired.device.id}`, { roomId: 'nope' })).status, 400);
  assert.equal((await send('PATCH', `/api/devices/${paired.device.id}`, { roomId: roomNamed('York Room').id })).status, 204);

  await fetch(`${base}/api/devices/${paired.device.id}/heartbeat`, { method: 'POST' });
  assert.equal(store.getDevice(paired.device.id)!.ip, '127.0.0.1');
  assert.match(await (await fetch(`${base}/screen/diag`)).text(), /Screen diagnostics/);
  const page = await (await fetch(`${base}/screen/${paired.device.id}`)).text();
  assert.match(page, /pollForever/);
  assert.doesNotMatch(page, /PLAYER_JS|PLAYER_CSS|__PLAYER_BUILD__/);
});

test('deleted rooms are not seeded again', () => {
  assert.ok(db.prepare("SELECT 1 FROM settings WHERE key = 'roomsSeeded'").get());
});

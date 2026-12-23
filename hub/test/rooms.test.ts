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

// Off throughout, or every other test would depend on the time of day it's run at.
store.setDisplayHours({ enabled: false, start: '07:00', end: '19:00' });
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
  assert.deepEqual(shown(), ['room', 'booking'], "live with no playlist chosen: the event's name");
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
  assert.equal(kind(), 'room');
  assert.equal(store.getPlayerState(device.id)!.items[0].type, 'booking', "deleting the only live item falls back to the event's name");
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

test('the door shows the event and what the room is used for, and both can be corrected', () => {
  const room = roomNamed('Abbey Room');
  const device = store.pairDevice({ name: 'S', ip: '', groupId: null, kind: 'browser' });
  store.setDeviceRoom(device.id, room.id);
  const door = () => { const { title, subtitle } = store.getPlayerState(device.id)!.items[0]; return [title, subtitle]; };
  roomStatus.setSessionsForTest([session('Abbey Room')]);
  assert.deepEqual(door(), ['Example Event', 'Main Meeting']);
  roomStatus.setSessionsForTest([session('Abbey Room', { sessionName: '' })]);
  assert.deepEqual(door(), ['Example Event', 'Abbey Room'], 'no use given: the room name');
  store.updateRoom(room.id, { doorLabel: 'Abbey Suite' });
  assert.deepEqual(door(), ['Example Event', 'Abbey Suite']);
  const [booking] = store.listBookings();
  assert.deepEqual([booking.key, booking.roomNames], ['Abbey Room', ['Abbey Room']]);
  assert.equal(store.setBookingText(booking.key, 'Corrected', 'Registration'), true);
  assert.deepEqual(door(), ['Corrected', 'Registration']);
  store.updateRoom(room.id, { doorLabel: null });
  roomStatus.setSessionsForTest([session('Abbey Room')]);
  store.setBookingText(booking.key, null, '');
  assert.deepEqual(door(), ['Example Event', 'Abbey Room'], "an empty use shows the room's name, not iVvy's wording");
  assert.equal(store.listBookings()[0].subtitle, '');
  store.setBookingText(booking.key, null, null);
  assert.deepEqual(door(), ['Example Event', 'Main Meeting']);
  store.updateRoom(room.id, { doorLabel: 'Abbey Suite' });
  roomStatus.setSessionsForTest([session('Abbey Room', { sessionName: '' })]);
  assert.deepEqual(door(), ['Example Event', 'Abbey Suite']);
  assert.equal(store.setBookingText('gone', 'x', null), false);
  roomStatus.setSessionsForTest([session('Abbey Room', { visible: false })]);
  assert.equal(store.getPlayerState(device.id)!.items.length, 0);
  assert.equal(store.listBookings().length, 0);
});

test('display hours: black outside them, even when forced, except while the room is booked', () => {
  const [def, forced] = ['default', 'forced'].map(image);
  const device = store.pairDevice({ name: 'S', ip: '', groupId: null, kind: 'browser' });
  store.setDeviceDefaultPlaylist(device.id, [def]);
  store.setDeviceRoom(device.id, roomNamed('Abbey Room').id);
  const at = (time: string) => store.activeContentFor(store.getDevice(device.id)!, null, new Date(`2026-06-01T${time}:00`)).kind;
  store.setDisplayHours({ enabled: true, start: '07:00', end: '19:00' });
  assert.deepEqual(['06:59', '07:00', '18:59', '19:00'].map(at), ['blackout', 'default', 'default', 'blackout']);
  store.setDeviceForcedPlaylist(device.id, [forced]);
  assert.deepEqual(['12:00', '20:00'].map(at), ['forced', 'blackout']);
  roomStatus.setSessionsForTest([session('Abbey Room')]);
  assert.equal(at('20:00'), 'forced', 'booked late: carries on as normal');
  store.setDeviceForcedPlaylist(device.id, []);
  assert.equal(at('20:00'), 'room');
  roomStatus.setSessionsForTest([]);
  store.setDisplayHours({ enabled: true, start: '18:00', end: '02:00' });
  assert.deepEqual(['17:59', '23:00', '01:59', '02:00'].map(at), ['blackout', 'default', 'default', 'blackout'], 'past midnight');
  store.setDisplayHours({ enabled: false, start: '07:00', end: '19:00' });
  assert.equal(at('03:00'), 'default');
});

test('scenes: scheduled ones sit under a booking, one switched on sits over it', () => {
  const [def, a, b, own] = ['default', 'a', 'b', 'own'].map(image);
  const room = roomNamed('Abbey Room');
  const always = { id: 'x', start: '2000-01-01', end: '2999-01-01' };
  const scene = store.addScene({ name: 'Logo', content: { [`room:${room.id}`]: [a] }, schedules: [always] });
  // Paired after the scene was made: it still applies, through the room.
  const device = store.pairDevice({ name: 'S', ip: '', groupId: null, kind: 'browser' });
  store.setDeviceDefaultPlaylist(device.id, [def]);
  const shown = () => { const s = store.getPlayerState(device.id)!; return [s.kind, s.items.map((i) => i.id).join()]; };
  assert.deepEqual(shown(), ['default', def]);
  store.setDeviceRoom(device.id, room.id);
  assert.deepEqual(shown(), ['scene', a]);
  roomStatus.setSessionsForTest([session('Abbey Room')]);
  assert.deepEqual(shown(), ['room', 'booking']);
  store.setDeviceForcedPlaylist(device.id, [own]);
  assert.equal(store.showScene(scene.id), true);
  assert.deepEqual(shown(), ['forced', a], 'switching a scene on replaces what was forced before');
  store.setDeviceForcedPlaylist(device.id, [own]);
  assert.deepEqual(shown(), ['forced', own], 'and one screen can then be changed on its own');
  store.setDeviceForcedPlaylist(device.id, []);
  store.updateScene(scene.id, { content: { [`room:${room.id}`]: [a], [`device:${device.id}`]: [b] } });
  assert.deepEqual(shown(), ['forced', b], "a screen's own entry beats its room's");
  assert.deepEqual(store.libraryUsage()[b], ['Logo (scene)']);
  store.removeLibraryItem(b);
  assert.deepEqual(shown(), ['forced', a]);
  store.stopScene();
  assert.deepEqual(shown(), ['room', 'booking']);
  store.showScene(scene.id);
  store.removeScene(scene.id);
  assert.equal(store.getActiveSceneId(), null);
  assert.deepEqual(shown(), ['room', 'booking']);
});

test('scenes and display hours survive a backup; the scene that was on does not', () => {
  const a = image('a');
  const room = roomNamed('York Room');
  const scene = store.addScene({ name: 'Logo', content: { [`room:${room.id}`]: [a] }, schedules: [] });
  store.showScene(scene.id);
  const backup = JSON.parse(JSON.stringify(store.exportBackup()));
  store.removeScene(scene.id);
  store.restoreBackup(backup);
  assert.deepEqual(store.listScenes(), [scene]);
  assert.equal(store.getActiveSceneId(), null);
  delete backup.scenes;
  backup.library = [];
  store.restoreBackup(backup);
  assert.deepEqual(store.listScenes()[0].content, {}, 'older backup: scenes kept, minus media it does not have');
});

test('HTTP: scenes, display hours and booking wording check what they are sent', async (t) => {
  const server = createApp().listen(0);
  t.after(() => server.close());
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  assert.equal((await fetch(`${base}/api/scenes`)).status, 401);
  const login = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ pin: 'Abc123' }) });
  const headers = { cookie: login.headers.get('set-cookie')!.split(';')[0], 'content-type': 'application/json' };
  const send = async (method: string, path: string, body?: unknown) => (await fetch(base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) })).status;
  for (const bad of [{}, { name: ' ' }, { name: 'S', content: { x: ['a'] } }, { name: 'S', content: { 'room:1': 'a' } }, { name: 'S', schedules: [{ start: '2026-01-02', end: '2026-01-01' }] }, { name: 'S', schedules: [{ start: '2026-01-01', end: '2026-01-01', startTime: '10:00' }] }]) {
    assert.equal(await send('POST', '/api/scenes', bad), 400, JSON.stringify(bad));
  }
  assert.equal(await send('POST', '/api/scenes', { name: 'S', schedules: [{ start: '2026-01-01', end: '2026-01-02', startTime: '10:00', endTime: '11:00', daysOfWeek: [1] }] }), 201);
  const { id } = store.listScenes().at(-1)!;
  assert.equal(await send('PUT', '/api/scenes/active', { id }), 204);
  assert.equal(store.getActiveSceneId(), id);
  assert.equal(await send('PUT', '/api/scenes/active', { id: 'nope' }), 404);
  assert.equal(await send('PUT', '/api/scenes/active', { id: null }), 204);
  assert.equal(await send('PATCH', '/api/settings', { displayHours: { enabled: true, start: '08:00', end: '08:00' } }), 400);
  assert.equal(await send('PATCH', '/api/settings', { displayHours: { enabled: true, start: '08:00', end: '25:00' } }), 400);
  assert.equal(await send('PATCH', '/api/settings', { displayHours: { enabled: false, start: '08:00', end: '20:00' } }), 204);
  assert.deepEqual(store.getDisplayHours(), { enabled: false, start: '08:00', end: '20:00' });
  assert.equal(await send('PUT', '/api/rooms/booking-text', { key: 'gone', title: 'x', subtitle: null }), 404);

  process.env.SIGNAGE_PUBLIC_HUB_URL = 'http://10.0.0.5:4200';
  t.after(() => { delete process.env.SIGNAGE_PUBLIC_HUB_URL; });
  const link = async (hubUrl: string) => ((await (await fetch(`${base}/api/devices/pair-browser`, { method: 'POST', headers, body: JSON.stringify({ name: 'B', groupId: null, hubUrl }) })).json()) as { screenUrl: string }).screenUrl;
  assert.match(await link(base), /^http:\/\/10\.0\.0\.5:4200\/screen\//, "the control app's own address is not handed to a screen");
  assert.match(await link('http://10.9.9.9:4200'), /^http:\/\/10\.9\.9\.9:4200\/screen\//, 'one that was typed in is');
});

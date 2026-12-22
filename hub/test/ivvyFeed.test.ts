import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isRoomLive, liveSessions, londonDate, londonToEpoch, mergeSessions, normaliseSpaceName, parseIvvyFeed, type SpaceRef } from '../src/ivvyFeed.js';

// Every booking in this file is made up — never paste real client data here, this repo is public.
interface ItemInput { id?: string; spaceId?: string; space?: string; start?: string; end?: string; date?: string; endDate?: string; company?: string; event?: string; name?: string; visible?: string }
function item(i: ItemInput = {}): string {
  const date = i.date ?? '2026-12-22';
  return `<item><VenueId>2464</VenueId><BookingId>1000001</BookingId><SpaceId>${i.spaceId ?? '22193'}</SpaceId><SessionId>${i.id ?? '5000001'}</SessionId>
    <SessionName>${i.name ?? 'Main Meeting'}</SessionName><StartDate>${date}</StartDate><EndDate>${i.endDate ?? date}</EndDate>
    <Space>${i.space ?? 'Abbey Room'}</Space><Company>${i.company ?? 'Example Ltd'}</Company><Event>${i.event ?? 'Example Board Meeting'}</Event>
    <StartTime>${i.start ?? '08:30'}</StartTime><EndTime>${i.end ?? '17:00'}</EndTime><Signage/><Visible>${i.visible ?? 'Yes'}</Visible></item>`;
}
const feed = (...items: string[]) => `<?xml version="1.0"?><rss version="2.0"><channel>${items.join('')}</channel></rss>`;

const spaces: SpaceRef[] = [
  { id: 's-abbey', spaceId: '22193', name: 'Abbey Room', ignored: false },
  { id: 's-temple', spaceId: null, name: 'Temple Room', ignored: false },
  { id: 's-temple1', spaceId: null, name: 'Temple Room 1', ignored: false },
  { id: 's-temple2', spaceId: null, name: 'Temple Room 2', ignored: false },
  { id: 's-combined', spaceId: null, name: 'Temple Room & Hospitality Suite', ignored: false },
  { id: 's-whole', spaceId: null, name: 'Exclusive Whole Venue Hire', ignored: true },
];
const room = (ids: string[], leadMinutes = 0, trailMinutes = 0) => ({ spaces: ids, leadMinutes, trailMinutes });
const abbey = room(['s-abbey']);
const at = (iso: string) => Date.parse(iso);

test('parses zero, one and many items', () => {
  assert.deepEqual(parseIvvyFeed(feed()), []);
  assert.deepEqual(parseIvvyFeed('<rss version="2.0"><channel/></rss>'), []);
  assert.equal(parseIvvyFeed(feed(item())).length, 1);
  assert.equal(parseIvvyFeed(feed(item({ id: '1' }), item({ id: '2' }), item({ id: '3' }))).length, 3);
});

test('keeps ids as text and decodes entities', () => {
  const [s] = parseIvvyFeed(feed(item({ spaceId: '00221', company: 'Smith &amp; Sons', event: 'Dean&#8217;s caf&#xE9; &lt;b&gt;' })));
  assert.equal(s.spaceId, '00221');
  assert.equal(s.company, 'Smith & Sons');
  assert.equal(s.event, 'Dean’s café <b>');
});

test('rejects anything that is not the feed, so the cache is kept', () => {
  assert.throws(() => parseIvvyFeed('<!doctype html><html><body>Down for maintenance</body></html>'));
  assert.throws(() => parseIvvyFeed('not xml'));
  assert.throws(() => parseIvvyFeed(''));
  assert.throws(() => parseIvvyFeed(feed(item()).slice(0, -30)), 'truncated');
  assert.throws(() => parseIvvyFeed(feed(item({ date: 'soon' }))), 'items present but none usable');
});

test('one unusable item does not lose the rest', () => {
  assert.equal(parseIvvyFeed(feed(item({ date: 'soon' }), item())).length, 1);
});

test('London times convert correctly in winter, summer and at midnight', () => {
  assert.equal(londonToEpoch('2026-12-22', '08:30'), at('2026-12-22T08:30:00Z'));
  assert.equal(londonToEpoch('2026-07-01', '08:30'), at('2026-07-01T07:30:00Z'));
  assert.equal(londonToEpoch('2026-07-01', '00:00'), at('2026-06-30T23:00:00Z'));
  assert.equal(londonToEpoch('2026-02-30', '10:00'), null);
  assert.equal(londonToEpoch('2026-02-20', '25:00'), null);
  assert.equal(londonDate(at('2026-06-30T23:30:00Z')), '2026-07-01');
});

test('live from start up to, but not including, end', () => {
  const s = parseIvvyFeed(feed(item()));
  assert.equal(isRoomLive(abbey, s, spaces, at('2026-12-22T08:29:59Z')), false);
  assert.equal(isRoomLive(abbey, s, spaces, at('2026-12-22T08:30:00Z')), true);
  assert.equal(isRoomLive(abbey, s, spaces, at('2026-12-22T16:59:59Z')), true);
  assert.equal(isRoomLive(abbey, s, spaces, at('2026-12-22T17:00:00Z')), false);
});

test('BST session is live an hour earlier in UTC', () => {
  const s = parseIvvyFeed(feed(item({ date: '2026-07-01' })));
  assert.equal(isRoomLive(abbey, s, spaces, at('2026-07-01T07:29:00Z')), false);
  assert.equal(isRoomLive(abbey, s, spaces, at('2026-07-01T07:30:00Z')), true);
  assert.equal(isRoomLive(abbey, s, spaces, at('2026-07-01T16:00:00Z')), false);
});

test('lunch ending does not end the main meeting', () => {
  const s = parseIvvyFeed(feed(item({ id: '1' }), item({ id: '2', name: 'Lunch', start: '12:30', end: '13:30' })));
  assert.equal(liveSessions(abbey, s, spaces, at('2026-12-22T13:00:00Z')).length, 2);
  assert.equal(isRoomLive(abbey, s, spaces, at('2026-12-22T13:30:00Z')), true);
});

test('sessions past midnight, including 00:00 written against the start date', () => {
  const s = parseIvvyFeed(feed(item({ start: '19:00', end: '01:00', endDate: '2026-12-23' })));
  assert.equal(isRoomLive(abbey, s, spaces, at('2026-12-23T00:30:00Z')), true);
  assert.equal(isRoomLive(abbey, s, spaces, at('2026-12-23T01:00:00Z')), false);
  const m = parseIvvyFeed(feed(item({ start: '19:00', end: '00:00' })));
  assert.equal(isRoomLive(abbey, m, spaces, at('2026-12-22T23:59:00Z')), true);
  assert.equal(isRoomLive(abbey, m, spaces, at('2026-12-23T00:00:00Z')), false);
});

test('lead and trail minutes', () => {
  const s = parseIvvyFeed(feed(item()));
  const r = room(['s-abbey'], 30, 15);
  assert.equal(isRoomLive(r, s, spaces, at('2026-12-22T07:59:00Z')), false);
  assert.equal(isRoomLive(r, s, spaces, at('2026-12-22T08:00:00Z')), true);
  assert.equal(isRoomLive(r, s, spaces, at('2026-12-22T17:14:00Z')), true);
  assert.equal(isRoomLive(r, s, spaces, at('2026-12-22T17:15:00Z')), false);
});

test('only Visible = Yes counts', () => {
  const now = at('2026-12-22T10:00:00Z');
  assert.equal(isRoomLive(abbey, parseIvvyFeed(feed(item({ visible: 'No' }))), spaces, now), false);
  assert.equal(isRoomLive(abbey, parseIvvyFeed(feed(item({ visible: '' }))), spaces, now), false);
});

test('spaces match on exact name until linked, never on part of a name', () => {
  const now = at('2026-12-22T10:00:00Z');
  const one = parseIvvyFeed(feed(item({ spaceId: '9', space: 'temple room 1 ' })));
  assert.equal(isRoomLive(room(['s-temple1', 's-temple']), one, spaces, now), true);
  assert.equal(isRoomLive(room(['s-temple2', 's-temple']), one, spaces, now), false);
  const both = parseIvvyFeed(feed(item({ spaceId: '10', space: 'Temple Room &amp; Hospitality Suite' })));
  assert.equal(isRoomLive(room(['s-temple2', 's-temple', 's-combined']), both, spaces, now), true);
  assert.equal(isRoomLive(room(['s-temple']), both, spaces, now), false);
});

test('a rename in iVvy still matches on id', () => {
  const s = parseIvvyFeed(feed(item({ space: 'The Abbey Room (renamed)' })));
  assert.equal(isRoomLive(abbey, s, spaces, at('2026-12-22T10:00:00Z')), true);
});

test('ignored spaces never make a room live', () => {
  const s = parseIvvyFeed(feed(item({ spaceId: '77', space: 'Exclusive Whole Venue Hire' })));
  assert.equal(isRoomLive(room(['s-whole', 's-abbey']), s, spaces, at('2026-12-22T10:00:00Z')), false);
});

test('apostrophes and accents normalise', () => {
  assert.equal(normaliseSpaceName(' Dean’s YARD'), normaliseSpaceName("Dean's Yard"));
  assert.equal(normaliseSpaceName('Church House Cafe\u0301'), normaliseSpaceName('Church House Café'));
});

test('merge: a cancelled session goes, but one that merely dropped out of the feed is kept', () => {
  const prev = parseIvvyFeed(feed(
    item({ id: 'ended', start: '08:00', end: '09:00' }),
    item({ id: 'running', start: '08:00', end: '17:00' }),
  ));
  const now = at('2026-12-22T10:00:00Z');
  // "ended" still matters for a room's trailing minutes; "running" vanished mid-session = cancelled.
  assert.deepEqual(mergeSessions(prev, [], now).map((s) => s.sessionId), ['ended']);
  // A same-day feed rolls over at midnight while an evening event is still on.
  const evening = parseIvvyFeed(feed(item({ id: 'late', start: '19:00', end: '01:00', endDate: '2026-12-23' })));
  assert.equal(mergeSessions(evening, [], at('2026-12-23T00:10:00Z')).length, 1);
  assert.equal(mergeSessions(evening, [], at('2026-12-22T22:00:00Z')).length, 0);
  // A changed session replaces the old copy.
  const changed = parseIvvyFeed(feed(item({ id: 'ended', start: '08:00', end: '12:00' })));
  assert.deepEqual(mergeSessions(prev, changed, now).map((s) => s.endTime), ['12:00']);
});

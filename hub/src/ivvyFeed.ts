// Pure parsing/evaluation for the iVvy venue-booking feed — no network, no database,
// no clock of its own (every function takes `now`), so all of it is directly testable
// (see hub/test/ivvyFeed.test.ts). roomStatus.ts owns polling and caching.
//
// The feed has no "live" flag: each item is a BOOKED session with a start and end, so
// live is always worked out from the clock. It means booked, not occupied.
import { XMLParser, XMLValidator } from 'fast-xml-parser';

export interface IvvySession {
  sessionId: string;
  spaceId: string;
  space: string;
  sessionName: string;
  company: string;
  event: string;
  startDate: string;
  startTime: string;
  endDate: string;
  endTime: string;
  /** ms since epoch, already converted from Europe/London wall-clock time. */
  startMs: number;
  endMs: number;
  visible: boolean;
}

/** The parts of an ivvy_spaces row matching needs. `id` is our own row id; `spaceId` is iVvy's, null until first seen in the feed. */
export interface SpaceRef { id: string; spaceId: string | null; name: string; ignored: boolean }
/** The parts of a room deciding liveness needs. `spaces` holds SpaceRef.id values. */
export interface RoomTiming { spaces: string[]; leadMinutes: number; trailMinutes: number }

const DAY_MS = 24 * 60 * 60 * 1000;

// The feed's times carry no zone; the venue is in London. Converted explicitly here
// rather than by setting the container's TZ, so it's right in BST whatever the
// container uses — and so it can't shift the hub's existing schedules, which do use
// the container's local time.
const londonFormat = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/London', hourCycle: 'h23',
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
});

function londonParts(ms: number): Record<string, string> {
  return Object.fromEntries(londonFormat.formatToParts(ms).map((p) => [p.type, p.value]));
}

function londonOffsetMs(ms: number): number {
  const p = londonParts(ms);
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - Math.floor(ms / 1000) * 1000;
}

/** "YYYY-MM-DD" in London at this instant. */
export function londonDate(ms: number): string {
  const p = londonParts(ms);
  return `${p.year}-${p.month}-${p.day}`;
}

/** London wall-clock date + "HH:MM" to ms since epoch; null if either isn't a real date/time. */
export function londonToEpoch(date: string, time: string): number | null {
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const t = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(time);
  if (!d || !t || +t[1] > 23 || +t[2] > 59) return null;
  const asUtc = Date.UTC(+d[1], +d[2] - 1, +d[3], +t[1], +t[2]);
  // Date.UTC rolls 30 February over into March instead of rejecting it.
  if (new Date(asUtc).toISOString().slice(0, 10) !== date) return null;
  // Second pass uses the offset at the corrected instant, which matters only in the
  // hours around a clock change.
  const first = asUtc - londonOffsetMs(asUtc);
  return asUtc - londonOffsetMs(first);
}

const parser = new XMLParser({
  ignoreAttributes: true,
  parseTagValue: false, // ids and times must stay text
  trimValues: true,
  htmlEntities: true, // numeric entities (&#8217;) as well as &amp;
  isArray: (name) => name === 'item', // otherwise a single item arrives as a bare object
});

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/**
 * Throws on anything that isn't recognisably this feed (an HTML error page, a
 * truncated response), so the caller keeps its cache. A valid feed with no items
 * returns [] — that really does mean nothing is booked.
 */
export function parseIvvyFeed(xml: string): IvvySession[] {
  if (!xml.trim() || XMLValidator.validate(xml) !== true) throw new Error('Response was not valid XML');
  const doc = parser.parse(xml) as { rss?: { channel?: unknown } };
  const channel = doc.rss?.channel;
  if (channel === undefined) throw new Error('Response was not a bookings feed');
  const items = (typeof channel === 'object' && channel !== null ? (channel as { item?: unknown[] }).item : undefined) ?? [];

  const sessions: IvvySession[] = [];
  for (const raw of items) {
    if (typeof raw !== 'object' || raw === null) continue;
    const r = raw as Record<string, unknown>;
    const startDate = text(r.StartDate);
    const endDate = text(r.EndDate) || startDate;
    const startTime = text(r.StartTime);
    const endTime = text(r.EndTime);
    const startMs = londonToEpoch(startDate, startTime);
    let endMs = londonToEpoch(endDate, endTime);
    if (startMs === null || endMs === null) continue;
    // "Until midnight" may be written as 00:00 against the same date.
    if (endMs < startMs && endDate === startDate && /^0?0:00/.test(endTime)) {
      endMs = londonToEpoch(londonDate(endMs + 1.5 * DAY_MS), '00:00') ?? endMs;
    }
    sessions.push({
      sessionId: text(r.SessionId), spaceId: text(r.SpaceId), space: text(r.Space),
      sessionName: text(r.SessionName), company: text(r.Company), event: text(r.Event),
      startDate, startTime, endDate, endTime, startMs, endMs,
      visible: text(r.Visible).toLowerCase() === 'yes',
    });
  }
  if (items.length > 0 && sessions.length === 0) throw new Error('Feed had items but none could be read — its format may have changed');
  return sessions;
}

/** Trimmed, case-insensitive, curly/straight apostrophes and composed/decomposed accents treated alike. Deliberately nothing fuzzier: "Temple Room" is also part of three other space names. */
export function normaliseSpaceName(name: string): string {
  return name.normalize('NFC').trim().toLowerCase().replace(/[\u2018\u2019\u02BC\u0060\u00B4]/g, "'");
}

/** Which ivvy_spaces row a session belongs to: by iVvy's id once linked, by exact name until then. */
export function spaceForSession<T extends SpaceRef>(session: Pick<IvvySession, 'spaceId' | 'space'>, spaces: T[]): T | undefined {
  const byId = session.spaceId ? spaces.find((s) => s.spaceId === session.spaceId) : undefined;
  if (byId) return byId;
  const name = normaliseSpaceName(session.space);
  // A row already linked to a different id is a different space that shares a name.
  return spaces.find((s) => (s.spaceId === null || !session.spaceId) && normaliseSpaceName(s.name) === name);
}

/** Every session keeping this room live right now — overlapping ones (lunch during a meeting) all count. */
export function liveSessions(room: RoomTiming, sessions: IvvySession[], spaces: SpaceRef[], now: number): IvvySession[] {
  return sessions.filter((s) => {
    if (!s.visible) return false;
    if (now < s.startMs - room.leadMinutes * 60_000 || now >= s.endMs + room.trailMinutes * 60_000) return false;
    const space = spaceForSession(s, spaces);
    return !!space && !space.ignored && room.spaces.includes(space.id);
  });
}

export function isRoomLive(room: RoomTiming, sessions: IvvySession[], spaces: SpaceRef[], now: number): boolean {
  return liveSessions(room, sessions, spaces, now).length > 0;
}

/** Identifies one booked session across fetches. */
export function sessionKey(s: IvvySession): string {
  return s.sessionId || `${s.spaceId}|${s.space}|${s.startDate}|${s.startTime}|${s.sessionName}`;
}

/**
 * The newly fetched sessions, plus any previous ones that look like they only aged out
 * of the feed rather than being cancelled. It's not known whether iVvy drops finished
 * sessions, or yesterday's at midnight; if it does, trusting the new list alone would
 * cut off a room's trailing minutes, or an evening event still running at 00:00.
 */
export function mergeSessions(previous: IvvySession[], fetched: IvvySession[], now: number): IvvySession[] {
  const present = new Set(fetched.map(sessionKey));
  const today = londonDate(now);
  const agedOut = previous.filter((s) => {
    if (present.has(sessionKey(s)) || s.endMs < now - DAY_MS) return false;
    const ended = s.endMs <= now;
    const startedBeforeToday = s.startDate < today && s.endMs - s.startMs < DAY_MS;
    return ended || startedBeforeToday;
  });
  return [...fetched, ...agedOut];
}

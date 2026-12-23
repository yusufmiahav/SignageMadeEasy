import { Router } from 'express';
import * as store from '../store.js';
import * as roomStatus from '../roomStatus.js';
import { londonDate, spaceForSession } from '../ivvyFeed.js';
import type { Room } from '../types.js';

export const roomsRouter = Router();

const MAX_MARGIN_MINUTES = 24 * 60;
const isStringArray = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string');
const isMinutes = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= MAX_MARGIN_MINUTES;

const isOptionalText = (v: unknown): v is string | null | undefined => v === undefined || v === null || (typeof v === 'string' && v.length <= 200);
const cleanText = (v: string | null | undefined): string | null => v?.trim() || null;

/** The valid room fields present in a request body, or an error message. */
function readRoom(body: Record<string, unknown>): Partial<Omit<Room, 'id'>> | string {
  const { name, spaces, livePlaylist, leadMinutes, trailMinutes, doorLabel } = body;
  if (name !== undefined && (typeof name !== 'string' || !name.trim())) return 'name must be a non-empty string';
  if (spaces !== undefined && !isStringArray(spaces)) return 'spaces must be an array of strings';
  if (livePlaylist !== undefined && !isStringArray(livePlaylist)) return 'livePlaylist must be an array of strings';
  if (leadMinutes !== undefined && !isMinutes(leadMinutes)) return 'leadMinutes must be a whole number of minutes, up to a day';
  if (trailMinutes !== undefined && !isMinutes(trailMinutes)) return 'trailMinutes must be a whole number of minutes, up to a day';
  if (!isOptionalText(doorLabel)) return 'doorLabel must be text or null';
  return {
    ...(typeof name === 'string' && { name: name.trim() }),
    ...(isStringArray(spaces) && { spaces }),
    ...(isStringArray(livePlaylist) && { livePlaylist }),
    ...(isMinutes(leadMinutes) && { leadMinutes }),
    ...(isMinutes(trailMinutes) && { trailMinutes }),
    ...(doorLabel !== undefined && { doorLabel: cleanText(doorLabel) }),
  };
}

// Everything the Rooms screen needs in one poll.
roomsRouter.get('/', (_req, res) => {
  const spaces = store.listIvvySpaces();
  res.json({
    rooms: store.listRooms().map((room) => ({ ...room, status: store.roomStatusFor(room, spaces) })),
    spaces,
    feed: store.getRoomFeedStatus(),
    bookings: store.listBookings(),
  });
});

roomsRouter.post('/', (req, res) => {
  const input = readRoom(req.body ?? {});
  if (typeof input === 'string') return res.status(400).json({ error: input });
  if (!input.name) return res.status(400).json({ error: 'name is required' });
  res.status(201).json(store.addRoom({ spaces: [], livePlaylist: [], leadMinutes: 0, trailMinutes: 0, doorLabel: null, ...input, name: input.name }));
});

// The literal paths below are registered before /:id, which would otherwise match them.
roomsRouter.put('/feed', async (req, res) => {
  const { url } = req.body ?? {};
  if (url !== null && typeof url !== 'string') return res.status(400).json({ error: 'url must be a string or null' });
  const trimmed = url?.trim() || null;
  if (trimmed && !(/^https?:\/\//i.test(trimmed) && URL.canParse(trimmed))) {
    return res.status(400).json({ error: 'That does not look like a web address — it should start with https://' });
  }
  store.setIvvyFeedUrl(trimmed);
  await roomStatus.feedUrlChanged(trimmed);
  res.json(store.getRoomFeedStatus());
});

// Fetches the saved feed right now and lists today's sessions, so someone can check it's
// the right feed and that every space in it is recognised.
roomsRouter.post('/feed/test', async (_req, res) => {
  const url = store.getIvvyFeedUrl();
  if (!url) return res.status(400).json({ error: 'No feed address saved yet' });
  try {
    const today = londonDate(Date.now());
    const spaces = store.listIvvySpaces();
    const mapped = new Set(store.listRooms().flatMap((room) => room.spaces));
    const sessions = (await roomStatus.fetchFeed(url))
      .filter((s) => s.startDate <= today && s.endDate >= today)
      .sort((a, b) => a.startMs - b.startMs)
      .map((s) => {
        const space = spaceForSession(s, spaces);
        return {
          space: s.space, event: s.event, company: s.company, sessionName: s.sessionName,
          startTime: s.startTime, endTime: s.endTime, visible: s.visible,
          mapping: space?.ignored ? 'ignored' : space && mapped.has(space.id) ? 'mapped' : 'unmapped',
        };
      });
    res.json({ sessions });
  } catch (err) {
    res.status(502).json({ error: err instanceof Error ? err.message : 'Could not reach the feed' });
  }
});

// The key can contain anything iVvy sends, so it's in the body rather than the address.
roomsRouter.put('/booking-text', (req, res) => {
  const { key, title, subtitle } = req.body ?? {};
  if (typeof key !== 'string' || !isOptionalText(title) || !isOptionalText(subtitle)) {
    return res.status(400).json({ error: 'key is required; title and subtitle must be text of up to 200 characters, or null' });
  }
  if (!store.setBookingText(key, cleanText(title), subtitle === '' ? '' : cleanText(subtitle))) return res.status(404).json({ error: 'That booking is no longer in the feed' });
  res.status(204).end();
});

roomsRouter.patch('/spaces/:id', (req, res) => {
  const { ignored } = req.body ?? {};
  if (typeof ignored !== 'boolean') return res.status(400).json({ error: 'ignored must be a boolean' });
  store.setIvvySpaceIgnored(req.params.id, ignored);
  res.status(204).end();
});

roomsRouter.patch('/:id', (req, res) => {
  const input = readRoom(req.body ?? {});
  if (typeof input === 'string') return res.status(400).json({ error: input });
  const room = store.updateRoom(req.params.id, input);
  if (!room) return res.status(404).json({ error: 'not found' });
  res.json(room);
});

roomsRouter.delete('/:id', (req, res) => {
  store.removeRoom(req.params.id);
  res.status(204).end();
});

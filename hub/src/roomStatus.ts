// Polls the venue's iVvy booking feed centrally, once a minute, so every screen assigned
// to a room just reads the result through its normal ~5s /api/player/:id/state poll (same
// arrangement as tflStatus.ts). Only the FETCH is once a minute: whether a room is live is
// worked out from the clock on every request (store.ts's roomStatusFor), so a session
// starts and ends on time however old the last fetch is.
//
// The feed URL contains a long code that acts as its password. It must never reach a log
// line or an API response — hence maskUrl, and errors here only ever using our own text.
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from './db.js';
import { mergeSessions, parseIvvyFeed, type IvvySession } from './ivvyFeed.js';

const POLL_INTERVAL_MS = 60 * 1000;
const FETCH_TIMEOUT_MS = 10_000;
const STALE_AFTER_MS = 15 * 60 * 1000;
// Survives a hub restart while the feed (or the internet) is down.
const CACHE_PATH = path.join(DATA_DIR, 'ivvy-feed-cache.json');

interface Cache { fetchedAt: number | null; sessions: IvvySession[] }
interface PollHooks { getUrl: () => string | null; onFetched: (sessions: IvvySession[]) => void }

let cache: Cache = loadCache();
let lastError: string | null = null;
let hooks: PollHooks | null = null;
let startedAt = Date.now();
// Set when the URL changes: what's cached came from a different feed, so it's used until
// the new one answers but must not be merged with it.
let cacheIsFromOldUrl = false;

function loadCache(): Cache {
  try {
    const saved = JSON.parse(fs.readFileSync(CACHE_PATH, 'utf8')) as Cache;
    if (Array.isArray(saved.sessions)) return { fetchedAt: saved.fetchedAt ?? null, sessions: saved.sessions };
  } catch {
    // Not there yet, or cut short by a power loss — the first poll replaces it.
  }
  return { fetchedAt: null, sessions: [] };
}

function saveCache(): void {
  try {
    // Written aside and renamed, so a crash mid-write can't leave half a file.
    fs.writeFileSync(`${CACHE_PATH}.tmp`, JSON.stringify(cache));
    fs.renameSync(`${CACHE_PATH}.tmp`, CACHE_PATH);
  } catch (err) {
    console.error('[roomStatus] could not save the feed cache:', err instanceof Error ? err.message : err);
  }
}

/** Just the host — enough to recognise which feed is set, none of the code. */
export function maskUrl(url: string): string {
  try {
    return `${new URL(url).host}/••••••••`;
  } catch {
    return '••••••••';
  }
}

/** Fetches and parses once, touching nothing else — also what Settings' Test button calls. */
export async function fetchFeed(url: string): Promise<IvvySession[]> {
  let body: string;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
    if (!res.ok) throw new FeedError(`The feed returned an error (HTTP ${res.status})`);
    body = await res.text();
  } catch (err) {
    if (err instanceof FeedError) throw err;
    // Not err.message: a network error's own text can quote the URL.
    const timedOut = err instanceof Error && err.name === 'TimeoutError';
    throw new FeedError(timedOut ? 'The feed took too long to answer' : 'Could not reach the feed');
  }
  try {
    return parseIvvyFeed(body);
  } catch (err) {
    throw new FeedError(err instanceof Error ? err.message : 'Could not read the feed');
  }
}
class FeedError extends Error {}

async function pollOnce(): Promise<void> {
  const url = hooks?.getUrl();
  if (!hooks || !url) return;
  try {
    const fetched = await fetchFeed(url);
    if (hooks.getUrl() !== url) return; // changed while this was in flight
    const now = Date.now();
    cache = { fetchedAt: now, sessions: cacheIsFromOldUrl ? fetched : mergeSessions(cache.sessions, fetched, now) };
    cacheIsFromOldUrl = false;
    if (lastError) console.log('[roomStatus] feed is working again');
    lastError = null;
    saveCache();
    hooks.onFetched(fetched);
  } catch (err) {
    if (hooks.getUrl() !== url) return;
    const message = err instanceof FeedError ? err.message : 'Could not process the feed';
    // Keeps the last good sessions. Logged when the reason changes, not every minute.
    if (message !== lastError) console.error('[roomStatus] poll failed:', message);
    lastError = message;
  }
}

export function startPolling(pollHooks: PollHooks): void {
  if (hooks) return;
  hooks = pollHooks;
  startedAt = Date.now();
  void pollOnce();
  setInterval(() => void pollOnce(), POLL_INTERVAL_MS);
}

/** Call after the saved URL changes. */
export async function feedUrlChanged(url: string | null): Promise<void> {
  lastError = null;
  if (url) {
    cacheIsFromOldUrl = true;
    startedAt = Date.now();
    await pollOnce();
  } else {
    // Feed switched off: nothing is live any more, and there's no reason to keep
    // client booking details on disk.
    cache = { fetchedAt: null, sessions: [] };
    fs.rmSync(CACHE_PATH, { force: true });
  }
}

export function getSessions(): IvvySession[] {
  return cache.sessions;
}

export function getHealth(configured: boolean): { lastSuccessAt: number | null; lastError: string | null; stale: boolean } {
  return {
    lastSuccessAt: cache.fetchedAt, lastError,
    stale: configured && Date.now() - (cache.fetchedAt ?? startedAt) > STALE_AFTER_MS,
  };
}

/** Test hook — puts sessions in place without a network. */
export function setSessionsForTest(sessions: IvvySession[]): void {
  cache = { fetchedAt: Date.now(), sessions };
}

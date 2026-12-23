import type { DisplayHours } from '../api/types';

/** "17:00" at the venue — the same clock the bookings use, wherever this browser is. */
export function venueTime(ms: number): string {
  return new Date(ms).toLocaleTimeString('en-GB', { timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit' });
}

/** Are screens black right now because of the time? Null (standalone mode) never is. */
export function outsideDisplayHours(hours: DisplayHours | null): boolean {
  if (!hours?.enabled) return false;
  const now = venueTime(Date.now());
  return hours.start < hours.end ? now < hours.start || now >= hours.end : now < hours.start && now >= hours.end;
}

/** "Today 09:00–17:00", "5 Jan 09:00–17:00", or with both dates when it runs over several days. */
export function venueWhen(startMs: number, endMs: number): string {
  const day = (ms: number) => new Date(ms).toLocaleDateString('en-GB', { timeZone: 'Europe/London', day: 'numeric', month: 'short' });
  const label = (ms: number) => (day(ms) === day(Date.now()) ? 'Today' : day(ms));
  return day(startMs) === day(endMs)
    ? `${label(startMs)} ${venueTime(startMs)}–${venueTime(endMs)}`
    : `${label(startMs)} ${venueTime(startMs)} – ${label(endMs)} ${venueTime(endMs)}`;
}

import { activeContentIds, activeContentIdsForDevice, type ActiveContent } from '../api/resolve';
import type { Device, Group, ScheduleEvent } from '../api/types';
import { formatRange } from './format';

/** One thing with a schedule of its own: a group, or a screen that isn't in a group. */
export interface ScheduleTarget {
  /** Unique across groups and screens. */
  key: string;
  kind: 'group' | 'device';
  id: string;
  name: string;
  /** Null when it isn't filed under a location that still exists. */
  locationId: string | null;
  screenCount: number;
  defaultPlaylist: string[];
  events: ScheduleEvent[];
  active: ActiveContent;
}

export function scheduleTargets(groups: Group[], devices: Device[], locationIds: Set<string>): ScheduleTarget[] {
  const place = (id: string | null) => (id && locationIds.has(id) ? id : null);
  return [
    ...groups.map((g): ScheduleTarget => ({
      key: `group-${g.id}`, kind: 'group', id: g.id, name: g.name, locationId: place(g.locationId),
      screenCount: devices.filter((d) => d.groupId === g.id).length,
      defaultPlaylist: g.defaultPlaylist, events: g.events, active: activeContentIds(g),
    })),
    ...devices.filter((d) => !d.groupId).map((d): ScheduleTarget => ({
      key: `device-${d.id}`, kind: 'device', id: d.id, name: d.name, locationId: place(d.locationId),
      screenCount: 1, defaultPlaylist: d.defaultPlaylist, events: d.events, active: activeContentIdsForDevice(d),
    })),
  ];
}

const pad2 = (n: number) => String(n).padStart(2, '0');

export function toISODate(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

export function todayISO(): string {
  return toISODate(new Date());
}

/** Is this event on, at some point, on that day? Same rule as the hub: a weekday-limited event only plays on those days. */
export function isOnDay(e: ScheduleEvent, date: string): boolean {
  if (date < e.start || date > e.end) return false;
  return !e.daysOfWeek?.length || e.daysOfWeek.includes(new Date(`${date}T00:00:00`).getDay());
}

/** The first day from `from` onwards that this event is on, or null if there isn't one. */
export function nextDay(e: ScheduleEvent, from: string): string | null {
  const day = new Date(`${from > e.start ? from : e.start}T00:00:00`);
  // Weekday patterns repeat weekly, so if it isn't on within 7 days it never is.
  for (let i = 0; i < 7; i++) {
    const iso = toISODate(day);
    if (iso > e.end) return null;
    if (isOnDay(e, iso)) return iso;
    day.setDate(day.getDate() + 1);
  }
  return null;
}

export type EventTiming =
  | { state: 'now' }
  /** On later today. */
  | { state: 'later' }
  | { state: 'upcoming'; date: string }
  | { state: 'ended' };

export function eventTiming(e: ScheduleEvent, now: Date = new Date()): EventTiming {
  const today = toISODate(now);
  const hhmm = `${pad2(now.getHours())}:${pad2(now.getMinutes())}`;
  let from = today;
  if (isOnDay(e, today)) {
    if (!e.startTime || !e.endTime) return { state: 'now' };
    if (hhmm < e.startTime) return { state: 'later' };
    if (hhmm <= e.endTime) return { state: 'now' };
    const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    from = toISODate(tomorrow);
  }
  const date = nextDay(e, from);
  return date ? { state: 'upcoming', date } : { state: 'ended' };
}

/**
 * The event that stops `e` from showing on that day, if any. When events clash the
 * hub plays the first in the list (earliest start date), so a later one whose whole
 * time window is inside it is never seen.
 */
export function hiddenBy(events: ScheduleEvent[], e: ScheduleEvent, date: string): ScheduleEvent | undefined {
  for (const other of events) {
    if (other.id === e.id) return undefined;
    if (!isOnDay(other, date)) continue;
    if (!other.startTime || !other.endTime) return other;
    if (e.startTime && e.endTime && other.startTime <= e.startTime && other.endTime >= e.endTime) return other;
  }
  return undefined;
}

export function shortDate(iso: string): string {
  return new Date(`${iso}T00:00:00`).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
}

export function timeLabel(e: ScheduleEvent): string {
  return e.startTime && e.endTime ? `${e.startTime}–${e.endTime}` : 'All day';
}

const WEEKDAYS: [number, string][] = [[1, 'Mon'], [2, 'Tue'], [3, 'Wed'], [4, 'Thu'], [5, 'Fri'], [6, 'Sat'], [0, 'Sun']];

/** "22 Dec–3 Jan · Mon, Tue · 09:00–17:00" */
export function whenLabel(e: ScheduleEvent): string {
  return [
    e.start === e.end ? shortDate(e.start) : formatRange(e.start, e.end),
    e.daysOfWeek?.length ? WEEKDAYS.filter(([d]) => e.daysOfWeek!.includes(d)).map(([, l]) => l).join(', ') : null,
    timeLabel(e),
  ].filter(Boolean).join(' · ');
}

/** The soonest event that is still to come (not one that is on now). */
export function nextEvent(events: ScheduleEvent[]): { event: ScheduleEvent; label: string } | null {
  let best: { event: ScheduleEvent; label: string; sort: string } | null = null;
  for (const event of events) {
    const t = eventTiming(event);
    if (t.state !== 'later' && t.state !== 'upcoming') continue;
    const date = t.state === 'later' ? todayISO() : t.date;
    const sort = `${date} ${event.startTime ?? '00:00'}`;
    if (best && best.sort <= sort) continue;
    const day = t.state === 'later' ? 'today' : shortDate(date);
    best = { event, sort, label: event.startTime ? `${day} at ${event.startTime}` : day };
  }
  return best;
}

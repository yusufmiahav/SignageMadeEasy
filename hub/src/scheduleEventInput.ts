import type { ScheduleEvent } from './types.js';

/** Checks a scheduled event sent by a client. Shared by the group and device routes, for both adding and editing. */
export function parseEventInput(body: unknown): { event: Omit<ScheduleEvent, 'id'> } | { error: string } {
  const { name, start, end, libIds, startTime, endTime, daysOfWeek } = (body ?? {}) as Record<string, unknown>;
  if (typeof name !== 'string' || typeof start !== 'string' || typeof end !== 'string' || !Array.isArray(libIds)) {
    return { error: 'name, start, end, libIds are required' };
  }
  if ((startTime !== undefined && typeof startTime !== 'string') || (endTime !== undefined && typeof endTime !== 'string')) {
    return { error: 'startTime/endTime must be strings when provided' };
  }
  if (daysOfWeek !== undefined && (!Array.isArray(daysOfWeek) || daysOfWeek.some((d) => typeof d !== 'number' || d < 0 || d > 6))) {
    return { error: 'daysOfWeek must be an array of numbers 0-6 when provided' };
  }
  return { event: { name, start, end, libIds, startTime, endTime, daysOfWeek } as Omit<ScheduleEvent, 'id'> };
}

export const isDate = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
export const isTime = (v: unknown): v is string => typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v);

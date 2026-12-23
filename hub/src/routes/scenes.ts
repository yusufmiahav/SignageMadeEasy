import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { isDate, isTime } from '../scheduleEventInput.js';
import * as store from '../store.js';
import type { Scene, SceneSchedule } from '../types.js';

export const scenesRouter = Router();

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function readSchedule(v: unknown): SceneSchedule | string {
  if (!isObject(v)) return 'each schedule must be an object';
  const { id, start, end, startTime, endTime, daysOfWeek } = v;
  if (!isDate(start) || !isDate(end) || end < start) return 'Pick a start date, and an end date that is not before it';
  const timed = startTime !== undefined || endTime !== undefined;
  if (timed && (!isTime(startTime) || !isTime(endTime) || endTime <= startTime)) return 'The end time must be after the start time';
  if (daysOfWeek !== undefined && !(Array.isArray(daysOfWeek) && daysOfWeek.every((d) => Number.isInteger(d) && d >= 0 && d <= 6))) return 'daysOfWeek must be numbers from 0 to 6';
  return {
    id: typeof id === 'string' && id ? id : randomUUID(), start, end,
    ...(isTime(startTime) && isTime(endTime) && { startTime, endTime }),
    ...(Array.isArray(daysOfWeek) && daysOfWeek.length > 0 && { daysOfWeek: daysOfWeek as number[] }),
  };
}

/** The valid scene fields present in a request body, or an error message. */
function readScene(body: Record<string, unknown>): Partial<Omit<Scene, 'id'>> | string {
  const { name, content, schedules } = body;
  const out: Partial<Omit<Scene, 'id'>> = {};
  if (name !== undefined) {
    if (typeof name !== 'string' || !name.trim()) return 'Give the scene a name';
    out.name = name.trim();
  }
  if (content !== undefined) {
    const valid = isObject(content) && Object.entries(content).every(([target, ids]) => /^(room|device):./.test(target) && Array.isArray(ids) && ids.every((id) => typeof id === 'string'));
    if (!valid) return 'content must list library ids by "room:<id>" or "device:<id>"';
    out.content = Object.fromEntries(Object.entries(content as Scene['content']).filter(([, ids]) => ids.length > 0));
  }
  if (schedules !== undefined) {
    if (!Array.isArray(schedules)) return 'schedules must be an array';
    out.schedules = [];
    for (const raw of schedules) {
      const schedule = readSchedule(raw);
      if (typeof schedule === 'string') return schedule;
      out.schedules.push(schedule);
    }
  }
  return out;
}

scenesRouter.get('/', (_req, res) => {
  res.json({ scenes: store.listScenes(), activeId: store.getActiveSceneId() });
});

scenesRouter.post('/', (req, res) => {
  const input = readScene(req.body ?? {});
  if (typeof input === 'string') return res.status(400).json({ error: input });
  if (!input.name) return res.status(400).json({ error: 'Give the scene a name' });
  res.status(201).json(store.addScene({ content: {}, schedules: [], ...input, name: input.name }));
});

// Which scene is on now, or null for none. Before /:id, which would otherwise match it.
scenesRouter.put('/active', (req, res) => {
  const { id } = req.body ?? {};
  if (id === null) store.stopScene();
  else if (typeof id !== 'string') return res.status(400).json({ error: 'id must be a scene id or null' });
  else if (!store.showScene(id)) return res.status(404).json({ error: 'That scene no longer exists' });
  res.status(204).end();
});

scenesRouter.patch('/:id', (req, res) => {
  const input = readScene(req.body ?? {});
  if (typeof input === 'string') return res.status(400).json({ error: input });
  const scene = store.updateScene(req.params.id, input);
  if (!scene) return res.status(404).json({ error: 'That scene no longer exists' });
  res.json(scene);
});

scenesRouter.delete('/:id', (req, res) => {
  store.removeScene(req.params.id);
  res.status(204).end();
});

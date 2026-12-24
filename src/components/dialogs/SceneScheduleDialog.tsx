import { useState } from 'react';
import { DialogShell } from './DialogShell';
import { todayISO } from '../../utils/schedule';
import type { SceneSchedule } from '../../api/types';

const WEEKDAYS = [[1, 'Mon'], [2, 'Tue'], [3, 'Wed'], [4, 'Thu'], [5, 'Fri'], [6, 'Sat'], [0, 'Sun']] as const;

/** When a scene comes on by itself. */
export function SceneScheduleDialog({ sceneName, editing, onSave, onClose }: { sceneName: string; editing?: SceneSchedule; onSave: (schedule: SceneSchedule) => Promise<boolean>; onClose: () => void }) {
  const [start, setStart] = useState(editing?.start ?? todayISO());
  const [end, setEnd] = useState(editing?.end ?? todayISO());
  const [allDay, setAllDay] = useState(!editing?.startTime);
  const [startTime, setStartTime] = useState(editing?.startTime ?? '09:00');
  const [endTime, setEndTime] = useState(editing?.endTime ?? '17:00');
  const [days, setDays] = useState<Set<number>>(new Set(editing?.daysOfWeek ?? WEEKDAYS.map(([d]) => d)));
  const [busy, setBusy] = useState(false);
  const problem = !start || !end ? 'Pick a start and end date.'
    : end < start ? 'The end date is before the start date.'
      : !allDay && (!startTime || !endTime || endTime <= startTime) ? 'The end time must be after the start time.'
        : days.size === 0 ? 'Pick at least one day.' : null;

  const save = async () => {
    setBusy(true);
    const ok = await onSave({
      id: editing?.id ?? '', start, end,
      ...(!allDay && { startTime, endTime }),
      ...(days.size < 7 && { daysOfWeek: [...days] }),
    });
    setBusy(false);
    if (ok) onClose();
  };

  return (
    <DialogShell title={`Schedule ${sceneName}`} onClose={onClose}>
      <p className="dialog-body" style={{ margin: 0 }}>Shows this scene at these times, then goes back to everyday content. Live bookings still show their event name.</p>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
        <div className="field">
          <label htmlFor="scene-start">From</label>
          <input className="input" id="scene-start" type="date" value={start} onChange={(e) => { setStart(e.target.value); if (e.target.value > end) setEnd(e.target.value); }} />
        </div>
        <div className="field">
          <label htmlFor="scene-end">Until</label>
          <input className="input" id="scene-end" type="date" value={end} onChange={(e) => setEnd(e.target.value)} />
        </div>
      </div>
      <div className="scene-schedule-days" role="group" aria-label="Days">
        {WEEKDAYS.map(([value, label]) => (
          <button
            key={value}
            type="button"
            aria-pressed={days.has(value)}
            className={`btn btn-sm ${days.has(value) ? 'btn-primary' : 'btn-secondary'}`}
            onClick={() => setDays((prev) => { const next = new Set(prev); if (!next.delete(value)) next.add(value); return next; })}
          >
            {label}
          </button>
        ))}
      </div>
      <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 14 }}>
        <input type="checkbox" checked={allDay} onChange={(e) => setAllDay(e.target.checked)} /> All day
      </label>
      {!allDay && (
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
          <div className="field">
            <label htmlFor="scene-start-time">Starts at</label>
            <input className="input" id="scene-start-time" type="time" value={startTime} onChange={(e) => setStartTime(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="scene-end-time">Ends at</label>
            <input className="input" id="scene-end-time" type="time" value={endTime} onChange={(e) => setEndTime(e.target.value)} />
          </div>
        </div>
      )}
      {problem && <div className="dialog-warning" role="alert">{problem}</div>}
      <div className="dialog-actions">
        <button type="button" className="btn btn-secondary" disabled={busy} onClick={onClose}>Cancel</button>
        <button type="button" className="btn btn-primary" disabled={busy || !!problem} onClick={() => void save()}>{busy ? 'Saving…' : 'Save schedule'}</button>
      </div>
    </DialogShell>
  );
}

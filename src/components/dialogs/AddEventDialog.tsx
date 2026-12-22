import { useState } from 'react';
import { DialogShell } from './DialogShell';
import { FolderTreeList } from '../FolderTreeList';
import type { AppState } from '../../hooks/useAppState';
import type { LibraryItem, ScheduleEvent } from '../../api/types';
import { TYPE_LABEL } from '../libraryItemMeta';


// 0=Sunday..6=Saturday, matching ScheduleEvent.daysOfWeek/JS Date.getDay() — shown
// Mon-first since that's the more natural reading order for a work-week pattern
// like "every weekday," but the stored values stay Sun=0-based.
const WEEKDAYS: { value: number; label: string }[] = [
  { value: 1, label: 'Mon' }, { value: 2, label: 'Tue' }, { value: 3, label: 'Wed' }, { value: 4, label: 'Thu' },
  { value: 5, label: 'Fri' }, { value: 6, label: 'Sat' }, { value: 0, label: 'Sun' },
];

function todayISO(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

interface AddEventDialogProps {
  app: AppState;
  /** An existing event to change, instead of adding a new one. */
  editing?: ScheduleEvent;
  /** The groups/screens this is for, named in the dialog. */
  scheduleNames: string[];
  onConfirm: (event: Omit<ScheduleEvent, 'id'>) => Promise<unknown>;
  onClose: () => void;
  /** Pre-fills start and end — set when opened by tapping a calendar day twice. */
  initialDate?: string;
}

export function AddEventDialog({ app, onConfirm, onClose, initialDate, editing, scheduleNames }: AddEventDialogProps) {
  const { library, folders } = app;
  const [name, setName] = useState(editing?.name ?? '');
  const [start, setStart] = useState(editing?.start ?? initialDate ?? todayISO());
  const [end, setEnd] = useState(editing?.end ?? initialDate ?? todayISO());
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [allDay, setAllDay] = useState(!editing?.startTime || !editing.endTime);
  const [startTime, setStartTime] = useState(editing?.startTime ?? '09:00');
  const [endTime, setEndTime] = useState(editing?.endTime ?? '17:00');
  // Items since deleted from the library can't be shown or unticked, so they're dropped.
  const [checked, setChecked] = useState<Set<string>>(() => new Set(editing?.libIds.filter((id) => library.some((i) => i.id === id))));
  const [confirmEmpty, setConfirmEmpty] = useState(false);
  const [recurring, setRecurring] = useState(!!editing?.daysOfWeek?.length);
  // Pre-checked to the most common recurring case ("every weekday") the moment
  // recurring is turned on, rather than starting empty and forcing a pick of all 7.
  const [days, setDays] = useState<Set<number>>(new Set(editing?.daysOfWeek?.length ? editing.daysOfWeek : [1, 2, 3, 4, 5]));

  const toggle = (id: string) => {
    setConfirmEmpty(false);
    setChecked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  const toggleDay = (value: number) => {
    setDays((prev) => {
      const next = new Set(prev);
      if (next.has(value)) next.delete(value); else next.add(value);
      return next;
    });
  };

  // Every check used to just `return` silently, so "Add event" looked broken when a
  // field was missing. Each now says what to fix.
  const confirm = async () => {
    if (!start || !end) return setError('Pick a start and end date.');
    if (end < start) return setError('The end date is before the start date.');
    if (!allDay && (!startTime || !endTime)) return setError('Pick both a start and end time.');
    if (!allDay && endTime <= startTime) return setError('The end time must be after the start time (windows can’t cross midnight).');
    if (recurring && days.size === 0) return setError('Pick at least one day of the week.');
    // An event with no items is valid (the screen shows nothing for that window),
    // but it's usually a mistake — check first.
    if (checked.size === 0 && !confirmEmpty) {
      setError('');
      return setConfirmEmpty(true);
    }
    setError('');
    setSaving(true);
    const fallbackName = new Date(`${start}T00:00:00`).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
    try {
      await onConfirm({
      name: name.trim() || `Scheduled ${fallbackName}`, start, end, libIds: Array.from(checked),
      startTime: allDay ? undefined : startTime,
      endTime: allDay ? undefined : endTime,
        daysOfWeek: recurring ? Array.from(days) : undefined,
      });
    } catch (err) {
      setError(`Couldn't save: ${err instanceof Error ? err.message : 'unknown error'}`);
      return;
    } finally {
      setSaving(false);
    }
    onClose();
  };

  return (
    <DialogShell title={editing ? 'Edit event' : initialDate ? `Schedule media · ${new Date(`${initialDate}T00:00:00`).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })}` : 'Schedule media'} onClose={onClose}>
      <p className="dialog-body text-muted" style={{ margin: 0, fontSize: 13 }}>
        For {scheduleNames.length > 3 ? `${scheduleNames.slice(0, 3).join(', ')} and ${scheduleNames.length - 3} more` : scheduleNames.join(', ')}
      </p>
      <div className="field">
        <label htmlFor="ev-name">Name <span className="text-muted">(optional)</span></label>
        <input className="input" id="ev-name" placeholder="e.g. Back to School Promo" value={name} onChange={(e) => setName(e.target.value)} />
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
        <div className="field">
          <label htmlFor="ev-start">Starts</label>
          <input className="input" id="ev-start" type="date" value={start} onChange={(e) => { setStart(e.target.value); if (e.target.value > end) setEnd(e.target.value); }} />
        </div>
        <div className="field">
          <label htmlFor="ev-end">Ends</label>
          <input className="input" id="ev-end" type="date" value={end} onChange={(e) => setEnd(e.target.value)} />
        </div>
      </div>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <span style={{ fontSize: 13 }}>Only on certain days of the week</span>
        <label className="toggle">
          <input type="checkbox" aria-label="Only on certain days of the week" checked={recurring} onChange={(e) => setRecurring(e.target.checked)} />
          <span className="toggle-track">
            <span className="toggle-dot" />
          </span>
        </label>
      </div>
      {recurring && (
        <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
          {WEEKDAYS.map((d) => (
            <button
              key={d.value}
              type="button"
              className={days.has(d.value) ? 'btn btn-primary' : 'btn btn-secondary'}
              style={{ fontSize: 12, padding: '4px 10px' }}
              onClick={() => toggleDay(d.value)}
            >
              {d.label}
            </button>
          ))}
        </div>
      )}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <span style={{ fontSize: 13 }}>Only during certain times</span>
        <label className="toggle">
          <input type="checkbox" aria-label="Only during certain times" checked={!allDay} onChange={(e) => setAllDay(!e.target.checked)} />
          <span className="toggle-track">
            <span className="toggle-dot" />
          </span>
        </label>
      </div>
      {!allDay && (
        <>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <div className="field">
              <label htmlFor="ev-start-time">Starts at</label>
              <input className="input" id="ev-start-time" type="time" value={startTime} onChange={(e) => setStartTime(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="ev-end-time">Ends at</label>
              <input className="input" id="ev-end-time" type="time" value={endTime} onChange={(e) => setEndTime(e.target.value)} />
            </div>
          </div>
          <div className="chip-group" role="group" aria-label="Quick times" style={{ alignSelf: 'flex-start', flexWrap: 'wrap', borderRadius: 'var(--radius-md)' }}>
            {([['Morning', '08:00', '12:00'], ['Lunch', '12:00', '14:00'], ['Afternoon', '12:00', '17:00'], ['Evening', '17:00', '22:00'], ['Opening hours', '09:00', '17:00']] as const).map(([label, from, to]) => (
              <button
                key={label}
                type="button"
                className={`chip${startTime === from && endTime === to ? ' is-active' : ''}`}
                onClick={() => { setStartTime(from); setEndTime(to); }}
              >
                {label}
              </button>
            ))}
          </div>
          <p className="dialog-body text-muted" style={{ fontSize: 12, margin: 0 }}>
            Only replaces the default playlist during this daily window within the date range above — outside it, the
            default playlist plays as usual. Doesn't support a window that crosses midnight (e.g. 10pm–2am).
          </p>
        </>
      )}
      <div className="field">
        <label>Replaces the default playlist with</label>
        <FolderTreeList
          folders={folders}
          items={library.filter((item) => item.type !== 'announcement')}
          renderItem={(item: LibraryItem) => (
            <label style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '6px 0', borderBottom: '1px solid var(--color-divider)', cursor: 'pointer' }}>
              <input type="checkbox" checked={checked.has(item.id)} onChange={() => toggle(item.id)} />
              <span style={{ flex: 1, fontSize: 13 }}>{item.name}</span>
              <span className="tag tag-neutral">{TYPE_LABEL[item.type] ?? item.type}</span>
            </label>
          )}
        />
      </div>
      {confirmEmpty && <div className="dialog-warning" role="alert">No media picked, so screens will show nothing during this event. Pick some above, or press again to save it like this.</div>}
      {error && <div className="dialog-warning" role="alert">{error}</div>}
      <div className="dialog-actions">
        <button type="button" className="btn btn-secondary" onClick={onClose}>Cancel</button>
        <button type="button" className="btn btn-primary" disabled={saving} onClick={() => void confirm()}>
          {confirmEmpty ? 'Save with nothing showing' : editing ? 'Save changes' : checked.size > 0 ? `Schedule ${checked.size} item${checked.size === 1 ? '' : 's'}` : 'Schedule'}
        </button>
      </div>
    </DialogShell>
  );
}

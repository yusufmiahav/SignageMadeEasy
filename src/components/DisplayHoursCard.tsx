import { useState } from 'react';
import { outsideDisplayHours } from '../utils/venueTime';
import type { DisplayHours } from '../api/types';

/** The hours screens are on for. Saved on the hub, so everyone sees the same ones. */
export function DisplayHoursCard({ hours, onSave }: { hours: DisplayHours; onSave: (hours: DisplayHours) => Promise<unknown> }) {
  const [start, setStart] = useState(hours.start);
  const [end, setEnd] = useState(hours.end);
  const [busy, setBusy] = useState(false);
  const changed = start !== hours.start || end !== hours.end;
  const valid = !!start && !!end && start !== end;

  const save = async (next: DisplayHours) => {
    setBusy(true);
    await onSave(next);
    setBusy(false);
  };

  return (
    <section className="display-hours" aria-label="Display hours">
      <div className="display-hours-text">
        <strong>Display hours</strong>
        <span>
          {hours.enabled
            ? `Screens are black outside ${hours.start}–${hours.end}, unless a booking is still running.${outsideDisplayHours(hours) ? ' They are black now.' : ''}`
            : 'Off: screens show content all day and night.'}
        </span>
      </div>
      <div className="display-hours-times">
        <input className="input" type="time" aria-label="Screens on from" value={start} disabled={busy} onChange={(e) => setStart(e.target.value)} />
        to
        <input className="input" type="time" aria-label="Screens on until" value={end} disabled={busy} onChange={(e) => setEnd(e.target.value)} />
        {changed && <button type="button" className="btn btn-primary btn-sm" disabled={busy || !valid} onClick={() => void save({ ...hours, start, end })}>Save</button>}
      </div>
      <label className="toggle">
        <input type="checkbox" aria-label="Use display hours" checked={hours.enabled} disabled={busy} onChange={(e) => void save({ ...hours, enabled: e.target.checked })} />
        <span className="toggle-track"><span className="toggle-dot" /></span>
      </label>
    </section>
  );
}

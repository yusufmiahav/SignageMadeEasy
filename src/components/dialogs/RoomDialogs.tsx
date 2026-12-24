import { useState } from 'react';
import { DialogShell } from './DialogShell';
import type { AppState } from '../../hooks/useAppState';
import { venueWhen } from '../../utils/venueTime';
import type { Booking, Room } from '../../api/types';

const MAX_MINUTES = 24 * 60;
const minutes = (text: string) => {
  const n = Number(text);
  return text.trim() !== '' && Number.isInteger(n) && n >= 0 && n <= MAX_MINUTES ? n : null;
};

function TimingFields({ lead, trail, onLead, onTrail }: { lead: string; trail: string; onLead: (v: string) => void; onTrail: (v: string) => void }) {
  return (
    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
      <div className="field">
        <label htmlFor="room-lead">Go live early by (minutes)</label>
        <input className="input" id="room-lead" type="number" min={0} max={MAX_MINUTES} value={lead} onChange={(e) => onLead(e.target.value)} />
      </div>
      <div className="field">
        <label htmlFor="room-trail">Stay live after by (minutes)</label>
        <input className="input" id="room-trail" type="number" min={0} max={MAX_MINUTES} value={trail} onChange={(e) => onTrail(e.target.value)} />
      </div>
    </div>
  );
}

/** Adds a room, or edits one: its name, timings, screens and which iVvy spaces count as it. */
export function RoomDialog({ app, room, onClose }: { app: AppState; room?: Room; onClose: () => void }) {
  const { roomsData: { rooms, spaces: allSpaces }, devices, addRoom, updateRoom, setDeviceRoom, showToast } = app;
  const [name, setName] = useState(room?.name ?? '');
  const [lead, setLead] = useState(String(room?.leadMinutes ?? 0));
  const [trail, setTrail] = useState(String(room?.trailMinutes ?? 0));
  const [doorLabel, setDoorLabel] = useState(room?.doorLabel ?? '');
  const [spaces, setSpaces] = useState(new Set(room?.spaces));
  const [screens, setScreens] = useState(new Set(devices.filter((d) => room && d.roomId === room.id).map((d) => d.id)));
  const [busy, setBusy] = useState(false);
  const usable = allSpaces.filter((s) => !s.ignored);
  const leadMinutes = minutes(lead);
  const trailMinutes = minutes(trail);
  const problem = !name.trim() ? 'Give the room a name.' : leadMinutes === null || trailMinutes === null ? 'Minutes must be a whole number, up to a day (1440).' : null;

  const toggle = (set: Set<string>, id: string) => {
    const next = new Set(set);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  };

  const save = async () => {
    if (problem || leadMinutes === null || trailMinutes === null) return;
    setBusy(true);
    const fields = { name: name.trim(), doorLabel: doorLabel.trim() || null, leadMinutes, trailMinutes, spaces: [...spaces] };
    let ok = room ? await updateRoom(room.id, fields) : await addRoom(fields);
    if (room) {
      for (const d of devices) {
        const wanted = screens.has(d.id);
        if (ok && wanted !== (d.roomId === room.id)) ok = await setDeviceRoom(d.id, wanted ? room.id : null);
      }
    }
    setBusy(false);
    if (!ok) return; // the reason is in the toast
    if (room) showToast(`${fields.name} saved`);
    onClose();
  };

  return (
    <DialogShell title={room ? `Edit ${room.name}` : 'Add a room'} onClose={onClose}>
      <div className="field">
        <label htmlFor="room-name">Room name</label>
        <input className="input" id="room-name" value={name} autoFocus={!room} onChange={(e) => setName(e.target.value)} />
      </div>
      <div className="field">
        <label htmlFor="room-door">Second line on the door</label>
        <input className="input" id="room-door" maxLength={200} placeholder={name.trim() || 'Room name'} value={doorLabel} onChange={(e) => setDoorLabel(e.target.value)} />
        <span className="text-muted" style={{ fontSize: 12 }}>Shown under the event's name, unless you type a use for that booking. Blank shows the room's name.</span>
      </div>
      <TimingFields lead={lead} trail={trail} onLead={setLead} onTrail={setTrail} />
      {room && (
        <fieldset className="tick-list">
          <legend>Screens in this room</legend>
          {devices.length === 0 && <p className="text-muted">No screens yet. Add one on Home first.</p>}
          {devices.map((d) => {
            const other = d.roomId && d.roomId !== room.id ? rooms.find((r) => r.id === d.roomId)?.name : undefined;
            return (
              <label key={d.id}>
                <input type="checkbox" checked={screens.has(d.id)} onChange={() => setScreens(toggle(screens, d.id))} />
                <span>{d.name}{other && <span className="text-muted"> (moves from {other})</span>}</span>
              </label>
            );
          })}
        </fieldset>
      )}
      <fieldset className="tick-list">
        <legend>Live when any of these is booked in iVvy</legend>
        {usable.map((s) => (
          <label key={s.id}>
            <input type="checkbox" checked={spaces.has(s.id)} onChange={() => setSpaces(toggle(spaces, s.id))} />
            <span>{s.name}</span>
          </label>
        ))}
      </fieldset>
      {!room && <p className="dialog-body text-muted" style={{ margin: 0, fontSize: 13 }}>Once it's added you can choose its screens.</p>}
      {problem && (name || room) && <div className="dialog-warning" role="alert">{problem}</div>}
      <div className="dialog-actions">
        <button type="button" className="btn btn-secondary" disabled={busy} onClick={onClose}>Cancel</button>
        <button type="button" className="btn btn-primary" disabled={busy || !!problem} onClick={() => void save()}>{busy ? 'Saving…' : room ? 'Save' : 'Add room'}</button>
      </div>
    </DialogShell>
  );
}

/** Sets how early and late several rooms are live. */
export function RoomTimingDialog({ app, rooms, onClose }: { app: AppState; rooms: Room[]; onClose: () => void }) {
  const [lead, setLead] = useState(String(rooms[0].leadMinutes));
  const [trail, setTrail] = useState(String(rooms[0].trailMinutes));
  const [busy, setBusy] = useState(false);
  const leadMinutes = minutes(lead);
  const trailMinutes = minutes(trail);
  const word = `${rooms.length} room${rooms.length === 1 ? '' : 's'}`;

  const save = async () => {
    if (leadMinutes === null || trailMinutes === null) return;
    setBusy(true);
    for (const r of rooms) {
      if (!(await app.updateRoom(r.id, { leadMinutes, trailMinutes }))) { setBusy(false); return; }
    }
    app.showToast(`Live times set on ${word}`);
    onClose();
  };

  return (
    <DialogShell title="Set live times" onClose={onClose}>
      <p className="dialog-body" style={{ margin: 0 }}>Replaces the current times on {rooms.map((r) => r.name).join(', ')}.</p>
      <TimingFields lead={lead} trail={trail} onLead={setLead} onTrail={setTrail} />
      <div className="dialog-actions">
        <button type="button" className="btn btn-secondary" disabled={busy} onClick={onClose}>Cancel</button>
        <button type="button" className="btn btn-primary" disabled={busy || leadMinutes === null || trailMinutes === null} onClick={() => void save()}>{busy ? 'Saving…' : `Set on ${word}`}</button>
      </div>
    </DialogShell>
  );
}

/** Corrects what one booking puts on the door. */
export function BookingTextDialog({ app, booking, onClose }: { app: AppState; booking: Booking; onClose: () => void }) {
  const [title, setTitle] = useState(booking.title ?? '');
  const [subtitle, setSubtitle] = useState(booking.subtitle ?? '');
  const [busy, setBusy] = useState(false);
  const rooms = app.roomsData.rooms.filter((r) => booking.roomNames.includes(r.name));
  const usual = rooms.length === 1 ? rooms[0].doorLabel || rooms[0].name : "Each room's own name";

  const save = async () => {
    setBusy(true);
    const ok = await app.setBookingText(booking.key, title.trim() || null, subtitle.trim() || null);
    setBusy(false);
    if (ok) onClose();
  };

  return (
    <DialogShell title="Wording on the door" onClose={onClose}>
      <p className="dialog-body" style={{ margin: 0 }}>{booking.roomNames.join(', ')} · {venueWhen(booking.startMs, booking.endMs)}</p>
      <div className="field">
        <label htmlFor="door-title">Event name</label>
        <input className="input" id="door-title" maxLength={200} placeholder={booking.event} value={title} autoFocus onChange={(e) => setTitle(e.target.value)} />
      </div>
      <div className="field">
        <label htmlFor="door-subtitle">Use of the room</label>
        <input className="input" id="door-subtitle" maxLength={200} placeholder={usual} value={subtitle} onChange={(e) => setSubtitle(e.target.value)} />
        {booking.sessionName && subtitle !== booking.sessionName && (
          <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 8, fontSize: 13 }}>
            <span className="text-muted">iVvy calls it “{booking.sessionName}”</span>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setSubtitle(booking.sessionName)}>Use this</button>
          </div>
        )}
      </div>
      <p className="dialog-body text-muted" style={{ margin: 0, fontSize: 13 }}>Leave a box blank to show the wording in grey. This only changes this booking, and doesn't change iVvy.</p>
      <div className="dialog-actions">
        <button type="button" className="btn btn-secondary" disabled={busy} onClick={onClose}>Cancel</button>
        <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void save()}>{busy ? 'Saving…' : 'Save'}</button>
      </div>
    </DialogShell>
  );
}

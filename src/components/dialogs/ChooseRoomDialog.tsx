import { useState } from 'react';
import { DialogShell } from './DialogShell';
import type { AppState } from '../../hooks/useAppState';
import type { Device } from '../../api/types';

/** Puts one or more screens in a room (or takes them out of theirs). */
export function ChooseRoomDialog({ app, devices, onClose }: { app: AppState; devices: Device[]; onClose: () => void }) {
  const { roomsData: { rooms }, setDeviceRoom, showToast } = app;
  const [roomId, setRoomId] = useState(devices.every((d) => d.roomId === devices[0].roomId) ? devices[0].roomId ?? '' : '');
  const [busy, setBusy] = useState(false);
  const what = devices.length === 1 ? devices[0].name : `${devices.length} screens`;

  const save = async () => {
    setBusy(true);
    // Each failure shows its own message; stop there rather than repeat it for every screen.
    for (const d of devices) {
      if (!(await setDeviceRoom(d.id, roomId || null))) { setBusy(false); return; }
    }
    showToast(roomId ? `${what} now in ${rooms.find((r) => r.id === roomId)?.name}` : `${what} taken out of ${devices.length === 1 ? 'its room' : 'their rooms'}`);
    onClose();
  };

  return (
    <DialogShell title={`Room for ${what}`} onClose={onClose}>
      <div className="field">
        <label htmlFor="choose-room">Room</label>
        <select id="choose-room" className="input" value={roomId} onChange={(e) => setRoomId(e.target.value)}>
          <option value="">No room</option>
          {rooms.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
        </select>
      </div>
      <p className="dialog-body text-muted" style={{ margin: 0, fontSize: 13 }}>
        While the room is booked, {devices.length === 1 ? 'this screen shows' : 'these screens show'} its live playlist. The rest of the time {devices.length === 1 ? 'it shows its' : 'they show their'} normal content.
      </p>
      <div className="dialog-actions">
        <button type="button" className="btn btn-secondary" disabled={busy} onClick={onClose}>Cancel</button>
        <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void save()}>{busy ? 'Saving…' : 'Save'}</button>
      </div>
    </DialogShell>
  );
}

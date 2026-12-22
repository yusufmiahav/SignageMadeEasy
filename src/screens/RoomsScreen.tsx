import { useState } from 'react';
import { FeedProblem } from '../components/RoomFeedSettings';
import { Icon } from '../components/icons/Icon';
import { forcedPlaylistLabel } from '../api/resolve';
import { venueTime } from '../utils/venueTime';
import type { AppState } from '../hooks/useAppState';
import type { IvvySpace, Room, RoomStatus } from '../api/types';

interface RoomsScreenProps {
  app: AppState;
  onEditLivePlaylist: (roomId: string) => void;
  onOpenSettings: () => void;
}

// Saves when you leave the box rather than on every keystroke.
function MinutesField({ label, value, onSave }: { label: string; value: number; onSave: (minutes: number) => void }) {
  const [draft, setDraft] = useState(String(value));
  const commit = () => {
    const minutes = Number(draft);
    if (draft.trim() === '' || !Number.isInteger(minutes) || minutes < 0 || minutes > 1440) setDraft(String(value));
    else if (minutes !== value) onSave(minutes);
  };
  return (
    <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
      {label}
      <input className="input" type="number" min={0} max={1440} style={{ width: 70, textAlign: 'right' }} value={draft} onChange={(e) => setDraft(e.target.value)} onBlur={commit} />
      min
    </label>
  );
}

function RoomEditor({ app, room, spaces }: { app: AppState; room: Room; spaces: IvvySpace[] }) {
  const { updateRoom, deleteRoom } = app;
  const [name, setName] = useState(room.name);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const saveName = () => {
    if (!name.trim()) setName(room.name);
    else if (name.trim() !== room.name) void updateRoom(room.id, { name: name.trim() });
  };
  const toggleSpace = (id: string) =>
    void updateRoom(room.id, { spaces: room.spaces.includes(id) ? room.spaces.filter((s) => s !== id) : [...room.spaces, id] });

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12, padding: '4px 0 14px' }}>
      <div className="field">
        <label htmlFor={`room-name-${room.id}`}>Room name</label>
        <input className="input" id={`room-name-${room.id}`} value={name} onChange={(e) => setName(e.target.value)} onBlur={saveName} />
      </div>
      <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap' }}>
        <MinutesField label="Go live early by" value={room.leadMinutes} onSave={(leadMinutes) => void updateRoom(room.id, { leadMinutes })} />
        <MinutesField label="Stay live after by" value={room.trailMinutes} onSave={(trailMinutes) => void updateRoom(room.id, { trailMinutes })} />
      </div>
      <fieldset style={{ border: 'none', margin: 0, padding: 0 }}>
        <legend style={{ fontSize: 13, fontWeight: 600, padding: 0, marginBottom: 6 }}>Live when any of these is booked in iVvy</legend>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(230px, 1fr))', gap: '4px 12px' }}>
          {spaces.map((space) => (
            <label key={space.id} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
              <input type="checkbox" checked={room.spaces.includes(space.id)} onChange={() => toggleSpace(space.id)} />
              {space.name}
            </label>
          ))}
        </div>
      </fieldset>
      <div style={{ display: 'flex', gap: 6 }}>
        {confirmingDelete ? (
          <>
            <button type="button" className="btn btn-warning" onClick={() => void deleteRoom(room.id)}>Delete {room.name}</button>
            <button type="button" className="btn btn-ghost" onClick={() => setConfirmingDelete(false)}>Keep it</button>
          </>
        ) : (
          <button type="button" className="btn btn-ghost" onClick={() => setConfirmingDelete(true)}>Delete room…</button>
        )}
      </div>
    </div>
  );
}

function LiveTag({ status }: { status: RoomStatus }) {
  if (!status.live || status.liveUntil === null) return <span className="tag tag-neutral">Not live</span>;
  return <span className="tag tag-accent">Live until {venueTime(status.liveUntil)}</span>;
}

export function RoomsScreen({ app, onEditLivePlaylist, onOpenSettings }: RoomsScreenProps) {
  const { roomsData: { rooms, spaces, feed }, devices, library, addRoom, setIvvySpaceIgnored } = app;
  const [openRoomId, setOpenRoomId] = useState<string | null>(null);
  const [newName, setNewName] = useState('');
  const [showIgnored, setShowIgnored] = useState(false);

  const libraryById = new Map(library.map((item) => [item.id, item]));
  const mapped = new Set(rooms.flatMap((room) => room.spaces));
  // Only spaces that have really turned up in the feed: one that's never been booked
  // can't be causing a problem yet.
  const unmapped = spaces.filter((space) => !space.ignored && !mapped.has(space.id) && space.lastSeenAt !== null);
  const usable = spaces.filter((space) => !space.ignored);
  const ignored = spaces.filter((space) => space.ignored);

  const add = async () => {
    if (await addRoom({ name: newName.trim() })) setNewName('');
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <h1 style={{ margin: 0 }}>Rooms</h1>
      <p className="text-muted" style={{ margin: 0, fontSize: 13 }}>
        While a room is booked in iVvy, its screens show its live playlist. The rest of the time they show their normal
        content. Give a screen a room under Settings → Groups & Screens.
      </p>

      {!feed.configured && (
        <div className="dialog-warning">
          <Icon name="alertTriangle" size={16} />
          <span style={{ flex: 1 }}>No booking feed is set up yet, so no room can go live.</span>
          <button type="button" className="btn btn-secondary" onClick={onOpenSettings}>Open Settings</button>
        </div>
      )}
      <FeedProblem feed={feed} />

      {unmapped.length > 0 && (
        <div className="card" style={{ gap: 6 }}>
          <div className="card-title">Spaces no room uses</div>
          <p className="card-body" style={{ margin: 0 }}>
            These have been booked in iVvy but don't make any room live. Tick them on the room they belong to, or ignore them.
          </p>
          {unmapped.map((space) => (
            <div key={space.id} style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span className="tag tag-warning">Not mapped</span>
              <span style={{ flex: '1 1 140px', fontSize: 13 }}>{space.name}</span>
              <button type="button" className="btn btn-secondary" onClick={() => void addRoom({ name: space.name, spaces: [space.id] })}>Make it a room</button>
              <button type="button" className="btn btn-ghost" onClick={() => void setIvvySpaceIgnored(space.id, true)}>Ignore</button>
            </div>
          ))}
        </div>
      )}

      <div className="card" style={{ gap: 0 }}>
        {rooms.length === 0 && <p className="text-muted" style={{ margin: 0, fontSize: 13 }}>No rooms yet.</p>}
        {rooms.map((room, i) => {
          const screenCount = devices.filter((d) => d.roomId === room.id).length;
          const open = openRoomId === room.id;
          return (
            <div key={room.id} style={{ borderTop: i === 0 ? undefined : '1px solid var(--color-divider)' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 0', flexWrap: 'wrap' }}>
                <div style={{ flex: '1 1 180px', minWidth: 0 }}>
                  <div style={{ fontSize: 14, fontWeight: 600 }}>{room.name}</div>
                  <div className="text-muted" style={{ fontSize: 12 }}>
                    {room.status.live
                      ? [room.status.event, room.status.sessionName].filter(Boolean).join(' · ')
                      : `${screenCount} screen${screenCount === 1 ? '' : 's'}`}
                  </div>
                </div>
                <LiveTag status={room.status} />
                <button type="button" className="btn btn-secondary" style={{ fontSize: 12, padding: '4px 10px', maxWidth: 240 }} onClick={() => onEditLivePlaylist(room.id)}>
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {room.livePlaylist.length > 0 ? `Live: ${forcedPlaylistLabel(room.livePlaylist, libraryById)}` : 'Choose live playlist'}
                  </span>
                </button>
                <button type="button" className="btn btn-ghost btn-icon" aria-label={`Edit ${room.name}`} aria-expanded={open} onClick={() => setOpenRoomId(open ? null : room.id)}>
                  <Icon name={open ? 'chevronUp' : 'pencil'} size={14} />
                </button>
              </div>
              {open && <RoomEditor app={app} room={room} spaces={usable} />}
            </div>
          );
        })}
      </div>

      <form style={{ display: 'flex', gap: 6 }} onSubmit={(e) => { e.preventDefault(); void add(); }}>
        <input className="input" aria-label="New room name" placeholder="New room name" style={{ flex: 1 }} value={newName} onChange={(e) => setNewName(e.target.value)} />
        <button type="submit" className="btn btn-primary" disabled={!newName.trim()}>Add room</button>
      </form>

      {ignored.length > 0 && (
        <div>
          <button type="button" className="btn btn-ghost" onClick={() => setShowIgnored(!showIgnored)}>
            {showIgnored ? 'Hide' : 'Show'} ignored spaces ({ignored.length})
          </button>
          {showIgnored && ignored.map((space) => (
            <div key={space.id} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '4px 0' }}>
              <span style={{ flex: 1, fontSize: 13 }}>{space.name}</span>
              <button type="button" className="btn btn-ghost" onClick={() => void setIvvySpaceIgnored(space.id, false)}>Stop ignoring</button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

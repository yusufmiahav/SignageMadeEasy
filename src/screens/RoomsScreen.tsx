import { useEffect, useState } from 'react';
import { FeedProblem } from '../components/RoomFeedSettings';
import { Icon } from '../components/icons/Icon';
import { Menu } from '../components/Menu';
import { TYPE_ICON, previewImageUrl } from '../components/libraryItemMeta';
import { BatchConfirmDialog, type BatchConfirmDialogProps } from '../components/dialogs/BatchConfirmDialog';
import { ForceContentDialog } from '../components/dialogs/ForceContentDialog';
import { BookingTextDialog, RoomDialog, RoomTimingDialog } from '../components/dialogs/RoomDialogs';
import { forcedPlaylistLabel } from '../api/resolve';
import { venueTime, venueWhen } from '../utils/venueTime';
import type { DeviceView } from '../components/DeviceRow';
import type { AppState } from '../hooks/useAppState';
import type { LibraryItem, Room, RoomStatus } from '../api/types';

interface RoomsScreenProps {
  app: AppState;
  onPreviewContent: (item: LibraryItem) => void;
  onOpenSettings: () => void;
}

type RoomWithStatus = Room & { status: RoomStatus };
type Filter = 'all' | 'live' | 'noPlaylist' | 'noScreens';
type OpenDialog = { type: 'add' } | { type: 'edit'; id: string } | { type: 'playlist'; rooms: Room[] } | { type: 'timing'; rooms: Room[] };

const VIEW_KEY = 'signagemadeeasy.roomsView';
const VIEWS: { value: DeviceView; label: string; icon: 'list' | 'grid' | 'sliders'; hint: string }[] = [
  { value: 'rows', label: 'Rows', icon: 'list', hint: 'Thumbnail and details' },
  { value: 'tiles', label: 'Tiles', icon: 'grid', hint: 'Big previews in a grid' },
  { value: 'compact', label: 'Compact', icon: 'sliders', hint: 'Dense list for many rooms' },
];

function initialView(): DeviceView {
  try {
    const saved = localStorage.getItem(VIEW_KEY);
    if (VIEWS.some((v) => v.value === saved)) return saved as DeviceView;
  } catch { /* storage unavailable */ }
  return 'rows';
}

export function RoomsScreen({ app, onPreviewContent, onOpenSettings }: RoomsScreenProps) {
  const { roomsData: { rooms, spaces, feed, bookings }, devices, library, addRoom, updateRoom, deleteRoom, setIvvySpaceIgnored } = app;
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [view, setView] = useState<DeviceView>(initialView);
  const [selectMode, setSelectMode] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [dialog, setDialog] = useState<OpenDialog | null>(null);
  const [pending, setPending] = useState<Omit<BatchConfirmDialogProps, 'onClose'> | null>(null);
  const [showIgnored, setShowIgnored] = useState(false);
  const [bookingKey, setBookingKey] = useState<string | null>(null);
  const booking = bookings.find((b) => b.key === bookingKey);

  useEffect(() => {
    try { localStorage.setItem(VIEW_KEY, view); } catch { /* storage unavailable */ }
  }, [view]);

  const libraryById = new Map(library.map((item) => [item.id, item]));
  const screensIn = (room: Room) => devices.filter((d) => d.roomId === room.id);
  const mapped = new Set(rooms.flatMap((room) => room.spaces));
  // Only spaces that have really turned up in the feed: one that's never been booked
  // can't be causing a problem yet.
  const unmapped = spaces.filter((space) => !space.ignored && !mapped.has(space.id) && space.lastSeenAt !== null);
  const ignored = spaces.filter((space) => space.ignored);

  const q = query.trim().toLowerCase();
  const searched = q
    ? rooms.filter((r) => [r.name, r.status.event, r.status.company, r.status.sessionName, ...screensIn(r).map((d) => d.name)].some((t) => t?.toLowerCase().includes(q)))
    : rooms;
  const inFilter = (r: RoomWithStatus, f: Filter) =>
    f === 'all' || (f === 'live' ? r.status.live : f === 'noPlaylist' ? r.livePlaylist.length === 0 : screensIn(r).length === 0);
  const visible = searched.filter((r) => inFilter(r, filter));
  // Like Home: only what's on screen can be acted on.
  const picked = visible.filter((r) => selected.has(r.id));
  const currentView = VIEWS.find((v) => v.value === view)!;
  const exitSelect = () => { setSelectMode(false); setSelected(new Set()); };
  const toggle = (id: string) => setSelected((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const editing = dialog?.type === 'edit' ? rooms.find((r) => r.id === dialog.id) : undefined;

  const askDelete = (list: Room[]) => setPending({
    title: list.length === 1 ? `Delete ${list[0].name}?` : `Delete ${list.length} rooms?`,
    confirmLabel: list.length === 1 ? 'Delete room' : `Delete ${list.length} rooms`,
    danger: true, noun: 'room',
    rows: list.map((r) => ({ id: r.id, label: r.name, detail: `${screensIn(r).length} screen${screensIn(r).length === 1 ? '' : 's'}` })),
    message: 'Their screens stay, but stop reacting to bookings and keep showing their normal content.',
    onConfirm: async () => {
      for (const r of list) if (!(await deleteRoom(r.id))) return;
      exitSelect();
    },
  });

  const renderRoom = (room: RoomWithStatus) => {
    const first = room.livePlaylist.map((id) => libraryById.get(id)).find((i) => !!i);
    const thumb = first && previewImageUrl(first);
    const screens = screensIn(room).length;
    const { status } = room;
    const booking = status.door ? [status.door.title, status.door.subtitle].filter(Boolean).join(' · ') : '';
    return (
      <div key={room.id} className={`device-row library-row view-${view}${selected.has(room.id) ? ' is-selected' : ''}`} data-room-id={room.id}>
        {selectMode && <input type="checkbox" className="device-row-check" aria-label={`Select ${room.name}`} checked={selected.has(room.id)} onChange={() => toggle(room.id)} />}
        {view !== 'compact' && (
          <button
            type="button"
            className="device-row-thumb"
            style={thumb ? { backgroundImage: `url(${thumb})` } : undefined}
            aria-label={first ? `Preview ${first.name}` : `Choose live playlist for ${room.name}`}
            onClick={() => (first ? onPreviewContent(first) : setDialog({ type: 'playlist', rooms: [room] }))}
          >
            {!thumb && (first ? <Icon name={TYPE_ICON[first.type]} size={view === 'tiles' ? 28 : 18} /> : <Icon name="plus" size={18} />)}
          </button>
        )}
        <div className="device-row-main">
          <div className="device-row-title">
            <button type="button" className="folder-open device-row-name" onClick={() => setDialog({ type: 'edit', id: room.id })}>{room.name}</button>
            {status.live && status.liveUntil !== null && <span className="tag tag-accent">Live until {venueTime(status.liveUntil)}</span>}
          </div>
          <div className="device-row-meta">
            {screens === 0 ? <span className="lib-unused">No screens</span> : <span>{screens} screen{screens === 1 ? '' : 's'}</span>}
            {room.livePlaylist.length === 0
              ? <span>Shows the event name when booked</span>
              : <span className="truncate">{forcedPlaylistLabel(room.livePlaylist, libraryById)}</span>}
            {status.live && booking && <span className="truncate" title={booking}>{booking}</span>}
          </div>
        </div>
        <div className="device-row-controls">
          <button type="button" className="btn btn-secondary btn-sm device-row-identify" aria-label={`Live playlist for ${room.name}`} onClick={() => setDialog({ type: 'playlist', rooms: [room] })}>
            <Icon name="image" size={15} /> <span className="device-row-identify-label">Live playlist</span>
          </button>
          <Menu
            label={`More actions for ${room.name}`}
            compact
            entries={[
              { label: 'Live playlist…', icon: 'image', onSelect: () => setDialog({ type: 'playlist', rooms: [room] }) },
              { label: 'Edit room and screens…', icon: 'pencil', onSelect: () => setDialog({ type: 'edit', id: room.id }) },
              'divider',
              { label: 'Delete room…', icon: 'trash', danger: true, onSelect: () => askDelete([room]) },
            ]}
          />
        </div>
      </div>
    );
  };

  return (
    <div className="home schedule">
      <div className="page-head">
        <h1>Rooms</h1>
        <div className="page-head-actions">
          <button type="button" className="btn btn-primary" onClick={() => setDialog({ type: 'add' })}><Icon name="plus" size={16} /> Add room</button>
        </div>
      </div>

      {!feed.configured && (
        <div className="dialog-warning">
          <Icon name="alertTriangle" size={16} />
          <span style={{ flex: 1 }}>No booking feed is set up yet, so no room can go live.</span>
          <button type="button" className="btn btn-secondary btn-sm" onClick={onOpenSettings}>Open Settings</button>
        </div>
      )}
      <FeedProblem feed={feed} />

      {unmapped.length > 0 && (
        <section className="group-section">
          <div className="group-head"><div className="group-head-title"><h2>Booked in iVvy, but not in any room</h2></div></div>
          <div className="device-list">
            {unmapped.map((space) => (
              <div key={space.id} className="device-row schedule-item-row">
                <Icon name="alertTriangle" size={16} />
                <span className="device-row-name">{space.name}</span>
                <div className="device-row-controls" style={{ gap: 6 }}>
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => void addRoom({ name: space.name, spaces: [space.id] })}>Make it a room</button>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => void setIvvySpaceIgnored(space.id, true)}>Ignore</button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {bookings.length > 0 && (
        <section className="group-section">
          <div className="group-head"><div className="group-head-title"><h2>On the doors</h2><span className="group-head-count">Bookings from iVvy, now and next</span></div></div>
          <div className="device-list">
            {bookings.map((b) => (
              <div key={b.key} className="device-row schedule-item-row" data-booking={b.key}>
                <span className="booking-when">{venueWhen(b.startMs, b.endMs)}</span>
                <div className="device-row-main">
                  <div className="device-row-title">
                    <button type="button" className="folder-open device-row-name" onClick={() => setBookingKey(b.key)}>{b.title ?? (b.event || 'No event name')}</button>
                    {(b.title || b.subtitle !== null) && <span className="tag tag-neutral">Edited</span>}
                  </div>
                  <div className="device-row-meta">
                    <span className="truncate">{(b.subtitle ?? b.sessionName) || 'Room name'}</span>
                    <span className="truncate">{b.roomNames.join(', ')}</span>
                  </div>
                </div>
                <button type="button" className="btn btn-secondary btn-sm" aria-label={`Edit wording for ${b.event}`} onClick={() => setBookingKey(b.key)}><Icon name="pencil" size={14} /> Edit</button>
              </div>
            ))}
          </div>
        </section>
      )}

      {rooms.length === 0 ? (
        <div className="empty-state">
          <Icon name="grid" size={30} />
          <p className="text-muted" style={{ margin: 0 }}>No rooms yet. A room's screens show the event's name while it's booked in iVvy.</p>
        </div>
      ) : (
        <>
          <div className="home-search">
            <Icon name="search" size={16} />
            <input type="search" className="input" placeholder="Search rooms, bookings or screens" aria-label="Search rooms" value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') setQuery(''); }} />
            {query && <button type="button" className="btn btn-ghost btn-icon" aria-label="Clear search" onClick={() => setQuery('')}><Icon name="x" size={15} /></button>}
            {q && <span className="home-search-count" aria-live="polite">{visible.length} found</span>}
          </div>
          <div className="filter-bar">
            <div className="chip-group" role="radiogroup" aria-label="Show rooms">
              {([['all', 'All'], ['live', 'Live now'], ['noPlaylist', 'Event name only'], ['noScreens', 'No screens']] as const).map(([value, label]) => (
                <button key={value} type="button" role="radio" aria-checked={filter === value} className={`chip${filter === value ? ' is-active' : ''}`} onClick={() => setFilter(value)}>
                  {label} <span className="chip-count">{searched.filter((r) => inFilter(r, value)).length}</span>
                </button>
              ))}
            </div>
            <div className="filter-bar-end">
              <Menu
                label={`View: ${currentView.label}`}
                icon={currentView.icon}
                compact
                buttonClassName="chip chip-view"
                entries={[{ heading: 'Show rooms as' }, ...VIEWS.map((v) => ({ label: v.label, icon: v.icon, hint: v.hint, checked: view === v.value, onSelect: () => setView(v.value) }))]}
              />
              <button type="button" className={`chip${selectMode ? ' is-active' : ''}`} aria-pressed={selectMode} onClick={() => (selectMode ? exitSelect() : setSelectMode(true))}>
                <Icon name={selectMode ? 'x' : 'check'} size={14} /> {selectMode ? 'Done' : 'Select'}
              </button>
            </div>
          </div>
          {visible.length > 0
            ? <div className={`device-list view-${view}`}>{visible.map(renderRoom)}</div>
            : (
              <div className="empty-state">
                <p className="text-muted" style={{ margin: 0 }}>{filter === 'live' && !q ? 'No rooms are live right now.' : 'No rooms match.'}</p>
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => { setQuery(''); setFilter('all'); }}>Show all rooms</button>
              </div>
            )}
        </>
      )}

      {ignored.length > 0 && (
        <section className="group-section">
          <button type="button" className="btn btn-ghost btn-sm schedule-ended-toggle" aria-expanded={showIgnored} onClick={() => setShowIgnored((v) => !v)}>
            <Icon name={showIgnored ? 'chevronUp' : 'chevronDown'} size={14} /> {showIgnored ? 'Hide' : 'Show'} ignored iVvy spaces ({ignored.length})
          </button>
          {showIgnored && ignored.map((space) => (
            <div key={space.id} className="device-row schedule-item-row">
              <span />
              <span className="device-row-name">{space.name}</span>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => void setIvvySpaceIgnored(space.id, false)}>Stop ignoring</button>
            </div>
          ))}
        </section>
      )}

      {selectMode && (
        <div className="batch-bar" role="region" aria-label="Batch actions">
          <span className="batch-count"><strong>{picked.length}</strong> selected</span>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setSelected(new Set(visible.map((r) => r.id)))}>Select all{q || filter !== 'all' ? ' shown' : ''}</button>
          <button type="button" className="btn btn-ghost btn-sm" disabled={picked.length === 0} onClick={() => setSelected(new Set())}>None</button>
          {picked.length > 0 ? (
            <Menu
              label="Actions"
              icon="zap"
              buttonClassName="btn btn-primary btn-sm"
              entries={[
                { label: 'Live playlist…', icon: 'image', onSelect: () => setDialog({ type: 'playlist', rooms: picked }) },
                { label: 'Live times…', icon: 'clock', onSelect: () => setDialog({ type: 'timing', rooms: picked }) },
                'divider',
                { label: `Delete ${picked.length} room${picked.length === 1 ? '' : 's'}…`, icon: 'trash', danger: true, onSelect: () => askDelete(picked) },
              ]}
            />
          ) : <button type="button" className="btn btn-primary btn-sm" disabled>Actions</button>}
        </div>
      )}

      {booking && <BookingTextDialog key={booking.key} app={app} booking={booking} onClose={() => setBookingKey(null)} />}
      {dialog?.type === 'add' && <RoomDialog app={app} onClose={() => setDialog(null)} />}
      {editing && <RoomDialog key={editing.id} app={app} room={editing} onClose={() => setDialog(null)} />}
      {dialog?.type === 'timing' && <RoomTimingDialog app={app} rooms={dialog.rooms} onClose={() => setDialog(null)} />}
      {dialog?.type === 'playlist' && (
        <ForceContentDialog
          app={app}
          copy={{
            title: dialog.rooms.length === 1 ? `Live playlist for ${dialog.rooms[0].name}` : `Live playlist for ${dialog.rooms.length} rooms`,
            intro: dialog.rooms.length === 1
              ? "While this room is booked its screens show the event's name. Choose something here to show it instead."
              : `While booked, these rooms' screens show the event's name. Choose something here to show it instead: ${dialog.rooms.map((r) => r.name).join(', ')}.`,
            clear: 'Clear (show the event name)',
            heading: 'Live playlist',
            empty: "Nothing chosen, so the event's name shows. Pick from your library below to show something else.",
          }}
          scopeLabel=""
          isGlobal={false}
          currentIds={dialog.rooms.length === 1 ? dialog.rooms[0].livePlaylist : []}
          onConfirm={async (livePlaylist) => {
            for (const r of dialog.rooms) if (!(await updateRoom(r.id, { livePlaylist }))) return;
          }}
          onClose={() => setDialog(null)}
        />
      )}
      {pending && <BatchConfirmDialog {...pending} onClose={() => setPending(null)} />}
    </div>
  );
}

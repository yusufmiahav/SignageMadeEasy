import { useRef, useState } from 'react';
import { Icon } from './icons/Icon';
import { Menu, type MenuEntry } from './Menu';
import { previewImageUrl } from './libraryItemMeta';
import { venueTime } from '../utils/venueTime';
import type { Device, DoorText, LibraryItem, Location } from '../api/types';

export type DeviceView = 'rows' | 'tiles' | 'compact';

// Bits 0-3 of vcgencmd's get_throttled bitmask are current-state flags — only those
// are worth a warning (something that happened once at boot and stopped isn't).
function isCurrentlyThrottled(throttled: string | null | undefined): boolean {
  if (!throttled) return false;
  return (Number.parseInt(throttled, 16) & 0xf) !== 0;
}

function formatUptime(sec: number): string {
  const days = Math.floor(sec / 86400);
  const hours = Math.floor((sec % 86400) / 3600);
  const mins = Math.floor((sec % 3600) / 60);
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${mins}m`;
}

export interface DeviceRowProps {
  device: Device;
  nowPlaying: string;
  nowPlayingItem: LibraryItem | undefined;
  locations: Location[];
  /** Rows (default), Tiles (big thumbnails in a grid) or Compact (one dense line, no thumbnail). */
  view: DeviceView;
  /** Multi-select (batch actions) — the checkbox only renders while select mode is on. */
  selectMode: boolean;
  selected: boolean;
  onToggleSelect: (id: string) => void;
  canMoveUp: boolean;
  canMoveDown: boolean;
  onMoveUp: () => void;
  onMoveDown: () => void;
  onRename: (id: string, name: string) => void;
  onFlash: (device: Device) => void;
  onRestart: (device: Device) => void;
  /** Browser-only screens: the address to open on the screen. */
  onShowLink: (device: Device) => void;
  /** Omitted when there are no rooms. */
  onChooseRoom?: (device: Device) => void;
  /** Opens the full move dialog (group + location). */
  onMove: (device: Device) => void;
  onPairSecondOutput: (device: Device) => void;
  hasSecondOutput: boolean;
  onRemove: (id: string) => void;
  onSetVideoQuality: (id: string, videoQuality: 'auto' | 'full') => void;
  onPreview: (item: LibraryItem) => void;
  /** Same, for a booked room showing its event's name instead of media. */
  onPreviewDoor: (door: DoorText) => void;
  advancedInfo: boolean;
  onForceContent: (deviceId: string) => void;
  onForceAnnouncement: (deviceId: string) => void;
  onOpenBlackout: (deviceId: string) => void;
  onStopForcedContent: (deviceId: string) => void;
  onStopBlackout: (deviceId: string) => void;
  onClearUsbOverride: (device: Device) => void;
}

/**
 * One screen as a compact row: what it is and what it's showing on the left, the
 * everyday controls (reorder, change group) on the right, and everything else in a
 * single "⋯" menu. Replaces the old tall card whose eight labelled buttons made a
 * hub with many screens feel cluttered.
 */
export function DeviceRow(props: DeviceRowProps) {
  const {
    device, nowPlaying, nowPlayingItem, locations, view, selectMode, selected, onToggleSelect,
    canMoveUp, canMoveDown, onMoveUp, onMoveDown, onRename, onFlash, onRestart, onShowLink, onChooseRoom, onMove,
    onPairSecondOutput, hasSecondOutput, onRemove, onSetVideoQuality,
    onPreview, onPreviewDoor, advancedInfo, onForceContent, onForceAnnouncement,
    onOpenBlackout, onStopForcedContent, onStopBlackout, onClearUsbOverride,
  } = props;
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(device.name);
  // Set when Escape cancels, so the blur that follows the input unmounting doesn't save.
  const skipSave = useRef(false);
  const thumb = nowPlayingItem && previewImageUrl(nowPlayingItem);
  const isOnline = device.status === 'online';
  // An Android signboard or TV just showing a web page: nothing on it to blink or restart.
  const isBrowser = device.kind === 'browser';
  const isOverridden = device.forcedPlaylist.length > 0;
  const { showing } = device;
  const canPreview = !!nowPlayingItem || !!showing?.door;
  const preview = () => { if (showing?.door) onPreviewDoor(showing.door); else if (nowPlayingItem) onPreview(nowPlayingItem); };

  const save = () => {
    if (skipSave.current) { skipSave.current = false; return; }
    skipSave.current = true; // Enter then blur-on-unmount must not save twice
    const trimmed = name.trim();
    if (trimmed && trimmed !== device.name) onRename(device.id, trimmed);
    setEditing(false);
  };

  const locationName = (id: string | null) => locations.find((l) => l.id === id)?.name;
  const entries: MenuEntry[] = [
    isBrowser
      ? { label: 'Show link…', icon: 'copy', hint: 'The address to open on this screen', onSelect: () => onShowLink(device) }
      : canPreview ? { label: 'Preview what\'s showing', icon: 'eye', onSelect: preview } : null,
    { label: 'Rename', icon: 'pencil', onSelect: () => { setName(device.name); skipSave.current = false; setEditing(true); } },
    { label: 'Change group or location…', icon: 'mapPin', onSelect: () => onMove(device) },
    onChooseRoom ? { label: device.roomStatus ? `Room: ${device.roomStatus.roomName}…` : 'Choose room…', icon: 'grid', hint: 'Shows the event\'s name while the room is booked', onSelect: () => onChooseRoom(device) } : null,
    'divider',
    { heading: 'Override this screen' },
    isOverridden
      ? { label: 'Change overriding content…', icon: 'monitor', onSelect: () => onForceContent(device.id) }
      : { label: 'Show content…', icon: 'monitor', onSelect: () => onForceContent(device.id) },
    isOverridden ? { label: 'Stop override', icon: 'x', onSelect: () => onStopForcedContent(device.id) } : null,
    !device.groupId ? { label: 'Show announcement…', icon: 'messageCircle', onSelect: () => onForceAnnouncement(device.id) } : null,
    device.blackout
      ? { label: 'End blackout', icon: 'moon', onSelect: () => onStopBlackout(device.id) }
      : { label: 'Blackout…', icon: 'moon', danger: true, onSelect: () => onOpenBlackout(device.id) },
    device.usbOverrideActive ? { label: 'Clear USB override', icon: 'x', onSelect: () => onClearUsbOverride(device) } : null,
    'divider',
    { heading: 'Video quality' },
    { label: 'Optimised (recommended)', checked: device.videoQuality === 'auto', onSelect: () => onSetVideoQuality(device.id, 'auto') },
    { label: 'Full resolution', checked: device.videoQuality === 'full', onSelect: () => onSetVideoQuality(device.id, 'full') },
    'divider',
    device.dualOutputCapable && device.outputIndex === 1 && !hasSecondOutput
      ? { label: 'Pair second output…', icon: 'copy', onSelect: () => onPairSecondOutput(device) }
      : null,
    isBrowser ? null : { label: 'Restart…', icon: 'restart', onSelect: () => onRestart(device), hint: isOnline ? undefined : 'Not heard from recently — may not respond' },
    { label: 'Remove screen…', icon: 'trash', danger: true, onSelect: () => onRemove(device.id) },
  ];

  return (
    <div className={`device-row view-${view}${selected ? ' is-selected' : ''}`} id={`device-${device.id}`}>
      {selectMode && (
        <input
          type="checkbox"
          className="device-row-check"
          aria-label={`Select ${device.name}`}
          checked={selected}
          onChange={() => onToggleSelect(device.id)}
        />
      )}
      {view !== 'compact' && <button
        type="button"
        className="device-row-thumb"
        style={thumb ? { backgroundImage: `url(${thumb})` } : undefined}
        aria-label={canPreview ? `Preview ${showing?.door?.title ?? nowPlayingItem?.name}` : 'Nothing to preview'}
        disabled={!canPreview}
        onClick={preview}
      >
        {device.blackout && <span className="device-row-thumb-label">Blackout</span>}
        {showing?.door && <span className="door-thumb">{showing.door.title}</span>}
        {!thumb && !device.blackout && !showing?.door && <Icon name="monitor" size={view === 'tiles' ? 28 : 16} />}
        {view === 'tiles' && (
          <span className={`device-row-thumb-status ${isOnline ? 'is-online' : 'is-offline'}`}>{isOnline ? 'Online' : 'Offline'}</span>
        )}
      </button>}

      <div className="device-row-main">
        <div className="device-row-title">
          <span className={`status-dot ${device.status}`} title={isOnline ? 'Online' : 'Offline'} />
          {editing ? (
            <input
              className="input device-row-rename"
              aria-label="Screen name"
              value={name}
              autoFocus
              onChange={(e) => setName(e.target.value)}
              onBlur={save}
              onKeyDown={(e) => { if (e.key === 'Enter') save(); if (e.key === 'Escape') { skipSave.current = true; setEditing(false); } }}
            />
          ) : (
            <button type="button" className="folder-open device-row-name" title="Show content on this screen" onClick={() => onForceContent(device.id)}>{device.name}</button>
          )}
          {device.blackout && <span className="tag tag-warning">Blackout</span>}
          {isOverridden && <span className="tag tag-accent">Override</span>}
          {showing?.kind === 'scene' && !device.groupId && <span className="tag tag-accent">Scene: {showing.label}</span>}
          {device.usbOverrideActive && <span className="tag tag-accent">USB</span>}
          {device.roomStatus?.live && device.roomStatus.liveUntil !== null && (
            <span className="tag tag-accent" title={device.roomStatus.event ?? undefined}>Live until {venueTime(device.roomStatus.liveUntil)}</span>
          )}
          {device.updateStatus === 'updating' && <span className="tag tag-accent">Updating…</span>}
          {device.updateStatus === 'failed' && <span className="tag tag-warning">Update failed?</span>}
        </div>
        <div className="device-row-meta">
          <span className={isOnline ? 'is-online' : 'is-offline'}>{isOnline ? 'Online' : 'Offline'}</span>
          {!device.ip ? <span>Link not opened yet</span> : advancedInfo && <span>{device.ip}{device.outputIndex === 2 ? ' · out 2' : ''}</span>}
          <span className="truncate" title={nowPlaying}>▶ {nowPlaying}</span>
          {device.roomStatus && device.roomStatus.roomName !== device.name && <span>{device.roomStatus.roomName}</span>}
          {!device.groupId && locationName(device.locationId) && <span>{locationName(device.locationId)}</span>}
          {advancedInfo && device.tempC != null && (
            <span className={isCurrentlyThrottled(device.throttled) ? 'is-offline' : undefined}>
              {device.tempC.toFixed(0)}°C{isCurrentlyThrottled(device.throttled) ? ' throttling' : ''}
            </span>
          )}
          {advancedInfo && device.uptimeSec != null && <span>up {formatUptime(device.uptimeSec)}</span>}
          {advancedInfo && device.diskFreeMb != null && <span>{(device.diskFreeMb / 1024).toFixed(1)} GB free</span>}
        </div>
      </div>

      <div className="device-row-controls">
        {isBrowser ? (
          <button type="button" className="btn btn-secondary btn-sm device-row-identify" aria-label={`Preview ${device.name}`} title={canPreview ? 'See what this screen is showing' : 'This screen is showing nothing'} disabled={!canPreview} onClick={preview}>
            <Icon name="eye" size={15} /> <span className="device-row-identify-label">Preview</span>
          </button>
        ) : <button
          type="button"
          className="btn btn-secondary btn-sm device-row-identify"
          aria-label={`Identify ${device.name}`}
          title={isOnline ? 'Blink this screen so you can find it' : 'Not heard from recently — may not respond'}
          onClick={() => onFlash(device)}
        >
          <Icon name="lightbulb" size={15} /> <span className="device-row-identify-label">Identify</span>
        </button>}
        <div className="reorder-arrows reorder-arrows-row">
          <button type="button" className="btn btn-ghost" aria-label={`Move ${device.name} up`} title="Move up" disabled={!canMoveUp} onClick={onMoveUp}>
            <Icon name="chevronUp" size={15} />
          </button>
          <button type="button" className="btn btn-ghost" aria-label={`Move ${device.name} down`} title="Move down" disabled={!canMoveDown} onClick={onMoveDown}>
            <Icon name="chevronDown" size={15} />
          </button>
        </div>
        <Menu label={`More actions for ${device.name}`} compact entries={entries} />
      </div>
    </div>
  );
}

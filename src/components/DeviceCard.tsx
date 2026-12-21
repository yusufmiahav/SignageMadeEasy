import { useState } from 'react';
import { Icon } from './icons/Icon';
import { previewImageUrl } from './libraryItemMeta';
import type { Device, LibraryItem } from '../api/types';

// Bits 0-3 of vcgencmd's get_throttled bitmask are current-state (under-voltage,
// arm-freq-capped, throttled, soft-temp-limit); bits 16-19 are "has happened since
// boot" versions of the same. Only the current-state bits are actionable right now —
// something that happened once at boot and hasn't recurred isn't worth a persistent
// warning badge.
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

interface DeviceCardProps {
  device: Device;
  nowPlaying: string;
  nowPlayingItem: LibraryItem | undefined;
  announcement: LibraryItem | undefined;
  onRename: (id: string, name: string) => void;
  /** Blinks this screen's physical display white/black twice — helps identify which real screen a card here corresponds to. Same action as Settings' own "Identify" button. */
  onFlash: (device: Device) => void;
  onRestart: (device: Device) => void;
  onMove: (device: Device) => void;
  /** Opens PairSecondOutputDialog — only rendered for an outputIndex-1 device that reports dualOutputCapable and has no outputIndex-2 sibling yet at the same IP (see HomeScreen's hasSecondOutput). Never shown on a Pi 3B+ or any screen that hasn't reported this via heartbeat. */
  onPairSecondOutput: (device: Device) => void;
  hasSecondOutput: boolean;
  onRemove: (id: string) => void;
  onPickAnnouncement: (device: Device) => void;
  onToggleAnnouncement: (id: string) => void;
  onSetVideoQuality: (id: string, videoQuality: 'auto' | 'full') => void;
  onPreview: (item: LibraryItem) => void;
  /** Off by default (see Settings → Device cards) — shows just IP + online/offline until turned on. */
  advancedInfo: boolean;
  hideAnnouncementRow: boolean;
  /**
   * Force content/blackout render for every card, standalone or grouped — a
   * grouped screen's own forcedPlaylist/blackout override its group's (see
   * hub/src/store.ts's activeContentIdsForGroupedDevice), so this card needs the
   * same two buttons either way. Force announcement stays standalone-only below:
   * announcements aren't part of this override. forcedContentName resolves
   * device.forcedPlaylist to a display label — e.g. the one item's name, or
   * "First item +2 more" for a multi-item forced playlist (the card itself has no
   * library to look it up in).
   */
  forcedContentName?: string;
  onForceContent: (deviceId: string) => void;
  onForceAnnouncement: (deviceId: string) => void;
  onOpenBlackout: (deviceId: string) => void;
  onStopForcedContent: (deviceId: string) => void;
  onStopBlackout: (deviceId: string) => void;
  /** Shown regardless of groupId — unlike force-content/announcement/blackout above, a USB override is a property of the physical screen, not something a group can set. */
  onClearUsbOverride: (device: Device) => void;
}

export function DeviceCard({
  device,
  nowPlaying,
  nowPlayingItem,
  announcement,
  onRename,
  onFlash,
  onRestart,
  onMove,
  onPairSecondOutput,
  hasSecondOutput,
  onRemove,
  onPickAnnouncement,
  onToggleAnnouncement,
  onSetVideoQuality,
  onPreview,
  advancedInfo,
  hideAnnouncementRow,
  forcedContentName,
  onForceContent,
  onForceAnnouncement,
  onOpenBlackout,
  onStopForcedContent,
  onStopBlackout,
  onClearUsbOverride,
}: DeviceCardProps) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(device.name);
  const previewImage = nowPlayingItem && previewImageUrl(nowPlayingItem);

  const startEdit = () => {
    setName(device.name);
    setEditing(true);
  };
  const save = () => {
    onRename(device.id, name);
    setEditing(false);
  };

  const isOnline = device.status === 'online';

  return (
    // Stable anchor the Search screen scrolls to when jumping here from a result
    // (see SearchScreen.tsx's onJumpToHome) — every DeviceCard on Home, standalone
    // or inside a group, gets one for free from device.id alone.
    <div className="card device-card" id={`device-${device.id}`}>
      {/* — Who/where: name, live status, address — */}
      <div className="device-card-head">
        <span className={`status-dot ${device.status}`} aria-hidden="true" />
        {editing ? (
          <>
            <input
              className="input"
              style={{ flex: 1, minWidth: 0 }}
              aria-label="Screen name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') save(); if (e.key === 'Escape') setEditing(false); }}
              autoFocus
            />
            <button type="button" className="btn btn-primary btn-sm" onClick={save}>Save</button>
          </>
        ) : (
          <span className="card-title device-card-name">{device.name}</span>
        )}
        <span className={`status-pill ${isOnline ? 'is-online' : 'is-offline'}`}>{isOnline ? 'Online' : 'Offline'}</span>
      </div>
      <div className="device-card-meta">
        <a
          className="tag tag-neutral"
          style={{ textDecoration: 'none' }}
          href={`http://${device.ip}:8088/network-setup.html`}
          target="_blank"
          rel="noreferrer noopener"
          title="Open this screen's own settings page (Wi-Fi, local content, performance)"
        >
          {device.ip}
        </a>
        {device.outputIndex === 2 && (
          <span className="tag tag-neutral" title="The second output of a dual-output unit — shares its IP with another screen's card">Output 2</span>
        )}
        {advancedInfo && device.mac && <span className="tag tag-neutral">{device.mac}</span>}
        {device.updateStatus === 'updating' && (
          <span className="tag tag-accent" title="Pulling the latest code and restarting — can take up to a minute, longer for a re-provision/reboot">Updating…</span>
        )}
        {device.updateStatus === 'done' && <span className="tag tag-neutral">Updated</span>}
        {device.updateStatus === 'failed' && (
          <span className="tag tag-warning" title="This screen hasn't come back since an update/re-provision was triggered — check it over SSH">Update may have failed</span>
        )}
      </div>

      {/* — What it's showing right now — */}
      <div
        className="preview-box"
        style={
          previewImage
            ? { backgroundImage: `url(${previewImage})`, backgroundSize: 'cover', backgroundPosition: 'center' }
            : undefined
        }
      >
        {!previewImage && (
          <span className="preview-box-label">{nowPlaying}</span>
        )}
        {nowPlayingItem && (
          <button
            type="button"
            className="btn btn-secondary btn-sm preview-open"
            title="Preview what's currently showing"
            onClick={() => onPreview(nowPlayingItem)}
          >
            <Icon name="eye" size={14} /> View
          </button>
        )}
      </div>
      <p className="device-card-now"><span className="text-muted">Now showing:</span> {nowPlayingItem?.name ?? nowPlaying}</p>

      {device.usbOverrideActive && (
        <div className="device-card-alert">
          <span className="tag tag-accent" title="A USB stick plugged into this screen is forcing content on, overriding the hub">USB stick is overriding this screen</span>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => onClearUsbOverride(device)}>Clear</button>
        </div>
      )}

      {/* — Override: temporarily change what THIS screen shows — */}
      <div className="device-card-section">
        <span className="section-label">Override this screen</span>
        <div className="action-grid action-grid-tight">
          {device.blackout ? (
            <button type="button" className="btn btn-primary btn-sm" onClick={() => onStopBlackout(device.id)}>
              <Icon name="moon" size={14} /> End blackout
            </button>
          ) : (
            <button type="button" className="btn btn-secondary btn-sm btn-danger-text" title="Turn this screen black until you end it" onClick={() => onOpenBlackout(device.id)}>
              <Icon name="moon" size={14} /> Blackout
            </button>
          )}
          {device.forcedPlaylist.length > 0 ? (
            <>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => onForceContent(device.id)}>
                <Icon name="pencil" size={14} /> Change content
              </button>
              <button type="button" className="btn btn-primary btn-sm" onClick={() => onStopForcedContent(device.id)}>
                Stop override
              </button>
            </>
          ) : (
            <button type="button" className="btn btn-secondary btn-sm" title="Show specific content on this screen until you stop it" onClick={() => onForceContent(device.id)}>
              <Icon name="monitor" size={14} /> Show content
            </button>
          )}
          {!device.groupId && (
            <button type="button" className="btn btn-secondary btn-sm" title="Show an announcement over this screen" onClick={() => onForceAnnouncement(device.id)}>
              <Icon name="messageCircle" size={14} /> Show announcement
            </button>
          )}
        </div>
        {device.blackout && <span className="tag tag-warning">Blacked out</span>}
        {device.forcedPlaylist.length > 0 && <span className="tag tag-accent">Overridden with: {forcedContentName ?? '—'}</span>}
      </div>

      {!hideAnnouncementRow && (
        <div className="device-card-row">
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            style={{ flex: 1, justifyContent: 'flex-start', minWidth: 0 }}
            title="Choose which announcement this screen can show"
            onClick={() => onPickAnnouncement(device)}
          >
            <Icon name="messageCircle" size={14} />
            <span className="truncate">{announcement ? `Announcement: ${announcement.name}` : 'Choose announcement…'}</span>
          </button>
          <label className="toggle" title={device.announcementId ? 'Show or hide this announcement' : 'Choose an announcement first'}>
            <input
              type="checkbox"
              aria-label="Show announcement on this screen"
              checked={device.announcementOn}
              disabled={!device.announcementId}
              onChange={() => onToggleAnnouncement(device.id)}
            />
            <span className="toggle-track">
              <span className="toggle-dot" />
            </span>
          </label>
        </div>
      )}

      {advancedInfo && (device.tempC != null || device.uptimeSec != null || device.totalUptimeSec != null || device.diskFreeMb != null) && (
        <div className="text-muted" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', fontSize: 12 }}>
          {device.tempC != null && (
            <span style={isCurrentlyThrottled(device.throttled) ? { color: 'var(--color-danger, #c0392b)', fontWeight: 600 } : undefined}>
              {device.tempC.toFixed(0)}°C{isCurrentlyThrottled(device.throttled) ? ' · Throttling' : ''}
            </span>
          )}
          {device.uptimeSec != null && <span>Up {formatUptime(device.uptimeSec)}</span>}
          {device.totalUptimeSec != null && (
            <span title="Total time this screen has spent running, across every reboot">Lifetime {formatUptime(device.totalUptimeSec)}</span>
          )}
          {device.diskFreeMb != null && device.diskTotalMb != null && (
            <span>{(device.diskFreeMb / 1024).toFixed(1)} / {(device.diskTotalMb / 1024).toFixed(1)} GB free</span>
          )}
        </div>
      )}

      <label className="device-card-row" style={{ fontSize: 12 }}>
        <span className="text-muted" style={{ whiteSpace: 'nowrap' }}>Video quality</span>
        <select
          className="input"
          style={{ flex: 1, minWidth: 0 }}
          value={device.videoQuality}
          onChange={(e) => onSetVideoQuality(device.id, e.target.value as 'auto' | 'full')}
          title="Which copy of a video this screen plays — full resolution needs more capable player hardware"
        >
          <option value="auto">Optimised (recommended)</option>
          <option value="full">Full resolution</option>
        </select>
      </label>

      {/* — Manage the screen itself — */}
      {!editing && (
        <div className="device-card-section">
          <span className="section-label">Manage</span>
          <div className="action-grid action-grid-tight">
            <button type="button" className="btn btn-ghost btn-sm" title="Blink this screen's display so you can spot it" onClick={() => onFlash(device)}>
              <Icon name="lightbulb" size={14} /> Identify
            </button>
            <button type="button" className="btn btn-ghost btn-sm" title="Reboot this screen" onClick={() => onRestart(device)}>
              <Icon name="restart" size={14} /> Restart
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={startEdit}>
              <Icon name="pencil" size={14} /> Rename
            </button>
            <button type="button" className="btn btn-ghost btn-sm" title="Move to another group or location" onClick={() => onMove(device)}>
              <Icon name="mapPin" size={14} /> Move
            </button>
            {device.dualOutputCapable && device.outputIndex === 1 && !hasSecondOutput && (
              <button type="button" className="btn btn-ghost btn-sm" title="This screen has a second output — pair it to show separate content" onClick={() => onPairSecondOutput(device)}>
                <Icon name="copy" size={14} /> Pair 2nd output
              </button>
            )}
            <button type="button" className="btn btn-ghost btn-sm btn-danger-text" title="Unpair this screen from the hub" onClick={() => onRemove(device.id)}>
              <Icon name="trash" size={14} /> Remove
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

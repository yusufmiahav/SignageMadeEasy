import { useEffect, useState } from 'react';
import { Icon } from '../components/icons/Icon';
import { DeviceRow, type DeviceView } from '../components/DeviceRow';
import { Menu, type MenuEntry } from '../components/Menu';
import { BatchConfirmDialog, type BatchConfirmDialogProps } from '../components/dialogs/BatchConfirmDialog';
import { BatchEditIpDialog } from '../components/dialogs/BatchEditIpDialog';
import { ChooseRoomDialog } from '../components/dialogs/ChooseRoomDialog';
import type { AppState } from '../hooks/useAppState';
import { activeAnnouncementId, activeContentIds, forcedPlaylistLabel, nowPlayingItemForDevice, nowPlayingNameForDevice, nowPlayingItemForDeviceInGroup, nowPlayingNameForDeviceInGroup } from '../api/resolve';
import type { Device, DoorText, Group, LibraryItem } from '../api/types';

interface HomeScreenProps {
  app: AppState;
  onAddScreen: () => void;
  /** Purely-organizational Location, for browsing/managing a whole site at once — see api/types.ts's Location. */
  onAddLocation: () => void;
  /** A group of screens sharing one playlist/schedule — `locationId` pre-files it under that Location when opened from within a Location's section, null from the header. */
  onAddGroup: (locationId: string | null) => void;
  onForceContent: (groupId: string) => void;
  onForceContentAllScreens: () => void;
  onForceAnnouncement: (groupId: string) => void;
  onForceAnnouncementAllScreens: () => void;
  onOpenBlackout: (groupId: string) => void;
  onOpenBlackoutAllScreens: () => void;
  onForceContentForDevice: (deviceId: string) => void;
  onForceAnnouncementForDevice: (deviceId: string) => void;
  onOpenBlackoutForDevice: (deviceId: string) => void;
  /** Batch versions for Home's select mode — open the same dialogs as Search's bulk actions. */
  onForceContentForDevices: (deviceIds: string[]) => void;
  onOpenBlackoutForDevices: (deviceIds: string[]) => void;
  onMoveDevice: (device: Device) => void;
  onShowScreenLink: (device: Device) => void;
  onPairSecondOutput: (device: Device) => void;
  onPreviewContent: (item: LibraryItem) => void;
  onPreviewDoor: (door: DoorText) => void;
  advancedDeviceInfo: boolean;
  /**
   * DOM id to scroll to on mount/change — `device-<id>` or `group-<id>`, set when
   * arriving here via the Search screen's "jump to it" action (see
   * SearchScreen.tsx's onJumpToHome). Every group section and DeviceRow carries
   * a matching id regardless of which Location/grouping bucket it's rendered
   * under, since this screen renders all of them unconditionally (no tabs to
   * switch into first). Null the rest of the time.
   */
  scrollTarget?: string | null;
  /** Called once the scroll above actually happens, so App.tsx can clear scrollTarget — otherwise navigating back to Search and jumping to the same screen again wouldn't re-trigger the effect (same value, no change to react to). */
  onScrollTargetHandled?: () => void;
}

type StatusFilter = 'all' | 'online' | 'offline';
const FILTER_KEY = 'signagemadeeasy.homeFilter';

const VIEW_KEY = 'signagemadeeasy.homeView';
const VIEWS: { value: DeviceView; label: string; icon: 'list' | 'grid' | 'sliders'; hint: string }[] = [
  { value: 'rows', label: 'Rows', icon: 'list', hint: 'Thumbnail and details' },
  { value: 'tiles', label: 'Tiles', icon: 'grid', hint: 'Big previews in a grid' },
  { value: 'compact', label: 'Compact', icon: 'sliders', hint: 'Dense list for many screens' },
];

function initialView(): DeviceView {
  try {
    const v = localStorage.getItem(VIEW_KEY);
    if (v === 'tiles' || v === 'compact') return v;
  } catch {
    // storage unavailable — default below
  }
  return 'rows';
}

function initialFilter(): StatusFilter {
  try {
    const v = localStorage.getItem(FILTER_KEY);
    if (v === 'online' || v === 'offline') return v;
  } catch {
    // storage unavailable — default below
  }
  return 'all';
}

export function HomeScreen({
  app,
  onAddScreen,
  onAddLocation,
  onAddGroup,
  onForceContent,
  onForceContentAllScreens,
  onForceAnnouncement,
  onForceAnnouncementAllScreens,
  onOpenBlackout,
  onOpenBlackoutAllScreens,
  onForceContentForDevice,
  onForceAnnouncementForDevice,
  onOpenBlackoutForDevice,
  onForceContentForDevices,
  onOpenBlackoutForDevices,
  onMoveDevice,
  onShowScreenLink,
  onPairSecondOutput,
  onPreviewContent,
  onPreviewDoor,
  advancedDeviceInfo,
  scrollTarget,
  onScrollTargetHandled,
}: HomeScreenProps) {
  useEffect(() => {
    if (!scrollTarget) return;
    document.getElementById(scrollTarget)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    onScrollTargetHandled?.();
  }, [scrollTarget, onScrollTargetHandled]);

  const {
    groups, devices, locations, library, renameDevice, flashDevice, restartDevice, removeDevice, setDeviceVideoQuality,
    setForcedPlaylist, setForcedAnnouncement, setGroupBlackout, reorderGroups, reorderDevices, setDeviceForcedPlaylist, setDeviceBlackout, clearUsbOverride,
    blackoutAllActive, blackoutAllScreens, moveDevices, removeDevices, identifyDevices, restartDevices,
    updateDevices, reprovisionDevices, powerCycleDevices, clearUsbOverrides, setVideoQualityForDevices, setDeviceIps, forceContentForDevices, blackoutForDevices,
  } = app;

  const [filter, setFilterState] = useState<StatusFilter>(initialFilter);
  const setFilter = (f: StatusFilter) => {
    setFilterState(f);
    try { localStorage.setItem(FILTER_KEY, f); } catch { /* best effort */ }
  };
  const [view, setViewState] = useState<DeviceView>(initialView);
  const setView = (v: DeviceView) => {
    setViewState(v);
    try { localStorage.setItem(VIEW_KEY, v); } catch { /* best effort */ }
  };
  const currentView = VIEWS.find((v) => v.value === view) ?? VIEWS[0];
  const [selectMode, setSelectMode] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  // Every batch action that changes or disrupts screens goes through this popup first.
  const [pending, setPending] = useState<Omit<BatchConfirmDialogProps, 'onClose'> | null>(null);
  const [editingIps, setEditingIps] = useState<Device[] | null>(null);
  const [choosingRoom, setChoosingRoom] = useState<Device[] | null>(null);
  const { rooms } = app.roomsData;
  const activeScene = app.scenesData.scenes.find((s) => s.id === app.scenesData.activeId);

  const libraryById = new Map(library.map((item) => [item.id, item]));
  const hasSecondOutput = (device: Device) => devices.some((d) => d.ip === device.ip && d.outputIndex === 2);
  // A locationId pointing at a Location that no longer exists is treated like none,
  // so such a group/screen still shows up in the top-level lists below.
  const locationIds = new Set(locations.map((l) => l.id));
  const isUnfiled = (locationId: string | null) => !locationId || !locationIds.has(locationId);
  const isEmpty = locations.length === 0 && groups.length === 0 && devices.length === 0;

  
  // Search: name, IP or MAC of the screen, or the name of its group or location —
  // so "canteen" finds every screen in the Canteen group.
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();
  const groupNameById = new Map(groups.map((g) => [g.id, g.name.toLowerCase()]));
  const locationNameById = new Map(locations.map((l) => [l.id, l.name.toLowerCase()]));
  const matchesQuery = (d: Device) => {
    if (!q) return true;
    const group = d.groupId ? groups.find((g) => g.id === d.groupId) : undefined;
    const locId = group ? group.locationId : d.locationId;
    return [d.name.toLowerCase(), d.ip, d.mac?.toLowerCase() ?? '', d.roomStatus?.roomName.toLowerCase() ?? '', d.groupId ? groupNameById.get(d.groupId) ?? '' : '', locId ? locationNameById.get(locId) ?? '' : '']
      .some((field) => field.includes(q));
  };
  const matchesStatus = (d: Device) => filter === 'all' || (filter === 'online' ? d.status === 'online' : d.status !== 'online');
  const matches = (d: Device) => matchesQuery(d) && matchesStatus(d);
  /** True while a search or status filter hides some screens — empty sections are then dropped. */
  const narrowed = filter !== 'all' || q !== '';
  const searchedDevices = devices.filter(matchesQuery);
  const onlineCount = searchedDevices.filter((d) => d.status === 'online').length;
  const visibleDevices = devices.filter(matches);
  // Selection only ever applies to what's on screen — switching the filter drops
  // anything that's now hidden, so a batch action never hits a screen you can't see.
  const selectedDevices = visibleDevices.filter((d) => selected.has(d.id));

  const toggleSelect = (id: string) => setSelected((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const exitSelect = () => { setSelectMode(false); setSelected(new Set()); };
  const selectedIds = selectedDevices.map((d) => d.id);

  // Groups: the backend keeps one global sortOrder, so moving within a section swaps
  // the two neighbours' positions in the global list.
  const moveGroupInScope = (scopeGroups: Group[], groupId: string, direction: -1 | 1) => {
    const idx = scopeGroups.findIndex((g) => g.id === groupId);
    const target = idx + direction;
    if (idx < 0 || target < 0 || target >= scopeGroups.length) return;
    const fullIds = groups.map((g) => g.id);
    const posA = fullIds.indexOf(scopeGroups[idx].id);
    const posB = fullIds.indexOf(scopeGroups[target].id);
    [fullIds[posA], fullIds[posB]] = [fullIds[posB], fullIds[posA]];
    void reorderGroups(fullIds);
  };

  // Screens: reorderDevices takes the complete ordered list of one scope (a group's
  // screens, or one standalone list) — same contract Settings uses.
  const moveDeviceInScope = (scope: Device[], deviceId: string, direction: -1 | 1) => {
    const idx = scope.findIndex((d) => d.id === deviceId);
    const target = idx + direction;
    if (idx < 0 || target < 0 || target >= scope.length) return;
    const ids = scope.map((d) => d.id);
    [ids[idx], ids[target]] = [ids[target], ids[idx]];
    void reorderDevices(ids);
  };

  const renderRows = (scope: Device[], group?: Group) => {
    const shown = scope.filter(matches);
    if (shown.length === 0) return null;
    return (
      <div className={`device-list view-${view}`}>
        {shown.map((device) => {
          const idx = scope.findIndex((d) => d.id === device.id);
          return (
            <DeviceRow
              key={device.id}
              device={device}
              nowPlaying={group ? nowPlayingNameForDeviceInGroup(device, group, libraryById) : nowPlayingNameForDevice(device, libraryById)}
              nowPlayingItem={group ? nowPlayingItemForDeviceInGroup(device, group, libraryById) : nowPlayingItemForDevice(device, libraryById)}
              locations={locations}
              view={view}
              selectMode={selectMode}
              selected={selected.has(device.id)}
              onToggleSelect={toggleSelect}
              canMoveUp={idx > 0}
              canMoveDown={idx < scope.length - 1}
              onMoveUp={() => moveDeviceInScope(scope, device.id, -1)}
              onMoveDown={() => moveDeviceInScope(scope, device.id, 1)}
              onRename={renameDevice}
              onFlash={(d) => void flashDevice(d)}
              onRestart={(d) => void restartDevice(d)}
              onShowLink={onShowScreenLink}
              onChooseRoom={rooms.length > 0 ? (d) => setChoosingRoom([d]) : undefined}
              onMove={onMoveDevice}
              onPairSecondOutput={onPairSecondOutput}
              hasSecondOutput={hasSecondOutput(device)}
              onRemove={(id) => void removeDevice(id)}
              onSetVideoQuality={setDeviceVideoQuality}
              onPreview={onPreviewContent}
              onPreviewDoor={onPreviewDoor}
              advancedInfo={advancedDeviceInfo}
              onForceContent={onForceContentForDevice}
              onForceAnnouncement={onForceAnnouncementForDevice}
              onOpenBlackout={onOpenBlackoutForDevice}
              onStopForcedContent={(id) => void setDeviceForcedPlaylist(id, [])}
              onStopBlackout={(id) => void setDeviceBlackout(id, false)}
              onClearUsbOverride={clearUsbOverride}
            />
          );
        })}
      </div>
    );
  };

  const renderGroupSection = (group: Group, scopeGroups: Group[]) => {
    const index = scopeGroups.findIndex((g) => g.id === group.id);
    const groupDevices = devices.filter((d) => d.groupId === group.id);
    if (narrowed && !groupDevices.some(matches)) return null;
    const active = activeContentIds(group);
    const forcedLabel = forcedPlaylistLabel(group.forcedPlaylist, libraryById);
    const activeAnnId = activeAnnouncementId(group);
    const activeAnnouncement = activeAnnId ? libraryById.get(activeAnnId) : undefined;
    const groupOnline = groupDevices.filter((d) => d.status === 'online').length;
    const rows = renderRows(groupDevices, group);
    return (
      <section key={group.id} id={`group-${group.id}`} className="group-section">
        <div className="group-head">
          <div className="reorder-arrows">
            <button type="button" className="btn btn-ghost" aria-label={`Move ${group.name} up`} title="Move group up" disabled={index === 0} onClick={() => moveGroupInScope(scopeGroups, group.id, -1)}>
              <Icon name="chevronUp" size={14} />
            </button>
            <button type="button" className="btn btn-ghost" aria-label={`Move ${group.name} down`} title="Move group down" disabled={index === scopeGroups.length - 1} onClick={() => moveGroupInScope(scopeGroups, group.id, 1)}>
              <Icon name="chevronDown" size={14} />
            </button>
          </div>
          <div className="group-head-title">
            <h3>{group.name}</h3>
            <span className="group-head-count">{groupOnline}/{groupDevices.length} online</span>
            {group.blackout && <span className="tag tag-warning">Blackout</span>}
            {active.kind === 'forced' && <span className="tag tag-accent" title={forcedLabel}>Override: {forcedLabel}</span>}
            {active.kind === 'event' && <span className="tag tag-neutral">Event: {active.label}</span>}
            {activeAnnouncement && <span className="tag tag-accent">Announcement: {activeAnnouncement.name}</span>}
          </div>
          <Menu
            label={`${group.name} actions`}
            compact
            entries={[
              { heading: 'Every screen in this group' },
              active.kind === 'forced'
                ? { label: 'Change overriding content…', icon: 'monitor', onSelect: () => onForceContent(group.id) }
                : { label: 'Show content…', icon: 'monitor', onSelect: () => onForceContent(group.id) },
              active.kind === 'forced' ? { label: 'Stop override', icon: 'x', onSelect: () => void setForcedPlaylist(group.id, []) } : null,
              group.forcedAnnouncementId
                ? { label: 'Stop announcement', icon: 'x', onSelect: () => void setForcedAnnouncement(group.id, null) }
                : { label: 'Show announcement…', icon: 'messageCircle', onSelect: () => onForceAnnouncement(group.id) },
              group.blackout
                ? { label: 'End blackout', icon: 'moon', onSelect: () => void setGroupBlackout(group.id, false) }
                : { label: 'Blackout…', icon: 'moon', danger: true, onSelect: () => onOpenBlackout(group.id) },
              'divider',
              {
                label: 'Select these screens', icon: 'check',
                onSelect: () => { setSelectMode(true); setSelected(new Set(groupDevices.filter(matches).map((d) => d.id))); },
                disabled: groupDevices.length === 0,
              },
            ]}
          />
        </div>
        {rows ?? <p className="text-muted group-empty">No screens in this group yet — pick this group from a screen's group menu to add it.</p>}
      </section>
    );
  };

  const renderStandalone = (list: Device[], title: string | null) => {
    if (list.length === 0 || (narrowed && !list.some(matches))) return null;
    return (
      <section className="group-section">
        {title && (
          <div className="group-head">
            <div className="group-head-title">
              <h3>{title}</h3>
              <span className="group-head-count">{list.filter((d) => d.status === 'online').length}/{list.length} online</span>
            </div>
          </div>
        )}
        {renderRows(list)}
      </section>
    );
  };

  const n = selectedDevices.length;
  const screensWord = `${n} screen${n === 1 ? '' : 's'}`;
  const ask = (p: Omit<BatchConfirmDialogProps, 'onClose' | 'devices'> & { devices?: Device[] }) =>
    setPending({ devices: selectedDevices, ...p });
  // Browser screens have no software on them to blink, update or restart, so those actions skip them.
  const piScreens = selectedDevices.filter((d) => d.kind === 'pi');
  const skipped = n - piScreens.length;
  const piWord = `${piScreens.length} screen${piScreens.length === 1 ? '' : 's'}`;
  const forPis = { devices: piScreens, note: skipped > 0 ? `${skipped} browser screen${skipped === 1 ? ' is' : 's are'} left out: nothing on ${skipped === 1 ? 'it' : 'them'} can be controlled this way.` : undefined };
  const noPis = piScreens.length === 0;
  const withPlug = selectedDevices.filter((d) => d.tapoPlugIp);
  const withUsb = selectedDevices.filter((d) => d.usbOverrideActive);
  const batchEntries: MenuEntry[] = [
    { heading: 'What they show' },
    { label: 'Show content…', icon: 'monitor', onSelect: () => onForceContentForDevices(selectedIds) },
    {
      label: 'Stop override…', icon: 'x', disabled: !selectedDevices.some((d) => d.forcedPlaylist.length > 0),
      onSelect: () => ask({
        title: 'Stop override?', confirmLabel: 'Stop override',
        devices: selectedDevices.filter((d) => d.forcedPlaylist.length > 0),
        message: 'These screens go back to their normal playlist and schedule.',
        onConfirm: () => forceContentForDevices(selectedDevices.filter((d) => d.forcedPlaylist.length > 0).map((d) => d.id), []),
      }),
    },
    { label: 'Blackout…', icon: 'moon', danger: true, onSelect: () => onOpenBlackoutForDevices(selectedIds) },
    {
      label: 'End blackout…', icon: 'moon', disabled: !selectedDevices.some((d) => d.blackout),
      onSelect: () => ask({
        title: 'End blackout?', confirmLabel: 'End blackout',
        devices: selectedDevices.filter((d) => d.blackout),
        message: 'These screens light up again and carry on with their content.',
        onConfirm: () => blackoutForDevices(selectedDevices.filter((d) => d.blackout).map((d) => d.id), false),
      }),
    },
    withUsb.length > 0 && {
      label: 'Clear USB override…', icon: 'x',
      onSelect: () => ask({
        title: 'Clear USB override?', confirmLabel: 'Clear USB override', devices: withUsb, warnOffline: true,
        message: 'These screens stop playing from their USB stick and go back to the hub\'s content.',
        onConfirm: () => clearUsbOverrides(withUsb),
      }),
    },
    'divider',
    { heading: 'Screen settings' },
    { label: 'Identify (blink)', icon: 'lightbulb', disabled: noPis, onSelect: () => void identifyDevices(piScreens) },
    rooms.length > 0 && { label: 'Choose room…', icon: 'grid', onSelect: () => setChoosingRoom(selectedDevices) },
    { label: 'Edit IP addresses…', icon: 'pencil', disabled: noPis, onSelect: () => setEditingIps(piScreens) },
    {
      label: 'Video: Optimised…', icon: 'video',
      onSelect: () => ask({
        title: 'Use optimised video?', confirmLabel: 'Set optimised',
        message: 'Videos are scaled to suit each screen (recommended — smoother on a Pi).',
        onConfirm: () => setVideoQualityForDevices(selectedIds, 'auto'),
      }),
    },
    {
      label: 'Video: Full resolution…', icon: 'video',
      onSelect: () => ask({
        title: 'Use full-resolution video?', confirmLabel: 'Set full resolution',
        message: 'Videos play at their original resolution. Large files may stutter on older Pis.',
        onConfirm: () => setVideoQualityForDevices(selectedIds, 'full'),
      }),
    },
    'divider',
    { heading: 'Maintenance' },
    {
      label: 'Update software…', icon: 'download', disabled: noPis,
      onSelect: () => ask({
        ...forPis, title: `Update ${piWord}?`, confirmLabel: `Update ${piWord}`, warnOffline: true,
        message: 'Each screen downloads the latest player, rebuilds and restarts it. Screens blank for about 10–30 seconds.',
        onConfirm: () => updateDevices(piScreens),
      }),
    },
    {
      label: 'Re-provision (reflash)…', icon: 'uploadCloud', danger: true, disabled: noPis,
      onSelect: () => ask({
        ...forPis, title: `Re-provision ${piWord}?`, confirmLabel: `Re-provision ${piWord}`, danger: true, warnOffline: true,
        message: 'Re-runs the full setup from GitHub — system packages, boot settings and the player — then reboots. Takes several minutes and screens go dark meanwhile. Only needed when Update isn\'t enough.',
        onConfirm: () => reprovisionDevices(piScreens),
      }),
    },
    {
      label: 'Restart…', icon: 'restart', disabled: noPis,
      onSelect: () => ask({
        ...forPis, title: `Restart ${piWord}?`, confirmLabel: `Restart ${piWord}`, danger: true, warnOffline: true,
        message: 'Each screen reboots and goes black for a minute or so while it comes back up.',
        onConfirm: () => restartDevices(piScreens),
      }),
    },
    withPlug.length > 0 && {
      label: 'Power cycle smart plug…', icon: 'zap', danger: true,
      onSelect: () => ask({
        title: 'Power cycle smart plugs?', confirmLabel: 'Power cycle', danger: true, devices: withPlug,
        message: 'Cuts and restores mains power through each screen\'s smart plug — a hard reset for a frozen screen.',
        onConfirm: () => powerCycleDevices(withPlug),
      }),
    },
    'divider',
    {
      label: `Remove ${screensWord}…`, icon: 'trash', danger: true,
      onSelect: () => ask({
        title: `Remove ${screensWord}?`, confirmLabel: `Remove ${screensWord}`, danger: true,
        message: 'They are unpaired from the hub and go back to showing their pairing code.',
        onConfirm: async () => { await removeDevices(selectedIds); exitSelect(); },
      }),
    },
  ];

  return (
    <div className="home">
      <div className="page-head">
        <h1>Screens</h1>
        <div className="page-head-actions">
          <Menu
            label="Every screen"
            icon="monitor"
            entries={[
              { heading: 'Takes over all screens until stopped' },
              { label: 'Show content…', icon: 'monitor', onSelect: onForceContentAllScreens },
              { label: 'Show announcement…', icon: 'messageCircle', onSelect: onForceAnnouncementAllScreens },
              blackoutAllActive
                ? { label: 'End blackout', icon: 'moon', onSelect: () => void blackoutAllScreens(false) }
                : { label: 'Blackout all screens…', icon: 'moon', danger: true, onSelect: onOpenBlackoutAllScreens },
            ]}
          />
          <Menu
            label="Add"
            icon="plus"
            buttonClassName="btn btn-primary"
            entries={[
              { label: 'Screen', icon: 'monitor', onSelect: onAddScreen },
              { label: 'Group', icon: 'grid', hint: 'Screens in a group share one playlist and schedule', onSelect: () => onAddGroup(null) },
              { label: 'Location', icon: 'mapPin', hint: 'A site or building that holds groups', onSelect: onAddLocation },
            ]}
          />
        </div>
      </div>

      {blackoutAllActive && (
        <div className="security-banner" role="status">
          <Icon name="moon" size={18} />
          <div style={{ flex: 1 }}><strong>All screens are blacked out.</strong></div>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => void blackoutAllScreens(false)}>End blackout</button>
        </div>
      )}

      {activeScene && (
        <div className="scene-banner" role="status">
          <Icon name="layers" size={18} />
          <div style={{ flex: 1 }}><strong>{activeScene.name}</strong> is on instead of everyday content. Booked rooms still show their event.</div>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => void app.setActiveScene(null)}>Stop scene</button>
        </div>
      )}

      {!isEmpty && (
        <div className="home-search">
          <Icon name="search" size={16} />
          <input
            type="search"
            className="input"
            placeholder="Search screens or rooms"
            aria-label="Search screens"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Escape') setQuery(''); }}
          />
          {query && (
            <button type="button" className="btn btn-ghost btn-icon" aria-label="Clear search" onClick={() => setQuery('')}>
              <Icon name="x" size={15} />
            </button>
          )}
          {q && <span className="home-search-count" aria-live="polite">{visibleDevices.length} found</span>}
        </div>
      )}

      {!isEmpty && (
        <div className="filter-bar">
          <div className="chip-group" role="radiogroup" aria-label="Show screens">
            {([
              ['all', 'All', searchedDevices.length],
              ['online', 'Online', onlineCount],
              ['offline', 'Offline', searchedDevices.length - onlineCount],
            ] as const).map(([value, label, count]) => (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={filter === value}
                className={`chip${filter === value ? ' is-active' : ''}`}
                onClick={() => setFilter(value)}
              >
                {value !== 'all' && <span className={`status-dot ${value}`} />}
                {label} <span className="chip-count">{count}</span>
              </button>
            ))}
          </div>
          <div className="filter-bar-end">
            <Menu
              label={`View: ${currentView.label}`}
              icon={currentView.icon}
              compact
              buttonClassName="chip chip-view"
              entries={[
                { heading: 'Show screens as' },
                ...VIEWS.map((v) => ({ label: v.label, icon: v.icon, hint: v.hint, checked: view === v.value, onSelect: () => setView(v.value) })),
              ]}
            />
            <button type="button" className={`chip${selectMode ? ' is-active' : ''}`} aria-pressed={selectMode} onClick={() => (selectMode ? exitSelect() : setSelectMode(true))}>
              <Icon name={selectMode ? 'x' : 'check'} size={14} /> {selectMode ? 'Done' : 'Select'}
            </button>
          </div>
        </div>
      )}

      {isEmpty ? (
        <div className="empty-state">
          <Icon name="monitor" size={30} />
          <p className="text-muted" style={{ margin: 0 }}>No screens, groups, or locations yet.</p>
          <button type="button" className="btn btn-primary" onClick={onAddScreen}>Add a screen</button>
        </div>
      ) : visibleDevices.length === 0 && narrowed ? (
        <div className="empty-state">
          <p className="text-muted" style={{ margin: 0 }}>
            {q ? <>No {filter === 'all' ? '' : `${filter} `}screens match “{query.trim()}”.</> : <>No {filter} screens right now.</>}
          </p>
          {q && <button type="button" className="btn btn-secondary btn-sm" onClick={() => setQuery('')}>Clear search</button>}
        </div>
      ) : (
        <>
          {locations.map((location) => {
            const locationGroups = groups.filter((g) => g.locationId === location.id);
            const locationDevices = devices.filter((d) => !d.groupId && d.locationId === location.id);
            const sections = [
              ...locationGroups.map((group) => renderGroupSection(group, locationGroups)),
              renderStandalone(locationDevices, 'Screens without a group'),
            ].filter(Boolean);
            if (narrowed && sections.length === 0) return null;
            const locDevices = devices.filter((d) => (d.groupId ? locationGroups.some((g) => g.id === d.groupId) : d.locationId === location.id));
            return (
              <section key={location.id} className="location-section">
                <div className="location-head">
                  <Icon name="mapPin" size={15} />
                  <h2>{location.name}</h2>
                  <span className="group-head-count">{locationGroups.length} group{locationGroups.length === 1 ? '' : 's'} · {locDevices.length} screen{locDevices.length === 1 ? '' : 's'}</span>
                  <Menu
                    label={`${location.name} actions`}
                    compact
                    entries={[
                      { label: 'Add group here', icon: 'grid', onSelect: () => onAddGroup(location.id) },
                      { label: 'Select all screens here', icon: 'check', disabled: locDevices.length === 0, onSelect: () => { setSelectMode(true); setSelected(new Set(locDevices.filter(matches).map((d) => d.id))); } },
                    ]}
                  />
                </div>
                {sections.length > 0 ? sections : <p className="text-muted group-empty">No groups or screens in this location yet.</p>}
              </section>
            );
          })}
          {groups.filter((g) => isUnfiled(g.locationId)).map((group, _i, arr) => renderGroupSection(group, arr))}
          {renderStandalone(devices.filter((d) => !d.groupId && isUnfiled(d.locationId)), groups.length + locations.length > 0 ? 'Other screens' : null)}
        </>
      )}

      {selectMode && (
        <div className="batch-bar" role="region" aria-label="Batch actions">
          <span className="batch-count"><strong>{selectedIds.length}</strong> selected</span>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setSelected(new Set(visibleDevices.map((d) => d.id)))}>Select all{narrowed ? ' shown' : ''}</button>
          <button type="button" className="btn btn-ghost btn-sm" disabled={selectedIds.length === 0} onClick={() => setSelected(new Set())}>None</button>
          <select
            className="input batch-move"
            aria-label="Move selected screens to group"
            value=""
            disabled={selectedIds.length === 0}
            onChange={(e) => {
              const target = e.target.value;
              if (!target) return;
              const groupId = target === '__none' ? null : target;
              const groupName = groupId ? groups.find((g) => g.id === groupId)?.name : null;
              ask({
                title: groupName ? `Move to ${groupName}?` : 'Take out of their groups?',
                confirmLabel: groupName ? `Move ${screensWord}` : 'Remove from groups',
                message: groupName
                  ? `These screens join ${groupName} and play its playlist and schedule instead of their own.`
                  : 'These screens leave their groups and keep their location. They will need their own playlist.',
                onConfirm: () => moveDevices(selectedIds, groupId),
              });
            }}
          >
            <option value="">Move to…</option>
            <option value="__none">No group</option>
            {groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
          </select>
          {selectedIds.length > 0 ? (
            <Menu label="Actions" icon="zap" buttonClassName="btn btn-primary btn-sm" entries={batchEntries} />
          ) : (
            <button type="button" className="btn btn-primary btn-sm" disabled>Actions</button>
          )}
        </div>
      )}
      {pending && <BatchConfirmDialog {...pending} onClose={() => setPending(null)} />}
      {choosingRoom && <ChooseRoomDialog app={app} devices={choosingRoom} onClose={() => setChoosingRoom(null)} />}
      {editingIps && <BatchEditIpDialog devices={editingIps} onSave={setDeviceIps} onClose={() => setEditingIps(null)} />}
    </div>
  );
}

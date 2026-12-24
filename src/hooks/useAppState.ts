import { useCallback, useEffect, useRef, useState } from 'react';
import { api, type DevicePreview, type DiscoveredDevice } from '../api/client';
import type { ActionEvent, AnnouncementSchedule, Backup, Device, DeviceStatus, DisplayHours, Folder, Group, LibraryItem, Location, PowerSchedule, Room, RoomsData, SavedHubNetwork, Scene, ScenesData, ScheduleEvent, TapoScanResult, TflStationConfig, UpdateEvent } from '../api/types';

// One row of updateAllDevices' result breakdown — see UpdateResultsDialog.tsx.
export interface UpdateResult {
  device: Device;
  error: string | null;
}

/** Runs fn for every screen in parallel; resolves to how many failed (e.g. unreachable). */
async function runForEach(list: Device[], fn: (d: Device) => Promise<unknown>): Promise<number> {
  const results = await Promise.allSettled(list.map(fn));
  return results.filter((r) => r.status === 'rejected').length;
}

export function useAppState() {
  const [library, setLibrary] = useState<LibraryItem[]>([]);
  const [groups, setGroups] = useState<Group[]>([]);
  const [devices, setDevices] = useState<Device[]>([]);
  const [folders, setFolders] = useState<Folder[]>([]);
  const [locations, setLocations] = useState<Location[]>([]);
  const [roomsData, setRoomsData] = useState<RoomsData>({
    rooms: [], spaces: [], feed: { configured: false, maskedUrl: null, lastSuccessAt: null, lastError: null, stale: false }, bookings: [],
  });
  const [scenesData, setScenesData] = useState<ScenesData>({ scenes: [] });
  const [displayHours, setDisplayHoursState] = useState<DisplayHours | null>(null);
  // Defaults true (see hub/src/store.ts's getSafetyHold) — matches this project's
  // original always-on behavior until the initial load below overwrites it with the
  // hub's real value.
  const [safetyHold, setSafetyHoldState] = useState(true);
  const [savedHubNetworks, setSavedHubNetworksState] = useState<SavedHubNetwork[]>([]);
  // Defaults 15 (see hub/src/store.ts's getOfflineAlertMinutes) until the initial
  // load below overwrites it with the hub's real value — see OfflineAlertBanner.tsx.
  const [offlineAlertMinutes, setOfflineAlertMinutesState] = useState(15);
  // Whether "Blackout (all screens)" is currently engaged — see hub/src/store.ts's
  // isBlackoutAllActive. Drives HomeScreen's button showing "Blackout (all screens)"
  // vs. "Restore all screens" (see blackoutAllScreens below).
  const [blackoutAllActive, setBlackoutAllActiveState] = useState(false);
  // The configured Tapo account's email (null = none configured) and whether a full
  // account (email + password) is set — see api/client.ts's getSettings comment for
  // why the password itself is never fetched back at all.
  const [tapoEmail, setTapoEmailState] = useState<string | null>(null);
  const [tapoConfigured, setTapoConfiguredState] = useState(false);
  // Null in standalone/localStorage mode, or if the hub itself can't tell what
  // commit it's running (see hub/src/version.ts) — either way, Settings just shows
  // each screen's raw version with nothing to compare it to. Fetched once, not
  // polled: a running hub's own commit can't change without a restart.
  const [hubVersion, setHubVersion] = useState<string | null>(null);
  // Settings screen's "Update log" — fetched on load and refreshed after every
  // update/reprovision trigger (see updateDevice/reprovisionDevice/updateAllDevices
  // below), not on the fast 4s device poll: this changes far less often than device
  // status, and refreshing it there would mean every tab re-fetching it 15x/minute
  // for a list that's realistically appended to a few times a day at most.
  const [updateLog, setUpdateLog] = useState<UpdateEvent[]>([]);
  // Settings screen's "Action history" — refreshed after every force-content/
  // blackout mutation below, same "changes rarely enough not to need the 4s poll"
  // reasoning as updateLog above.
  const [actionLog, setActionLog] = useState<ActionEvent[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [toast, setToast] = useState('');
  const toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const showToast = useCallback((message: string) => {
    clearTimeout(toastTimer.current);
    setToast(message);
    toastTimer.current = setTimeout(() => setToast(''), 2600);
  }, []);

  const refreshLibrary = useCallback(async () => setLibrary(await api.listLibrary()), []);
  const refreshGroups = useCallback(async () => setGroups(await api.listGroups()), []);
  const refreshFolders = useCallback(async () => setFolders(await api.listFolders()), []);
  const refreshLocations = useCallback(async () => setLocations(await api.listLocations()), []);
  const refreshRooms = useCallback(async () => setRoomsData(await api.getRooms()), []);
  const refreshScenes = useCallback(async () => setScenesData(await api.getScenes()), []);
  const refreshUpdateLog = useCallback(async () => setUpdateLog(await api.getUpdateLog()), []);
  const refreshActionLog = useCallback(async () => setActionLog(await api.getActionLog()), []);

  // Tracks each device's last-known status across polls (not React state — this
  // must never itself trigger a render) purely to detect an online->offline
  // transition below; a device that's simply always been offline (never seen
  // online by this tab) or one seen for the first time on this poll doesn't fire,
  // so pairing a new not-yet-heartbeated screen doesn't spam this on load.
  const prevDeviceStatus = useRef<Map<string, DeviceStatus>>(new Map());
  // Same "skip the very first poll" reasoning as prevDeviceStatus above — otherwise
  // a screen that happens to be mid-update (or stuck 'failed') the moment this tab
  // loads would fire a stale "updated"/"update may have failed" toast immediately,
  // for an update this tab never saw get triggered.
  const prevUpdateStatus = useRef<Map<string, Device['updateStatus']>>(new Map());
  const isFirstDevicePoll = useRef(true);

  const refreshDevices = useCallback(async () => {
    const next = await api.listDevices();
    if (!isFirstDevicePoll.current) {
      for (const d of next) {
        if (prevDeviceStatus.current.get(d.id) === 'online' && d.status === 'offline') {
          showToast(`${d.name} went offline`);
        }
        const prevUpdate = prevUpdateStatus.current.get(d.id);
        if (prevUpdate === 'updating' && d.updateStatus === 'done') {
          showToast(`${d.name} updated successfully`);
        } else if (prevUpdate === 'updating' && d.updateStatus === 'failed') {
          showToast(`${d.name}'s update is taking far longer than expected — check it manually`);
        }
      }
    }
    isFirstDevicePoll.current = false;
    prevDeviceStatus.current = new Map(next.map((d) => [d.id, d.status]));
    prevUpdateStatus.current = new Map(next.map((d) => [d.id, d.updateStatus]));
    setDevices(next);
  }, [showToast]);

  const refreshSettings = useCallback(async () => {
    const settings = await api.getSettings();
    setSafetyHoldState(settings.safetyHold);
    setSavedHubNetworksState(settings.savedHubNetworks);
    setOfflineAlertMinutesState(settings.offlineAlertMinutes);
    setBlackoutAllActiveState(settings.blackoutAllActive);
    setTapoEmailState(settings.tapoEmail);
    setTapoConfiguredState(settings.tapoConfigured);
    setDisplayHoursState(settings.displayHours);
  }, []);

  const setSafetyHold = useCallback(async (enabled: boolean) => {
    await api.setSafetyHold(enabled);
    setSafetyHoldState(enabled);
    showToast(enabled ? 'Safety hold enabled' : 'Safety hold disabled');
  }, [showToast]);

  const setOfflineAlertMinutes = useCallback(async (minutes: number) => {
    await api.setOfflineAlertMinutes(minutes);
    setOfflineAlertMinutesState(minutes);
    showToast(minutes > 0 ? `Offline alerts after ${minutes} minute${minutes === 1 ? '' : 's'}` : 'Offline alerts turned off');
  }, [showToast]);

  const setSavedHubNetworks = useCallback(async (networks: SavedHubNetwork[]) => {
    await api.setSavedHubNetworks(networks);
    setSavedHubNetworksState(networks);
  }, []);

  const setTapoAccount = useCallback(async (email: string, password: string) => {
    await api.setTapoAccount(email, password);
    setTapoEmailState(email);
    setTapoConfiguredState(true);
    showToast('Tapo account saved');
  }, [showToast]);

  const clearTapoAccount = useCallback(async () => {
    await api.clearTapoAccount();
    setTapoEmailState(null);
    setTapoConfiguredState(false);
    showToast('Tapo account removed');
  }, [showToast]);

  // Same null-on-handled-failure pattern as updateAllDevices below — the hub
  // rejects with a clear message when no account is configured yet, which is a
  // real, expected outcome here, not worth an unhandled rejection.
  const scanTapoDevices = useCallback(async (subnetHint?: string): Promise<TapoScanResult[] | null> => {
    try {
      return await api.scanTapoDevices(subnetHint);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Tapo scan failed');
      return null;
    }
  }, [showToast]);

  // Same accepted-not-done reasoning as the toast text itself — see
  // api/client.ts's updateHub comment for why this can't just await completion.
  const updateHub = useCallback(async (): Promise<boolean> => {
    try {
      await api.updateHub();
      showToast('Hub update requested — it\'ll run within a few minutes and the hub may briefly go offline then.');
      return true;
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not request a hub update');
      return false;
    }
  }, [showToast]);

  useEffect(() => {
    (async () => {
      await Promise.all([refreshLibrary(), refreshGroups(), refreshDevices(), refreshSettings(), refreshFolders(), refreshLocations(), refreshRooms(), refreshScenes(), refreshUpdateLog(), refreshActionLog()]);
      api.getHubVersion().then((r) => setHubVersion(r.hubVersion)).catch(() => setHubVersion(null));
      setLoaded(true);
    })();
  }, [refreshLibrary, refreshGroups, refreshDevices, refreshSettings, refreshFolders, refreshLocations, refreshRooms, refreshScenes, refreshUpdateLog, refreshActionLog]);

  // Device online/offline status (and group-level forced/scheduled announcement
  // state) can change on their own with nobody touching the control app - a screen
  // going offline, or a schedule's start/end time passing - so the one-time load
  // above isn't enough; without this, the UI only ever catches up on those after
  // some unrelated action happens to trigger its own refreshDevices()/refreshGroups()
  // call, or the page is manually reloaded. 4s keeps total worst-case lag (this poll
  // plus the hub's own 12s online/offline window — see ONLINE_WINDOW_MS) close to the
  // Pi's 5s heartbeat interval instead of compounding into tens of seconds.
  // Also picks up a video's transcodeStatus flipping from 'processing' to 'done'/'failed'
  // once the hub's background capping job finishes (see hub/src/routes/library.ts) —
  // otherwise the Library screen's "Decoding…" badge would only ever clear on some
  // unrelated action that happens to trigger its own refreshLibrary() call.
  useEffect(() => {
    const id = setInterval(() => {
      void refreshDevices();
      void refreshGroups();
      void refreshLibrary();
      void refreshFolders();
      void refreshLocations();
      void refreshRooms();
      void refreshScenes();
    }, 4_000);
    return () => clearInterval(id);
  }, [refreshDevices, refreshGroups, refreshLibrary, refreshFolders, refreshLocations, refreshRooms, refreshScenes]);

  // ---- Library ----
  const addImage = useCallback(async (file: File, onProgress?: (pct: number) => void) => {
    const item = await api.addImage(file, onProgress);
    await refreshLibrary();
    showToast(`${item.name} added`);
    return item;
  }, [refreshLibrary, showToast]);

  const addVideo = useCallback(async (file: File, onProgress?: (pct: number) => void) => {
    const item = await api.addVideo(file, onProgress);
    await refreshLibrary();
    showToast(`${item.name} added`);
    return item;
  }, [refreshLibrary, showToast]);

  const addPdf = useCallback(async (file: File, onProgress?: (pct: number) => void) => {
    const item = await api.addPdf(file, onProgress);
    await refreshLibrary();
    showToast(`${item.name} added`);
    return item;
  }, [refreshLibrary, showToast]);

  const addPptx = useCallback(async (file: File, onProgress?: (pct: number) => void) => {
    const item = await api.addPptx(file, onProgress);
    await refreshLibrary();
    showToast(`${item.name} added`);
    return item;
  }, [refreshLibrary, showToast]);

  const addAnnouncement = useCallback(async (name: string, text: string) => {
    const item = await api.addAnnouncement(name, text);
    await refreshLibrary();
    showToast('Announcement added');
    return item;
  }, [refreshLibrary, showToast]);

  const addClock = useCallback(async (name: string) => {
    const item = await api.addClock(name);
    await refreshLibrary();
    showToast('Clock added');
    return item;
  }, [refreshLibrary, showToast]);

  const addNdiSource = useCallback(async (name: string, ndiSourceName: string) => {
    const item = await api.addNdiSource(name, ndiSourceName);
    await refreshLibrary();
    showToast('NDI source added');
    return item;
  }, [refreshLibrary, showToast]);

  // Just a passthrough to the picker dialog — no app state to refresh, unlike the
  // add* callbacks above.
  const listNdiSources = useCallback((deviceId: string) => api.listNdiSources(deviceId), []);

  const setNdiSourceName = useCallback(async (id: string, ndiSourceName: string) => {
    await api.setNdiSourceName(id, ndiSourceName);
    await refreshLibrary();
    showToast('NDI source updated');
  }, [refreshLibrary, showToast]);

  const addTflStatus = useCallback(async (name: string, tflModes: string[]) => {
    const item = await api.addTflStatus(name, tflModes);
    await refreshLibrary();
    showToast('TfL status board added');
    return item;
  }, [refreshLibrary, showToast]);

  // Just a passthrough to AddTflArrivalsDialog's search box — no app state to
  // refresh, same reasoning as listNdiSources above.
  const searchTflStations = useCallback((query: string) => api.searchTflStations(query), []);

  const addTflArrivals = useCallback(async (name: string, tflStations: TflStationConfig[]) => {
    const item = await api.addTflArrivals(name, tflStations);
    await refreshLibrary();
    showToast('TfL arrivals board added');
    return item;
  }, [refreshLibrary, showToast]);

  const setTflModes = useCallback(async (id: string, tflModes: string[]) => {
    await api.setTflModes(id, tflModes);
    await refreshLibrary();
    showToast('TfL status board updated');
  }, [refreshLibrary, showToast]);

  const setTflStations = useCallback(async (id: string, tflStations: TflStationConfig[]) => {
    await api.setTflStations(id, tflStations);
    await refreshLibrary();
    showToast('TfL arrivals board updated');
  }, [refreshLibrary, showToast]);

  const setItemDuration = useCallback(async (id: string, durationSec: number) => {
    await api.setItemDuration(id, durationSec);
    await refreshLibrary();
  }, [refreshLibrary]);

  const renameLibraryItem = useCallback(async (id: string, name: string) => {
    await api.renameLibraryItem(id, name);
    await refreshLibrary();
  }, [refreshLibrary]);

  const reorderLibrary = useCallback(async (ids: string[]) => {
    await api.reorderLibrary(ids);
    await refreshLibrary();
  }, [refreshLibrary]);

  const setLibraryItemTags = useCallback(async (id: string, tags: string[]) => {
    await api.setLibraryItemTags(id, tags);
    await refreshLibrary();
  }, [refreshLibrary]);

  const setLibraryItemFolder = useCallback(async (id: string, folderId: string | null) => {
    await api.setLibraryItemFolder(id, folderId);
    await refreshLibrary();
  }, [refreshLibrary]);

  // Single delete asks first (centrally, so every caller gets the same prompt); the
  // Library screen's own popups pass confirmed = true. Locked items are refused.
  const removeLibraryItem = useCallback(async (id: string, confirmed = false) => {
    const item = library.find((i) => i.id === id);
    if (item?.locked) { showToast(`"${item.name}" is locked — unlock it first`); return false; }
    if (!confirmed && !window.confirm(`Delete "${item?.name ?? 'this item'}" from the library? It will also be taken off every playlist and schedule that uses it.`)) return false;
    await api.removeLibraryItem(id);
    await Promise.all([refreshLibrary(), refreshGroups(), refreshDevices()]);
    showToast(`Deleted "${item?.name ?? 'item'}"`);
    return true;
  }, [library, refreshLibrary, refreshGroups, refreshDevices, showToast]);

  // Bulk delete from the Library screen's select mode — locked items are skipped,
  // and one refresh/toast at the end rather than one per item.
  const removeLibraryItems = useCallback(async (ids: string[], confirmed = false) => {
    const deletable = ids.filter((id) => !library.find((i) => i.id === id)?.locked);
    const skipped = ids.length - deletable.length;
    if (!confirmed && !window.confirm(`Delete ${deletable.length} item${deletable.length === 1 ? '' : 's'} from the library? They will also be taken off every playlist and schedule.`)) return;
    await Promise.allSettled(deletable.map((id) => api.removeLibraryItem(id)));
    await Promise.all([refreshLibrary(), refreshGroups(), refreshDevices()]);
    showToast(`${deletable.length} item${deletable.length === 1 ? '' : 's'} deleted${skipped ? ` — ${skipped} locked item${skipped === 1 ? '' : 's'} kept` : ''}`);
  }, [library, refreshLibrary, refreshGroups, refreshDevices, showToast]);

  const setLibraryItemsLocked = useCallback(async (ids: string[], locked: boolean) => {
    await Promise.all(ids.map((id) => api.setLibraryItemLocked(id, locked)));
    await refreshLibrary();
    const one = ids.length === 1 ? library.find((i) => i.id === ids[0])?.name : null;
    showToast(`${locked ? 'Locked' : 'Unlocked'} ${one ? `"${one}"` : `${ids.length} items`}${locked ? ` — "Clear unused" will skip ${one ? 'it' : 'them'}` : ''}`);
  }, [library, refreshLibrary, showToast]);

  /** "Clear unused": deletes the given (already confirmed) unused, unlocked items. The hub re-checks each one. */
  const clearUnusedLibrary = useCallback(async (ids: string[]) => {
    const { removed, kept } = await api.clearUnusedLibrary(ids);
    await Promise.all([refreshLibrary(), refreshGroups(), refreshDevices()]);
    showToast(`Cleared ${removed.length} unused item${removed.length === 1 ? '' : 's'}${kept.length ? ` — ${kept.length} kept (now in use or locked)` : ''}`);
  }, [refreshLibrary, refreshGroups, refreshDevices, showToast]);

  // ---- Folders (Library screen media organization) ----
  const addFolder = useCallback(async (name: string, parentId: string | null) => {
    const folder = await api.addFolder(name, parentId);
    await refreshFolders();
    return folder;
  }, [refreshFolders]);

  const renameFolder = useCallback(async (id: string, name: string) => {
    await api.renameFolder(id, name);
    await refreshFolders();
  }, [refreshFolders]);

  const moveFolder = useCallback(async (id: string, parentId: string | null) => {
    await api.moveFolder(id, parentId);
    await refreshFolders();
  }, [refreshFolders]);

  const removeFolder = useCallback(async (id: string, confirmed = false) => {
    if (!confirmed && !window.confirm('Delete this folder? Anything inside it moves up a level — no content is deleted.')) return false;
    await api.removeFolder(id);
    await Promise.all([refreshFolders(), refreshLibrary()]);
    showToast('Folder deleted — contents moved up a level');
    return true;
  }, [refreshFolders, refreshLibrary, showToast]);

  // ---- Locations ----
  const addLocation = useCallback(async (name: string) => {
    const location = await api.addLocation(name);
    await refreshLocations();
    return location;
  }, [refreshLocations]);

  const renameLocation = useCallback(async (id: string, name: string) => {
    await api.renameLocation(id, name);
    await refreshLocations();
  }, [refreshLocations]);

  const deleteLocation = useCallback(async (id: string) => {
    const location = locations.find((l) => l.id === id);
    if (!window.confirm(`Delete the location "${location?.name ?? ''}"? Its groups and screens stay, just no longer filed under it.`)) return;
    await api.deleteLocation(id);
    await Promise.all([refreshLocations(), refreshGroups(), refreshDevices()]);
  }, [locations, refreshLocations, refreshGroups, refreshDevices]);

  const reorderLocations = useCallback(async (ids: string[]) => {
    await api.reorderLocations(ids);
    await refreshLocations();
  }, [refreshLocations]);

  // ---- Groups ----
  const addGroup = useCallback(async (name: string, locationId?: string | null) => {
    const group = await api.addGroup(name, locationId);
    await refreshGroups();
    return group;
  }, [refreshGroups]);

  const renameGroup = useCallback(async (id: string, name: string) => {
    await api.renameGroup(id, name);
    await refreshGroups();
  }, [refreshGroups]);

  const setGroupLocation = useCallback(async (id: string, locationId: string | null) => {
    await api.setGroupLocation(id, locationId);
    await refreshGroups();
  }, [refreshGroups]);

  const deleteGroup = useCallback(async (id: string) => {
    const group = groups.find((g) => g.id === id);
    if (!window.confirm(`Delete the group "${group?.name ?? ''}"? Its playlist and schedule are deleted too.`)) return false;
    const ok = await api.deleteGroup(id);
    if (ok) await refreshGroups();
    return ok;
  }, [groups, refreshGroups]);

  const reorderGroups = useCallback(async (ids: string[]) => {
    await api.reorderGroups(ids);
    await refreshGroups();
  }, [refreshGroups]);

  const addToDefaultPlaylist = useCallback(async (groupId: string, libIds: string[]) => {
    await api.addToDefaultPlaylist(groupId, libIds);
    await refreshGroups();
  }, [refreshGroups]);

  const removeFromDefaultPlaylist = useCallback(async (groupId: string, libId: string) => {
    await api.removeFromDefaultPlaylist(groupId, libId);
    await refreshGroups();
  }, [refreshGroups]);

  const reorderDefaultPlaylist = useCallback(async (groupId: string, libId: string, direction: 'up' | 'down') => {
    await api.reorderDefaultPlaylist(groupId, libId, direction);
    await refreshGroups();
  }, [refreshGroups]);

  const addEvent = useCallback(async (groupId: string, event: Omit<ScheduleEvent, 'id'>) => {
    const ev = await api.addEvent(groupId, event);
    await refreshGroups();
    return ev;
  }, [refreshGroups]);

  const updateEvent = useCallback(async (groupId: string, eventId: string, event: Omit<ScheduleEvent, 'id'>) => {
    await api.updateEvent(groupId, eventId, event);
    await refreshGroups();
  }, [refreshGroups]);

  // The Schedule screen asks first, in its own popup.
  const removeEvent = useCallback(async (groupId: string, eventId: string) => {
    await api.removeEvent(groupId, eventId);
    await refreshGroups();
  }, [refreshGroups]);

  // Duplicates an existing event within the same group — no dedicated backend
  // endpoint, since it's just a normal addEvent with the source event's own fields
  // copied in (mirrors forceContentAllScreens's "no new API surface needed" reasoning).
  const duplicateEvent = useCallback(async (groupId: string, eventId: string) => {
    const group = groups.find((g) => g.id === groupId);
    const event = group?.events.find((e) => e.id === eventId);
    if (!event) return;
    await api.addEvent(groupId, {
      name: `${event.name} (copy)`, start: event.start, end: event.end, libIds: [...event.libIds],
      startTime: event.startTime, endTime: event.endTime,
      daysOfWeek: event.daysOfWeek ? [...event.daysOfWeek] : undefined,
    });
    await refreshGroups();
    showToast('Event duplicated');
  }, [groups, refreshGroups, showToast]);

  const setForcedPlaylist = useCallback(async (groupId: string, libIds: string[]) => {
    await api.setForcedPlaylist(groupId, libIds);
    await Promise.all([refreshGroups(), refreshActionLog()]);
  }, [refreshGroups, refreshActionLog]);

  const addToForcedPlaylist = useCallback(async (groupId: string, libIds: string[]) => {
    await api.addToForcedPlaylist(groupId, libIds);
    await Promise.all([refreshGroups(), refreshActionLog()]);
  }, [refreshGroups, refreshActionLog]);

  const removeFromForcedPlaylist = useCallback(async (groupId: string, libId: string) => {
    await api.removeFromForcedPlaylist(groupId, libId);
    await Promise.all([refreshGroups(), refreshActionLog()]);
  }, [refreshGroups, refreshActionLog]);

  const reorderForcedPlaylist = useCallback(async (groupId: string, libId: string, direction: 'up' | 'down') => {
    await api.reorderForcedPlaylist(groupId, libId, direction);
    // Reordering still goes through the hub's same setForcedPlaylist (see its
    // comment in hub/src/store.ts), which logs an action_events row every time —
    // refreshed here too so the Settings screen's history doesn't go stale relative
    // to what the hub actually recorded.
    await Promise.all([refreshGroups(), refreshActionLog()]);
  }, [refreshGroups, refreshActionLog]);

  // Mirrors forceAnnouncementAllScreens below: same per-group forcedPlaylist,
  // just applied to every group at once via a client-side loop, no new endpoint.
  // Also covers standalone screens (no group) via their own forcedPlaylist, so
  // "every screen" is actually every screen, not just ones assigned somewhere.
  const forceContentAllScreens = useCallback(async (libIds: string[]) => {
    const misc = devices.filter((d) => !d.groupId);
    await Promise.all([
      ...groups.map((g) => api.setForcedPlaylist(g.id, libIds)),
      ...misc.map((d) => api.setDeviceForcedPlaylist(d.id, libIds)),
    ]);
    await Promise.all([refreshGroups(), refreshDevices(), refreshActionLog()]);
    showToast(libIds.length > 0 ? 'Content forced on for every screen' : 'Forced content cleared on every screen');
  }, [groups, devices, refreshGroups, refreshDevices, refreshActionLog, showToast]);

  const setForcedAnnouncement = useCallback(async (groupId: string, announcementId: string | null) => {
    await api.setForcedAnnouncement(groupId, announcementId);
    await refreshGroups();
  }, [refreshGroups]);

  // "Force on all screens" on the Home page: no dedicated backend endpoint for this —
  // it's the exact same per-group forcedAnnouncementId, just applied to every
  // group at once, so a client-side loop over the existing per-group call is all
  // this needs rather than a new bulk-specific API surface. Standalone screens (no
  // group) have no forcedAnnouncementId of their own — their manual
  // announcementId/announcementOn toggle already IS the forcing mechanism (see
  // Device.forcedPlaylist's comment in api/types.ts), so this sets that directly.
  const forceAnnouncementAllScreens = useCallback(async (announcementId: string | null) => {
    const misc = devices.filter((d) => !d.groupId);
    await Promise.all([
      ...groups.map((g) => api.setForcedAnnouncement(g.id, announcementId)),
      ...misc.map((d) => api.setDeviceAnnouncement(d.id, announcementId)),
    ]);
    await Promise.all([refreshGroups(), refreshDevices()]);
    showToast(announcementId ? 'Announcement forced on for every screen' : 'Announcement cleared on every screen');
  }, [groups, devices, refreshGroups, refreshDevices, showToast]);

  const setGroupBlackout = useCallback(async (groupId: string, blackout: boolean) => {
    await api.setGroupBlackout(groupId, blackout);
    await Promise.all([refreshGroups(), refreshActionLog()]);
  }, [refreshGroups, refreshActionLog]);

  // "Blackout all screens" as a toggle, not a one-way action — unlike
  // forceContentAllScreens/forceAnnouncementAllScreens below (which just overwrite N
  // targets with one new value and have nothing to "undo" back to), turning this off
  // needs to restore each group's/device's own prior blackout value, not blindly
  // clear everyone — a screen that was already individually blacked out before this
  // ran must stay blacked out after. That needs an atomic snapshot taken hub-side
  // (see hub/src/store.ts's engageBlackoutAll/restoreFromBlackoutAll), so this calls
  // one dedicated endpoint instead of the client-side-loop-over-per-group-calls
  // pattern used elsewhere on this screen.
  const blackoutAllScreens = useCallback(async (active: boolean) => {
    await api.setBlackoutAllActive(active);
    setBlackoutAllActiveState(active);
    await Promise.all([refreshGroups(), refreshDevices(), refreshActionLog()]);
    showToast(active ? 'Every screen blacked out' : 'Blackout restored to how it was before');
  }, [refreshGroups, refreshDevices, refreshActionLog, showToast]);

  // Search screen's multi-select toolbar — same client-side-loop-over-the-per-device-
  // call pattern as forceContentAllScreens/blackoutAllScreens above, just scoped to
  // whatever subset of screens is checked rather than every screen, and always the
  // device's own forcedPlaylist/blackout even for a grouped one (overriding its
  // group — see hub/src/store.ts's activeContentIdsForGroupedDevice) since a
  // multi-screen checklist has no single group to target.
  const forceContentForDevices = useCallback(async (deviceIds: string[], libIds: string[]) => {
    await Promise.all(deviceIds.map((id) => api.setDeviceForcedPlaylist(id, libIds)));
    await Promise.all([refreshDevices(), refreshActionLog()]);
    showToast(libIds.length > 0 ? `Content forced on ${deviceIds.length} screens` : `Forced content cleared on ${deviceIds.length} screens`);
  }, [refreshDevices, refreshActionLog, showToast]);

  const blackoutForDevices = useCallback(async (deviceIds: string[], blackout: boolean) => {
    await Promise.all(deviceIds.map((id) => api.setDeviceBlackout(id, blackout)));
    await Promise.all([refreshDevices(), refreshActionLog()]);
    showToast(blackout ? `${deviceIds.length} screens blacked out` : `Blackout cleared on ${deviceIds.length} screens`);
  }, [refreshDevices, refreshActionLog, showToast]);

  const addAnnouncementSchedule = useCallback(async (groupId: string, schedule: Omit<AnnouncementSchedule, 'id'>) => {
    const s = await api.addAnnouncementSchedule(groupId, schedule);
    await refreshGroups();
    return s;
  }, [refreshGroups]);

  const removeAnnouncementSchedule = useCallback(async (groupId: string, scheduleId: string) => {
    if (!window.confirm('Delete this announcement schedule?')) return;
    await api.removeAnnouncementSchedule(groupId, scheduleId);
    await refreshGroups();
  }, [refreshGroups]);

  // ---- Devices ----
  const pairDevice = useCallback(async (input: { name: string; ip: string; groupId: string | null; locationId?: string | null; status?: DeviceStatus; hubUrl?: string; outputIndex?: 1 | 2 }) => {
    const device = await api.pairDevice(input);
    await Promise.all([refreshDevices(), refreshGroups()]);
    return device;
  }, [refreshDevices, refreshGroups]);

  const renameDevice = useCallback(async (id: string, name: string) => {
    await api.renameDevice(id, name);
    await refreshDevices();
  }, [refreshDevices]);

  // A grouped screen gets its location from its group. Taking it out of the group
  // ("No group") would otherwise drop it out of that site entirely, so it keeps the
  // group's location unless it already has its own.
  const keepLocationOnUngroup = useCallback(async (id: string, groupId: string | null) => {
    if (groupId !== null) return;
    const device = devices.find((d) => d.id === id);
    const oldGroup = device?.groupId ? groups.find((g) => g.id === device.groupId) : undefined;
    if (device && !device.locationId && oldGroup?.locationId) await api.setDeviceLocation(id, oldGroup.locationId);
  }, [devices, groups]);

  const moveDevice = useCallback(async (id: string, groupId: string | null) => {
    await keepLocationOnUngroup(id, groupId);
    await api.moveDevice(id, groupId);
    await refreshDevices();
  }, [keepLocationOnUngroup, refreshDevices]);

  const pairBrowserScreen = useCallback(async (input: { name: string; groupId: string | null; locationId?: string | null; hubUrl?: string }) => {
    const result = await api.pairBrowserScreen(input);
    await Promise.all([refreshDevices(), refreshGroups()]);
    return result;
  }, [refreshDevices, refreshGroups]);

  const getScreenLink = useCallback((id: string) => api.getScreenLink(id), []);

  // ---- Rooms ----
  // Every change here goes through one helper: each can fail for the same ordinary
  // reasons (hub unreachable, logged out), and each can change what a screen shows.
  // Returns whether it worked, so a dialog knows whether to close.
  const changeRooms = useCallback(async (change: () => Promise<unknown>, done?: string): Promise<boolean> => {
    try {
      await change();
      if (done) showToast(done);
      return true;
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not save that');
      return false;
    } finally {
      await Promise.all([refreshRooms(), refreshDevices()]).catch(() => {});
    }
  }, [showToast, refreshRooms, refreshDevices]);

  const setDeviceRoom = useCallback((id: string, roomId: string | null) => changeRooms(() => api.setDeviceRoom(id, roomId)), [changeRooms]);
  const addRoom = useCallback((input: Pick<Room, 'name'> & Partial<Room>) => changeRooms(() => api.addRoom(input), `${input.name} added`), [changeRooms]);
  const updateRoom = useCallback((id: string, changes: Partial<Omit<Room, 'id'>>) => changeRooms(() => api.updateRoom(id, changes)), [changeRooms]);
  const deleteRoom = useCallback((id: string) => changeRooms(() => api.deleteRoom(id), 'Room deleted'), [changeRooms]);
  const setIvvySpaceIgnored = useCallback((id: string, ignored: boolean) => changeRooms(() => api.setIvvySpaceIgnored(id, ignored)), [changeRooms]);
  const setRoomFeedUrl = useCallback((url: string | null) => changeRooms(() => api.setRoomFeedUrl(url), url ? 'Booking feed saved' : 'Booking feed removed'), [changeRooms]);
  const testRoomFeed = useCallback(() => api.testRoomFeed(), []);
  const setBookingText = useCallback((key: string, title: string | null, subtitle: string | null) => changeRooms(() => api.setBookingText(key, title, subtitle), 'Door wording saved'), [changeRooms]);

  // ---- Scenes and display hours ----
  /** Resolves to whether it worked; a failure's reason is in the toast. */
  const changeScenes = useCallback((change: () => Promise<unknown>, done?: string) => changeRooms(async () => {
    try { await change(); } finally { await Promise.all([refreshScenes(), refreshActionLog()]).catch(() => {}); }
  }, done), [changeRooms, refreshScenes, refreshActionLog]);
  const addScene = useCallback(async (input: Omit<Scene, 'id'>): Promise<string | null> => {
    let id: string | null = null;
    await changeScenes(async () => { id = (await api.addScene(input)).id; }, `${input.name} added`);
    return id;
  }, [changeScenes]);
  const updateScene = useCallback((id: string, changes: Partial<Omit<Scene, 'id'>>) => changeScenes(() => api.updateScene(id, changes)), [changeScenes]);
  const deleteScene = useCallback((id: string) => changeScenes(() => api.deleteScene(id), 'Scene deleted'), [changeScenes]);
  const applyScene = useCallback(async (scene: Scene) => {
    let skipped: string[] = [];
    const ok = await changeScenes(async () => { ({ skipped } = await api.applyScene(scene.id)); await refreshGroups(); });
    if (ok) showToast(skipped.length > 0 ? `Not changed, as they share a group's content: ${skipped.join(', ')}` : `${scene.name} is now everyday content`);
  }, [changeScenes, refreshGroups, showToast]);
  const setDisplayHours = useCallback((hours: DisplayHours) => changeRooms(async () => {
    await api.setDisplayHours(hours);
    setDisplayHoursState(hours);
  }, hours.enabled ? `Screens on ${hours.start}–${hours.end}` : 'Display hours switched off'), [changeRooms]);

  const setDeviceLocation = useCallback(async (id: string, locationId: string | null) => {
    await api.setDeviceLocation(id, locationId);
    await refreshDevices();
  }, [refreshDevices]);

  // Catches and toasts its own failure (same reasoning as updateDevice/
  // clearUsbOverride above) — a duplicate-IP conflict is a real, expected
  // failure mode here (see api/client.ts's setDeviceIp comment), not a rare
  // edge case worth leaving as a silent unhandled rejection.
  const setDeviceIp = useCallback(async (device: Device, ip: string, hubUrl?: string) => {
    // Captured before the call resolves and refreshDevices() updates `devices` —
    // used only to pick the right toast wording (did the IP itself change, or was
    // this a same-IP re-sync to force-correct a stale hubUrl on the Pi?).
    const ipChanged = ip !== device.ip;
    try {
      const { reconfigured } = await api.setDeviceIp(device.id, ip, hubUrl);
      await refreshDevices();
      showToast(reconfigured
        ? (ipChanged ? `${device.name} is now at ${ip} — reconfigured and ready` : `${device.name} re-synced — it'll pick up any address change`)
        : `Saved ${ip} for ${device.name} — nothing answered there yet, but it'll pick this up once it's reachable`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : `Could not update ${device.name}'s IP`);
    }
  }, [refreshDevices, showToast]);

  const reorderDevices = useCallback(async (ids: string[]) => {
    await api.reorderDevices(ids);
    await refreshDevices();
  }, [refreshDevices]);

  const setDeviceForcedPlaylist = useCallback(async (deviceId: string, libIds: string[]) => {
    await api.setDeviceForcedPlaylist(deviceId, libIds);
    await Promise.all([refreshDevices(), refreshActionLog()]);
  }, [refreshDevices, refreshActionLog]);

  const addToDeviceForcedPlaylist = useCallback(async (deviceId: string, libIds: string[]) => {
    await api.addToDeviceForcedPlaylist(deviceId, libIds);
    await Promise.all([refreshDevices(), refreshActionLog()]);
  }, [refreshDevices, refreshActionLog]);

  const removeFromDeviceForcedPlaylist = useCallback(async (deviceId: string, libId: string) => {
    await api.removeFromDeviceForcedPlaylist(deviceId, libId);
    await Promise.all([refreshDevices(), refreshActionLog()]);
  }, [refreshDevices, refreshActionLog]);

  const reorderDeviceForcedPlaylist = useCallback(async (deviceId: string, libId: string, direction: 'up' | 'down') => {
    await api.reorderDeviceForcedPlaylist(deviceId, libId, direction);
    await Promise.all([refreshDevices(), refreshActionLog()]);
  }, [refreshDevices, refreshActionLog]);

  const setDeviceBlackout = useCallback(async (id: string, blackout: boolean) => {
    await api.setDeviceBlackout(id, blackout);
    await Promise.all([refreshDevices(), refreshActionLog()]);
  }, [refreshDevices, refreshActionLog]);

  // Catches and toasts its own failure rather than leaving an unhandled rejection
  // (same reasoning as updateDevice below): the badge this button lives on only
  // shows up because the screen is already ignoring the hub, so the clear attempt
  // itself failing to reach it is a real, not-rare case worth surfacing rather
  // than a silent no-op.
  const clearUsbOverride = useCallback(async (device: Device) => {
    try {
      await api.clearUsbOverride(device.id);
      await refreshDevices();
      showToast(`USB override cleared on ${device.name}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : `Could not clear the USB override on ${device.name}`);
    }
  }, [refreshDevices, showToast]);

  const setDeviceDefaultPlaylist = useCallback(async (deviceId: string, libIds: string[]) => {
    await api.setDeviceDefaultPlaylist(deviceId, libIds);
    await refreshDevices();
  }, [refreshDevices]);

  const addToDeviceDefaultPlaylist = useCallback(async (deviceId: string, libIds: string[]) => {
    await api.addToDeviceDefaultPlaylist(deviceId, libIds);
    await refreshDevices();
  }, [refreshDevices]);

  const removeFromDeviceDefaultPlaylist = useCallback(async (deviceId: string, libId: string) => {
    await api.removeFromDeviceDefaultPlaylist(deviceId, libId);
    await refreshDevices();
  }, [refreshDevices]);

  const reorderDeviceDefaultPlaylist = useCallback(async (deviceId: string, libId: string, direction: 'up' | 'down') => {
    await api.reorderDeviceDefaultPlaylist(deviceId, libId, direction);
    await refreshDevices();
  }, [refreshDevices]);

  const addDeviceEvent = useCallback(async (deviceId: string, event: Omit<ScheduleEvent, 'id'>) => {
    const ev = await api.addDeviceEvent(deviceId, event);
    await refreshDevices();
    return ev;
  }, [refreshDevices]);

  const updateDeviceEvent = useCallback(async (deviceId: string, eventId: string, event: Omit<ScheduleEvent, 'id'>) => {
    await api.updateDeviceEvent(deviceId, eventId, event);
    await refreshDevices();
  }, [refreshDevices]);

  const removeDeviceEvent = useCallback(async (deviceId: string, eventId: string) => {
    await api.removeDeviceEvent(deviceId, eventId);
    await refreshDevices();
  }, [refreshDevices]);

  const setDeviceTapoPlugIp = useCallback(async (id: string, tapoPlugIp: string | null) => {
    await api.setDeviceTapoPlugIp(id, tapoPlugIp);
    await refreshDevices();
  }, [refreshDevices]);

  // Catches and toasts its own failure (same reasoning as setDeviceIp above) — a
  // missing plug IP or Tapo account is a real, expected failure mode here (the hub
  // rejects with a message naming which one), not worth an unhandled rejection.
  const tapoPowerCycle = useCallback(async (device: Device) => {
    try {
      await api.tapoPowerCycle(device.id);
      showToast(`${device.name}'s power cycled`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : `Could not power cycle ${device.name}`);
    }
  }, [showToast]);

  const addDevicePowerSchedule = useCallback(async (deviceId: string, schedule: Omit<PowerSchedule, 'id'>) => {
    const s = await api.addDevicePowerSchedule(deviceId, schedule);
    await refreshDevices();
    return s;
  }, [refreshDevices]);

  const removeDevicePowerSchedule = useCallback(async (deviceId: string, scheduleId: string) => {
    await api.removeDevicePowerSchedule(deviceId, scheduleId);
    await refreshDevices();
  }, [refreshDevices]);

  // Mirrors duplicateEvent's own reasoning — no dedicated backend endpoint needed.
  const duplicateDeviceEvent = useCallback(async (deviceId: string, eventId: string) => {
    const device = devices.find((d) => d.id === deviceId);
    const event = device?.events.find((e) => e.id === eventId);
    if (!event) return;
    await api.addDeviceEvent(deviceId, {
      name: `${event.name} (copy)`, start: event.start, end: event.end, libIds: [...event.libIds],
      startTime: event.startTime, endTime: event.endTime,
      daysOfWeek: event.daysOfWeek ? [...event.daysOfWeek] : undefined,
    });
    await refreshDevices();
    showToast('Event duplicated');
  }, [devices, refreshDevices, showToast]);

  const removeDevice = useCallback(async (id: string) => {
    const device = devices.find((d) => d.id === id);
    if (!window.confirm(`Remove "${device?.name ?? 'this screen'}"? It will be unpaired from the hub and go back to showing its pairing code. You can pair it again later.`)) return;
    await api.removeDevice(id);
    await refreshDevices();
    showToast(`${device?.name ?? 'Screen'} removed`);
  }, [devices, refreshDevices, showToast]);

  // A real hardware reboot now (see pi-player/src/agent.ts's /restart handler),
  // not just a quick process bounce — confirmed here, centrally, so every button
  // that calls this (Home's device card, Settings' per-screen row) gets the same
  // prompt without each needing its own window.confirm.
  const restartDevice = useCallback(async (device: Device) => {
    if (!window.confirm(`Reboot ${device.name}? The screen will go black for a minute or so while it comes back up.`)) return;
    try {
      await api.restartDevice(device.id);
      showToast(`Rebooting ${device.name}…`);
    } catch {
      // Previously an unreachable screen made this fail silently (unhandled rejection).
      showToast(`Couldn't reach ${device.name} — is it online?`);
    }
  }, [showToast]);

  const flashDevice = useCallback(async (device: Device) => {
    try {
      await api.flashDevice(device.id);
      showToast(`Identifying ${device.name}…`);
    } catch {
      showToast(`Couldn't reach ${device.name} — is it online?`);
    }
  }, [showToast]);

  // ---- Batch actions on several screens at once (Home's select mode) ----
  // Confirmation happens in Home's BatchConfirmDialog (it lists every screen the
  // action will hit), so these just run and report one summary toast instead of
  // one toast per screen.
  const identifyDevices = useCallback(async (list: Device[]) => {
    const failed = await runForEach(list, (d) => api.flashDevice(d.id));
    showToast(failed ? `Identifying ${list.length - failed} of ${list.length} — ${failed} unreachable` : `Identifying ${list.length} screens…`);
  }, [showToast]);

  const restartDevices = useCallback(async (list: Device[]) => {
    const failed = await runForEach(list, (d) => api.restartDevice(d.id));
    showToast(failed ? `Rebooting ${list.length - failed} of ${list.length} — ${failed} unreachable` : `Rebooting ${list.length} screens…`);
  }, [showToast]);

  const summary = (verb: string, total: number, failed: number, unit = 'unreachable') =>
    failed ? `${verb} ${total - failed} of ${total} — ${failed} ${unit}` : `${verb} ${total} screen${total === 1 ? '' : 's'}…`;

  const updateDevices = useCallback(async (list: Device[]) => {
    const failed = await runForEach(list, (d) => api.updateDevice(d.id));
    await Promise.all([refreshDevices(), refreshUpdateLog()]);
    showToast(summary('Updating', list.length, failed, 'failed'));
  }, [refreshDevices, refreshUpdateLog, showToast]);

  const reprovisionDevices = useCallback(async (list: Device[]) => {
    const failed = await runForEach(list, (d) => api.reprovisionDevice(d.id));
    await Promise.all([refreshDevices(), refreshUpdateLog()]);
    showToast(summary('Re-provisioning', list.length, failed, 'failed'));
  }, [refreshDevices, refreshUpdateLog, showToast]);

  const powerCycleDevices = useCallback(async (list: Device[]) => {
    const failed = await runForEach(list, (d) => api.tapoPowerCycle(d.id));
    showToast(summary('Power cycling', list.length, failed, 'failed'));
  }, [showToast]);

  const clearUsbOverrides = useCallback(async (list: Device[]) => {
    const failed = await runForEach(list, (d) => api.clearUsbOverride(d.id));
    await refreshDevices();
    showToast(summary('Cleared USB override on', list.length, failed));
  }, [refreshDevices, showToast]);

  const setVideoQualityForDevices = useCallback(async (ids: string[], videoQuality: 'auto' | 'full') => {
    await Promise.all(ids.map((id) => api.setDeviceVideoQuality(id, videoQuality)));
    await refreshDevices();
    showToast(`${videoQuality === 'full' ? 'Full resolution' : 'Optimised video'} set on ${ids.length} screen${ids.length === 1 ? '' : 's'}`);
  }, [refreshDevices, showToast]);

  /** One at a time, so two screens swapping addresses don't trip the hub's duplicate-IP check halfway. Resolves to the error messages of any that failed. */
  const setDeviceIps = useCallback(async (changes: { device: Device; ip: string }[]) => {
    const errors: string[] = [];
    for (const { device, ip } of changes) {
      try {
        await api.setDeviceIp(device.id, ip);
      } catch (err) {
        errors.push(`${device.name}: ${err instanceof Error ? err.message : 'could not save'}`);
      }
    }
    await refreshDevices();
    showToast(errors.length ? `Saved ${changes.length - errors.length} of ${changes.length} IPs — ${errors.join('; ')}` : `Saved ${changes.length} IP address${changes.length === 1 ? '' : 'es'}`);
    return errors;
  }, [refreshDevices, showToast]);

  const moveDevices = useCallback(async (ids: string[], groupId: string | null) => {
    await Promise.all(ids.map(async (id) => {
      await keepLocationOnUngroup(id, groupId);
      await api.moveDevice(id, groupId);
    }));
    await refreshDevices();
    showToast(`Moved ${ids.length} screen${ids.length === 1 ? '' : 's'}`);
  }, [keepLocationOnUngroup, refreshDevices, showToast]);

  const removeDevices = useCallback(async (ids: string[]) => {
    await Promise.all(ids.map((id) => api.removeDevice(id)));
    await refreshDevices();
    showToast(`Removed ${ids.length} screen${ids.length === 1 ? '' : 's'}`);
    return true;
  }, [refreshDevices, showToast]);

  // Just a passthrough for the preview dialog — no app state to refresh, same
  // reasoning as listNdiSources above.
  const previewDevice = useCallback((id: string): Promise<DevicePreview> => api.previewDevice(id), []);

  // Also a passthrough — DevicePreviewDialog.tsx calls this directly and handles
  // its own errors/toast, the same way it already does for previewDevice above;
  // there's no app state here to refresh either (the current page of a PDF is
  // purely the Pi's own ephemeral runtime state, never reported back to the hub).
  const jumpDevicePdfPage = useCallback((id: string, page: number): Promise<void> => api.jumpDevicePdfPage(id, page), []);

  // Unlike flashDevice/restartDevice above, these catch and toast their own
  // failures rather than leaving an unhandled rejection: the single most likely
  // failure — a screen that hasn't been re-provisioned since this capability
  // shipped — is a near-certainty on the very first click for every
  // already-deployed screen, not a rare edge case, so it needs to be visible
  // rather than silent.
  const updateDevice = useCallback(async (device: Device) => {
    try {
      await api.updateDevice(device.id);
      showToast(`Updating ${device.name}… this can take up to a minute.`);
      // Picks up updateStatus: 'updating' right away rather than waiting for the
      // next 4s poll — the whole point of this call is to show a live status
      // instead of just the toast above, which used to be the only feedback.
      await Promise.all([refreshDevices(), refreshUpdateLog()]);
    } catch (err) {
      showToast(err instanceof Error ? err.message : `Could not update ${device.name}`);
    }
  }, [showToast, refreshDevices, refreshUpdateLog]);

  const reprovisionDevice = useCallback(async (device: Device) => {
    try {
      await api.reprovisionDevice(device.id);
      showToast(`Re-provisioning ${device.name}… it will reboot shortly.`);
      await Promise.all([refreshDevices(), refreshUpdateLog()]);
    } catch (err) {
      showToast(err instanceof Error ? err.message : `Could not re-provision ${device.name}`);
    }
  }, [showToast, refreshDevices, refreshUpdateLog]);

  // Bulk fast-path update, skipping devices already known offline (no point
  // spending a round trip on a screen that can't answer). Deliberately calls
  // api.updateDevice directly rather than the single-device updateDevice above —
  // that one shows its own toast per call, which would just overwrite itself N
  // times in a row here. Returns the full per-screen breakdown (null if there was
  // nothing to do) rather than just a toast, so the caller can show exactly which
  // screens succeeded and which failed and why — see UpdateResultsDialog.tsx.
  const updateAllDevices = useCallback(async (): Promise<UpdateResult[] | null> => {
    const targets = devices.filter((d) => d.status === 'online' && d.kind === 'pi');
    if (targets.length === 0) {
      showToast('No online screens to update.');
      return null;
    }
    const settled = await Promise.allSettled(targets.map((d) => api.updateDevice(d.id)));
    // Same reasoning as updateDevice's own refreshDevices call above — picks up
    // every successfully-triggered screen's updateStatus: 'updating' right away.
    await Promise.all([refreshDevices(), refreshUpdateLog()]);
    return targets.map((device, i) => {
      const outcome = settled[i];
      return {
        device,
        error: outcome.status === 'rejected' ? (outcome.reason instanceof Error ? outcome.reason.message : String(outcome.reason)) : null,
      };
    });
  }, [devices, showToast, refreshDevices, refreshUpdateLog]);

  // Settings screen's "Advanced" section — same bulk shape as updateAllDevices
  // above, just the full re-provision path (system packages, boot config, a
  // reboot) instead of the fast app-only update. Kept separate rather than a
  // shared helper since the two already don't share an api call, and tucking
  // this one behind "Advanced" (plus its own confirm prompt) is deliberate: every
  // targeted screen reboots, which is far more disruptive to do by accident
  // across a whole fleet than the fast update path above.
  const reprovisionAllDevices = useCallback(async (): Promise<UpdateResult[] | null> => {
    const targets = devices.filter((d) => d.status === 'online' && d.kind === 'pi');
    if (targets.length === 0) {
      showToast('No online screens to re-provision.');
      return null;
    }
    const settled = await Promise.allSettled(targets.map((d) => api.reprovisionDevice(d.id)));
    await Promise.all([refreshDevices(), refreshUpdateLog()]);
    return targets.map((device, i) => {
      const outcome = settled[i];
      return {
        device,
        error: outcome.status === 'rejected' ? (outcome.reason instanceof Error ? outcome.reason.message : String(outcome.reason)) : null,
      };
    });
  }, [devices, showToast, refreshDevices, refreshUpdateLog]);

  // Same "Advanced" section, same bulk shape again — a plain reboot (see
  // restartDevice above) across every online screen at once, with no update_events
  // logging of its own (a restart isn't an Update/Re-provision, just a reboot) so
  // this skips refreshUpdateLog unlike the two bulk actions above.
  const restartAllDevices = useCallback(async (): Promise<UpdateResult[] | null> => {
    const targets = devices.filter((d) => d.status === 'online' && d.kind === 'pi');
    if (targets.length === 0) {
      showToast('No online screens to restart.');
      return null;
    }
    const settled = await Promise.allSettled(targets.map((d) => api.restartDevice(d.id)));
    await refreshDevices();
    return targets.map((device, i) => {
      const outcome = settled[i];
      return {
        device,
        error: outcome.status === 'rejected' ? (outcome.reason instanceof Error ? outcome.reason.message : String(outcome.reason)) : null,
      };
    });
  }, [devices, showToast, refreshDevices]);

  const setDeviceAnnouncement = useCallback(async (id: string, announcementId: string | null) => {
    await api.setDeviceAnnouncement(id, announcementId);
    await refreshDevices();
  }, [refreshDevices]);

  const toggleDeviceAnnouncement = useCallback(async (id: string) => {
    await api.toggleDeviceAnnouncement(id);
    await refreshDevices();
  }, [refreshDevices]);

  const setDeviceVideoQuality = useCallback(async (id: string, videoQuality: 'auto' | 'full') => {
    await api.setDeviceVideoQuality(id, videoQuality);
    await refreshDevices();
  }, [refreshDevices]);

  const setDeviceOfflineAlertsMuted = useCallback(async (id: string, muted: boolean, deviceName?: string) => {
    await api.setDeviceOfflineAlertsMuted(id, muted);
    await refreshDevices();
    showToast(muted ? `Offline alerts muted for ${deviceName ?? 'this screen'}` : `Offline alerts unmuted for ${deviceName ?? 'this screen'}`);
  }, [refreshDevices, showToast]);

  const scanNetwork = useCallback((subnetHint?: string): Promise<DiscoveredDevice[]> => api.scanNetwork(subnetHint), []);

  // ---- Backup / restore ----
  const exportBackup = useCallback((): Promise<Backup> => api.exportBackup(), []);
  const importBackup = useCallback(async (backup: Backup) => {
    await api.importBackup(backup);
  }, []);

  return {
    loaded,
    library,
    groups,
    devices,
    folders,
    locations,
    roomsData,
    hubVersion,
    updateLog,
    actionLog,
    safetyHold,
    setSafetyHold,
    blackoutAllActive,
    offlineAlertMinutes,
    setOfflineAlertMinutes,
    savedHubNetworks,
    setSavedHubNetworks,
    tapoEmail,
    tapoConfigured,
    setTapoAccount,
    clearTapoAccount,
    scanTapoDevices,
    updateHub,
    toast,
    showToast,
    addImage,
    addVideo,
    addPdf,
    addPptx,
    addAnnouncement,
    addClock,
    addNdiSource,
    listNdiSources,
    setNdiSourceName,
    addTflStatus,
    searchTflStations,
    addTflArrivals,
    setTflModes,
    setTflStations,
    setItemDuration,
    renameLibraryItem,
    reorderLibrary,
    setLibraryItemTags,
    setLibraryItemFolder,
    identifyDevices,
    restartDevices,
    moveDevices,
    removeDevices,
    updateDevices,
    reprovisionDevices,
    powerCycleDevices,
    clearUsbOverrides,
    setVideoQualityForDevices,
    setDeviceIps,
    removeLibraryItem,
    removeLibraryItems,
    setLibraryItemsLocked,
    clearUnusedLibrary,
    addFolder,
    renameFolder,
    moveFolder,
    removeFolder,
    addLocation,
    renameLocation,
    deleteLocation,
    reorderLocations,
    addGroup,
    renameGroup,
    setGroupLocation,
    deleteGroup,
    reorderGroups,
    addToDefaultPlaylist,
    removeFromDefaultPlaylist,
    reorderDefaultPlaylist,
    addEvent,
    updateEvent,
    removeEvent,
    duplicateEvent,
    setForcedPlaylist,
    addToForcedPlaylist,
    removeFromForcedPlaylist,
    reorderForcedPlaylist,
    forceContentAllScreens,
    setForcedAnnouncement,
    forceAnnouncementAllScreens,
    setGroupBlackout,
    blackoutAllScreens,
    forceContentForDevices,
    blackoutForDevices,
    addAnnouncementSchedule,
    removeAnnouncementSchedule,
    pairDevice,
    pairBrowserScreen,
    getScreenLink,
    setDeviceRoom,
    addRoom,
    updateRoom,
    deleteRoom,
    setIvvySpaceIgnored,
    setRoomFeedUrl,
    testRoomFeed,
    setBookingText,
    scenesData,
    addScene,
    updateScene,
    deleteScene,
    applyScene,
    displayHours,
    setDisplayHours,
    renameDevice,
    moveDevice,
    setDeviceLocation,
    setDeviceIp,
    setDeviceTapoPlugIp,
    tapoPowerCycle,
    addDevicePowerSchedule,
    removeDevicePowerSchedule,
    reorderDevices,
    removeDevice,
    restartDevice,
    flashDevice,
    previewDevice,
    jumpDevicePdfPage,
    updateDevice,
    reprovisionDevice,
    updateAllDevices,
    reprovisionAllDevices,
    restartAllDevices,
    setDeviceAnnouncement,
    toggleDeviceAnnouncement,
    setDeviceVideoQuality,
    setDeviceOfflineAlertsMuted,
    setDeviceForcedPlaylist,
    addToDeviceForcedPlaylist,
    removeFromDeviceForcedPlaylist,
    reorderDeviceForcedPlaylist,
    setDeviceBlackout,
    clearUsbOverride,
    setDeviceDefaultPlaylist,
    addToDeviceDefaultPlaylist,
    removeFromDeviceDefaultPlaylist,
    reorderDeviceDefaultPlaylist,
    addDeviceEvent,
    updateDeviceEvent,
    removeDeviceEvent,
    duplicateDeviceEvent,
    scanNetwork,
    exportBackup,
    importBackup,
  };
}

export type AppState = ReturnType<typeof useAppState>;

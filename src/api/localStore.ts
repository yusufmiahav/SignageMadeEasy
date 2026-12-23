import type { ActionEvent, AnnouncementSchedule, AppData, Backup, Device, DeviceStatus, Folder, Group, LibraryItem, Location, PowerSchedule, RoomsData, SavedHubNetwork, ScheduleEvent, TapoScanResult, TflStationConfig, TflStationResult, UpdateEvent } from './types';
import { libraryUsage } from './libraryUsage';
import type { DevicePreview, DiscoveredDevice, SignageApiClient } from './client';

const STORAGE_KEY = 'signagemadeeasy.data.v1';

function uid(prefix: string): string {
  return `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function formatDuration(seconds: number): string {
  const s = Math.round(seconds);
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${String(rem).padStart(2, '0')}`;
}

// Rooms follow a booking feed that only a hub can poll, and a browser-only screen has
// to load its page from one, so neither means anything in standalone mode.
function needsHub(): never {
  throw new Error('This needs a real hub — not available in standalone mode');
}

/** Fills in fields added since this device was saved or backed up. */
function withRoomDefaults(device: Device): Device {
  return { ...device, kind: device.kind ?? 'pi', roomId: null, roomStatus: null };
}

function emptyData(): AppData {
  return { library: [], groups: [], devices: [], folders: [], locations: [] };
}

function load(): AppData {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return emptyData();
    const parsed = JSON.parse(raw) as Partial<AppData>;
    // folders/locations are optional here since data saved before those features
    // existed has no such key — defaults to none, same as every other
    // field-added-later in this file.
    return {
      library: parsed.library ?? [], groups: parsed.groups ?? [], devices: (parsed.devices ?? []).map(withRoomDefaults),
      folders: parsed.folders ?? [], locations: parsed.locations ?? [],
    };
  } catch {
    return emptyData();
  }
}

function save(data: AppData): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
}

// Kept as its own localStorage entry rather than a field on AppData — a hub-wide
// setting like this isn't user content, so it has no business in a Backup
// export/import any more than the hub's own SIGNAGE_PIN would. Standalone mode has
// no real Pi to actually apply this to; the toggle still works (and persists) for
// UI consistency with the hub-backed client.
const SETTINGS_KEY = 'signagemadeeasy.settings.v1';

interface BlackoutAllSnapshot {
  groups: Record<string, boolean>;
  devices: Record<string, boolean>;
}

interface StoredSettings {
  safetyHold: boolean;
  savedHubNetworks: SavedHubNetwork[];
  offlineAlertMinutes: number;
  /** null when no "Blackout (all screens)" is currently engaged — see setBlackoutAllActive. */
  blackoutAllSnapshot: BlackoutAllSnapshot | null;
  tapoEmail: string | null;
  tapoPassword: string | null;
}

function loadSettings(): StoredSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<StoredSettings>;
      return {
        safetyHold: parsed.safetyHold ?? true,
        savedHubNetworks: parsed.savedHubNetworks ?? [],
        offlineAlertMinutes: parsed.offlineAlertMinutes ?? 15,
        blackoutAllSnapshot: parsed.blackoutAllSnapshot ?? null,
        tapoEmail: parsed.tapoEmail ?? null,
        tapoPassword: parsed.tapoPassword ?? null,
      };
    }
  } catch {
    // Fall through to the default below.
  }
  return { safetyHold: true, savedHubNetworks: [], offlineAlertMinutes: 15, blackoutAllSnapshot: null, tapoEmail: null, tapoPassword: null };
}

function saveSettings(settings: StoredSettings): void {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
}

function readImageThumb(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

function readVideoDuration(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement('video');
    video.preload = 'metadata';
    video.onloadedmetadata = () => {
      URL.revokeObjectURL(url);
      resolve(formatDuration(video.duration));
    };
    video.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Could not read video metadata'));
    };
    video.src = url;
  });
}

async function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

class LocalStoreClient implements SignageApiClient {
  private data: AppData = load();

  private persist() {
    save(this.data);
  }

  // ---- Library ----
  async listLibrary(): Promise<LibraryItem[]> {
    // A fresh array reference every call, even though internal mutations happen in
    // place — otherwise React's setState bails out on reference equality and a
    // refresh silently no-ops when nothing else happens to trigger a re-render.
    return [...this.data.library];
  }

  async addImage(file: File): Promise<LibraryItem> {
    const thumb = await readImageThumb(file);
    const item: LibraryItem = { id: uid('l'), name: file.name, type: 'image', size: formatBytes(file.size), thumb, tags: [], createdAt: Date.now() };
    this.data.library.push(item);
    this.persist();
    return item;
  }

  async addVideo(file: File): Promise<LibraryItem> {
    const duration = await readVideoDuration(file);
    const item: LibraryItem = { id: uid('l'), name: file.name, type: 'video', size: formatBytes(file.size), duration, tags: [], createdAt: Date.now() };
    this.data.library.push(item);
    this.persist();
    return item;
  }

  async addPdf(file: File): Promise<LibraryItem> {
    const item: LibraryItem = { id: uid('l'), name: file.name, type: 'pdf', size: formatBytes(file.size), tags: [], createdAt: Date.now() };
    this.data.library.push(item);
    this.persist();
    return item;
  }

  // No LibreOffice to convert with here — same as addPdf above, this just records
  // the item (no thumb) rather than actually rendering it as a PDF.
  async addPptx(file: File): Promise<LibraryItem> {
    const item: LibraryItem = { id: uid('l'), name: file.name, type: 'pdf', size: formatBytes(file.size), tags: [], createdAt: Date.now() };
    this.data.library.push(item);
    this.persist();
    return item;
  }

  async addAnnouncement(name: string, text: string): Promise<LibraryItem> {
    const item: LibraryItem = { id: uid('l'), name: name.trim() || 'Announcement', type: 'announcement', text, tags: [], createdAt: Date.now() };
    this.data.library.push(item);
    this.persist();
    return item;
  }

  async addClock(name: string): Promise<LibraryItem> {
    const item: LibraryItem = { id: uid('l'), name: name.trim() || 'Clock', type: 'clock', tags: [], createdAt: Date.now() };
    this.data.library.push(item);
    this.persist();
    return item;
  }

  async addNdiSource(name: string, ndiSourceName: string): Promise<LibraryItem> {
    const item: LibraryItem = { id: uid('l'), name: name.trim() || ndiSourceName.trim(), type: 'ndi', ndiSourceName: ndiSourceName.trim(), tags: [], createdAt: Date.now() };
    this.data.library.push(item);
    this.persist();
    return item;
  }

  // No real Pi to ask in standalone/localStorage mode — same "nothing to discover"
  // answer as every other Pi-only capability this client fakes.
  async listNdiSources(): Promise<string[]> {
    return [];
  }

  async setNdiSourceName(id: string, ndiSourceName: string): Promise<void> {
    const item = this.data.library.find((i) => i.id === id && i.type === 'ndi');
    if (item) item.ndiSourceName = ndiSourceName;
    this.persist();
  }

  async addTflStatus(name: string, tflModes: string[]): Promise<LibraryItem> {
    const item: LibraryItem = { id: uid('l'), name: name.trim() || 'TfL status', type: 'tfl-status', tflModes, tags: [], createdAt: Date.now() };
    this.data.library.push(item);
    this.persist();
    return item;
  }

  // No real hub to query in standalone/localStorage mode — same "nothing to
  // discover" answer as listNdiSources above.
  async searchTflStations(): Promise<TflStationResult[]> {
    return [];
  }

  async addTflArrivals(name: string, tflStations: TflStationConfig[]): Promise<LibraryItem> {
    const item: LibraryItem = {
      id: uid('l'), name: name.trim() || tflStations.map((s) => s.stopPointName).join(', ') || 'TfL arrivals', type: 'tfl-arrivals',
      tflStations,
      tags: [], createdAt: Date.now(),
    };
    this.data.library.push(item);
    this.persist();
    return item;
  }

  async setTflModes(id: string, tflModes: string[]): Promise<void> {
    const item = this.data.library.find((i) => i.id === id && i.type === 'tfl-status');
    if (item) item.tflModes = tflModes;
    this.persist();
  }

  async setTflStations(id: string, tflStations: TflStationConfig[]): Promise<void> {
    const item = this.data.library.find((i) => i.id === id && i.type === 'tfl-arrivals');
    if (item) item.tflStations = tflStations;
    this.persist();
  }

  async setLibraryItemTags(id: string, tags: string[]): Promise<void> {
    const item = this.data.library.find((i) => i.id === id);
    if (item) item.tags = [...new Set(tags.map((t) => t.trim()).filter(Boolean))];
    this.persist();
  }

  async setLibraryItemFolder(id: string, folderId: string | null): Promise<void> {
    const item = this.data.library.find((i) => i.id === id);
    if (item) {
      if (folderId) item.folderId = folderId;
      else delete item.folderId;
    }
    this.persist();
  }

  // ---- Folders ----
  async listFolders(): Promise<Folder[]> {
    return [...this.data.folders];
  }

  async addFolder(name: string, parentId: string | null): Promise<Folder> {
    const folder: Folder = { id: uid('f'), name: name.trim() || 'New folder', parentId, createdAt: Date.now() };
    this.data.folders.push(folder);
    this.persist();
    return folder;
  }

  async renameFolder(id: string, name: string): Promise<void> {
    const folder = this.data.folders.find((f) => f.id === id);
    if (folder && name.trim()) folder.name = name.trim();
    this.persist();
  }

  // Mirrors hub/src/store.ts's wouldCreateCycle — walks newParentId's own ancestor
  // chain looking for `id`, so a folder can never become its own descendant.
  private wouldCreateCycle(id: string, newParentId: string | null): boolean {
    let current = newParentId;
    while (current != null) {
      if (current === id) return true;
      current = this.data.folders.find((f) => f.id === current)?.parentId ?? null;
    }
    return false;
  }

  async moveFolder(id: string, parentId: string | null): Promise<void> {
    if (this.wouldCreateCycle(id, parentId)) {
      throw new Error("Can't move a folder into its own subfolder");
    }
    const folder = this.data.folders.find((f) => f.id === id);
    if (folder) folder.parentId = parentId;
    this.persist();
  }

  // Never deletes contents — mirrors hub/src/store.ts's removeFolder exactly:
  // subfolders and library items filed directly under it move up to this folder's
  // own parent (or the root, if it had none).
  async removeFolder(id: string): Promise<void> {
    const folder = this.data.folders.find((f) => f.id === id);
    if (!folder) return;
    const parentId = folder.parentId;
    for (const f of this.data.folders) {
      if (f.parentId === id) f.parentId = parentId;
    }
    for (const item of this.data.library) {
      if (item.folderId === id) {
        if (parentId) item.folderId = parentId;
        else delete item.folderId;
      }
    }
    this.data.folders = this.data.folders.filter((f) => f.id !== id);
    this.persist();
  }

  async setItemDuration(id: string, durationSec: number): Promise<void> {
    const item = this.data.library.find((i) => i.id === id && (i.type === 'image' || i.type === 'clock' || i.type === 'ndi' || i.type === 'tfl-status' || i.type === 'tfl-arrivals'));
    if (item && Number.isFinite(durationSec) && durationSec >= 1) item.durationSec = Math.round(durationSec);
    this.persist();
  }

  async renameLibraryItem(id: string, name: string): Promise<void> {
    const item = this.data.library.find((i) => i.id === id);
    if (item && name.trim()) item.name = name.trim();
    this.persist();
  }

  async reorderLibrary(ids: string[]): Promise<void> {
    const byId = new Map(this.data.library.map((item) => [item.id, item]));
    const reordered = ids.map((id) => byId.get(id)).filter((i): i is LibraryItem => !!i);
    const remaining = this.data.library.filter((item) => !ids.includes(item.id));
    this.data.library = [...reordered, ...remaining];
    this.persist();
  }

  async setLibraryItemLocked(id: string, locked: boolean): Promise<void> {
    const item = this.data.library.find((i) => i.id === id);
    if (item) item.locked = locked || undefined;
    this.persist();
  }

  async clearUnusedLibrary(ids: string[]): Promise<{ removed: string[]; kept: string[] }> {
    const usage = libraryUsage(this.data.groups, this.data.devices);
    const removed: string[] = [];
    const kept: string[] = [];
    for (const id of ids) {
      const item = this.data.library.find((i) => i.id === id);
      if (!item || item.locked || usage.has(id)) { kept.push(id); continue; }
      await this.removeLibraryItem(id);
      removed.push(id);
    }
    return { removed, kept };
  }

  async removeLibraryItem(id: string): Promise<void> {
    if (this.data.library.find((i) => i.id === id)?.locked) throw new Error('This item is locked. Unlock it before deleting.');
    this.data.library = this.data.library.filter((i) => i.id !== id);
    for (const g of this.data.groups) {
      g.defaultPlaylist = g.defaultPlaylist.filter((libId) => libId !== id);
      g.events.forEach((e) => (e.libIds = e.libIds.filter((libId) => libId !== id)));
      g.forcedPlaylist = g.forcedPlaylist.filter((libId) => libId !== id);
      g.forcedContentId = g.forcedPlaylist[0] ?? null;
      if (g.forcedAnnouncementId === id) g.forcedAnnouncementId = null;
      g.announcementSchedules = g.announcementSchedules.filter((s) => s.announcementId !== id);
    }
    for (const d of this.data.devices) {
      if (d.announcementId === id) {
        d.announcementId = null;
        d.announcementOn = false;
      }
      d.forcedPlaylist = d.forcedPlaylist.filter((libId) => libId !== id);
      d.forcedContentId = d.forcedPlaylist[0] ?? null;
    }
    this.persist();
  }

  // ---- Locations ----
  async listLocations(): Promise<Location[]> {
    return [...this.data.locations];
  }

  async addLocation(name: string): Promise<Location> {
    const location: Location = { id: uid('loc'), name: name.trim() || 'New location' };
    this.data.locations.push(location);
    this.persist();
    return location;
  }

  async renameLocation(id: string, name: string): Promise<void> {
    const location = this.data.locations.find((l) => l.id === id);
    if (location && name.trim()) location.name = name.trim();
    this.persist();
  }

  // Never deletes anything filed under it — mirrors hub/src/store.ts's
  // removeLocation exactly: groups/devices that referenced it just become un-filed.
  async deleteLocation(id: string): Promise<void> {
    for (const g of this.data.groups) if (g.locationId === id) g.locationId = null;
    for (const d of this.data.devices) if (d.locationId === id) d.locationId = null;
    this.data.locations = this.data.locations.filter((l) => l.id !== id);
    this.persist();
  }

  async reorderLocations(ids: string[]): Promise<void> {
    const byId = new Map(this.data.locations.map((l) => [l.id, l]));
    const reordered = ids.map((id) => byId.get(id)).filter((l): l is Location => !!l);
    const remaining = this.data.locations.filter((l) => !ids.includes(l.id));
    this.data.locations = [...reordered, ...remaining];
    this.persist();
  }

  // ---- Groups ----
  async listGroups(): Promise<Group[]> {
    return [...this.data.groups];
  }

  async addGroup(name: string, locationId: string | null = null): Promise<Group> {
    const group: Group = {
      id: uid('g'), name: name.trim() || 'New group', locationId, defaultPlaylist: [], events: [],
      forcedPlaylist: [], forcedContentId: null, forcedAnnouncementId: null, announcementSchedules: [], blackout: false,
    };
    this.data.groups.push(group);
    this.persist();
    return group;
  }

  async renameGroup(id: string, name: string): Promise<void> {
    const group = this.data.groups.find((g) => g.id === id);
    if (group && name.trim()) group.name = name.trim();
    this.persist();
  }

  async setGroupLocation(id: string, locationId: string | null): Promise<void> {
    const group = this.data.groups.find((g) => g.id === id);
    if (group) group.locationId = locationId;
    this.persist();
  }

  async deleteGroup(id: string): Promise<boolean> {
    if (this.data.devices.some((d) => d.groupId === id)) return false;
    this.data.groups = this.data.groups.filter((g) => g.id !== id);
    this.persist();
    return true;
  }

  async reorderGroups(ids: string[]): Promise<void> {
    const byId = new Map(this.data.groups.map((g) => [g.id, g]));
    const reordered = ids.map((id) => byId.get(id)).filter((g): g is Group => !!g);
    const remaining = this.data.groups.filter((g) => !ids.includes(g.id));
    this.data.groups = [...reordered, ...remaining];
    this.persist();
  }

  async setGroupBlackout(groupId: string, blackout: boolean): Promise<void> {
    const group = this.data.groups.find((g) => g.id === groupId);
    if (group) group.blackout = blackout;
    this.persist();
  }

  async setDefaultPlaylist(groupId: string, libIds: string[]): Promise<void> {
    const group = this.data.groups.find((g) => g.id === groupId);
    if (group) group.defaultPlaylist = libIds;
    this.persist();
  }

  async addToDefaultPlaylist(groupId: string, libIds: string[]): Promise<void> {
    const group = this.data.groups.find((g) => g.id === groupId);
    if (group) group.defaultPlaylist = [...group.defaultPlaylist, ...libIds.filter((id) => !group.defaultPlaylist.includes(id))];
    this.persist();
  }

  async removeFromDefaultPlaylist(groupId: string, libId: string): Promise<void> {
    const group = this.data.groups.find((g) => g.id === groupId);
    if (group) group.defaultPlaylist = group.defaultPlaylist.filter((id) => id !== libId);
    this.persist();
  }

  async reorderDefaultPlaylist(groupId: string, libId: string, direction: 'up' | 'down'): Promise<void> {
    const group = this.data.groups.find((g) => g.id === groupId);
    if (!group) return;
    const idx = group.defaultPlaylist.indexOf(libId);
    const swapWith = direction === 'up' ? idx - 1 : idx + 1;
    if (idx < 0 || swapWith < 0 || swapWith >= group.defaultPlaylist.length) return;
    const list = [...group.defaultPlaylist];
    [list[idx], list[swapWith]] = [list[swapWith], list[idx]];
    group.defaultPlaylist = list;
    this.persist();
  }

  async addEvent(groupId: string, event: Omit<ScheduleEvent, 'id'>): Promise<ScheduleEvent> {
    const group = this.data.groups.find((g) => g.id === groupId);
    const ev: ScheduleEvent = { id: uid('e'), ...event };
    if (group) group.events.push(ev);
    this.persist();
    return ev;
  }

  async updateEvent(groupId: string, eventId: string, event: Omit<ScheduleEvent, 'id'>): Promise<void> {
    const owner = this.data.groups.find((x) => x.id === groupId);
    if (!owner?.events.some((e) => e.id === eventId)) throw new Error('That event no longer exists');
    owner.events = owner.events.map((e) => (e.id === eventId ? { id: eventId, ...event } : e));
    this.persist();
  }

  async removeEvent(groupId: string, eventId: string): Promise<void> {
    const group = this.data.groups.find((g) => g.id === groupId);
    if (group) group.events = group.events.filter((e) => e.id !== eventId);
    this.persist();
  }

  async setForcedContent(groupId: string, libId: string | null): Promise<void> {
    return this.setForcedPlaylist(groupId, libId ? [libId] : []);
  }

  async setForcedPlaylist(groupId: string, libIds: string[]): Promise<void> {
    const group = this.data.groups.find((g) => g.id === groupId);
    if (group) {
      group.forcedPlaylist = libIds;
      group.forcedContentId = libIds[0] ?? null;
    }
    this.persist();
  }

  async addToForcedPlaylist(groupId: string, libIds: string[]): Promise<void> {
    const group = this.data.groups.find((g) => g.id === groupId);
    if (group) return this.setForcedPlaylist(groupId, [...group.forcedPlaylist, ...libIds.filter((id) => !group.forcedPlaylist.includes(id))]);
  }

  async removeFromForcedPlaylist(groupId: string, libId: string): Promise<void> {
    const group = this.data.groups.find((g) => g.id === groupId);
    if (group) return this.setForcedPlaylist(groupId, group.forcedPlaylist.filter((id) => id !== libId));
  }

  async reorderForcedPlaylist(groupId: string, libId: string, direction: 'up' | 'down'): Promise<void> {
    const group = this.data.groups.find((g) => g.id === groupId);
    if (!group) return;
    const idx = group.forcedPlaylist.indexOf(libId);
    const swapWith = direction === 'up' ? idx - 1 : idx + 1;
    if (idx < 0 || swapWith < 0 || swapWith >= group.forcedPlaylist.length) return;
    const list = [...group.forcedPlaylist];
    [list[idx], list[swapWith]] = [list[swapWith], list[idx]];
    return this.setForcedPlaylist(groupId, list);
  }

  async setForcedAnnouncement(groupId: string, announcementId: string | null): Promise<void> {
    const group = this.data.groups.find((g) => g.id === groupId);
    if (group) group.forcedAnnouncementId = announcementId;
    this.persist();
  }

  async addAnnouncementSchedule(groupId: string, schedule: Omit<AnnouncementSchedule, 'id'>): Promise<AnnouncementSchedule> {
    const group = this.data.groups.find((g) => g.id === groupId);
    const s: AnnouncementSchedule = { id: uid('as'), ...schedule };
    if (group) group.announcementSchedules.push(s);
    this.persist();
    return s;
  }

  async removeAnnouncementSchedule(groupId: string, scheduleId: string): Promise<void> {
    const group = this.data.groups.find((g) => g.id === groupId);
    if (group) group.announcementSchedules = group.announcementSchedules.filter((s) => s.id !== scheduleId);
    this.persist();
  }

  // ---- Devices ----
  async listDevices(): Promise<Device[]> {
    return [...this.data.devices];
  }

  // hubUrl is a no-op here — there's no real hub/Pi handshake to hand an address
  // to in standalone/localStorage mode, only accepted so this stays call-compatible
  // with httpClient's pairDevice.
  async pairDevice(input: { name: string; ip: string; groupId: string | null; locationId?: string | null; status?: DeviceStatus; hubUrl?: string }): Promise<Device> {
    if (this.data.devices.some((d) => d.ip === input.ip)) {
      throw new Error(`A screen is already paired at ${input.ip}`);
    }
    const device: Device = {
      id: uid('d'),
      name: input.name,
      ip: input.ip,
      mac: null,
      status: input.status ?? 'online',
      groupId: input.groupId,
      locationId: input.locationId ?? null,
      announcementId: null,
      announcementOn: false,
      videoQuality: 'auto',
      forcedPlaylist: [],
      forcedContentId: null,
      blackout: false,
      defaultPlaylist: [],
      events: [],
      offlineAlertsMuted: false,
      // No real Pi in standalone mode to ever report a second output — every
      // device here is permanently output 1, not dual-output-capable.
      outputIndex: 1,
      dualOutputCapable: false,
      tapoPlugIp: null,
      powerSchedules: [],
      kind: 'pi',
      roomId: null,
      roomStatus: null,
    };
    this.data.devices.push(device);
    this.persist();
    return device;
  }

  async renameDevice(id: string, name: string): Promise<void> {
    const device = this.data.devices.find((d) => d.id === id);
    if (device && name.trim()) device.name = name.trim();
    this.persist();
  }

  async moveDevice(id: string, groupId: string | null): Promise<void> {
    const device = this.data.devices.find((d) => d.id === id);
    if (device) device.groupId = groupId;
    this.persist();
  }

  async setDeviceLocation(id: string, locationId: string | null): Promise<void> {
    const device = this.data.devices.find((d) => d.id === id);
    if (device) device.locationId = locationId;
    this.persist();
  }

  // No real Pi to push a /configure call to in standalone mode — just updates
  // the saved record. Always reports reconfigured: false, same "not an error"
  // meaning as the real hub's own degraded case.
  async setDeviceIp(id: string, ip: string): Promise<{ reconfigured: boolean }> {
    const device = this.data.devices.find((d) => d.id === id);
    const trimmed = ip.trim();
    if (!device || !trimmed) return { reconfigured: false };
    // Same uniqueness check as pairDevice's own.
    if (this.data.devices.some((d) => d.id !== id && d.ip === trimmed)) {
      throw new Error(`A screen is already paired at ${trimmed}`);
    }
    device.ip = trimmed;
    this.persist();
    return { reconfigured: false };
  }

  // `ids` is expected to be the complete set of devices in one scope (one group, or
  // the standalone/no-group list) — same contract as the hub's store.reorderDevices.
  // Slot each id from the reorder into that device's old array position so devices
  // outside this scope (a different group entirely) keep their own position untouched.
  async reorderDevices(ids: string[]): Promise<void> {
    const byId = new Map(this.data.devices.map((d) => [d.id, d]));
    const idSet = new Set(ids);
    const reordered = ids.map((id) => byId.get(id)).filter((d): d is Device => !!d);
    let cursor = 0;
    this.data.devices = this.data.devices.map((d) => (idSet.has(d.id) ? reordered[cursor++] : d));
    this.persist();
  }

  async setDeviceForcedContent(id: string, libId: string | null): Promise<void> {
    return this.setDeviceForcedPlaylist(id, libId ? [libId] : []);
  }

  async setDeviceForcedPlaylist(deviceId: string, libIds: string[]): Promise<void> {
    const device = this.data.devices.find((d) => d.id === deviceId);
    if (device) {
      device.forcedPlaylist = libIds;
      device.forcedContentId = libIds[0] ?? null;
    }
    this.persist();
  }

  async addToDeviceForcedPlaylist(deviceId: string, libIds: string[]): Promise<void> {
    const device = this.data.devices.find((d) => d.id === deviceId);
    if (device) return this.setDeviceForcedPlaylist(deviceId, [...device.forcedPlaylist, ...libIds.filter((id) => !device.forcedPlaylist.includes(id))]);
  }

  async removeFromDeviceForcedPlaylist(deviceId: string, libId: string): Promise<void> {
    const device = this.data.devices.find((d) => d.id === deviceId);
    if (device) return this.setDeviceForcedPlaylist(deviceId, device.forcedPlaylist.filter((id) => id !== libId));
  }

  async reorderDeviceForcedPlaylist(deviceId: string, libId: string, direction: 'up' | 'down'): Promise<void> {
    const device = this.data.devices.find((d) => d.id === deviceId);
    if (!device) return;
    const idx = device.forcedPlaylist.indexOf(libId);
    const swapWith = direction === 'up' ? idx - 1 : idx + 1;
    if (idx < 0 || swapWith < 0 || swapWith >= device.forcedPlaylist.length) return;
    const list = [...device.forcedPlaylist];
    [list[idx], list[swapWith]] = [list[swapWith], list[idx]];
    return this.setDeviceForcedPlaylist(deviceId, list);
  }

  async setDeviceBlackout(id: string, blackout: boolean): Promise<void> {
    const device = this.data.devices.find((d) => d.id === id);
    if (device) device.blackout = blackout;
    this.persist();
  }

  async clearUsbOverride(): Promise<void> {
    // No real Pi/USB port in standalone mode — usbOverrideActive is never true here.
  }

  async setDeviceDefaultPlaylist(deviceId: string, libIds: string[]): Promise<void> {
    const device = this.data.devices.find((d) => d.id === deviceId);
    if (device) device.defaultPlaylist = libIds;
    this.persist();
  }

  async addToDeviceDefaultPlaylist(deviceId: string, libIds: string[]): Promise<void> {
    const device = this.data.devices.find((d) => d.id === deviceId);
    if (device) device.defaultPlaylist = [...device.defaultPlaylist, ...libIds.filter((id) => !device.defaultPlaylist.includes(id))];
    this.persist();
  }

  async removeFromDeviceDefaultPlaylist(deviceId: string, libId: string): Promise<void> {
    const device = this.data.devices.find((d) => d.id === deviceId);
    if (device) device.defaultPlaylist = device.defaultPlaylist.filter((id) => id !== libId);
    this.persist();
  }

  async reorderDeviceDefaultPlaylist(deviceId: string, libId: string, direction: 'up' | 'down'): Promise<void> {
    const device = this.data.devices.find((d) => d.id === deviceId);
    if (!device) return;
    const idx = device.defaultPlaylist.indexOf(libId);
    const swapWith = direction === 'up' ? idx - 1 : idx + 1;
    if (idx < 0 || swapWith < 0 || swapWith >= device.defaultPlaylist.length) return;
    const list = [...device.defaultPlaylist];
    [list[idx], list[swapWith]] = [list[swapWith], list[idx]];
    device.defaultPlaylist = list;
    this.persist();
  }

  async addDeviceEvent(deviceId: string, event: Omit<ScheduleEvent, 'id'>): Promise<ScheduleEvent> {
    const device = this.data.devices.find((d) => d.id === deviceId);
    const ev: ScheduleEvent = { id: uid('e'), ...event };
    if (device) device.events.push(ev);
    this.persist();
    return ev;
  }

  async updateDeviceEvent(deviceId: string, eventId: string, event: Omit<ScheduleEvent, 'id'>): Promise<void> {
    const owner = this.data.devices.find((x) => x.id === deviceId);
    if (!owner?.events.some((e) => e.id === eventId)) throw new Error('That event no longer exists');
    owner.events = owner.events.map((e) => (e.id === eventId ? { id: eventId, ...event } : e));
    this.persist();
  }

  async removeDeviceEvent(deviceId: string, eventId: string): Promise<void> {
    const device = this.data.devices.find((d) => d.id === deviceId);
    if (device) device.events = device.events.filter((e) => e.id !== eventId);
    this.persist();
  }

  async removeDevice(id: string): Promise<void> {
    this.data.devices = this.data.devices.filter((d) => d.id !== id);
    this.persist();
  }

  async restartDevice(): Promise<void> {
    // No real Pi to restart yet — the future hub API will proxy this to the device.
  }

  async setDeviceTapoPlugIp(id: string, tapoPlugIp: string | null): Promise<void> {
    const device = this.data.devices.find((d) => d.id === id);
    if (device) device.tapoPlugIp = tapoPlugIp;
    this.persist();
  }

  // No real Pi/plug to actually cycle in standalone mode — mirrors
  // restartDevice/flashDevice above, just a no-op rather than throwing, so the
  // button doesn't look broken when there's nothing real for it to do yet.
  async tapoPowerCycle(): Promise<void> {}

  async addDevicePowerSchedule(deviceId: string, schedule: Omit<PowerSchedule, 'id'>): Promise<PowerSchedule> {
    const device = this.data.devices.find((d) => d.id === deviceId);
    const s: PowerSchedule = { id: uid('ps'), ...schedule };
    if (device) device.powerSchedules.push(s);
    this.persist();
    return s;
  }

  async removeDevicePowerSchedule(deviceId: string, scheduleId: string): Promise<void> {
    const device = this.data.devices.find((d) => d.id === deviceId);
    if (device) device.powerSchedules = device.powerSchedules.filter((s) => s.id !== scheduleId);
    this.persist();
  }

  async flashDevice(): Promise<void> {
    // No real Pi to flash in standalone mode.
  }

  async jumpDevicePdfPage(): Promise<void> {
    // No real Pi/player session to jump a page on in standalone mode.
  }

  // Unlike flashDevice/restartDevice above, there's no silent no-op that makes sense
  // here — a preview has nothing to show at all in standalone mode, so this throws
  // and lets the dialog surface that instead of rendering a blank image.
  async previewDevice(): Promise<DevicePreview> {
    throw new Error('No real screen to preview in standalone mode');
  }

  async updateDevice(): Promise<void> {
    // No real Pi to update in standalone mode.
  }

  async reprovisionDevice(): Promise<void> {
    // No real Pi to re-provision in standalone mode.
  }

  async getUpdateLog(): Promise<UpdateEvent[]> {
    // Nothing is ever triggered in standalone mode, so there's nothing to log.
    return [];
  }

  async getActionLog(): Promise<ActionEvent[]> {
    // Force-content/blackout changes do take effect in standalone mode (see
    // setGroupBlackout/setForcedPlaylist/setDeviceForcedPlaylist/setDeviceBlackout
    // below) — there's just nothing here persisting a history of when each one
    // happened, unlike the real hub's action_events table.
    return [];
  }

  async getHubVersion(): Promise<{ hubVersion: string | null }> {
    // No real hub in standalone mode — nothing to compare a screen's version against.
    return { hubVersion: null };
  }

  async setDeviceAnnouncement(id: string, announcementId: string | null): Promise<void> {
    const device = this.data.devices.find((d) => d.id === id);
    if (device) {
      device.announcementId = announcementId;
      device.announcementOn = !!announcementId;
    }
    this.persist();
  }

  async toggleDeviceAnnouncement(id: string): Promise<void> {
    const device = this.data.devices.find((d) => d.id === id);
    if (device && device.announcementId) device.announcementOn = !device.announcementOn;
    this.persist();
  }

  async setDeviceVideoQuality(id: string, videoQuality: 'auto' | 'full'): Promise<void> {
    const device = this.data.devices.find((d) => d.id === id);
    if (device) device.videoQuality = videoQuality;
    this.persist();
  }

  async setDeviceOfflineAlertsMuted(id: string, muted: boolean): Promise<void> {
    const device = this.data.devices.find((d) => d.id === id);
    if (device) device.offlineAlertsMuted = muted;
    this.persist();
  }

  // ---- Backup / restore ----
  async exportBackup(): Promise<Backup> {
    return {
      version: 1, exportedAt: new Date().toISOString(),
      library: [...this.data.library], groups: [...this.data.groups], devices: [...this.data.devices],
      folders: [...this.data.folders], locations: [...this.data.locations],
    };
  }

  async importBackup(backup: Backup): Promise<void> {
    // folders/locations are optional on Backup — a backup exported before those
    // features existed has no such array, treated as none rather than rejected.
    // Same reasoning for forcedPlaylist — a backup exported before it existed only
    // has the old single-item forcedContentId, synthesized into a one-element array
    // (mirrors hub/src/store.ts's restoreBackup fallback).
    const groups = backup.groups.map((g) => ({ ...g, forcedPlaylist: g.forcedPlaylist ?? (g.forcedContentId ? [g.forcedContentId] : []) }));
    // Same fallback reasoning, for a backup taken before Tapo plugs existed.
    const devices = backup.devices.map((d) => ({
      ...withRoomDefaults(d), forcedPlaylist: d.forcedPlaylist ?? (d.forcedContentId ? [d.forcedContentId] : []),
      tapoPlugIp: d.tapoPlugIp ?? null, powerSchedules: d.powerSchedules ?? [],
    }));
    this.data = {
      library: backup.library, groups, devices,
      folders: backup.folders ?? [], locations: backup.locations ?? [],
    };
    this.persist();
  }

  // ---- Rooms / browser-only screens ----
  async getRooms(): Promise<RoomsData> {
    return { rooms: [], spaces: [], feed: { configured: false, maskedUrl: null, lastSuccessAt: null, lastError: null, stale: false }, bookings: [] };
  }
  async pairBrowserScreen() { return needsHub(); }
  async getScreenLink() { return needsHub(); }
  async setDeviceRoom() { return needsHub(); }
  async addRoom() { return needsHub(); }
  async updateRoom() { return needsHub(); }
  async deleteRoom() { return needsHub(); }
  async setIvvySpaceIgnored() { return needsHub(); }
  async setRoomFeedUrl() { return needsHub(); }
  async testRoomFeed() { return needsHub(); }
  async setBookingText() { return needsHub(); }
  async getScenes() { return { scenes: [], activeId: null }; }
  async addScene() { return needsHub(); }
  async updateScene() { return needsHub(); }
  async deleteScene() { return needsHub(); }
  async setActiveScene() { return needsHub(); }
  async setDisplayHours() { return needsHub(); }

  // ---- Settings ----
  async getSettings(): Promise<{
    safetyHold: boolean; savedHubNetworks: SavedHubNetwork[]; offlineAlertMinutes: number; blackoutAllActive: boolean;
    tapoEmail: string | null; tapoConfigured: boolean; displayHours: null;
  }> {
    const settings = loadSettings();
    return {
      ...settings, blackoutAllActive: settings.blackoutAllSnapshot != null,
      tapoConfigured: !!(settings.tapoEmail && settings.tapoPassword),
      displayHours: null,
    };
  }

  async setSafetyHold(enabled: boolean): Promise<void> {
    saveSettings({ ...loadSettings(), safetyHold: enabled });
  }

  async setSavedHubNetworks(networks: SavedHubNetwork[]): Promise<void> {
    saveSettings({ ...loadSettings(), savedHubNetworks: networks });
  }

  async setTapoAccount(email: string, password: string): Promise<void> {
    saveSettings({ ...loadSettings(), tapoEmail: email, tapoPassword: password });
  }

  async clearTapoAccount(): Promise<void> {
    saveSettings({ ...loadSettings(), tapoEmail: null, tapoPassword: null });
  }

  // _subnetHint: no real LAN to scan here either, only accepted so this stays
  // call-compatible with httpClient's scanTapoDevices.
  async scanTapoDevices(_subnetHint?: string): Promise<TapoScanResult[]> {
    return [];
  }

  async updateHub(): Promise<void> {}

  async setOfflineAlertMinutes(minutes: number): Promise<void> {
    saveSettings({ ...loadSettings(), offlineAlertMinutes: Math.max(0, Math.round(minutes)) });
  }

  // Mirrors hub/src/store.ts's engageBlackoutAll/restoreFromBlackoutAll — same
  // snapshot-then-restore reasoning, just against this.data.groups/devices directly
  // instead of SQL. No real Pi to actually blank in standalone mode, but the groups'/
  // devices' own blackout fields still drive what the Home screen shows either way.
  async setBlackoutAllActive(active: boolean): Promise<void> {
    const settings = loadSettings();
    if (active) {
      if (settings.blackoutAllSnapshot) return; // already engaged — don't clobber the real snapshot
      const snapshot: BlackoutAllSnapshot = {
        groups: Object.fromEntries(this.data.groups.map((g) => [g.id, g.blackout])),
        devices: Object.fromEntries(this.data.devices.filter((d) => !d.groupId).map((d) => [d.id, d.blackout])),
      };
      for (const group of this.data.groups) group.blackout = true;
      for (const device of this.data.devices) if (!device.groupId) device.blackout = true;
      saveSettings({ ...settings, blackoutAllSnapshot: snapshot });
    } else {
      const snapshot = settings.blackoutAllSnapshot;
      if (!snapshot) return;
      for (const group of this.data.groups) group.blackout = snapshot.groups[group.id] ?? false;
      for (const device of this.data.devices) if (!device.groupId) device.blackout = snapshot.devices[device.id] ?? false;
      saveSettings({ ...settings, blackoutAllSnapshot: null });
    }
    this.persist();
  }

  // ---- Pairing helpers ----
  // subnetHint is a no-op here — standalone/localStorage mode has no real LAN to
  // scan, only accepted so this stays call-compatible with httpClient's scanNetwork.
  async scanNetwork(_subnetHint?: string): Promise<DiscoveredDevice[]> {
    await delay(1300);
    const randOctet = () => 20 + Math.floor(Math.random() * 200);
    return [
      { id: uid('n'), name: 'New Display', ip: `192.168.1.${randOctet()}` },
      { id: uid('n'), name: 'New Display', ip: `192.168.1.${randOctet()}` },
    ];
  }
}

export const localStoreClient: SignageApiClient = new LocalStoreClient();

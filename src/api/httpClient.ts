import type { ActionEvent, AnnouncementSchedule, Backup, Device, DeviceStatus, DisplayHours, FeedTestSession, Folder, Group, LibraryItem, Location, PowerSchedule, Room, RoomFeedStatus, RoomsData, SavedHubNetwork, Scene, ScenesData, ScheduleEvent, ScreenLink, TapoScanResult, TflStationResult, UpdateEvent } from './types';
import type { DevicePreview, DiscoveredDevice, SignageApiClient } from './client';

const BASE_URL = import.meta.env.VITE_API_BASE_URL as string;

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE_URL}${path}`, {
    ...init,
    // Needed for the session cookie (see hub/src/auth.ts) — the default 'same-origin'
    // credentials mode won't send it in dev, where the control app and hub run on
    // different ports/origins.
    credentials: 'include',
    headers: init?.body && !(init.body instanceof FormData) ? { 'Content-Type': 'application/json', ...init.headers } : init?.headers,
  });
  if (!res.ok) {
    // Surfaces the hub's own { error: "..." } body (e.g. duplicate-IP pairing)
    // where available, since "POST /api/devices/pair failed: 409" tells a user
    // nothing actionable.
    const body = await res.json().catch(() => null);
    throw new Error(body?.error || `${init?.method ?? 'GET'} ${path} failed: ${res.status}`);
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

function json(body: unknown): RequestInit {
  return { body: JSON.stringify(body) };
}

// fetch() has no cross-browser way to observe upload (as opposed to download)
// progress, so a real progress bar needs XMLHttpRequest for this one call.
function uploadFile(path: string, file: File, onProgress?: (pct: number) => void): Promise<LibraryItem> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `${BASE_URL}${path}`);
    xhr.withCredentials = true; // send the session cookie — see request()'s credentials: 'include'
    xhr.upload.onprogress = (e) => {
      if (onProgress && e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100));
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve(JSON.parse(xhr.responseText) as LibraryItem);
        return;
      }
      // Mirrors request()'s error handling: surface the hub's own { error: "..." }
      // body where available rather than just a bare status code.
      const body = (() => {
        try { return JSON.parse(xhr.responseText) as { error?: string }; } catch { return null; }
      })();
      reject(new Error(body?.error || `POST ${path} failed: ${xhr.status}`));
    };
    xhr.onerror = () => reject(new Error(`POST ${path} failed: network error`));
    const form = new FormData();
    form.append('file', file);
    xhr.send(form);
  });
}

export const httpClient: SignageApiClient = {
  // Library
  listLibrary: () => request<LibraryItem[]>('/api/library'),
  addImage: (file, onProgress) => uploadFile('/api/library/image', file, onProgress),
  addVideo: (file, onProgress) => uploadFile('/api/library/video', file, onProgress),
  addPdf: (file, onProgress) => uploadFile('/api/library/pdf', file, onProgress),
  addPptx: (file, onProgress) => uploadFile('/api/library/pptx', file, onProgress),
  addAnnouncement: (name, text) => request<LibraryItem>('/api/library/announcement', { method: 'POST', ...json({ name, text }) }),
  addClock: (name) => request<LibraryItem>('/api/library/clock', { method: 'POST', ...json({ name }) }),
  addNdiSource: (name, ndiSourceName) => request<LibraryItem>('/api/library/ndi', { method: 'POST', ...json({ name, ndiSourceName }) }),
  // 502 (device unreachable / not NDI-capable / discovery helper missing) all collapse to
  // an empty list here — see the SignageApiClient comment for why this never throws.
  listNdiSources: (deviceId) => request<{ sources: string[] }>(`/api/devices/${deviceId}/ndi-sources`).then((r) => r.sources).catch(() => []),
  setNdiSourceName: (id, ndiSourceName) => request<void>(`/api/library/${id}`, { method: 'PATCH', ...json({ ndiSourceName }) }),
  addTflStatus: (name, tflModes) => request<LibraryItem>('/api/library/tfl-status', { method: 'POST', ...json({ name, tflModes }) }),
  // Mirrors listNdiSources' never-throws reasoning — a failed/unreachable TfL lookup
  // just leaves AddTflArrivalsDialog's results empty rather than surfacing an error.
  searchTflStations: (query) => request<TflStationResult[]>(`/api/tfl/stations/search?q=${encodeURIComponent(query)}`).catch(() => []),
  addTflArrivals: (name, tflStations) =>
    request<LibraryItem>('/api/library/tfl-arrivals', { method: 'POST', ...json({ name, tflStations }) }),
  setTflModes: (id, tflModes) => request<void>(`/api/library/${id}`, { method: 'PATCH', ...json({ tflModes }) }),
  setTflStations: (id, tflStations) => request<void>(`/api/library/${id}`, { method: 'PATCH', ...json({ tflStations }) }),
  removeLibraryItem: (id) => request<void>(`/api/library/${id}`, { method: 'DELETE' }),
  setLibraryItemLocked: (id, locked) => request<void>(`/api/library/${id}`, { method: 'PATCH', ...json({ locked }) }),
  clearUnusedLibrary: (ids) => request<{ removed: string[]; kept: string[] }>('/api/library/clear-unused', { method: 'POST', ...json({ ids }) }),
  reorderLibrary: (ids) => request<void>('/api/library/reorder', { method: 'PUT', ...json({ ids }) }),
  setItemDuration: (id, durationSec) => request<void>(`/api/library/${id}`, { method: 'PATCH', ...json({ durationSec }) }),
  renameLibraryItem: (id, name) => request<void>(`/api/library/${id}`, { method: 'PATCH', ...json({ name }) }),
  setLibraryItemTags: (id, tags) => request<void>(`/api/library/${id}`, { method: 'PATCH', ...json({ tags }) }),
  setLibraryItemFolder: (id, folderId) => request<void>(`/api/library/${id}`, { method: 'PATCH', ...json({ folderId }) }),

  // Folders
  listFolders: () => request<Folder[]>('/api/folders'),
  addFolder: (name, parentId) => request<Folder>('/api/folders', { method: 'POST', ...json({ name, parentId }) }),
  renameFolder: (id, name) => request<void>(`/api/folders/${id}`, { method: 'PATCH', ...json({ name }) }),
  moveFolder: (id, parentId) => request<void>(`/api/folders/${id}`, { method: 'PATCH', ...json({ parentId }) }),
  removeFolder: (id) => request<void>(`/api/folders/${id}`, { method: 'DELETE' }),

  // Locations
  listLocations: () => request<Location[]>('/api/locations'),
  addLocation: (name) => request<Location>('/api/locations', { method: 'POST', ...json({ name }) }),
  renameLocation: (id, name) => request<void>(`/api/locations/${id}`, { method: 'PATCH', ...json({ name }) }),
  deleteLocation: (id) => request<void>(`/api/locations/${id}`, { method: 'DELETE' }),
  reorderLocations: (ids) => request<void>('/api/locations/reorder', { method: 'PUT', ...json({ ids }) }),

  // Groups
  listGroups: () => request<Group[]>('/api/groups'),
  addGroup: (name, locationId) => request<Group>('/api/groups', { method: 'POST', ...json({ name, locationId }) }),
  renameGroup: (id, name) => request<void>(`/api/groups/${id}`, { method: 'PATCH', ...json({ name }) }),
  setGroupLocation: (id, locationId) => request<void>(`/api/groups/${id}`, { method: 'PATCH', ...json({ locationId }) }),
  deleteGroup: async (id) => {
    const res = await fetch(`${BASE_URL}/api/groups/${id}`, { method: 'DELETE', credentials: 'include' });
    if (res.status === 409) return false;
    if (!res.ok) throw new Error(`DELETE /api/groups/${id} failed: ${res.status}`);
    return true;
  },
  reorderGroups: (ids) => request<void>('/api/groups/reorder', { method: 'PUT', ...json({ ids }) }),
  setDefaultPlaylist: (groupId, libIds) => request<void>(`/api/groups/${groupId}/playlist`, { method: 'PUT', ...json({ libIds }) }),
  addToDefaultPlaylist: (groupId, libIds) => request<void>(`/api/groups/${groupId}/playlist`, { method: 'POST', ...json({ libIds }) }),
  removeFromDefaultPlaylist: (groupId, libId) => request<void>(`/api/groups/${groupId}/playlist/${libId}`, { method: 'DELETE' }),
  reorderDefaultPlaylist: (groupId, libId, direction) =>
    request<void>(`/api/groups/${groupId}/playlist/${libId}/reorder`, { method: 'POST', ...json({ direction }) }),
  addEvent: (groupId, event) => request<ScheduleEvent>(`/api/groups/${groupId}/events`, { method: 'POST', ...json(event) }),
  updateEvent: (groupId, eventId, event) => request<void>(`/api/groups/${groupId}/events/${eventId}`, { method: 'PUT', ...json(event) }),
  removeEvent: (groupId, eventId) => request<void>(`/api/groups/${groupId}/events/${eventId}`, { method: 'DELETE' }),
  setForcedContent: (groupId, libId) => request<void>(`/api/groups/${groupId}/forced`, { method: 'PUT', ...json({ libId }) }),
  setForcedPlaylist: (groupId, libIds) => request<void>(`/api/groups/${groupId}/forced-playlist`, { method: 'PUT', ...json({ libIds }) }),
  addToForcedPlaylist: (groupId, libIds) => request<void>(`/api/groups/${groupId}/forced-playlist`, { method: 'POST', ...json({ libIds }) }),
  removeFromForcedPlaylist: (groupId, libId) => request<void>(`/api/groups/${groupId}/forced-playlist/${libId}`, { method: 'DELETE' }),
  reorderForcedPlaylist: (groupId, libId, direction) =>
    request<void>(`/api/groups/${groupId}/forced-playlist/${libId}/reorder`, { method: 'POST', ...json({ direction }) }),
  setForcedAnnouncement: (groupId, announcementId) => request<void>(`/api/groups/${groupId}/forced-announcement`, { method: 'PUT', ...json({ announcementId }) }),
  addAnnouncementSchedule: (groupId, schedule) =>
    request<AnnouncementSchedule>(`/api/groups/${groupId}/announcement-schedules`, { method: 'POST', ...json(schedule) }),
  removeAnnouncementSchedule: (groupId, scheduleId) => request<void>(`/api/groups/${groupId}/announcement-schedules/${scheduleId}`, { method: 'DELETE' }),
  setGroupBlackout: (groupId, blackout) => request<void>(`/api/groups/${groupId}/blackout`, { method: 'PUT', ...json({ blackout }) }),

  // Devices
  listDevices: () => request<Device[]>('/api/devices'),
  pairDevice: (input: { name: string; ip: string; groupId: string | null; locationId?: string | null; status?: DeviceStatus; hubUrl?: string; outputIndex?: 1 | 2 }) =>
    request<Device>('/api/devices/pair', { method: 'POST', ...json(input) }),
  renameDevice: (id, name) => request<void>(`/api/devices/${id}`, { method: 'PATCH', ...json({ name }) }),
  reorderDevices: (ids) => request<void>('/api/devices/reorder', { method: 'PUT', ...json({ ids }) }),
  moveDevice: (id, groupId) => request<void>(`/api/devices/${id}`, { method: 'PATCH', ...json({ groupId }) }),
  pairBrowserScreen: (input) => request<{ device: Device } & ScreenLink>('/api/devices/pair-browser', { method: 'POST', ...json(input) }),
  getScreenLink: (id) => request<ScreenLink>(`/api/devices/${id}/screen-link`),
  setDeviceRoom: (id, roomId) => request<void>(`/api/devices/${id}`, { method: 'PATCH', ...json({ roomId }) }),

  // Rooms
  getRooms: () => request<RoomsData>('/api/rooms'),
  addRoom: (input) => request<Room>('/api/rooms', { method: 'POST', ...json(input) }),
  updateRoom: async (id, changes) => { await request<Room>(`/api/rooms/${id}`, { method: 'PATCH', ...json(changes) }); },
  deleteRoom: (id) => request<void>(`/api/rooms/${id}`, { method: 'DELETE' }),
  setIvvySpaceIgnored: (id, ignored) => request<void>(`/api/rooms/spaces/${id}`, { method: 'PATCH', ...json({ ignored }) }),
  setRoomFeedUrl: (url) => request<RoomFeedStatus>('/api/rooms/feed', { method: 'PUT', ...json({ url }) }),
  testRoomFeed: async () => (await request<{ sessions: FeedTestSession[] }>('/api/rooms/feed/test', { method: 'POST' })).sessions,
  setBookingText: (key, title, subtitle) => request<void>('/api/rooms/booking-text', { method: 'PUT', ...json({ key, title, subtitle }) }),

  // Scenes
  getScenes: () => request<ScenesData>('/api/scenes'),
  addScene: (input) => request<Scene>('/api/scenes', { method: 'POST', ...json(input) }),
  updateScene: async (id, changes) => { await request<Scene>(`/api/scenes/${id}`, { method: 'PATCH', ...json(changes) }); },
  deleteScene: (id) => request<void>(`/api/scenes/${id}`, { method: 'DELETE' }),
  applyScene: (id) => request<{ skipped: string[] }>(`/api/scenes/${id}/apply`, { method: 'POST' }),
  setDisplayHours: (displayHours) => request<void>('/api/settings', { method: 'PATCH', ...json({ displayHours }) }),

  setDeviceLocation: (id, locationId) => request<void>(`/api/devices/${id}`, { method: 'PATCH', ...json({ locationId }) }),
  setDeviceIp: (id, ip, hubUrl) => request<{ reconfigured: boolean }>(`/api/devices/${id}`, { method: 'PATCH', ...json({ ip, hubUrl }) }),
  removeDevice: (id) => request<void>(`/api/devices/${id}`, { method: 'DELETE' }),
  restartDevice: (id) => request<void>(`/api/devices/${id}/restart`, { method: 'POST' }),
  setDeviceTapoPlugIp: (id, tapoPlugIp) => request<void>(`/api/devices/${id}`, { method: 'PATCH', ...json({ tapoPlugIp }) }),
  tapoPowerCycle: (id) => request<void>(`/api/devices/${id}/tapo-power-cycle`, { method: 'POST' }),
  addDevicePowerSchedule: (deviceId, schedule) => request<PowerSchedule>(`/api/devices/${deviceId}/power-schedules`, { method: 'POST', ...json(schedule) }),
  removeDevicePowerSchedule: (deviceId, scheduleId) => request<void>(`/api/devices/${deviceId}/power-schedules/${scheduleId}`, { method: 'DELETE' }),
  flashDevice: (id) => request<void>(`/api/devices/${id}/identify-flash`, { method: 'POST' }),
  jumpDevicePdfPage: (id, page) => request<void>(`/api/devices/${id}/pdf-jump`, { method: 'POST', ...json({ page }) }),
  previewDevice: async (id): Promise<DevicePreview> => {
    const res = await fetch(`${BASE_URL}/api/devices/${id}/preview`, { credentials: 'include' });
    if (!res.ok) {
      const body = await res.json().catch(() => null);
      throw new Error(body?.error || `GET /api/devices/${id}/preview failed: ${res.status}`);
    }
    const url = URL.createObjectURL(await res.blob());
    const stale = res.headers.get('X-Preview-Stale') === 'true';
    return { url, stale, capturedAt: stale ? res.headers.get('X-Preview-At') : null };
  },
  updateDevice: (id) => request<void>(`/api/devices/${id}/update`, { method: 'POST' }),
  reprovisionDevice: (id) => request<void>(`/api/devices/${id}/reprovision`, { method: 'POST' }),
  getUpdateLog: () => request<UpdateEvent[]>('/api/devices/update-log'),
  getActionLog: () => request<ActionEvent[]>('/api/settings/action-log'),
  getHubVersion: () => request<{ hubVersion: string | null }>('/api/version'),
  setDeviceAnnouncement: (id, announcementId) => request<void>(`/api/devices/${id}/announcement`, { method: 'PUT', ...json({ announcementId }) }),
  toggleDeviceAnnouncement: (id) => request<void>(`/api/devices/${id}/announcement/toggle`, { method: 'POST' }),
  setDeviceVideoQuality: (id, videoQuality) => request<void>(`/api/devices/${id}`, { method: 'PATCH', ...json({ videoQuality }) }),
  setDeviceOfflineAlertsMuted: (id, offlineAlertsMuted) => request<void>(`/api/devices/${id}`, { method: 'PATCH', ...json({ offlineAlertsMuted }) }),
  setDeviceForcedContent: (id, libId) => request<void>(`/api/devices/${id}/forced`, { method: 'PUT', ...json({ libId }) }),
  setDeviceForcedPlaylist: (deviceId, libIds) => request<void>(`/api/devices/${deviceId}/forced-playlist`, { method: 'PUT', ...json({ libIds }) }),
  addToDeviceForcedPlaylist: (deviceId, libIds) => request<void>(`/api/devices/${deviceId}/forced-playlist`, { method: 'POST', ...json({ libIds }) }),
  removeFromDeviceForcedPlaylist: (deviceId, libId) => request<void>(`/api/devices/${deviceId}/forced-playlist/${libId}`, { method: 'DELETE' }),
  reorderDeviceForcedPlaylist: (deviceId, libId, direction) =>
    request<void>(`/api/devices/${deviceId}/forced-playlist/${libId}/reorder`, { method: 'POST', ...json({ direction }) }),
  setDeviceBlackout: (id, blackout) => request<void>(`/api/devices/${id}/blackout`, { method: 'PUT', ...json({ blackout }) }),
  clearUsbOverride: (id) => request<void>(`/api/devices/${id}/clear-usb-override`, { method: 'POST' }),
  setDeviceDefaultPlaylist: (deviceId, libIds) => request<void>(`/api/devices/${deviceId}/playlist`, { method: 'PUT', ...json({ libIds }) }),
  addToDeviceDefaultPlaylist: (deviceId, libIds) => request<void>(`/api/devices/${deviceId}/playlist`, { method: 'POST', ...json({ libIds }) }),
  removeFromDeviceDefaultPlaylist: (deviceId, libId) => request<void>(`/api/devices/${deviceId}/playlist/${libId}`, { method: 'DELETE' }),
  reorderDeviceDefaultPlaylist: (deviceId, libId, direction) =>
    request<void>(`/api/devices/${deviceId}/playlist/${libId}/reorder`, { method: 'POST', ...json({ direction }) }),
  addDeviceEvent: (deviceId, event) => request<ScheduleEvent>(`/api/devices/${deviceId}/events`, { method: 'POST', ...json(event) }),
  updateDeviceEvent: (deviceId, eventId, event) => request<void>(`/api/devices/${deviceId}/events/${eventId}`, { method: 'PUT', ...json(event) }),
  removeDeviceEvent: (deviceId, eventId) => request<void>(`/api/devices/${deviceId}/events/${eventId}`, { method: 'DELETE' }),

  // Pairing helpers
  scanNetwork: (subnetHint) => request<DiscoveredDevice[]>(`/api/scan${subnetHint ? `?subnet=${encodeURIComponent(subnetHint)}` : ''}`),

  // Backup / restore
  exportBackup: () => request<Backup>('/api/backup'),
  importBackup: (backup) => request<void>('/api/backup/restore', { method: 'POST', ...json(backup) }),

  // Settings
  getSettings: () => request<{
    safetyHold: boolean; savedHubNetworks: SavedHubNetwork[]; offlineAlertMinutes: number; blackoutAllActive: boolean;
    tapoEmail: string | null; tapoConfigured: boolean; displayHours: DisplayHours;
  }>('/api/settings'),
  setSafetyHold: (safetyHold) => request<void>('/api/settings', { method: 'PATCH', ...json({ safetyHold }) }),
  setSavedHubNetworks: (networks) => request<void>('/api/settings/hub-networks', { method: 'PUT', ...json({ networks }) }),
  setTapoAccount: (tapoEmail, tapoPassword) => request<void>('/api/settings', { method: 'PATCH', ...json({ tapoEmail, tapoPassword }) }),
  clearTapoAccount: () => request<void>('/api/settings', { method: 'PATCH', ...json({ tapoEmail: null }) }),
  scanTapoDevices: (subnetHint) => request<TapoScanResult[]>(`/api/settings/tapo-scan${subnetHint ? `?subnet=${encodeURIComponent(subnetHint)}` : ''}`, { method: 'POST' }),
  updateHub: () => request<void>('/api/settings/update-hub', { method: 'POST' }),
  setOfflineAlertMinutes: (offlineAlertMinutes) => request<void>('/api/settings', { method: 'PATCH', ...json({ offlineAlertMinutes }) }),
  setBlackoutAllActive: (active) => request<void>('/api/settings/blackout-all', { method: 'PUT', ...json({ active }) }),
};

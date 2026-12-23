export type LibraryItemType = 'image' | 'video' | 'pdf' | 'announcement' | 'clock' | 'ndi' | 'tfl-status' | 'tfl-arrivals';

/** One station within a 'tfl-arrivals' item's LibraryItem.tflStations — see its comment. */
export interface TflStationConfig {
  /** The real, queryable TfL StopPoint id (e.g. "940GZZLUWSM"), already resolved server-side from any hub/interchange the user searched for. */
  stopPointId: string;
  /** Display name captured at add-time (e.g. "Westminster Underground Station"). */
  stopPointName: string;
  /** Which line ids (e.g. ['jubilee', 'district']) to show arrivals for at this station; empty/undefined shows every line reported there. */
  lines?: string[];
}

/** A folder in the Library screen's media organization tree — purely organizational, has no effect on playback or on any group/device/schedule reference (those all still address a LibraryItem by its own id, regardless of which folder it's filed under). */
export interface Folder {
  id: string;
  name: string;
  /** null = top level, directly under the library root. Nested arbitrarily deep via chained parentId links, same shape as a normal filesystem tree. */
  parentId: string | null;
  /** ms since epoch. Optional — a folder created before this field existed was backfilled with the migration's own run time, and a restored backup from before this field existed has no better answer than "now" either. */
  createdAt?: number;
}

export interface LibraryItem {
  id: string;
  name: string;
  /** Protected from "Clear unused" and from being deleted until unlocked. Omitted means unlocked. */
  locked?: boolean;
  type: LibraryItemType;
  /** Which folder this item is filed under — omitted means the library root. Set via drag-and-drop or the "Move to folder" action on the Library screen; new items always land at the root regardless of which folder is currently open. */
  folderId?: string;
  /** Human-readable file size, e.g. "1.2 MB". Images, videos, PDFs only. */
  size?: string;
  /** Human-readable duration, e.g. "0:42". Videos only. */
  duration?: string;
  /** Seconds this item stays on screen before advancing. Images, clocks, and NDI sources only; defaults to 8 when unset. */
  durationSec?: number;
  /** NDI sources only — the NDI network name of the source to receive, e.g. "DESKTOP-ABC (Camera 1)". Resolved directly by a paired Pi 4/5 or x86 device's own NDI discovery at playback time; the hub never touches the actual video stream. */
  ndiSourceName?: string;
  /** 'tfl-status' items only — which TfL modes to show (e.g. ['tube', 'overground']). The live line status itself is never stored here; it's resolved fresh from the hub's own TfL poll at playback time. */
  tflModes?: string[];
  /**
   * 'tfl-arrivals' items only — one or more stations shown together on the same
   * board (e.g. 3 stations side by side in landscape, stacked in portrait). A
   * single-station board is just the one-element case, not a separate shape.
   */
  tflStations?: TflStationConfig[];
  /** Data URL thumbnail. Images only. */
  thumb?: string;
  /** Videos only — a real poster-frame image grabbed from the video at upload time, for the control app's preview boxes. Unlike `thumb` (which for a video is the playable video URL, not an image), this is always an actual image URL — unset falls back to the file-type icon (upload predates this feature, extraction failed, or always unset in standalone/localStorage mode, which has no server-side ffmpeg to grab a frame with). */
  posterUrl?: string;
  /** Message body. Announcements only. */
  text?: string;
  /** Videos only — the original, untouched upload. `thumb` holds the resolution-capped copy once one exists (see transcodeStatus); screens set to "full resolution" (Device.videoQuality) are served this instead. */
  fullUrl?: string;
  /**
   * Videos only. 'processing': the hub is capping this video in the background right
   * now — 'done': a capped copy exists. 'skipped': the source was already small
   * enough, nothing to wait for. 'failed': capping errored; playback falls back to
   * the original, same as 'skipped'.
   */
  transcodeStatus?: 'processing' | 'done' | 'skipped' | 'failed';
  /** PDFs only — real page count, extracted server-side (the frontend's local-storage mode has no way to do this). */
  pageCount?: number;
  /** Free-form labels for search/filtering in the Library screen. Empty array, never undefined. */
  tags: string[];
  /** ms since epoch — when this item was added. Optional since a restored backup from before this field existed has nothing truthful to report here. */
  createdAt?: number;
}

export interface ScheduleEvent {
  id: string;
  name: string;
  /** ISO date, e.g. "2026-08-24" */
  start: string;
  /** ISO date, e.g. "2026-08-28" */
  end: string;
  libIds: string[];
  /**
   * 24h "HH:MM", e.g. "09:00". Set together with endTime to restrict this event to a
   * daily time window within [start, end] — outside that window the default playlist
   * plays as usual. Unset on both (the default): the event runs all day, every day in
   * range, same as before this field existed. Doesn't support a window that crosses
   * midnight (e.g. 22:00–02:00).
   */
  startTime?: string;
  /** 24h "HH:MM", e.g. "17:00" — see startTime. */
  endTime?: string;
  /**
   * 0=Sunday..6=Saturday (matches JS Date.getDay()) — restricts this event to only
   * those weekdays within [start, end], e.g. a long/open-ended range plus [1,2,3,4,5]
   * for "every weekday." Unset or empty (the default): every day in range, same as
   * before this field existed. Combines with startTime/endTime independently — a
   * weekday filter and a daily time window can both apply to the same event.
   */
  daysOfWeek?: number[];
}

/**
 * A device's recurring "keep its Tapo smart plug powered on" window — see
 * Device.powerSchedules/tapoPlugIp. Independent of content scheduling (applies even
 * on a screen with no content events of its own) and, unlike ScheduleEvent, has no
 * start/end date range: it's a standing routine, not a time-limited campaign.
 */
export interface PowerSchedule {
  id: string;
  /** 24h "HH:MM" — the plug turns on at this time. */
  onTime: string;
  /** 24h "HH:MM" — the plug turns off at this time. Doesn't support a window that crosses midnight (e.g. 22:00-06:00), same caveat as ScheduleEvent's startTime/endTime — use two entries instead if you need that. */
  offTime: string;
  /** 0=Sunday..6=Saturday (matches JS Date.getDay()) — which weekdays this routine applies to. Unset or empty: every day. */
  daysOfWeek?: number[];
}

/**
 * One Tapo plug found by SignageApiClient.scanTapoDevices — a LAN broadcast scan,
 * not a lookup against the TP-Link account (no such API exists), so this is every
 * plug actually reachable on the hub's network right now, authenticated with the
 * saved account. See Settings' "Tapo smart plugs" (under Advanced) for where
 * results are shown.
 */
export interface TapoScanResult {
  host: string;
  alias?: string;
  model?: string;
  /** False: found on the LAN but the saved account's password didn't work on it — still shown (with its IP) rather than dropped, since that's still useful to know. */
  reachable: boolean;
  error?: string;
}

export interface AnnouncementSchedule {
  id: string;
  announcementId: string;
  /** ISO date, e.g. "2026-08-28" */
  startDate: string;
  /** ISO date, e.g. "2026-09-03" */
  endDate: string;
  /** 24h "HH:MM", e.g. "09:00" */
  startTime: string;
  /** 24h "HH:MM", e.g. "17:00" */
  endTime: string;
}

/**
 * A purely organizational container for browsing/managing screens as one site/area
 * (e.g. "Warehouse Building", "Reception") — unlike Group below, a Location owns no
 * content of its own: no playlist, no schedule, no forced-content/blackout/
 * announcement controls. It can hold Groups (each still sharing one playlist across
 * its own screens) and/or standalone screens (each with their own independent
 * schedule) side by side — see Group.locationId and Device.locationId.
 */
export interface Location {
  id: string;
  name: string;
}

export interface Group {
  id: string;
  name: string;
  /** Which Location this Group is organized under, for browsing/management — purely organizational, has no effect on content. Null means "not filed under any Location," same standalone-at-the-top-level flexibility a Location's own screens have. */
  locationId: string | null;
  defaultPlaylist: string[];
  events: ScheduleEvent[];
  /** Ordered forced playlist, replacing the rolling schedule with this fixed sequence — same per-item duration/looping behavior as defaultPlaylist, see resolve.ts's activeContentIds — until cleared back to an empty array. */
  forcedPlaylist: string[];
  /** @deprecated Read-only mirror of forcedPlaylist[0] (or null when empty), kept for older API consumers (e.g. the Companion module) that only ever forced one item at a time — always derived from forcedPlaylist, never set directly. */
  forcedContentId: string | null;
  /** This group's announcement forced on for every one of its screens, overriding schedules and each screen's own manual toggle, until cleared. */
  forcedAnnouncementId: string | null;
  /** Date+time windows during which an announcement is shown on every screen in this group, regardless of each screen's own manual toggle. */
  announcementSchedules: AnnouncementSchedule[];
  /** Emergency override: every screen in this group goes to a plain black screen, above even forcedPlaylist. */
  blackout: boolean;
}

export type DeviceStatus = 'online' | 'offline';

export interface Device {
  id: string;
  name: string;
  ip: string;
  /** Captured once at pairing time from the Pi's own agent. Null for a screen paired before this existed, one paired while offline, or any device in standalone/localStorage mode (no real Pi to ask). */
  mac: string | null;
  status: DeviceStatus;
  /**
   * 1 (default — every screen paired before this existed, and every standalone-mode
   * device) or 2 — which of a dual-output Pi 4/5 or PC's two physical outputs this
   * row represents. Both outputs pair at the SAME ip; see SignageApiClient.pairDevice
   * and dualOutputCapable below. Two rows sharing an ip are two fully independent
   * screens (own group, own schedule, own forced content) using the existing
   * machinery — nothing new there, just two devices that happen to share a box.
   */
  outputIndex: 1 | 2;
  /** Reported by the Pi alongside every heartbeat — true once it's been provisioned with a second, independently usable output (a Pi 3B+, or hardware with only one display connected, always reports false). Gates the "Pair second output" action. Always false in standalone/localStorage mode. */
  dualOutputCapable: boolean;
  /** Null for a screen not assigned to any group yet ("standalone" screens, whether or not they're filed under a Location) — see forcedPlaylist/blackout below, which fill in for the group-level controls it doesn't have, and still take priority over the group's own once it has one. */
  groupId: string | null;
  /** Which Location this screen is filed under when it's standalone (groupId is null) — purely organizational, same as Group.locationId. Meaningless while groupId is set: a grouped screen's Location comes from its Group instead, not set directly here. */
  locationId: string | null;
  announcementId: string | null;
  announcementOn: boolean;
  /** Settable regardless of groupId. For a standalone screen this is its whole forced-content control (mirrors Group.forcedPlaylist); for a grouped screen it overrides the group's own forcedPlaylist/blackout for just this one screen, until cleared back to empty — see resolve.ts's activeContentIdsForDeviceInGroup. */
  forcedPlaylist: string[];
  /** @deprecated Read-only mirror of forcedPlaylist[0] (or null when empty) — see Group.forcedContentId's comment. */
  forcedContentId: string | null;
  /** Same scope as forcedPlaylist — settable and effective regardless of groupId, overriding the group's own blackout for just this screen when set. */
  blackout: boolean;
  /** Only meaningful/settable while groupId is null — mirrors Group.defaultPlaylist for a standalone screen. A grouped screen falls through to its group's own schedule instead (see activeContentIdsForDeviceInGroup), not to this field. */
  defaultPlaylist: string[];
  /** Only meaningful/settable while groupId is null — mirrors Group.events for a standalone screen. Same fallthrough-to-group caveat as defaultPlaylist above. */
  events: ScheduleEvent[];
  /**
   * Which copy of a video this screen is served. 'auto' (default): the resolution-capped
   * copy, sized for a Pi 3B+'s hardware decoder — right for most screens. 'full': always
   * the original upload, for a screen on more capable hardware (Pi 4/5) or a lower-res
   * display where the cap buys nothing.
   */
  videoQuality: 'auto' | 'full';
  /** ms since epoch of the last heartbeat received — shown as "last seen" when a screen is offline. Undefined for a device that's never sent one yet, or any device in standalone/localStorage mode (no real Pi to ask). */
  lastSeenAt?: number;
  /** Reported by the Pi's own poller alongside every heartbeat — undefined for a device that's never sent one yet, or any device in standalone/localStorage mode (no real Pi to ask). */
  tempC?: number | null;
  /** Raw hex string from `vcgencmd get_throttled` — bits 0-3 are current-state (under-voltage/freq-capped/throttled/soft-temp-limit), bits 16-19 are "has happened since boot." */
  throttled?: string | null;
  /** Current boot session's uptime only — resets to a small number on every reboot. For the screen's running total across every reboot, see totalUptimeSec. */
  uptimeSec?: number | null;
  /** Total hours this screen has spent running, across every reboot — an odometer, not a "since last restart" clock like uptimeSec. Always null in standalone/localStorage mode (no real Pi to accumulate it). */
  totalUptimeSec?: number | null;
  diskFreeMb?: number | null;
  diskTotalMb?: number | null;
  /** True while this screen is showing content forced on by a USB stick plugged directly into it, overriding whatever this device/its group would otherwise show. Always false/undefined in standalone/localStorage mode (no real Pi/USB port to ask). */
  usbOverrideActive?: boolean;
  /** Settings screen's Update/Re-provision buttons: undefined once nothing's in flight. 'updating' while a triggered update/re-provision hasn't yet been confirmed to have restarted the screen's player process, 'done'/'failed' briefly once it resolves one way or the other — see hub/src/store.ts's markUpdateTriggered. Always undefined in standalone/localStorage mode (no real Pi to update). */
  updateStatus?: 'updating' | 'done' | 'failed';
  /** Plain version number (e.g. "1.0.1", not a git commit hash) this screen last updated/re-provisioned from, reported by its own agent alongside every heartbeat. Null/undefined for a screen never updated since this shipped, or any device in standalone/localStorage mode (no real Pi to ask). Compare against SignageApiClient.getHubVersion() to tell whether a screen needs updating. */
  version?: string | null;
  /** Excludes this screen from OfflineAlertBanner.tsx's alerting entirely (e.g. a spare/test screen, or one intentionally powered off for a while) — unlike dismissing a banner, which only silences the current outage until this screen recovers and drops again, this persists until explicitly unmuted. False for every screen by default. */
  offlineAlertsMuted: boolean;
  /** The IP of this screen's own TP-Link Tapo smart plug, if one is attached — null means no plug configured. The hub reaches it directly over the LAN (same as it reaches every Pi's own agent), not relayed through this screen's Pi. The shared Tapo account (one for every plug across the whole deployment) lives in hub-wide settings instead, see SignageApiClient.getSettings. */
  tapoPlugIp: string | null;
  /** Recurring on/off windows for this screen's plug (see tapoPlugIp) — evaluated by the hub every minute, independently of content scheduling. Empty: no automatic schedule, the plug (if any) only ever changes via the manual "Power cycle" action. */
  powerSchedules: PowerSchedule[];
  /** 'pi' (every screen paired before this existed): runs pi-player, with a local agent the hub can call. 'browser': an Android signboard/smart TV just showing /screen/<id> (hub/browser-player/) — no agent, so restart, identify, preview, update and re-provision don't apply. */
  kind: 'pi' | 'browser';
  /** The room this screen belongs to, or null. Independent of groupId/locationId. */
  roomId: string | null;
  /** Worked out fresh from the booking feed every time this device is read, never stored; null when roomId is null. */
  roomStatus: RoomStatus | null;
  /** What the hub says this screen is showing now. Missing in standalone mode. */
  showing?: ActiveContent;
}

export interface ActiveContent {
  ids: string[];
  kind: 'blackout' | 'forced' | 'room' | 'scene' | 'event' | 'default';
  /** "Blackout" | "Forced" | the scene's name | "<room> live" | the event's name | "Default playlist" */
  label: string;
  /** Set instead of ids when the screen shows a booking's name. */
  door?: DoorText;
}

/** Whether a room is booked right now, per the iVvy feed — see ivvyFeed.ts. Booked, not occupied: the feed can't tell the difference. */
export interface RoomStatus {
  roomName: string;
  live: boolean;
  /** The current session — the one finishing last, when several overlap. Null while not live. */
  event: string | null;
  company: string | null;
  sessionName: string | null;
  /** ms since epoch that the room stops being live, including its trailing minutes. Null while not live. */
  liveUntil: number | null;
  /** Mirrors Room.livePlaylist, so the control app can work out what a screen is showing from the device alone. */
  livePlaylist: string[];
  /** What the door says while live, unless livePlaylist is set. Null while not live. */
  door: DoorText | null;
}

/** The words on a booked room's screen: the event, and under it what the room is being used for. */
export interface DoorText { title: string; subtitle: string }

/** A booking still to finish — see hub/src/types.ts's copy. */
export interface Booking {
  key: string;
  roomNames: string[];
  startMs: number;
  endMs: number;
  /** iVvy's own wording. */
  event: string;
  sessionName: string;
  /** Typed-in corrections; null means iVvy's wording is used. An empty subtitle means each room's own name. */
  title: string | null;
  subtitle: string | null;
}

/** When a scene comes on by itself. Same date, time and weekday rules as ScheduleEvent. */
export type SceneSchedule = Omit<ScheduleEvent, 'name' | 'libIds'>;

/** A saved set of content for many screens at once. */
export interface Scene {
  id: string;
  name: string;
  /** Library ids by "room:<id>" or "device:<id>" — see hub/src/types.ts's copy. */
  content: Record<string, string[]>;
  schedules: SceneSchedule[];
}

export interface ScenesData { scenes: Scene[]; activeId: string | null }

/** Screens are black outside these times, unless their room is booked. */
export interface DisplayHours { enabled: boolean; start: string; end: string }

export interface Room {
  id: string;
  name: string;
  /** IvvySpace.id values — a booking of any one of them makes this room live. */
  spaces: string[];
  /** Library ids shown on this room's screens while it's live. Empty: being live changes nothing. */
  livePlaylist: string[];
  /** Go live this long before a session starts / stay live this long after it ends. */
  leadMinutes: number;
  trailMinutes: number;
  /** Shown under the event name when iVvy doesn't say what the room is used for. Null: the room's name. */
  doorLabel: string | null;
}

/** A bookable space as iVvy names it. */
export interface IvvySpace {
  id: string;
  /** iVvy's own id — null until the space first turns up in the feed. Once known it's what sessions are matched on, so a rename in iVvy changes nothing. */
  spaceId: string | null;
  name: string;
  /** Never makes a room live and is never flagged as unmapped (whole-building hires). */
  ignored: boolean;
  lastSeenAt: number | null;
}

/** State of the booking feed itself. The full URL works like a password, so it's never included here. */
export interface RoomFeedStatus {
  configured: boolean;
  maskedUrl: string | null;
  lastSuccessAt: number | null;
  lastError: string | null;
  /** Configured, but nothing fetched for a while — rooms are running on the last known sessions. */
  stale: boolean;
}

/** Everything the Rooms screen shows, in one response. */
export interface RoomsData {
  rooms: (Room & { status: RoomStatus })[];
  spaces: IvvySpace[];
  feed: RoomFeedStatus;
  bookings: Booking[];
}

/** One of today's bookings, as listed by Settings' "Test" button. */
export interface FeedTestSession {
  space: string;
  event: string;
  company: string;
  sessionName: string;
  startTime: string;
  endTime: string;
  visible: boolean;
  mapping: 'mapped' | 'unmapped' | 'ignored';
}

/** What to open on a browser-only screen, and the same address as a QR code. */
export interface ScreenLink {
  screenUrl: string;
  qrDataUrl: string;
}

/** One entry in the Settings screen's update log — see SignageApiClient.getUpdateLog. */
export interface UpdateEvent {
  id: string;
  deviceId: string;
  /** Snapshot of the device's name at the time this event was logged — stays readable even if the device is later renamed or removed. */
  deviceName: string;
  action: 'update' | 'reprovision';
  /** 'updating' if this is still in flight (the hub hasn't yet seen proof the screen restarted, or given up and marked it failed). */
  outcome: 'updating' | 'done' | 'failed';
  triggeredAt: number;
  resolvedAt?: number | null;
}

/** One entry in the Settings screen's action history — see SignageApiClient.getActionLog. */
export interface ActionEvent {
  id: string;
  scope: 'group' | 'device' | 'scene';
  targetId: string;
  /** Snapshot of the group/device's name at the time this event was logged — stays readable even if it's later renamed or removed. */
  targetName: string;
  action: 'forceContent' | 'clearForceContent' | 'blackout' | 'clearBlackout';
  /** A short label for what was forced — e.g. the one item's name, or "First item +2 more". Null for blackout/clearBlackout/clearForceContent. */
  detail: string | null;
  triggeredAt: number;
}

/** One line serving a searched-for TfL station — see SignageApiClient.searchTflStations. */
export interface TflStationLine {
  id: string;
  name: string;
}

/** One result from AddTflArrivalsDialog's station search — already resolved to a real, queryable StopPoint (never a hub/interchange id) by the hub. */
export interface TflStationResult {
  id: string;
  name: string;
  modes: string[];
  lines: TflStationLine[];
}

/**
 * A named hub address for pairing screens across more than one network (a
 * multi-homed hub, or pairing remotely) — see PairDeviceDialog.tsx's "Hub address
 * for this screen" field, which becomes a dropdown of these once any exist instead
 * of a plain text box.
 */
export interface SavedHubNetwork {
  id: string;
  name: string;
  url: string;
}

export interface AppData {
  library: LibraryItem[];
  groups: Group[];
  devices: Device[];
  folders: Folder[];
  locations: Location[];
}

/** A full config snapshot — everything except the uploaded media files themselves (not JSON-portable). See Settings → Device inventory / backup. `folders`/`locations` are optional so a backup exported before those features existed still imports cleanly (treated as none). */
export interface Backup {
  version: 1;
  exportedAt: string;
  library: LibraryItem[];
  groups: Group[];
  devices: Device[];
  folders?: Folder[];
  locations?: Location[];
  rooms?: Room[];
  ivvySpaces?: IvvySpace[];
}

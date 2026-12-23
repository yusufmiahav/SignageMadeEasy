// Mirrors ../../src/api/types.ts exactly — the hub is the source of truth for these
// shapes once deployed, but the control app's local-storage mode needs its own copy
// too, so both are kept in sync by hand (small, stable shapes; not worth a shared
// package for two consumers).

export type LibraryItemType = 'image' | 'video' | 'pdf' | 'announcement' | 'clock' | 'ndi' | 'tfl-status' | 'tfl-arrivals';

/** One station within a 'tfl-arrivals' item's LibraryItem.tflStations — see its comment. */
export interface TflStationConfig {
  /** The real, queryable TfL StopPoint id (e.g. "940GZZLUWSM"), already resolved from any hub/interchange the user searched for — see tflArrivals.ts's searchStations(). */
  stopPointId: string;
  /** Display name captured at add-time (e.g. "Westminster Underground Station"), so the Library card/dialog and the player's board header can show it without a live lookup. */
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
  /** ms since epoch. Optional — a folder created before this field existed was backfilled with the migration's own run time (see db.ts), and a restored backup from before this field existed has no better answer than "now" either. */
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
  size?: string;
  duration?: string;
  /** Seconds this item stays on screen before advancing. Images, clocks, and NDI sources only; defaults to 8 when unset. */
  durationSec?: number;
  /** NDI sources only — the NDI network name of the source to receive, e.g. "DESKTOP-ABC (Camera 1)". Not a URL or upload; resolved directly by the Pi's own NDI discovery at playback time. */
  ndiSourceName?: string;
  /** 'tfl-status' items only — which TfL modes to show (e.g. ['tube', 'overground']), from tflStatus.ts's ALL_MODES. The live line data itself is never stored here — it's resolved fresh from tflStatus.ts's cache at playback time (see PlayerItem.tflLines below), same reasoning as NDI never storing video frames. */
  tflModes?: string[];
  /**
   * 'tfl-arrivals' items only — one or more stations shown together on the same
   * board (e.g. 3 stations side by side), each independently configured. A
   * single-station board is just the one-element case, not a separate shape —
   * see AddTflArrivalsDialog.tsx's repeatable "add a station" list.
   */
  tflStations?: TflStationConfig[];
  /** URL path (e.g. "/uploads/<id>.jpg"), not a data URL — served statically by the hub. */
  thumb?: string;
  /** Videos only — a real poster-frame image grabbed from the video at upload time (see videoPoster.ts), for the control app's preview boxes. Unlike `thumb` (which for a video is the playable video URL, not an image), this is always an actual image URL — falls back to the file-type icon when unset (upload predates this feature, or extraction failed). */
  posterUrl?: string;
  text?: string;
  /** PDFs only — real page count, extracted server-side (the frontend's local-storage mode has no way to do this). */
  pageCount?: number;
  /** Videos only — the original, untouched upload. `thumb` holds the resolution-capped copy once one exists (see transcodeStatus); screens set to "full resolution" (Device.videoQuality) are served this instead. */
  fullUrl?: string;
  /**
   * Videos only. 'processing': capping is running in the background on the hub right
   * now (thumb still points at the original while this is in progress) — 'done': a
   * capped copy exists at `thumb`. 'skipped': the source was already at or under the
   * cap, so there's nothing to wait for. 'failed': capping errored; `thumb` falls back
   * to the original, same as 'skipped' from a playback standpoint.
   */
  transcodeStatus?: 'processing' | 'done' | 'skipped' | 'failed';
  /** Free-form labels for search/filtering in the Library screen. Empty array, never undefined. */
  tags: string[];
  /** ms since epoch — already tracked in the hub's own database for sort-migration purposes, just not previously surfaced to the control app. Optional since a restored backup from before this field existed has nothing truthful to report here. */
  createdAt?: number;
}

export interface ScheduleEvent {
  id: string;
  name: string;
  start: string;
  end: string;
  libIds: string[];
  /** 24h "HH:MM" — see src/api/types.ts's copy of this interface for the full comment. */
  startTime?: string;
  endTime?: string;
  /** 0=Sunday..6=Saturday (JS Date.getDay()) — see src/api/types.ts's copy of this interface for the full comment. */
  daysOfWeek?: number[];
}

/** A device's recurring "keep its Tapo smart plug powered on" window — see src/api/types.ts's copy of this interface for the full comment, and Device.powerSchedules/tapoPlugIp below. */
export interface PowerSchedule {
  id: string;
  onTime: string;
  offTime: string;
  daysOfWeek?: number[];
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
  /** Ordered forced playlist, replacing the rolling schedule with this fixed sequence — same per-item duration/looping behavior as defaultPlaylist, see activeContentIds — until cleared back to an empty array. */
  forcedPlaylist: string[];
  /** @deprecated Read-only mirror of forcedPlaylist[0] (or null when empty), kept for older API consumers (e.g. the Companion module) that only ever forced one item at a time — always derived from forcedPlaylist, never set directly. */
  forcedContentId: string | null;
  /** This group's announcement forced on for every one of its screens, overriding schedules and each screen's own manual toggle, until cleared. */
  forcedAnnouncementId: string | null;
  /** Date+time windows during which an announcement is shown on every screen in this group, regardless of each screen's own manual toggle. */
  announcementSchedules: AnnouncementSchedule[];
  /** Emergency override: every screen in this group goes to a plain black screen, above even forcedPlaylist — see activeContentIds' priority order. */
  blackout: boolean;
}

export type DeviceStatus = 'online' | 'offline';

export interface Device {
  id: string;
  name: string;
  ip: string;
  /** Captured once at pairing time from the Pi's own /identify response. Null for a screen paired before this existed, or one paired manually/offline that couldn't be reached to ask. */
  mac: string | null;
  status: DeviceStatus;
  /**
   * 1 (the default, and the only value for every screen paired before this existed)
   * or 2 — which of a dual-output Pi 4/5 or PC's two physical outputs this row
   * represents. Both outputs of one physical unit pair at the SAME ip, addressed by
   * this field alone (see hub/src/piAgent.ts's outputQuery) — never a second port.
   * Two Device rows sharing an ip are two independently manageable screens (own
   * group, own schedule, own forced content/blackout — the existing machinery,
   * nothing new) that happen to be the same physical box; see dualOutputCapable
   * below for how the control app knows to offer pairing a second one at all.
   */
  outputIndex: 1 | 2;
  /**
   * Reported by the Pi alongside every heartbeat (see pi-player/src/diagnostics.ts) —
   * true once provision.sh has detected two connected display outputs AND set up the
   * second one's kiosk/render loop; a Pi 3B+, or a Pi 4/5/PC with only one display
   * connected at provision time, always reports false. Gates the control app's "Pair
   * second output" action (see Device.outputIndex) to hardware that can actually use
   * it — never shown for a screen that reports false here. False until the first
   * heartbeat ever arrives.
   */
  dualOutputCapable: boolean;
  /** Null for a screen not assigned to any group yet ("standalone" screens, whether or not they're filed under a Location) — see forcedPlaylist/blackout below, which fill in for the group-level controls it doesn't have, and still take priority over the group's own once it has one. */
  groupId: string | null;
  /** Which Location this screen is filed under when it's standalone (groupId is null) — purely organizational, same as Group.locationId. Meaningless while groupId is set: a grouped screen's Location comes from its Group instead, not set directly here. */
  locationId: string | null;
  announcementId: string | null;
  announcementOn: boolean;
  /** Settable regardless of groupId. For a standalone screen this is its whole forced-content control (mirrors Group.forcedPlaylist); for a grouped screen it overrides the group's own forcedPlaylist/blackout for just this one screen, until cleared back to empty — see store.ts's activeContentIdsForGroupedDevice. */
  forcedPlaylist: string[];
  /** @deprecated Read-only mirror of forcedPlaylist[0] (or null when empty) — see Group.forcedContentId's comment. */
  forcedContentId: string | null;
  /** Same scope as forcedPlaylist — settable and effective regardless of groupId, overriding the group's own blackout for just this screen when set. */
  blackout: boolean;
  /** Only meaningful/settable while groupId is null — mirrors Group.defaultPlaylist for a standalone screen. A grouped screen falls through to its group's own schedule instead (see activeContentIdsForGroupedDevice), not to this field. */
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
  /** ms since epoch of the last heartbeat received — the control app uses this to show "last seen" when a screen is offline. */
  lastSeenAt?: number;
  /** Reported by the Pi's own poller alongside every heartbeat (pi-player/src/diagnostics.ts) — undefined for a device that's never sent one yet. */
  tempC?: number | null;
  /** Raw hex string from `vcgencmd get_throttled` — bits 0-3 are current-state (under-voltage/freq-capped/throttled/soft-temp-limit), bits 16-19 are "has happened since boot." */
  throttled?: string | null;
  /** Current boot session's uptime only — resets to a small number on every reboot. For the screen's running total across every reboot, see totalUptimeSec. */
  uptimeSec?: number | null;
  /** Total hours this screen has spent running, across every reboot — an odometer, not a "since last restart" clock like uptimeSec. Derived by store.ts's rowToDevice from a hidden accumulator (baseUptimeSec) plus the current uptimeSec; null until the first heartbeat ever arrives. */
  totalUptimeSec?: number | null;
  diskFreeMb?: number | null;
  diskTotalMb?: number | null;
  /** True while this screen is showing content forced on by a USB stick plugged directly into it, overriding whatever this device/its group would otherwise show — see pi-player/src/usbOverride.ts. Reported alongside every heartbeat; cleared either locally on the Pi or by routes/devices.ts's clear-usb-override (relayed to the Pi, then optimistically reflected here immediately rather than waiting for the next heartbeat). */
  usbOverrideActive?: boolean;
  /** ms since epoch this screen's player process last started — see pi-player/src/diagnostics.ts. Used to resolve updateStatus below; not otherwise shown in the control app. */
  playerStartedAt?: number | null;
  /** Settings screen's Update/Re-provision buttons: undefined/omitted once nothing's in flight (the normal case). 'updating' from the moment the Pi's agent accepts the trigger until its player process is confirmed to have restarted (or store.ts's UPDATE_TIMEOUT_MS passes with no such confirmation, reported as 'failed' instead) — see store.ts's markUpdateTriggered. A resolved 'done'/'failed' stays visible for a short window then reverts to undefined on its own. */
  updateStatus?: 'updating' | 'done' | 'failed';
  /** Plain version number (e.g. "1.0.1", from the repo's /VERSION file — not a git commit hash) this screen last updated/re-provisioned from, reported alongside every heartbeat (pi-player/src/diagnostics.ts's VERSION constant). Null for a screen never updated since this shipped. Compared against version.ts's HUB_VERSION by the control app to flag screens that need updating. */
  version?: string | null;
  /** Excludes this screen from OfflineAlertBanner.tsx's alerting entirely (e.g. a spare/test screen, or one intentionally powered off for a while) — unlike dismissing a banner, which only silences the current outage until this screen recovers and drops again, this persists until explicitly unmuted. False for every screen by default. */
  offlineAlertsMuted: boolean;
  /** The IP of this screen's own TP-Link Tapo smart plug, if one is attached — null means no plug configured. The hub reaches it directly over the LAN (see tapo.ts/tapoPower.ts/tapoSchedule.ts), the same way it reaches every Pi's own agent — not relayed through this screen's Pi. The shared Tapo account (one for every plug) lives in hub-wide settings, not here — see store.ts's getTapoAccount. */
  tapoPlugIp: string | null;
  /** Recurring on/off windows for this screen's plug (see tapoPlugIp) — evaluated every minute by tapoSchedule.ts independently of content scheduling, so a plug can be scheduled even on a screen with no content schedule of its own. Empty: no automatic schedule: the plug (if any) only ever changes via the manual "Power cycle" action. */
  powerSchedules: PowerSchedule[];
  /** 'pi' (every screen paired before this existed): runs pi-player, with a local agent the hub can call. 'browser': an Android signboard/smart TV just showing /screen/<id> (hub/browser-player/) — no agent, so restart, identify, preview, update and re-provision don't apply. */
  kind: 'pi' | 'browser';
  /** The room this screen belongs to, or null. Independent of groupId/locationId. */
  roomId: string | null;
  /** Worked out fresh from the booking feed every time this device is read, never stored; null when roomId is null. */
  roomStatus: RoomStatus | null;
  /** What this screen is showing right now and why. Only on the device list, worked out fresh each time. */
  showing?: ActiveContent;
}

export interface ActiveContent {
  ids: string[];
  kind: PlayerState['kind'];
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

/** A booking still to finish, with the wording its door will show. */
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
  /** Library ids by "room:<id>" or "device:<id>". A screen's own entry wins over its room's; one with neither isn't affected. */
  content: Record<string, string[]>;
  schedules: SceneSchedule[];
}

/** Screens are black outside these times, unless their room is booked. An end before the start runs past midnight. */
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

/** One entry in the Settings screen's update log — see store.ts's listUpdateEvents and devices.ts's GET /update-log. */
export interface UpdateEvent {
  id: string;
  deviceId: string;
  /** Snapshot of the device's name at the time this event was logged — see db.ts's update_events table comment for why this isn't just joined against devices.name. */
  deviceName: string;
  action: 'update' | 'reprovision';
  outcome: 'updating' | 'done' | 'failed';
  triggeredAt: number;
  resolvedAt?: number | null;
}

/** One entry in the Settings screen's action history — see store.ts's recordActionEvent/listActionEvents and db.ts's action_events table comment for why targetName is a snapshot, not a join. */
export interface ActionEvent {
  id: string;
  scope: 'group' | 'device' | 'scene';
  targetId: string;
  targetName: string;
  action: 'forceContent' | 'clearForceContent' | 'blackout' | 'clearBlackout';
  /** A short label for what was forced — the one item's name, or "First item +2 more" for a multi-item forced playlist (see store.ts's forcedPlaylistLabel). Null for blackout/clearBlackout/clearForceContent, which have nothing to name. */
  detail: string | null;
  triggeredAt: number;
}

export interface DiscoveredDevice {
  id: string;
  name: string;
  ip: string;
}

/** One resolved playlist entry, as served to a Pi player. */
export interface PlayerItem {
  id: string;
  /** 'booking' is made up on the spot from the booking feed, not a library item. */
  type: LibraryItemType | 'booking';
  title?: string;
  subtitle?: string;
  url: string;
  /** Seconds this item should stay on screen (images/clocks/PDF pages) or `null` for video (plays to `ended`). */
  duration: number | null;
  /** For PDFs: total page count, each shown for `duration` seconds. */
  pageCount?: number;
  /** NDI sources only — see LibraryItem.ndiSourceName. */
  ndiSourceName?: string;
  /** 'tfl-status' items only — resolved fresh from tflStatus.ts's cache every time this item is served, not stored on the library item itself; see LibraryItem.tflModes. */
  tflLines?: { id: string; name: string; modeName: string; statusSeverityDescription: string; reason?: string }[];
  /**
   * 'tfl-arrivals' items only — one entry per LibraryItem.tflStations station, in
   * the same order, each resolved fresh from tflArrivals.ts's per-station cache
   * every time this item is served. stopPointName is carried alongside its own
   * boards (rather than a single top-level name) since every row already shows a
   * train's *destination*, not the station itself, so the player needs each
   * station's own name to label its own panel in a multi-station layout.
   */
  tflStationBoards?: { stopPointName: string; boards: { lineId: string; lineName: string; platformName: string; towards: string; arrivalsSec: number[] }[] }[];
}

export interface PlayerState {
  kind: 'blackout' | 'forced' | 'room' | 'scene' | 'event' | 'default';
  label: string;
  items: PlayerItem[];
  announcement: { on: boolean; text: string | null };
  /**
   * Settings → Reliability's "Safety hold" toggle, echoed on every poll so a Pi that
   * later loses touch with the hub already knows which way to behave: true (the
   * default) keeps showing/caching its last-known content through a disconnect;
   * false means a disconnected screen goes blank instead. See pi-player/src/poller.ts.
   */
  safetyHold: boolean;
}

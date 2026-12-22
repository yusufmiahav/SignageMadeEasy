import { venueTime } from '../utils/venueTime';
import type { Device, RoomStatus } from '../api/types';

/** A screen's IP. On a Pi it links to that Pi's own settings page; a browser-only screen has no such page, and no known IP until it first opens its link. */
export function DeviceIpTag({ device }: { device: Device }) {
  if (device.kind === 'browser') {
    return <span className="tag tag-neutral" style={{ flexShrink: 0 }} title="A browser-only screen">{device.ip || 'Browser screen'}</span>;
  }
  return (
    <a
      className="tag tag-neutral"
      style={{ textDecoration: 'none', flexShrink: 0 }}
      href={`http://${device.ip}:8088/network-setup.html`}
      target="_blank"
      rel="noreferrer"
      title="Open this screen's own settings page (Wi-Fi, local content, performance)"
    >
      {device.ip}
    </a>
  );
}

/** Whether a screen's room is booked right now, and with what. */
export function RoomTag({ status }: { status: RoomStatus }) {
  if (!status.live || status.liveUntil === null) {
    return <span className="tag tag-neutral">{status.roomName} · Not live</span>;
  }
  const what = status.event ?? status.sessionName;
  return (
    <span className="tag tag-accent" style={{ whiteSpace: 'normal' }} title={status.livePlaylist.length === 0 ? 'This room has no live playlist, so its screens keep showing their normal content' : undefined}>
      {status.roomName} · Live{what ? ` · ${what}` : ''} · until {venueTime(status.liveUntil)}
    </span>
  );
}

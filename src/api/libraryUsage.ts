import type { Device, Group, Room, Scene } from './types';

/**
 * Where each library item is used, as readable labels ("Reception playlist",
 * "Lobby left schedule: Christmas"). Mirrors the hub's store.libraryUsage — the
 * same references deleting an item removes — so an item missing from the map is
 * safe to clear: nothing on any screen changes. The hub re-checks before deleting.
 */
export function libraryUsage(groups: Group[], devices: Device[], rooms: Room[] = [], scenes: Scene[] = []): Map<string, string[]> {
  const usage = new Map<string, string[]>();
  const add = (id: string | null | undefined, label: string) => {
    if (!id) return;
    const list = usage.get(id) ?? [];
    if (!list.includes(label)) list.push(label);
    usage.set(id, list);
  };
  for (const g of groups) {
    g.defaultPlaylist.forEach((id) => add(id, `${g.name} playlist`));
    g.forcedPlaylist.forEach((id) => add(id, `${g.name} override`));
    add(g.forcedAnnouncementId, `${g.name} announcement`);
    g.events.forEach((e) => e.libIds.forEach((id) => add(id, `${g.name} schedule: ${e.name}`)));
    g.announcementSchedules.forEach((s) => add(s.announcementId, `${g.name} announcement schedule`));
  }
  for (const d of devices) {
    (d.defaultPlaylist ?? []).forEach((id) => add(id, `${d.name} playlist`));
    d.forcedPlaylist.forEach((id) => add(id, `${d.name} override`));
    add(d.announcementId, `${d.name} announcement`);
    (d.events ?? []).forEach((e) => e.libIds.forEach((id) => add(id, `${d.name} schedule: ${e.name}`)));
  }
  for (const r of rooms) r.livePlaylist.forEach((id) => add(id, `${r.name} (room)`));
  for (const s of scenes) Object.values(s.content).flat().forEach((id) => add(id, `${s.name} (scene)`));
  return usage;
}

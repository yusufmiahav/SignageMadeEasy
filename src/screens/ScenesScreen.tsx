import { useState, type ReactNode } from 'react';
import { Icon } from '../components/icons/Icon';
import { Menu } from '../components/Menu';
import { TYPE_ICON, previewImageUrl } from '../components/libraryItemMeta';
import { BatchConfirmDialog, type BatchConfirmDialogProps } from '../components/dialogs/BatchConfirmDialog';
import { ForceContentDialog } from '../components/dialogs/ForceContentDialog';
import { SceneScheduleDialog } from '../components/dialogs/SceneScheduleDialog';
import { forcedPlaylistLabel } from '../api/resolve';
import { whenLabel } from '../utils/schedule';
import { outsideDisplayHours } from '../utils/venueTime';
import type { AppState } from '../hooks/useAppState';
import type { Device, Group, Scene, SceneSchedule } from '../api/types';

/** Somewhere a scene can put content: a room (whether or not it has a screen yet), or a screen that isn't in one. */
interface Target { key: string; name: string; screens: Device[] }

const sameIds = (a: string[], b: string[]) => a.length === b.length && a.every((id, i) => id === b[i]);

const everydayIds = (d: Device, groups: Group[]) => groups.find((g) => g.id === d.groupId)?.defaultPlaylist ?? d.defaultPlaylist;

/** Each screen's everyday content as scene content: by room, unless a room's screens differ. */
function everydayContent(targets: Target[], groups: Group[]): Scene['content'] {
  const everyday = (d: Device) => everydayIds(d, groups);
  const content: Scene['content'] = {};
  for (const { key, screens } of targets) {
    if (screens.length === 0) continue;
    const first = everyday(screens[0]);
    if (screens.every((d) => sameIds(everyday(d), first))) content[key] = first;
    else for (const d of screens) content[`device:${d.id}`] = everyday(d);
  }
  return Object.fromEntries(Object.entries(content).filter(([, ids]) => ids.length > 0));
}

const scheduleLabel = (s: SceneSchedule) => whenLabel({ ...s, name: '', libIds: [] });

export function ScenesScreen({ app }: { app: AppState }) {
  const { scenesData: { scenes }, roomsData: { rooms }, devices, groups, addScene, deleteScene, applyScene } = app;
  const [openId, setOpenId] = useState<string | null>(null);
  const [pending, setPending] = useState<Omit<BatchConfirmDialogProps, 'onClose'> | null>(null);

  const roomIds = new Set(rooms.map((r) => r.id));
  const allTargets: Target[] = [
    ...rooms.map((r) => ({ key: `room:${r.id}`, name: r.name, screens: devices.filter((d) => d.roomId === r.id) })),
    ...devices.filter((d) => !d.roomId || !roomIds.has(d.roomId)).map((d) => ({ key: `device:${d.id}`, name: d.name, screens: [d] })),
  ];
  /** Everywhere a scene can put content, plus any screen it sets apart from the others in its room. */
  const targetsFor = (scene: Scene): Target[] => allTargets.flatMap((t) => {
    const apart = t.key.startsWith('room:') ? t.screens.filter((d) => scene.content[`device:${d.id}`]?.length) : [];
    return [{ ...t, screens: t.screens.filter((d) => !apart.includes(d)) }, ...apart.map((d) => ({ key: `device:${d.id}`, name: `${t.name}: ${d.name}`, screens: [d] }))]
      .filter((x) => x.screens.length > 0 || apart.length === 0);
  });
  const opened = scenes.find((s) => s.id === openId);

  const coveredBy = (scene: Scene) => targetsFor(scene).filter((t) => scene.content[t.key]?.length).flatMap((t) => t.screens.map((d) => ({ device: d, ids: scene.content[t.key] })));
  /** Every screen in the scene already has it as everyday content. */
  const inUse = (scene: Scene) => { const covered = coveredBy(scene); return covered.length > 0 && covered.every(({ device, ids }) => sameIds(everydayIds(device, groups), ids)); };

  const askApply = (scene: Scene) => {
    const covered = coveredBy(scene).map((c) => c.device);
    const overridden = covered.filter((d) => d.forcedPlaylist.length > 0 || groups.some((g) => g.id === d.groupId && g.forcedPlaylist.length > 0)).length;
    // Something would be lost for good unless a scene already holds what these screens show now.
    const saved = scenes.some((s) => { const held = new Map(coveredBy(s).map((c) => [c.device.id, c.ids])); return covered.every((d) => sameIds(everydayIds(d, groups), held.get(d.id) ?? [])); });
    setPending({
      title: `Use ${scene.name}?`, confirmLabel: 'Replace everyday content', devices: covered, warnOffline: true,
      message: 'This replaces the everyday content on these screens. You can change it afterwards on Schedule, or use another scene. Rooms booked in iVvy still show their event.',
      note: [
        !saved && 'What they have now isn\'t saved in a scene. To be able to go back to it, cancel and press Record current screens first.',
        overridden > 0 && `${overridden} of them ${overridden === 1 ? 'has an override, which stays' : 'have an override, which stays'} on until you stop it on Home.`,
        outsideDisplayHours(app.displayHours) && `It's outside the display hours, so screens stay black until ${app.displayHours!.start}.`,
      ].filter(Boolean).join(' ') || undefined,
      onConfirm: () => applyScene(scene),
    });
  };
  const askDelete = (scene: Scene) => setPending({
    title: `Delete ${scene.name}?`, confirmLabel: 'Delete scene', danger: true, noun: 'scene', rows: [{ id: scene.id, label: scene.name }],
    message: 'Screens keep the content they have now, and nothing is deleted from your library. Any schedule for this scene goes too.',
    onConfirm: async () => { if (await deleteScene(scene.id)) setOpenId(null); },
  });
  const create = async (input: Omit<Scene, 'id'>) => {
    const id = await addScene(input);
    if (id) setOpenId(id);
  };
  const everyday = everydayContent(allTargets, groups);
  const record = () => {
    const base = `Recorded ${new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}`;
    let name = base;
    for (let n = 2; scenes.some((s) => s.name === name); n++) name = `${base} (${n})`;
    void create({ name, content: everyday, schedules: [] });
  };
  const applyButton = (scene: Scene) => <button type="button" className="btn btn-secondary btn-sm" disabled={coveredBy(scene).length === 0} onClick={() => askApply(scene)}><Icon name="monitor" size={14} /> Use scene</button>;

  return (
    <div className="home schedule">
      {opened ? (
        <SceneEditor
          key={opened.id}
          app={app}
          scene={opened}
          targets={targetsFor(opened)}
          inUse={inUse(opened)}
          applyButton={applyButton(opened)}
          onBack={() => setOpenId(null)}
          onDelete={() => askDelete(opened)}
        />
      ) : (
        <>
          <div className="page-head">
            <h1>Scenes</h1>
            <div className="page-head-actions">
              <button type="button" className="btn btn-secondary" disabled={Object.keys(everyday).length === 0} title="Saves every screen's everyday content as a new scene you can edit" onClick={record}><Icon name="copy" size={16} /> Record current screens</button>
              <button type="button" className="btn btn-primary" onClick={() => void create({ name: `Scene ${scenes.length + 1}`, content: {}, schedules: [] })}><Icon name="plus" size={16} /> New scene</button>
            </div>
          </div>
          <p className="schedule-note">A scene sets what every room shows in one go. Use one to replace everyday content on its screens, or schedule it to stand in for a while. Rooms booked in iVvy still show their event.</p>
          {scenes.length === 0 ? (
            <div className="empty-state">
              <Icon name="layers" size={30} />
              <p className="text-muted" style={{ margin: 0 }}>No scenes yet.</p>
            </div>
          ) : (
            <div className="device-list">
              {scenes.map((scene) => {
                const set = targetsFor(scene).filter((t) => scene.content[t.key]?.length);
                const connected = set.filter((t) => t.screens.length > 0).length;
                return (
                  <div key={scene.id} className="device-row schedule-item-row" data-scene-id={scene.id}>
                    <Icon name="layers" size={18} />
                    <div className="device-row-main">
                      <div className="device-row-title">
                        <button type="button" className="folder-open device-row-name" onClick={() => setOpenId(scene.id)}>{scene.name}</button>
                        {inUse(scene) && <span className="tag tag-accent">In use</span>}
                      </div>
                      <div className="device-row-meta">
                        <span>{set.length} room{set.length === 1 ? '' : 's'}, {connected} with a screen</span>
                        <span className="truncate">{scene.schedules.length === 0 ? 'Not scheduled' : scene.schedules.map(scheduleLabel).join(' / ')}</span>
                      </div>
                    </div>
                    <div className="device-row-controls">
                      {applyButton(scene)}
                      <Menu
                        label={`More actions for ${scene.name}`}
                        compact
                        entries={[
                          { label: 'Edit…', icon: 'pencil', onSelect: () => setOpenId(scene.id) },
                          { label: 'Make a copy', icon: 'copy', onSelect: () => void create({ name: `${scene.name} copy`, content: scene.content, schedules: [] }) },
                          'divider',
                          { label: 'Delete…', icon: 'trash', danger: true, onSelect: () => askDelete(scene) },
                        ]}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}
      {pending && <BatchConfirmDialog {...pending} onClose={() => setPending(null)} />}
    </div>
  );
}

interface SceneEditorProps {
  app: AppState;
  scene: Scene;
  targets: Target[];
  inUse: boolean;
  applyButton: ReactNode;
  onBack: () => void;
  onDelete: () => void;
}

/** One scene: what each room shows, and when it comes on by itself. Every change saves straight away. */
function SceneEditor({ app, scene, targets, inUse, applyButton, onBack, onDelete }: SceneEditorProps) {
  const { updateScene, library } = app;
  const [name, setName] = useState(scene.name);
  // Which rooms the open content picker is for.
  const [choosing, setChoosing] = useState<Target[] | null>(null);
  const [scheduling, setScheduling] = useState<{ editing?: SceneSchedule } | null>(null);
  const libraryById = new Map(library.map((item) => [item.id, item]));

  const saveName = () => {
    const trimmed = name.trim();
    if (!trimmed) setName(scene.name);
    else if (trimmed !== scene.name) void updateScene(scene.id, { name: trimmed });
  };
  const setContent = (list: Target[], ids: string[]) => updateScene(scene.id, { content: { ...scene.content, ...Object.fromEntries(list.map((t) => [t.key, ids])) } });

  return (
    <>
      <div className="page-head">
        <button type="button" className="btn btn-ghost btn-sm" onClick={onBack}><Icon name="chevronLeft" size={16} /> Scenes</button>
        <div className="page-head-actions">
          {applyButton}
          <Menu label="More actions for this scene" compact entries={[{ label: 'Delete scene…', icon: 'trash', danger: true, onSelect: onDelete }]} />
        </div>
      </div>
      <div className="field">
        <label htmlFor="scene-name">Scene name</label>
        <input className="input" id="scene-name" value={name} onChange={(e) => setName(e.target.value)} onBlur={saveName} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />
      </div>
      {inUse && <div className="scene-banner" role="status"><Icon name="layers" size={18} /> The screens are using this scene. After changing it here, press Use scene again to update them.</div>}

      <section className="group-section">
        <div className="group-head">
          <div className="group-head-title"><h2>Schedule</h2></div>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setScheduling({})}><Icon name="plus" size={14} /> Add schedule</button>
        </div>
        {scene.schedules.length === 0 ? <p className="schedule-empty text-muted">Not scheduled. Add one to show this scene for set days or times, after which screens go back to their everyday content.</p> : (
          <div className="device-list">
            {scene.schedules.map((s) => (
              <div key={s.id} className="device-row schedule-item-row">
                <Icon name="calendar" size={16} />
                <button type="button" className="folder-open device-row-name" onClick={() => setScheduling({ editing: s })}>{scheduleLabel(s)}</button>
                <button type="button" className="btn btn-ghost btn-icon" aria-label={`Remove schedule ${scheduleLabel(s)}`} onClick={() => void updateScene(scene.id, { schedules: scene.schedules.filter((x) => x.id !== s.id) })}><Icon name="trash" size={15} /></button>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="group-section">
        <div className="group-head">
          <div className="group-head-title"><h2>What each room shows</h2></div>
          <button type="button" className="btn btn-secondary btn-sm" disabled={targets.length === 0} onClick={() => setChoosing(targets)}><Icon name="copy" size={14} /> Same on every room</button>
        </div>
        <div className="device-list">
          {targets.map((t) => {
            const ids = scene.content[t.key] ?? [];
            const first = ids.map((id) => libraryById.get(id)).find((i) => !!i);
            const thumb = first && previewImageUrl(first);
            return (
              <div key={t.key} className="device-row library-row scene-target" data-target={t.key}>
                <button type="button" className="device-row-thumb" aria-label={`Choose content for ${t.name}`} style={thumb ? { backgroundImage: `url(${thumb})` } : undefined} onClick={() => setChoosing([t])}>
                  {!thumb && <Icon name={first ? TYPE_ICON[first.type] : 'plus'} size={18} />}
                </button>
                <div className="device-row-main">
                  <div className="device-row-title">
                    <button type="button" className="folder-open device-row-name" onClick={() => setChoosing([t])}>{t.name}</button>
                  </div>
                  <div className="device-row-meta">
                    <span className="truncate">{first ? forcedPlaylistLabel(ids, libraryById) : 'Not in this scene'}</span>
                    {t.screens.length === 0 && <span>No screen connected yet</span>}
                  </div>
                </div>
                <div className="device-row-controls">
                  {first && <button type="button" className="btn btn-ghost btn-icon" aria-label={`Take ${t.name} out of this scene`} title="Take out of this scene" onClick={() => void setContent([t], [])}><Icon name="x" size={15} /></button>}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {choosing && (
        <ForceContentDialog
          app={app}
          copy={{
            title: choosing.length === 1 ? choosing[0].name : 'Same on every room',
            intro: choosing.length === 1 ? `What ${choosing[0].name} shows in ${scene.name}, in order, looping.` : `Replaces what all ${choosing.length} rooms show in ${scene.name}.`,
            clear: choosing.length === 1 ? 'Clear (leave out of this scene)' : 'Clear',
            heading: 'Shows', empty: 'Nothing chosen. Pick from your library below.',
          }}
          scopeLabel=""
          isGlobal={false}
          currentIds={choosing.length === 1 ? (scene.content[choosing[0].key] ?? []).filter((id) => libraryById.has(id)) : []}
          onConfirm={async (ids) => { await setContent(choosing, ids); }}
          onClose={() => setChoosing(null)}
        />
      )}
      {scheduling && (
        <SceneScheduleDialog
          sceneName={scene.name}
          editing={scheduling.editing}
          onSave={(s) => updateScene(scene.id, { schedules: scheduling.editing ? scene.schedules.map((x) => (x.id === s.id ? s : x)) : [...scene.schedules, s] })}
          onClose={() => setScheduling(null)}
        />
      )}
    </>
  );
}

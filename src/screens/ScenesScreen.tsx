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

/** Each screen's everyday content as scene content: by room, unless a room's screens differ. */
function everydayContent(targets: Target[], groups: Group[]): Scene['content'] {
  const everyday = (d: Device) => groups.find((g) => g.id === d.groupId)?.defaultPlaylist ?? d.defaultPlaylist;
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
  const { scenesData: { scenes, activeId }, roomsData: { rooms }, devices, groups, addScene, deleteScene, setActiveScene } = app;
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

  const askShow = (scene: Scene) => {
    const covered = targetsFor(scene).filter((t) => scene.content[t.key]?.length && t.screens.length > 0).flatMap((t) => t.screens);
    const overridden = covered.filter((d) => d.forcedPlaylist.length > 0 || groups.some((g) => g.id === d.groupId && g.forcedPlaylist.length > 0)).length;
    setPending({
      title: `Show ${scene.name} now?`, confirmLabel: 'Show scene', devices: covered, warnOffline: true,
      message: 'The scene replaces everyday content on these screens until you stop it. Rooms booked in iVvy still show their event.',
      note: [
        overridden > 0 && `${overridden} of them ${overridden === 1 ? 'has an override, which stays' : 'have an override, which stays'} on until you stop it on Home.`,
        outsideDisplayHours(app.displayHours) && `It's outside the display hours, so screens stay black until ${app.displayHours!.start}.`,
      ].filter(Boolean).join(' ') || undefined,
      onConfirm: () => setActiveScene(scene),
    });
  };
  const askDelete = (scene: Scene) => setPending({
    title: `Delete ${scene.name}?`, confirmLabel: 'Delete scene', danger: true, noun: 'scene', rows: [{ id: scene.id, label: scene.name }],
    message: 'Its screens go back to their normal content. Nothing is deleted from your library.',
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
  const showButton = (scene: Scene) => (scene.id === activeId
    ? <button type="button" className="btn btn-primary btn-sm" onClick={() => void setActiveScene(null)}><Icon name="x" size={14} /> Stop</button>
    : <button type="button" className="btn btn-secondary btn-sm" disabled={Object.keys(scene.content).length === 0} onClick={() => askShow(scene)}><Icon name="monitor" size={14} /> Show now</button>);

  return (
    <div className="home schedule">
      {opened ? (
        <SceneEditor
          key={opened.id}
          app={app}
          scene={opened}
          targets={targetsFor(opened)}
          active={opened.id === activeId}
          showButton={showButton(opened)}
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
          <p className="schedule-note">A scene sets what every room shows in one go. It replaces everyday content, either now or on a schedule. Rooms booked in iVvy still show their event.</p>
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
                        {scene.id === activeId && <span className="tag tag-accent">On now</span>}
                      </div>
                      <div className="device-row-meta">
                        <span>{set.length} room{set.length === 1 ? '' : 's'}, {connected} with a screen</span>
                        <span className="truncate">{scene.schedules.length === 0 ? 'Not scheduled' : scene.schedules.map(scheduleLabel).join(' / ')}</span>
                      </div>
                    </div>
                    <div className="device-row-controls">
                      {showButton(scene)}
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
  active: boolean;
  showButton: ReactNode;
  onBack: () => void;
  onDelete: () => void;
}

/** One scene: what each room shows, and when it comes on by itself. Every change saves straight away. */
function SceneEditor({ app, scene, targets, active, showButton, onBack, onDelete }: SceneEditorProps) {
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
          {showButton}
          <Menu label="More actions for this scene" compact entries={[{ label: 'Delete scene…', icon: 'trash', danger: true, onSelect: onDelete }]} />
        </div>
      </div>
      <div className="field">
        <label htmlFor="scene-name">Scene name</label>
        <input className="input" id="scene-name" value={name} onChange={(e) => setName(e.target.value)} onBlur={saveName} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />
      </div>
      {active && <div className="scene-banner" role="status"><Icon name="layers" size={18} /> This scene is on now, so changes show straight away. Rooms booked in iVvy show their event until it ends.</div>}

      <section className="group-section">
        <div className="group-head">
          <div className="group-head-title"><h2>When it comes on</h2></div>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setScheduling({})}><Icon name="plus" size={14} /> Add schedule</button>
        </div>
        {scene.schedules.length === 0 ? <p className="schedule-empty text-muted">Not scheduled. It only shows when you press Show now.</p> : (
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

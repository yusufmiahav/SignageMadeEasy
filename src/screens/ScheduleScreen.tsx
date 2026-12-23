import { useEffect, useRef, useState } from 'react';
import { Icon } from '../components/icons/Icon';
import { Menu } from '../components/Menu';
import { DisplayHoursCard } from '../components/DisplayHoursCard';
import { ScheduleEditor } from '../components/ScheduleEditor';
import { ScheduleRow } from '../components/ScheduleRow';
import { AddContentDialog } from '../components/dialogs/AddContentDialog';
import { AddEventDialog } from '../components/dialogs/AddEventDialog';
import { BatchConfirmDialog, type BatchConfirmDialogProps } from '../components/dialogs/BatchConfirmDialog';
import { eventTiming, isOnDay, scheduleTargets, todayISO, whenLabel, type ScheduleTarget } from '../utils/schedule';
import type { DeviceView } from '../components/DeviceRow';
import type { AppState } from '../hooks/useAppState';
import type { LibraryItem, ScheduleEvent } from '../api/types';

interface ScheduleScreenProps {
  app: AppState;
  onPreviewContent: (item: LibraryItem) => void;
}

type Filter = 'all' | 'today' | 'upcoming' | 'empty';

const VIEW_KEY = 'signagemadeeasy.scheduleView';
const VIEWS: { value: DeviceView; label: string; icon: 'list' | 'grid' | 'sliders'; hint: string }[] = [
  { value: 'rows', label: 'Rows', icon: 'list', hint: 'Thumbnail and details' },
  { value: 'tiles', label: 'Tiles', icon: 'grid', hint: 'Big previews in a grid' },
  { value: 'compact', label: 'Compact', icon: 'sliders', hint: 'Dense list for many schedules' },
];

function initialView(): DeviceView {
  try {
    const saved = localStorage.getItem(VIEW_KEY);
    if (VIEWS.some((v) => v.value === saved)) return saved as DeviceView;
  } catch { /* storage unavailable */ }
  return 'rows';
}

function inFilter(t: ScheduleTarget, filter: Filter): boolean {
  switch (filter) {
    case 'all': return true;
    case 'today': return t.events.some((e) => isOnDay(e, todayISO()));
    case 'upcoming': return t.events.some((e) => ['later', 'upcoming'].includes(eventTiming(e).state));
    case 'empty': return t.defaultPlaylist.length === 0;
  }
}

type OpenDialog =
  | { type: 'content'; target: ScheduleTarget }
  | { type: 'event'; targets: ScheduleTarget[]; date?: string; editing?: ScheduleEvent };

export function ScheduleScreen({ app, onPreviewContent }: ScheduleScreenProps) {
  const { groups, devices, locations, library } = app;
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [view, setView] = useState<DeviceView>(initialView);
  const [selectMode, setSelectMode] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [dialog, setDialog] = useState<OpenDialog | null>(null);
  const [pending, setPending] = useState<Omit<BatchConfirmDialogProps, 'onClose'> | null>(null);
  // Which schedules the open "Schedule media" dialog has already saved to, so that
  // retrying after one of several fails doesn't add the event to the others twice.
  const savedTo = useRef(new Set<string>());

  useEffect(() => {
    try { localStorage.setItem(VIEW_KEY, view); } catch { /* storage unavailable */ }
  }, [view]);

  const libraryById = new Map(library.map((item) => [item.id, item]));
  const targets = scheduleTargets(groups, devices, new Set(locations.map((l) => l.id)));
  const locationName = (t: ScheduleTarget) => locations.find((l) => l.id === t.locationId)?.name ?? '';
  const opened = targets.find((t) => t.key === openKey);

  const openDialog = (d: OpenDialog) => { savedTo.current = new Set(); setDialog(d); };
  const saveEvent = async (event: Omit<ScheduleEvent, 'id'>) => {
    if (dialog?.type !== 'event') return;
    const { targets: to, editing } = dialog;
    if (editing) {
      await (to[0].kind === 'group' ? app.updateEvent : app.updateDeviceEvent)(to[0].id, editing.id, event);
      return;
    }
    const failed: string[] = [];
    for (const t of to) {
      if (savedTo.current.has(t.key)) continue;
      try {
        await (t.kind === 'group' ? app.addEvent : app.addDeviceEvent)(t.id, event);
        savedTo.current.add(t.key);
      } catch (err) {
        if (to.length === 1) throw err;
        failed.push(t.name);
      }
    }
    if (failed.length > 0) throw new Error(`not saved on ${failed.join(', ')}. Press Schedule to try ${failed.length === 1 ? 'it' : 'those'} again.`);
    exitSelect();
  };

  const exitSelect = () => { setSelectMode(false); setSelected(new Set()); };

  const dialogs = (
    <>
      {dialog?.type === 'content' && (
        <AddContentDialog
          app={app}
          alreadyIncludedIds={dialog.target.defaultPlaylist}
          onConfirm={(ids) => (dialog.target.kind === 'group' ? app.addToDefaultPlaylist : app.addToDeviceDefaultPlaylist)(dialog.target.id, ids)}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.type === 'event' && (
        <AddEventDialog
          app={app}
          initialDate={dialog.date}
          editing={dialog.editing}
          scheduleNames={dialog.targets.map((t) => t.name)}
          onConfirm={saveEvent}
          onClose={() => setDialog(null)}
        />
      )}
      {pending && <BatchConfirmDialog {...pending} onClose={() => setPending(null)} />}
    </>
  );

  if (opened) {
    const t = opened;
    const isGroup = t.kind === 'group';
    return (
      <>
        <ScheduleEditor
          key={t.key}
          target={t}
          libraryById={libraryById}
          onBack={() => setOpenKey(null)}
          actions={{
            addContent: () => openDialog({ type: 'content', target: t }),
            scheduleMedia: (date) => openDialog({ type: 'event', targets: [t], date }),
            editEvent: (editing) => openDialog({ type: 'event', targets: [t], editing }),
            duplicateEvent: (e) => void (isGroup ? app.duplicateEvent : app.duplicateDeviceEvent)(t.id, e.id),
            deleteEvent: (e) => setPending({
              title: 'Delete this event?', confirmLabel: 'Delete event', danger: true, noun: 'event',
              rows: [{ id: e.id, label: e.name, detail: whenLabel(e) }],
              message: `${t.name} goes back to its everyday content at those times. Nothing is deleted from your library.`,
              onConfirm: () => (isGroup ? app.removeEvent : app.removeDeviceEvent)(t.id, e.id),
            }),
            moveItem: (item, direction) => void (isGroup ? app.reorderDefaultPlaylist : app.reorderDeviceDefaultPlaylist)(t.id, item.id, direction),
            removeItem: (item) => setPending({
              title: 'Remove from every day?', confirmLabel: 'Remove', danger: true, noun: 'item',
              rows: [{ id: item.id, label: item.name }],
              message: `${t.name} stops playing this every day. It stays in your library.`,
              onConfirm: () => (isGroup ? app.removeFromDefaultPlaylist : app.removeFromDeviceDefaultPlaylist)(t.id, item.id),
            }),
            setDuration: (item, seconds) => void app.setItemDuration(item.id, seconds),
            preview: onPreviewContent,
          }}
        />
        {dialogs}
      </>
    );
  }

  const q = query.trim().toLowerCase();
  const searched = q
    ? targets.filter((t) => [t.name, locationName(t), ...t.events.map((e) => e.name), ...(t.kind === 'group' ? devices.filter((d) => d.groupId === t.id).map((d) => d.name) : [])]
      .some((text) => text.toLowerCase().includes(q)))
    : targets;
  const visible = searched.filter((t) => inFilter(t, filter));
  const picked = targets.filter((t) => selected.has(t.key));
  const currentView = VIEWS.find((v) => v.value === view)!;
  const toggle = (key: string) => setSelected((prev) => {
    const next = new Set(prev);
    if (next.has(key)) next.delete(key); else next.add(key);
    return next;
  });

  const sections = [
    ...locations.map((l) => ({ id: l.id, name: l.name, rows: visible.filter((t) => t.locationId === l.id) })),
    { id: '', name: 'No location', rows: visible.filter((t) => !t.locationId) },
  ].filter((s) => s.rows.length > 0);

  return (
    <div className="home schedule">
      <div className="page-head"><h1>Schedule</h1></div>
      {app.displayHours && <DisplayHoursCard key={JSON.stringify(app.displayHours)} hours={app.displayHours} onSave={app.setDisplayHours} />}

      {targets.length > 0 && (
        <>
          <div className="home-search">
            <Icon name="search" size={16} />
            <input
              type="search"
              className="input"
              placeholder="Search groups, screens, events or locations"
              aria-label="Search schedules"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Escape') setQuery(''); }}
            />
            {query && (
              <button type="button" className="btn btn-ghost btn-icon" aria-label="Clear search" onClick={() => setQuery('')}><Icon name="x" size={15} /></button>
            )}
            {q && <span className="home-search-count" aria-live="polite">{visible.length} found</span>}
          </div>

          <div className="filter-bar">
            <div className="chip-group" role="radiogroup" aria-label="Show schedules">
              {([['all', 'All'], ['today', 'Event today'], ['upcoming', 'Upcoming'], ['empty', 'Empty']] as const).map(([value, label]) => (
                <button key={value} type="button" role="radio" aria-checked={filter === value} className={`chip${filter === value ? ' is-active' : ''}`} onClick={() => setFilter(value)}>
                  {label} <span className="chip-count">{searched.filter((t) => inFilter(t, value)).length}</span>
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
                  { heading: 'Show schedules as' },
                  ...VIEWS.map((v) => ({ label: v.label, icon: v.icon, hint: v.hint, checked: view === v.value, onSelect: () => setView(v.value) })),
                ]}
              />
              <button type="button" className={`chip${selectMode ? ' is-active' : ''}`} aria-pressed={selectMode} onClick={() => (selectMode ? exitSelect() : setSelectMode(true))}>
                <Icon name={selectMode ? 'x' : 'check'} size={14} /> {selectMode ? 'Done' : 'Select'}
              </button>
            </div>
          </div>
        </>
      )}

      {targets.length === 0 ? (
        <div className="empty-state">
          <Icon name="calendar" size={30} />
          <p className="text-muted" style={{ margin: 0 }}>Add a screen or a group on Home first, then build its schedule here.</p>
        </div>
      ) : sections.length === 0 ? (
        <div className="empty-state">
          <p className="text-muted" style={{ margin: 0 }}>No schedules match{q ? ` “${query.trim()}”` : ' this filter'}.</p>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => { setQuery(''); setFilter('all'); }}>Show all schedules</button>
        </div>
      ) : sections.map((s) => (
        <section key={s.id} className="location-section">
          {locations.length > 0 && (
            <div className="location-head">
              <Icon name="mapPin" size={15} />
              <h2>{s.name}</h2>
              <span className="group-head-count">{s.rows.length} schedule{s.rows.length === 1 ? '' : 's'}</span>
            </div>
          )}
          <div className={`device-list view-${view}`}>
            {s.rows.map((t) => (
              <ScheduleRow
                key={t.key}
                target={t}
                view={view}
                libraryById={libraryById}
                selectMode={selectMode}
                selected={selected.has(t.key)}
                onToggleSelect={toggle}
                onOpen={(x) => { exitSelect(); setOpenKey(x.key); }}
                onScheduleMedia={(x) => openDialog({ type: 'event', targets: [x] })}
                onAddContent={(x) => openDialog({ type: 'content', target: x })}
              />
            ))}
          </div>
        </section>
      ))}

      {selectMode && (
        <div className="batch-bar" role="region" aria-label="Batch actions">
          <span className="batch-count"><strong>{picked.length}</strong> selected</span>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setSelected(new Set(visible.map((t) => t.key)))}>Select all{q || filter !== 'all' ? ' shown' : ''}</button>
          <button type="button" className="btn btn-ghost btn-sm" disabled={picked.length === 0} onClick={() => setSelected(new Set())}>None</button>
          <button type="button" className="btn btn-primary btn-sm" disabled={picked.length === 0} onClick={() => openDialog({ type: 'event', targets: picked })}>
            <Icon name="calendar" size={14} /> Schedule media…
          </button>
        </div>
      )}
      {dialogs}
    </div>
  );
}

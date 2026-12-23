import { Icon } from './icons/Icon';
import { Menu } from './Menu';
import { ActiveTag } from './ActiveTag';
import { TYPE_ICON, previewImageUrl } from './libraryItemMeta';
import { nextEvent, type ScheduleTarget } from '../utils/schedule';
import type { DeviceView } from './DeviceRow';
import type { LibraryItem } from '../api/types';

interface ScheduleRowProps {
  target: ScheduleTarget;
  view: DeviceView;
  libraryById: Map<string, LibraryItem>;
  selectMode: boolean;
  selected: boolean;
  onToggleSelect: (key: string) => void;
  onOpen: (target: ScheduleTarget) => void;
  onScheduleMedia: (target: ScheduleTarget) => void;
  onAddContent: (target: ScheduleTarget) => void;
}

/** One group's (or single screen's) schedule at a glance, in the same layouts as a screen on Home. */
export function ScheduleRow({ target, view, libraryById, selectMode, selected, onToggleSelect, onOpen, onScheduleMedia, onAddContent }: ScheduleRowProps) {
  const playing = target.active.ids.map((id) => libraryById.get(id)).find((i) => !!i);
  const thumb = playing && previewImageUrl(playing);
  const count = target.defaultPlaylist.length;
  const next = nextEvent(target.events);

  return (
    <div className={`device-row library-row schedule-row view-${view}${selected ? ' is-selected' : ''}`} data-schedule-key={target.key}>
      {selectMode && (
        <input type="checkbox" className="device-row-check" aria-label={`Select ${target.name}`} checked={selected} onChange={() => onToggleSelect(target.key)} />
      )}
      {view !== 'compact' && (
        <button
          type="button"
          className="device-row-thumb"
          style={thumb ? { backgroundImage: `url(${thumb})` } : undefined}
          aria-label={`Open ${target.name}`}
          title={playing ? `Showing ${playing.name}` : 'Nothing to show'}
          onClick={() => onOpen(target)}
        >
          {!thumb && (playing
            ? <Icon name={TYPE_ICON[playing.type]} size={view === 'tiles' ? 28 : 18} />
            : target.active.door ? <span className="door-thumb">{target.active.door.title}</span>
              : <span className="device-row-thumb-label">{target.active.kind === 'blackout' ? 'Black' : 'Empty'}</span>)}
        </button>
      )}

      <div className="device-row-main">
        <div className="device-row-title">
          <button type="button" className="folder-open device-row-name" onClick={() => onOpen(target)}>{target.name}</button>
          <ActiveTag active={target.active} hideDefault />
        </div>
        <div className="device-row-meta">
          <span>{target.kind === 'device' ? 'Single screen' : `${target.screenCount} screen${target.screenCount === 1 ? '' : 's'}`}</span>
          {count === 0
            ? <span className="lib-unused">Nothing every day</span>
            : <span>{count} item{count === 1 ? '' : 's'} every day</span>}
          {next && <span className="truncate" title={next.event.name}>Next: {next.event.name}, {next.label}</span>}
        </div>
      </div>

      <div className="device-row-controls">
        <button type="button" className="btn btn-secondary btn-sm device-row-identify" aria-label={`Schedule media on ${target.name}`} onClick={() => onScheduleMedia(target)}>
          <Icon name="calendar" size={15} /> <span className="device-row-identify-label">Schedule media</span>
        </button>
        <Menu
          label={`More actions for ${target.name}`}
          compact
          entries={[
            { label: 'Open schedule', icon: 'calendar', onSelect: () => onOpen(target) },
            { label: 'Schedule media…', icon: 'plus', onSelect: () => onScheduleMedia(target) },
            { label: 'Add everyday content…', icon: 'image', onSelect: () => onAddContent(target) },
          ]}
        />
      </div>
    </div>
  );
}

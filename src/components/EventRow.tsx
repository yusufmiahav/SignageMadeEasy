import { Icon } from './icons/Icon';
import { Menu } from './Menu';
import { TYPE_ICON, previewImageUrl } from './libraryItemMeta';
import { eventTiming, shortDate, whenLabel } from '../utils/schedule';
import type { LibraryItem, ScheduleEvent } from '../api/types';

interface EventRowProps {
  event: ScheduleEvent;
  libraryById: Map<string, LibraryItem>;
  /** Name of the clashing event that keeps this one off screen today, if any. */
  hiddenByName?: string;
  onEdit: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
}

export function EventRow({ event, libraryById, hiddenByName, onEdit, onDuplicate, onDelete }: EventRowProps) {
  const items = event.libIds.map((id) => libraryById.get(id)).filter((i): i is LibraryItem => !!i);
  const thumb = items[0] && previewImageUrl(items[0]);
  const timing = eventTiming(event);
  return (
    <div className={`device-row schedule-item-row event-row${timing.state === 'ended' ? ' is-ended' : ''}`}>
      <button type="button" className="device-row-thumb" style={thumb ? { backgroundImage: `url(${thumb})` } : undefined} aria-label={`Edit ${event.name}`} onClick={onEdit}>
        {!thumb && <Icon name={items[0] ? TYPE_ICON[items[0].type] : 'calendar'} size={18} />}
      </button>
      <div className="device-row-main">
        <div className="device-row-title">
          <span className="device-row-name" title={event.name}>{event.name}</span>
          {hiddenByName && (timing.state === 'now' || timing.state === 'later') && <span className="tag tag-warning" title={`${hiddenByName} is on at the same time and started first`}>Hidden today</span>}
          {!hiddenByName && timing.state === 'now' && <span className="tag tag-accent">On now</span>}
          {!hiddenByName && timing.state === 'later' && <span className="tag tag-accent">Later today</span>}
          {timing.state === 'ended' && <span className="tag tag-neutral">Ended</span>}
        </div>
        <div className="device-row-meta schedule-item-meta">
          <span>{whenLabel(event)}</span>
          {timing.state === 'upcoming' && event.start !== event.end && <span>Next on {shortDate(timing.date)}</span>}
          <span className="truncate" title={items.map((i) => i.name).join('\n')}>
            {items.length === 0 ? 'Shows nothing' : `${items[0].name}${items.length > 1 ? ` +${items.length - 1}` : ''}`}
          </span>
        </div>
      </div>
      <div className="device-row-controls">
        <button type="button" className="btn btn-secondary btn-sm" aria-label={`Edit event ${event.name}`} onClick={onEdit}>Edit</button>
        <Menu
          label={`More actions for ${event.name}`}
          compact
          entries={[
            { label: 'Edit…', icon: 'pencil', onSelect: onEdit },
            { label: 'Duplicate', icon: 'copy', onSelect: onDuplicate },
            'divider',
            { label: 'Delete…', icon: 'trash', danger: true, onSelect: onDelete },
          ]}
        />
      </div>
    </div>
  );
}

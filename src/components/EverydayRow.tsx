import { Icon } from './icons/Icon';
import { Menu } from './Menu';
import { TYPE_ICON, TYPE_LABEL, metaText, previewImageUrl } from './libraryItemMeta';
import type { LibraryItem } from '../api/types';

const DEFAULT_SECONDS = 8;

interface EverydayRowProps {
  item: LibraryItem;
  order: number;
  isFirst: boolean;
  isLast: boolean;
  onMove: (direction: 'up' | 'down') => void;
  onPreview: () => void;
  onRemove: () => void;
  onSetDuration: (seconds: number) => void;
}

/** One item in a schedule's everyday playlist. */
export function EverydayRow({ item, order, isFirst, isLast, onMove, onPreview, onRemove, onSetDuration }: EverydayRowProps) {
  const thumb = previewImageUrl(item);
  // Videos run for their own length and PDFs page through, so neither has a set time.
  const timed = item.type !== 'video' && item.type !== 'pdf';
  const seconds = item.durationSec ?? DEFAULT_SECONDS;
  const meta = metaText(item);
  return (
    <div className="device-row schedule-item-row everyday-row">
      <button type="button" className="device-row-thumb" style={thumb ? { backgroundImage: `url(${thumb})` } : undefined} aria-label={`Preview ${item.name}`} onClick={onPreview}>
        {!thumb && <Icon name={TYPE_ICON[item.type]} size={18} />}
      </button>
      <div className="device-row-main">
        <div className="device-row-title"><span className="device-row-name" title={item.name}>{order}. {item.name}</span></div>
        <div className="device-row-meta">
          {timed ? (
            <label className="everyday-duration" title="Applies wherever this item is used">
              Plays for
              <input
                key={seconds}
                type="number"
                className="input"
                min={1}
                defaultValue={seconds}
                aria-label={`Seconds ${item.name} plays for`}
                onBlur={(e) => {
                  const n = Math.round(Number(e.target.value));
                  if (!Number.isFinite(n) || n < 1) e.target.value = String(seconds);
                  else if (n !== seconds) onSetDuration(n);
                }}
                onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
              />
              sec
            </label>
          ) : <span className="truncate">{[TYPE_LABEL[item.type], meta].filter(Boolean).join(' · ')}</span>}
        </div>
      </div>
      <div className="device-row-controls">
        <button type="button" className="btn btn-ghost btn-icon" aria-label={`Move ${item.name} up`} disabled={isFirst} onClick={() => onMove('up')}><Icon name="chevronUp" size={16} /></button>
        <button type="button" className="btn btn-ghost btn-icon" aria-label={`Move ${item.name} down`} disabled={isLast} onClick={() => onMove('down')}><Icon name="chevronDown" size={16} /></button>
        <Menu
          label={`More actions for ${item.name}`}
          compact
          entries={[
            { label: 'Preview', icon: 'eye', onSelect: onPreview },
            'divider',
            { label: 'Remove from every day…', icon: 'x', danger: true, onSelect: onRemove },
          ]}
        />
      </div>
    </div>
  );
}

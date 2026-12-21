import { useRef, useState } from 'react';
import { Icon } from './icons/Icon';
import { Menu, type MenuEntry } from './Menu';
import { TYPE_ICON, TYPE_LABEL, downloadUrlFor, metaText, previewImageUrl } from './libraryItemMeta';
import type { DeviceView } from './DeviceRow';
import type { LibraryItem } from '../api/types';

interface LibraryRowProps {
  item: LibraryItem;
  view: DeviceView;
  /** Where this item is used (playlists, schedules, overrides…). Empty = unused. */
  usedIn: string[];
  /** Shown when the list spans several folders (search or a filter is on). */
  folderName?: string;
  selectMode: boolean;
  selected: boolean;
  onToggleSelect: (id: string) => void;
  onPreview: (item: LibraryItem) => void;
  onRename: (id: string, name: string) => void;
  onEditTags: (item: LibraryItem) => void;
  /** NDI and TfL items only — reopens their setup dialog. */
  onConfigure?: (item: LibraryItem) => void;
  /** Omitted when there are no folders to move into. */
  onMove?: (item: LibraryItem) => void;
  onSetLocked: (item: LibraryItem, locked: boolean) => void;
  onDelete: (item: LibraryItem) => void;
}

/**
 * One library item, in the same row/tile/compact layouts as a screen on Home:
 * what it is and where it's used on the left, a Preview button and a single "⋯"
 * menu on the right — instead of a cluster of small icons on every thumbnail.
 */
export function LibraryRow(props: LibraryRowProps) {
  const { item, view, usedIn, folderName, selectMode, selected, onToggleSelect, onPreview, onRename, onEditTags, onConfigure, onMove, onSetLocked, onDelete } = props;
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(item.name);
  const skipSave = useRef(false);
  const thumb = previewImageUrl(item);
  const download = downloadUrlFor(item);
  const configurable = item.type === 'ndi' || item.type === 'tfl-status' || item.type === 'tfl-arrivals';
  const meta = metaText(item);

  const save = () => {
    if (skipSave.current) { skipSave.current = false; return; }
    skipSave.current = true;
    const trimmed = name.trim();
    if (trimmed && trimmed !== item.name) onRename(item.id, trimmed);
    setEditing(false);
  };

  const entries: MenuEntry[] = [
    { label: 'Preview', icon: 'eye', onSelect: () => onPreview(item) },
    { label: 'Rename', icon: 'pencil', onSelect: () => { setName(item.name); skipSave.current = false; setEditing(true); } },
    { label: item.tags.length ? 'Edit tags…' : 'Add tags…', icon: 'tag', onSelect: () => onEditTags(item) },
    configurable && onConfigure ? { label: 'Edit options…', icon: 'sliders', onSelect: () => onConfigure(item) } : null,
    onMove ? { label: 'Move to folder…', icon: 'folder', onSelect: () => onMove(item) } : null,
    download ? { label: 'Download', icon: 'download', onSelect: () => { window.open(download, '_blank', 'noopener'); } } : null,
    'divider',
    item.locked
      ? { label: 'Unlock', icon: 'lock', onSelect: () => onSetLocked(item, false), hint: 'Allow deleting and "Clear unused" again' }
      : { label: 'Lock (keep when clearing)', icon: 'lock', onSelect: () => onSetLocked(item, true), hint: 'Protects this from "Clear unused" and from being deleted' },
    {
      label: 'Delete…', icon: 'trash', danger: true, disabled: !!item.locked, onSelect: () => onDelete(item),
      hint: item.locked ? 'Locked — unlock it first' : undefined,
    },
  ];

  const usage = usedIn.length === 0
    ? <span className="lib-unused">Unused</span>
    : <span className="lib-used" title={usedIn.join('\n')}>In {usedIn[0]}{usedIn.length > 1 ? ` +${usedIn.length - 1}` : ''}</span>;

  return (
    <div className={`device-row library-row view-${view}${selected ? ' is-selected' : ''}`} data-library-id={item.id}>
      {selectMode && (
        <input type="checkbox" className="device-row-check" aria-label={`Select ${item.name}`} checked={selected} onChange={() => onToggleSelect(item.id)} />
      )}
      {view !== 'compact' && (
        <button
          type="button"
          className="device-row-thumb"
          style={thumb ? { backgroundImage: `url(${thumb})` } : undefined}
          aria-label={`Preview ${item.name}`}
          onClick={() => onPreview(item)}
        >
          {!thumb && <Icon name={TYPE_ICON[item.type]} size={view === 'tiles' ? 28 : 18} />}
          {item.transcodeStatus === 'processing' && <span className="device-row-thumb-status">Processing…</span>}
        </button>
      )}

      <div className="device-row-main">
        <div className="device-row-title">
          {view === 'compact' && <Icon name={TYPE_ICON[item.type]} size={14} />}
          {editing ? (
            <input
              className="input device-row-rename"
              aria-label="Item name"
              value={name}
              autoFocus
              onChange={(e) => setName(e.target.value)}
              onBlur={save}
              onKeyDown={(e) => { if (e.key === 'Enter') save(); if (e.key === 'Escape') { skipSave.current = true; setEditing(false); } }}
            />
          ) : (
            <span className="device-row-name" title={item.name}>{item.name}</span>
          )}
          {item.locked && <span className="tag tag-lock" title="Locked — kept by Clear unused, can't be deleted"><Icon name="lock" size={11} /> Locked</span>}
        </div>
        <div className="device-row-meta">
          <span>{TYPE_LABEL[item.type]}</span>
          {usage}
          {meta && <span className="truncate" title={meta}>{meta}</span>}
          {folderName && <span><Icon name="folder" size={11} /> {folderName}</span>}
          {item.tags.length > 0 && <span className="truncate">#{item.tags.join(' #')}</span>}
        </div>
      </div>

      <div className="device-row-controls">
        <button type="button" className="btn btn-secondary btn-sm device-row-identify" aria-label={`Preview ${item.name}`} onClick={() => onPreview(item)}>
          <Icon name="eye" size={15} /> <span className="device-row-identify-label">Preview</span>
        </button>
        <Menu label={`More actions for ${item.name}`} compact entries={entries} />
      </div>
    </div>
  );
}

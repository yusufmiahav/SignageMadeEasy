import { useRef, useState } from 'react';
import { classifyMediaFile } from '../utils/mediaFile';
import { Icon, type IconName } from '../components/icons/Icon';
import { LibraryRow } from '../components/LibraryRow';
import { Menu, type MenuEntry } from '../components/Menu';
import type { DeviceView } from '../components/DeviceRow';
import { TYPE_LABEL } from '../components/libraryItemMeta';
import { LibraryAddChooserDialog } from '../components/dialogs/LibraryAddChooserDialog';
import { NewFolderDialog } from '../components/dialogs/NewFolderDialog';
import { MoveToFolderDialog } from '../components/dialogs/MoveToFolderDialog';
import { EditTagsDialog } from '../components/dialogs/EditTagsDialog';
import { BatchConfirmDialog, type BatchConfirmDialogProps } from '../components/dialogs/BatchConfirmDialog';
import { libraryUsage } from '../api/libraryUsage';
import type { AppState } from '../hooks/useAppState';
import type { Folder, LibraryItem } from '../api/types';

interface LibraryScreenProps {
  app: AppState;
  onOpenAnnounceDialog: () => void;
  onOpenNdiDialog: () => void;
  onOpenTflDialog: () => void;
  onOpenTflArrivalsDialog: () => void;
  onConfigureTflItem: (item: LibraryItem) => void;
  onPreviewContent: (item: LibraryItem) => void;
}

interface InFlightUpload {
  key: string;
  name: string;
  pct: number;
}

type UsageFilter = 'all' | 'used' | 'unused' | 'locked';
type TypeFilter = 'all' | 'image' | 'video' | 'pdf' | 'announcement' | 'live';

const VIEW_KEY = 'signagemadeeasy.libraryView';
const VIEWS: { value: DeviceView; label: string; icon: IconName; hint: string }[] = [
  { value: 'rows', label: 'Rows', icon: 'list', hint: 'Thumbnail and details' },
  { value: 'tiles', label: 'Tiles', icon: 'grid', hint: 'Big previews in a grid' },
  { value: 'compact', label: 'Compact', icon: 'sliders', hint: 'Dense list, no thumbnails' },
];
const TYPES: { value: TypeFilter; label: string }[] = [
  { value: 'all', label: 'All types' },
  { value: 'image', label: 'Images' },
  { value: 'video', label: 'Videos' },
  { value: 'pdf', label: 'PDFs' },
  { value: 'announcement', label: 'Announcements' },
  { value: 'live', label: 'Live (clock, NDI, TfL)' },
];

function initialView(): DeviceView {
  try {
    const v = localStorage.getItem(VIEW_KEY);
    if (v === 'rows' || v === 'compact') return v;
  } catch {
    // storage unavailable
  }
  return 'tiles';
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/**
 * The content library, laid out like Home: search, filter chips (All / In use /
 * Unused / Locked), a View switch, compact rows with one Preview button and a "⋯"
 * menu, and select mode with a batch Actions menu. "Clear unused" deletes every
 * item no playlist, schedule, override or announcement uses — except locked ones —
 * after a popup that lists exactly what will go.
 */
export function LibraryScreen({ app, onOpenAnnounceDialog, onOpenNdiDialog, onOpenTflDialog, onOpenTflArrivalsDialog, onConfigureTflItem, onPreviewContent }: LibraryScreenProps) {
  const {
    library, folders, groups, devices, addImage, addVideo, addPdf, addPptx, addClock, removeLibraryItems, renameLibraryItem, setLibraryItemTags,
    setLibraryItemFolder, addFolder, renameFolder, moveFolder, removeFolder, showToast, setLibraryItemsLocked, clearUnusedLibrary,
  } = app;
  const dropzoneInputRef = useRef<HTMLInputElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const videoInputRef = useRef<HTMLInputElement>(null);
  const pdfInputRef = useRef<HTMLInputElement>(null);
  const pptxInputRef = useRef<HTMLInputElement>(null);
  const [uploads, setUploads] = useState<InFlightUpload[]>([]);
  const [showAddChooser, setShowAddChooser] = useState(false);
  const [dragOver, setDragOver] = useState(false);

  const [query, setQuery] = useState('');
  const [usageFilter, setUsageFilter] = useState<UsageFilter>('all');
  const [typeFilter, setTypeFilter] = useState<TypeFilter>('all');
  const [tagFilter, setTagFilter] = useState<string | null>(null);
  const [view, setViewState] = useState<DeviceView>(initialView);
  const setView = (v: DeviceView) => {
    setViewState(v);
    try { localStorage.setItem(VIEW_KEY, v); } catch { /* best effort */ }
  };
  const currentView = VIEWS.find((v) => v.value === view) ?? VIEWS[1];

  const [currentFolderId, setCurrentFolderId] = useState<string | null>(null);
  const [showNewFolder, setShowNewFolder] = useState(false);
  const [moveItemTarget, setMoveItemTarget] = useState<LibraryItem | null>(null);
  const [moveFolderTarget, setMoveFolderTarget] = useState<Folder | null>(null);
  const [renamingFolder, setRenamingFolder] = useState<{ id: string; name: string } | null>(null);
  const [tagsTarget, setTagsTarget] = useState<LibraryItem | null>(null);
  const [pending, setPending] = useState<Omit<BatchConfirmDialogProps, 'onClose'> | null>(null);
  const [showMoveSelected, setShowMoveSelected] = useState(false);

  const [selectMode, setSelectMode] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const exitSelect = () => { setSelectMode(false); setSelected(new Set()); };
  const toggleSelect = (id: string) => setSelected((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  // ---- Derived data ----
  const usage = libraryUsage(groups, devices, app.roomsData.rooms, app.scenesData.scenes);
  const usedIn = (item: LibraryItem) => usage.get(item.id) ?? [];
  const folderName = new Map(folders.map((f) => [f.id, f.name]));
  const allTags = [...new Set(library.flatMap((item) => item.tags))].sort();
  const unusedItems = library.filter((i) => !usage.has(i.id) && !i.locked);
  const unusedLockedCount = library.filter((i) => !usage.has(i.id) && i.locked).length;

  const q = query.trim().toLowerCase();
  const matchesQuery = (i: LibraryItem) => !q || i.name.toLowerCase().includes(q) || i.tags.some((t) => t.toLowerCase().includes(q)) || TYPE_LABEL[i.type].toLowerCase().includes(q);
  const matchesType = (i: LibraryItem) => typeFilter === 'all'
    || (typeFilter === 'live' ? ['clock', 'ndi', 'tfl-status', 'tfl-arrivals'].includes(i.type) : i.type === typeFilter);
  const matchesTag = (i: LibraryItem) => !tagFilter || i.tags.includes(tagFilter);
  const matchesUsage = (i: LibraryItem) => usageFilter === 'all'
    || (usageFilter === 'used' && usage.has(i.id))
    || (usageFilter === 'unused' && !usage.has(i.id))
    || (usageFilter === 'locked' && !!i.locked);
  // While searching or filtering, look through every folder — "show me what's
  // unused" shouldn't depend on which folder happens to be open.
  const flattened = q !== '' || usageFilter !== 'all' || typeFilter !== 'all' || tagFilter !== null;
  const base = library.filter((i) => matchesQuery(i) && matchesType(i) && matchesTag(i));
  const countFor = (f: UsageFilter) => base.filter((i) => f === 'all' || (f === 'used' ? usage.has(i.id) : f === 'unused' ? !usage.has(i.id) : !!i.locked)).length;
  const visibleItems = base.filter((i) => matchesUsage(i) && (flattened || (i.folderId ?? null) === currentFolderId));
  const childFolders = flattened ? [] : folders.filter((f) => (f.parentId ?? null) === currentFolderId).sort((a, b) => a.name.localeCompare(b.name));
  const itemCountInFolder = (folderId: string) => library.filter((item) => (item.folderId ?? null) === folderId).length;
  const breadcrumb: Folder[] = [];
  for (let cursor = folders.find((f) => f.id === currentFolderId); cursor; cursor = folders.find((f) => f.id === cursor?.parentId)) breadcrumb.unshift(cursor);

  const selectedItems = visibleItems.filter((i) => selected.has(i.id));

  // ---- Uploads ----
  const trackUpload = async <T extends LibraryItem,>(file: File, upload: (file: File, onProgress: (pct: number) => void) => Promise<T>): Promise<T | undefined> => {
    const key = `${file.name}-${file.size}-${Date.now()}`;
    setUploads((prev) => [...prev, { key, name: file.name, pct: 0 }]);
    try {
      const item = await upload(file, (pct) => setUploads((prev) => prev.map((u) => (u.key === key ? { ...u, pct } : u))));
      // Uploading while a folder is open files the new item there.
      if (currentFolderId) await setLibraryItemFolder(item.id, currentFolderId);
      return item;
    } catch (err) {
      showToast(err instanceof Error ? err.message : `${file.name} failed to upload`);
      return undefined;
    } finally {
      setUploads((prev) => prev.filter((u) => u.key !== key));
    }
  };
  const handleDropped = async (files: FileList | null) => {
    if (!files) return;
    for (const file of Array.from(files)) {
      const kind = classifyMediaFile(file);
      if (kind === 'image') await trackUpload(file, addImage);
      else if (kind === 'video') await trackUpload(file, addVideo);
      else if (/\.pdf$/i.test(file.name)) await trackUpload(file, addPdf);
      else if (/\.pptx?$/i.test(file.name)) await trackUpload(file, addPptx);
      else showToast(`${file.name} isn't a supported image, video, PDF or PowerPoint file`);
    }
  };

  // ---- Actions (everything destructive goes through a confirm popup) ----
  const itemRows = (items: LibraryItem[]) => items.map((i) => ({ id: i.id, label: i.name, detail: [TYPE_LABEL[i.type], i.size].filter(Boolean).join(' · ') }));

  const askClearUnused = () => {
    if (unusedItems.length === 0) {
      showToast(unusedLockedCount ? `Nothing to clear — ${plural(unusedLockedCount, 'unused item')} ${unusedLockedCount === 1 ? 'is' : 'are'} locked` : 'Nothing to clear — everything is in use');
      return;
    }
    setPending({
      title: `Clear ${plural(unusedItems.length, 'unused item')}?`,
      message: 'These aren\'t in any playlist, schedule, override or announcement, so no screen will change. They are deleted from the hub for good, files included.',
      rows: itemRows(unusedItems),
      noun: 'item',
      note: unusedLockedCount > 0 ? `${plural(unusedLockedCount, 'locked item')} will be kept.` : 'Tip: lock anything you want to keep for later — Clear unused skips locked items.',
      confirmLabel: `Delete ${plural(unusedItems.length, 'item')}`,
      danger: true,
      onConfirm: () => clearUnusedLibrary(unusedItems.map((i) => i.id)),
    });
  };

  const askDelete = (items: LibraryItem[]) => {
    const deletable = items.filter((i) => !i.locked);
    const locked = items.length - deletable.length;
    if (deletable.length === 0) { showToast('Those items are locked — unlock them first'); return; }
    const inUse = deletable.filter((i) => usage.has(i.id)).length;
    setPending({
      title: `Delete ${deletable.length === 1 ? `"${deletable[0].name}"` : plural(deletable.length, 'item')}?`,
      message: inUse
        ? `${inUse === deletable.length ? (inUse === 1 ? 'It is' : 'They are') : `${inUse} of these are`} in use — deleting takes them off every playlist and schedule, so screens will change.`
        : 'Nothing uses these, so no screen will change.',
      rows: deletable.map((i) => ({ id: i.id, label: i.name, detail: usage.has(i.id) ? `In ${usedIn(i)[0]}` : 'Unused' })),
      noun: 'item',
      note: locked ? `${plural(locked, 'locked item')} will be kept.` : undefined,
      confirmLabel: `Delete ${plural(deletable.length, 'item')}`,
      danger: true,
      onConfirm: async () => { await removeLibraryItems(deletable.map((i) => i.id), true); exitSelect(); },
    });
  };

  const askDeleteFolder = (folder: Folder) => {
    const inside = itemCountInFolder(folder.id) + folders.filter((f) => f.parentId === folder.id).length;
    setPending({
      title: `Delete folder "${folder.name}"?`,
      message: inside ? `Its ${plural(inside, 'item')} move up a level — no content is deleted.` : 'The folder is empty.',
      rows: [{ id: folder.id, label: folder.name, detail: plural(itemCountInFolder(folder.id), 'item') }],
      noun: 'folder',
      confirmLabel: 'Delete folder',
      danger: true,
      onConfirm: () => removeFolder(folder.id, true),
    });
  };

  const askLock = (items: LibraryItem[], locked: boolean) => {
    const targets = items.filter((i) => !!i.locked !== locked);
    if (targets.length === 0) { showToast(`Already ${locked ? 'locked' : 'unlocked'}`); return; }
    if (targets.length === 1) { void setLibraryItemsLocked([targets[0].id], locked); return; }
    setPending({
      title: `${locked ? 'Lock' : 'Unlock'} ${plural(targets.length, 'item')}?`,
      message: locked ? 'Locked items are kept by "Clear unused" and can\'t be deleted until unlocked.' : 'These can be deleted again, and "Clear unused" will remove them if nothing uses them.',
      rows: itemRows(targets),
      noun: 'item',
      confirmLabel: `${locked ? 'Lock' : 'Unlock'} ${plural(targets.length, 'item')}`,
      onConfirm: () => setLibraryItemsLocked(targets.map((i) => i.id), locked),
    });
  };

  const moveSelected = async (folderId: string | null) => {
    const results = await Promise.allSettled(selectedItems.map((i) => setLibraryItemFolder(i.id, folderId)));
    const failed = results.filter((r) => r.status === 'rejected').length;
    showToast(failed ? `${selectedItems.length - failed} moved, ${failed} failed` : `${plural(selectedItems.length, 'item')} moved`);
    exitSelect();
  };

  const addEntries: MenuEntry[] = [
    { label: 'Upload images or videos', icon: 'uploadCloud', onSelect: () => dropzoneInputRef.current?.click() },
    { label: 'PDF', icon: 'fileText', onSelect: () => pdfInputRef.current?.click() },
    { label: 'PowerPoint', icon: 'fileText', onSelect: () => pptxInputRef.current?.click() },
    { label: 'More content types…', icon: 'plus', hint: 'Announcement, clock, NDI, TfL', onSelect: () => setShowAddChooser(true) },
    'divider',
    { label: 'New folder', icon: 'folderPlus', onSelect: () => setShowNewFolder(true) },
  ];

  const batchEntries: MenuEntry[] = [
    folders.length > 0 ? { label: 'Move to folder…', icon: 'folder', onSelect: () => setShowMoveSelected(true) } : null,
    { label: 'Add tags…', icon: 'tag', onSelect: () => setTagsTarget({ id: '__batch', name: '', type: 'image', tags: [] }) },
    { label: 'Lock…', icon: 'lock', onSelect: () => askLock(selectedItems, true) },
    { label: 'Unlock…', icon: 'lock', onSelect: () => askLock(selectedItems, false) },
    'divider',
    { label: `Delete ${plural(selectedItems.length, 'item')}…`, icon: 'trash', danger: true, onSelect: () => askDelete(selectedItems) },
  ];

  const usageChips: [UsageFilter, string][] = [['all', 'All'], ['used', 'In use'], ['unused', 'Unused'], ['locked', 'Locked']];
  const isEmpty = library.length === 0 && folders.length === 0;

  return (
    <div className="home library">
      {/* Hidden pickers driven by the Add menu and the drop strip. */}
      <input ref={dropzoneInputRef} type="file" multiple hidden accept="image/*,video/*,.mp4,.mov,.m4v,.avi,.mkv,.webm,.wmv,.flv,.3gp,.mpeg,.mpg,.ts,.ogv"
        onChange={(e) => { void handleDropped(e.target.files); e.target.value = ''; }} />
      <input ref={imageInputRef} type="file" multiple hidden accept="image/*"
        onChange={(e) => { void handleDropped(e.target.files); e.target.value = ''; }} />
      <input ref={videoInputRef} type="file" hidden accept="video/*,.mp4,.mov,.m4v,.avi,.mkv,.webm,.wmv,.flv,.3gp,.mpeg,.mpg,.ts,.ogv"
        onChange={(e) => { const f = e.target.files?.[0]; if (f) void trackUpload(f, addVideo); e.target.value = ''; }} />
      <input ref={pdfInputRef} type="file" hidden accept=".pdf,application/pdf"
        onChange={(e) => { const f = e.target.files?.[0]; if (f) void trackUpload(f, addPdf); e.target.value = ''; }} />
      <input ref={pptxInputRef} type="file" hidden accept=".ppt,.pptx,application/vnd.ms-powerpoint,application/vnd.openxmlformats-officedocument.presentationml.presentation"
        onChange={(e) => { const f = e.target.files?.[0]; if (f) void trackUpload(f, addPptx); e.target.value = ''; }} />

      <div className="page-head">
        <h1>Library</h1>
        <div className="page-head-actions">
          <button type="button" className="btn btn-secondary" onClick={askClearUnused} title="Delete everything no screen uses (locked items are kept)">
            <Icon name="trash" size={15} /> Clear unused{unusedItems.length > 0 ? ` (${unusedItems.length})` : ''}
          </button>
          <Menu label="Add" icon="plus" buttonClassName="btn btn-primary" entries={addEntries} />
        </div>
      </div>

      {!isEmpty && (
        <div className="home-search">
          <Icon name="search" size={16} />
          <input
            type="search"
            className="input"
            placeholder="Search by name, type or tag"
            aria-label="Search library"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Escape') setQuery(''); }}
          />
          {query && (
            <button type="button" className="btn btn-ghost btn-icon" aria-label="Clear search" onClick={() => setQuery('')}>
              <Icon name="x" size={15} />
            </button>
          )}
          {q && <span className="home-search-count" aria-live="polite">{visibleItems.length} found</span>}
        </div>
      )}

      {!isEmpty && (
        <div className="filter-bar">
          <div className="chip-group" role="radiogroup" aria-label="Show content">
            {usageChips.map(([value, label]) => (
              <button key={value} type="button" role="radio" aria-checked={usageFilter === value}
                className={`chip${usageFilter === value ? ' is-active' : ''}`} onClick={() => setUsageFilter(value)}>
                {value === 'locked' && <Icon name="lock" size={12} />}
                {label} <span className="chip-count">{countFor(value)}</span>
              </button>
            ))}
          </div>
          <div className="filter-bar-end">
            <Menu
              label={typeFilter === 'all' && !tagFilter ? 'Filter by type or tag' : 'Filter (on)'}
              icon="tag"
              compact
              buttonClassName={`chip chip-view${typeFilter !== 'all' || tagFilter ? ' is-active' : ''}`}
              entries={[
                { heading: 'Type' },
                ...TYPES.map((t) => ({ label: t.label, checked: typeFilter === t.value, onSelect: () => setTypeFilter(t.value) })),
                ...(allTags.length ? [
                  'divider' as const,
                  { heading: 'Tag' },
                  { label: 'Any tag', checked: tagFilter === null, onSelect: () => setTagFilter(null) },
                  ...allTags.map((t) => ({ label: `#${t}`, checked: tagFilter === t, onSelect: () => setTagFilter(t) })),
                ] : []),
              ]}
            />
            <Menu
              label={`View: ${currentView.label}`}
              icon={currentView.icon}
              compact
              buttonClassName="chip chip-view"
              entries={[{ heading: 'Show content as' }, ...VIEWS.map((v) => ({ label: v.label, hint: v.hint, checked: view === v.value, onSelect: () => setView(v.value) }))]}
            />
            <button type="button" className={`chip${selectMode ? ' is-active' : ''}`} aria-pressed={selectMode} onClick={() => (selectMode ? exitSelect() : setSelectMode(true))}>
              <Icon name={selectMode ? 'x' : 'check'} size={14} /> {selectMode ? 'Done' : 'Select'}
            </button>
          </div>
        </div>
      )}

      {(typeFilter !== 'all' || tagFilter) && (
        <div className="active-filters">
          {typeFilter !== 'all' && <button type="button" className="chip is-active" onClick={() => setTypeFilter('all')}>{TYPES.find((t) => t.value === typeFilter)?.label} <Icon name="x" size={12} /></button>}
          {tagFilter && <button type="button" className="chip is-active" onClick={() => setTagFilter(null)}>#{tagFilter} <Icon name="x" size={12} /></button>}
        </div>
      )}

      {!flattened && (currentFolderId || folders.length > 0) && (
        <nav className="lib-breadcrumb" aria-label="Folder">
          <button type="button" className={currentFolderId === null ? 'is-current' : ''} onClick={() => setCurrentFolderId(null)}>
            <Icon name="home" size={13} /> Library
          </button>
          {breadcrumb.map((folder) => (
            <span key={folder.id}>
              <Icon name="chevronRight" size={12} />
              <button type="button" className={folder.id === currentFolderId ? 'is-current' : ''} onClick={() => setCurrentFolderId(folder.id)}>{folder.name}</button>
            </span>
          ))}
        </nav>
      )}

      <div
        className={`lib-drop${dragOver ? ' is-over' : ''}`}
        role="button"
        tabIndex={0}
        onClick={() => dropzoneInputRef.current?.click()}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') dropzoneInputRef.current?.click(); }}
        onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => { e.preventDefault(); setDragOver(false); void handleDropped(e.dataTransfer.files); }}
      >
        <Icon name="uploadCloud" size={16} />
        <span>Drop files here or tap to upload{currentFolderId ? ` into ${folderName.get(currentFolderId)}` : ''}</span>
      </div>

      {uploads.map((u) => (
        <div key={u.key} className="lib-upload">
          <div><span className="truncate">Uploading {u.name}…</span><span className="text-muted">{u.pct}%</span></div>
          <div className="lib-upload-bar"><div style={{ width: `${u.pct}%` }} /></div>
        </div>
      ))}

      {isEmpty ? (
        <div className="empty-state">
          <Icon name="image" size={30} />
          <p className="text-muted" style={{ margin: 0 }}>No content yet. Upload images, videos or PDFs to get started.</p>
        </div>
      ) : childFolders.length === 0 && visibleItems.length === 0 ? (
        <div className="empty-state">
          <p className="text-muted" style={{ margin: 0 }}>
            {flattened ? 'Nothing matches.' : 'This folder is empty.'}
          </p>
          {flattened && (
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => { setQuery(''); setUsageFilter('all'); setTypeFilter('all'); setTagFilter(null); }}>
              Clear search and filters
            </button>
          )}
        </div>
      ) : (
        <div className={`device-list view-${view}`}>
          {childFolders.map((folder) => (
            <div key={folder.id} className={`device-row library-row folder-row view-${view}`}>
              {view !== 'compact' && (
                <button type="button" className="device-row-thumb folder-thumb" aria-label={`Open ${folder.name}`} onClick={() => setCurrentFolderId(folder.id)}>
                  <Icon name="folder" size={view === 'tiles' ? 30 : 18} />
                </button>
              )}
              <div className="device-row-main">
                <div className="device-row-title">
                  {view === 'compact' && <Icon name="folder" size={14} />}
                  {renamingFolder?.id === folder.id ? (
                    <input className="input device-row-rename" aria-label="Folder name" autoFocus value={renamingFolder.name}
                      onChange={(e) => setRenamingFolder({ id: folder.id, name: e.target.value })}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && renamingFolder.name.trim()) { void renameFolder(folder.id, renamingFolder.name.trim()); setRenamingFolder(null); }
                        if (e.key === 'Escape') setRenamingFolder(null);
                      }}
                      onBlur={() => { if (renamingFolder.name.trim() && renamingFolder.name.trim() !== folder.name) void renameFolder(folder.id, renamingFolder.name.trim()); setRenamingFolder(null); }}
                    />
                  ) : (
                    <button type="button" className="device-row-name folder-open" onClick={() => setCurrentFolderId(folder.id)}>{folder.name}</button>
                  )}
                </div>
                <div className="device-row-meta"><span>Folder</span><span>{plural(itemCountInFolder(folder.id), 'item')}</span></div>
              </div>
              <div className="device-row-controls">
                <button type="button" className="btn btn-secondary btn-sm device-row-identify" onClick={() => setCurrentFolderId(folder.id)}>
                  <Icon name="chevronRight" size={15} /> <span className="device-row-identify-label">Open</span>
                </button>
                <Menu label={`More actions for folder ${folder.name}`} compact entries={[
                  { label: 'Open', icon: 'folder', onSelect: () => setCurrentFolderId(folder.id) },
                  { label: 'Rename', icon: 'pencil', onSelect: () => setRenamingFolder({ id: folder.id, name: folder.name }) },
                  { label: 'Move to folder…', icon: 'move', onSelect: () => setMoveFolderTarget(folder) },
                  'divider',
                  { label: 'Delete folder…', icon: 'trash', danger: true, onSelect: () => askDeleteFolder(folder) },
                ]} />
              </div>
            </div>
          ))}
          {visibleItems.map((item) => (
            <LibraryRow
              key={item.id}
              item={item}
              view={view}
              usedIn={usedIn(item)}
              folderName={flattened && item.folderId ? folderName.get(item.folderId) : undefined}
              selectMode={selectMode}
              selected={selected.has(item.id)}
              onToggleSelect={toggleSelect}
              onPreview={onPreviewContent}
              onRename={renameLibraryItem}
              onEditTags={setTagsTarget}
              onConfigure={onConfigureTflItem}
              onMove={folders.length > 0 ? setMoveItemTarget : undefined}
              onSetLocked={(i, locked) => askLock([i], locked)}
              onDelete={(i) => askDelete([i])}
            />
          ))}
        </div>
      )}

      {selectMode && (
        <div className="batch-bar" role="region" aria-label="Batch actions">
          <span className="batch-count"><strong>{selectedItems.length}</strong> selected</span>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setSelected(new Set(visibleItems.map((i) => i.id)))}>Select all{flattened ? ' shown' : ''}</button>
          <button type="button" className="btn btn-ghost btn-sm" disabled={selectedItems.length === 0} onClick={() => setSelected(new Set())}>None</button>
          {selectedItems.length > 0 ? (
            <Menu label="Actions" icon="zap" buttonClassName="btn btn-primary btn-sm" entries={batchEntries} />
          ) : (
            <button type="button" className="btn btn-primary btn-sm" disabled>Actions</button>
          )}
        </div>
      )}

      {pending && <BatchConfirmDialog {...pending} onClose={() => setPending(null)} />}
      {tagsTarget && (
        <EditTagsDialog
          title={tagsTarget.id === '__batch' ? `Add tags to ${plural(selectedItems.length, 'item')}` : `Tags: ${tagsTarget.name}`}
          initial={tagsTarget.tags}
          suggestions={allTags}
          onSave={(tags) => {
            if (tagsTarget.id === '__batch') {
              void Promise.all(selectedItems.map((i) => setLibraryItemTags(i.id, [...new Set([...i.tags, ...tags])])))
                .then(() => showToast(`Tagged ${plural(selectedItems.length, 'item')}`));
            } else {
              void setLibraryItemTags(tagsTarget.id, tags);
            }
          }}
          onClose={() => setTagsTarget(null)}
        />
      )}
      {showNewFolder && <NewFolderDialog onConfirm={(name) => void addFolder(name, currentFolderId)} onClose={() => setShowNewFolder(false)} />}
      {moveItemTarget && (
        <MoveToFolderDialog folders={folders} title={`Move ${moveItemTarget.name}`} currentFolderId={moveItemTarget.folderId ?? null}
          onConfirm={(folderId) => void setLibraryItemFolder(moveItemTarget.id, folderId)} onClose={() => setMoveItemTarget(null)} />
      )}
      {showMoveSelected && (
        <MoveToFolderDialog folders={folders} title={`Move ${plural(selectedItems.length, 'item')}`} currentFolderId={currentFolderId}
          onConfirm={(folderId) => void moveSelected(folderId)} onClose={() => setShowMoveSelected(false)} />
      )}
      {moveFolderTarget && (
        <MoveToFolderDialog folders={folders} title={`Move ${moveFolderTarget.name}`} currentFolderId={moveFolderTarget.parentId} excludeSubtreeOf={moveFolderTarget.id}
          onConfirm={(folderId) => { void moveFolder(moveFolderTarget.id, folderId).catch((err) => showToast(err instanceof Error ? err.message : 'Move failed')); }}
          onClose={() => setMoveFolderTarget(null)} />
      )}
      {showAddChooser && (
        <LibraryAddChooserDialog
          onAddImage={() => imageInputRef.current?.click()}
          onAddVideo={() => videoInputRef.current?.click()}
          onAddPdf={() => pdfInputRef.current?.click()}
          onAddPptx={() => pptxInputRef.current?.click()}
          onAddAnnouncement={onOpenAnnounceDialog}
          onAddClock={() => void addClock('Clock')}
          onAddNdiSource={onOpenNdiDialog}
          onAddTflStatus={onOpenTflDialog}
          onAddTflArrivals={onOpenTflArrivalsDialog}
          onClose={() => setShowAddChooser(false)}
        />
      )}
    </div>
  );
}

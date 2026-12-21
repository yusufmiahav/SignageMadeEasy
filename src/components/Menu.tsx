import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Icon, type IconName } from './icons/Icon';

export type MenuEntry =
  | {
      label: string;
      icon?: IconName;
      onSelect: () => void;
      /** Red text — removes something or blanks screens. */
      danger?: boolean;
      disabled?: boolean;
      /** Renders a tick, for pick-one options (e.g. video quality). */
      checked?: boolean;
      hint?: string;
    }
  | { heading: string }
  | 'divider'
  | null
  | false;

interface MenuProps {
  /** Accessible name; also the visible text unless `compact`. */
  label: string;
  icon?: IconName;
  /** Icon-only trigger (still has an accessible name and tooltip). */
  compact?: boolean;
  buttonClassName?: string;
  entries: MenuEntry[];
  children?: ReactNode;
}

/**
 * A small dropdown: one button that opens a list of actions. Used to tuck the
 * less-frequent actions (identify, restart, rename, remove…) behind a single "⋯"
 * so every screen row stays one line tall even with dozens of screens.
 *
 * The popover is position: fixed and placed from the trigger's rect, so it is never
 * clipped by a scrolling parent and flips above the button when there's no room
 * below (common on phones near the bottom tab bar). Closes on outside tap, Escape,
 * scroll, resize, or picking an item. Arrow keys move between items.
 */
export function Menu({ label, icon = 'moreHorizontal', compact, buttonClassName, entries }: MenuProps) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number; maxHeight: number } | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const items = entries.filter(Boolean) as Exclude<MenuEntry, null | false>[];

  const close = useCallback((refocus = false) => {
    setOpen(false);
    setPos(null);
    if (refocus) buttonRef.current?.focus();
  }, []);

  // Places the popover under (or, without room, above) its trigger, clamped to the
  // viewport. Re-run on scroll/resize so the menu follows its button instead of
  // closing — closing on scroll made it vanish on phones from touch momentum.
  const place = useCallback(() => {
    if (!buttonRef.current || !menuRef.current) return;
    const b = buttonRef.current.getBoundingClientRect();
    const width = menuRef.current.offsetWidth;
    // Natural height, not the possibly-constrained current one.
    const natural = menuRef.current.scrollHeight + 2;
    const margin = 8;
    const left = Math.max(margin, Math.min(b.right - width, window.innerWidth - width - margin));
    const below = window.innerHeight - b.bottom - 4 - margin;
    const above = b.top - 4 - margin;
    // Open where it fits; if it fits neither side, use the roomier side and let the
    // list scroll inside that space rather than running off the screen.
    const openBelow = natural <= below || below >= above;
    const maxHeight = Math.max(120, openBelow ? below : above);
    const height = Math.min(natural, maxHeight);
    const top = openBelow ? b.bottom + 4 : b.top - 4 - height;
    setPos({ top, left, maxHeight });
  }, []);

  useLayoutEffect(() => {
    if (!open) return;
    place();
  }, [open, place]);

  // Focus the first item once the popover is visible (a visibility:hidden element
  // can't take focus). preventScroll so focusing never jumps the page.
  useEffect(() => {
    if (open && pos) menuRef.current?.querySelector<HTMLButtonElement>('[role^=menuitem]:not(:disabled)')?.focus({ preventScroll: true });
    // Only on first placement, not every reposition.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, pos !== null]);

  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => {
      if (menuRef.current?.contains(e.target as Node) || buttonRef.current?.contains(e.target as Node)) return;
      close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close(true);
    };
    const onScroll = (e: Event) => {
      if (menuRef.current?.contains(e.target as Node)) return;
      const b = buttonRef.current?.getBoundingClientRect();
      // Trigger scrolled out of view entirely — nothing sensible to anchor to.
      if (!b || b.bottom < 0 || b.top > window.innerHeight) return close();
      place();
    };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onScroll);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onScroll);
    };
  }, [open, close, place]);

  const onMenuKey = (e: React.KeyboardEvent) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp' && e.key !== 'Home' && e.key !== 'End') return;
    e.preventDefault();
    const list = [...(menuRef.current?.querySelectorAll<HTMLButtonElement>('[role^=menuitem]:not(:disabled)') ?? [])];
    const i = list.indexOf(document.activeElement as HTMLButtonElement);
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? list.length - 1 : (i + (e.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length;
    list[next]?.focus();
  };

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className={buttonClassName ?? (compact ? 'btn btn-ghost btn-icon' : 'btn btn-secondary')}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={compact ? label : undefined}
        title={compact ? label : undefined}
        onClick={() => (open ? close() : setOpen(true))}
      >
        <Icon name={icon} size={16} />
        {!compact && <span>{label}</span>}
        {!compact && <Icon name="chevronDown" size={14} />}
      </button>
      {open && (
        <div
          ref={menuRef}
          role="menu"
          aria-label={label}
          className="menu-popover"
          style={pos ? { top: pos.top, left: pos.left, maxHeight: pos.maxHeight } : { visibility: 'hidden', top: 0, left: 0 }}
          onKeyDown={onMenuKey}
        >
          {items.map((entry, i) => {
            if (entry === 'divider') return <div key={i} className="menu-divider" role="separator" />;
            if ('heading' in entry) return <div key={i} className="menu-heading">{entry.heading}</div>;
            return (
              <button
                key={i}
                type="button"
                role={entry.checked !== undefined ? 'menuitemradio' : 'menuitem'}
                aria-checked={entry.checked}
                className={`menu-item${entry.danger ? ' is-danger' : ''}`}
                disabled={entry.disabled}
                title={entry.hint}
                onClick={() => {
                  close(true);
                  entry.onSelect();
                }}
              >
                <span className="menu-item-icon">
                  {entry.checked !== undefined ? (entry.checked ? <Icon name="check" size={15} /> : null) : entry.icon ? <Icon name={entry.icon} size={15} /> : null}
                </span>
                <span>{entry.label}</span>
              </button>
            );
          })}
        </div>
      )}
    </>
  );
}

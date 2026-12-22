import { Icon } from './icons/Icon';
import type { ScheduleEvent } from '../api/types';

const WEEKDAY_LABELS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function toISODate(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

interface CalendarProps {
  /** A group's or a device's own events — whichever this calendar is scoped to. */
  events: ScheduleEvent[];
  monthOffset: number;
  selectedDate: string;
  onSelectDate: (date: string) => void;
  /** Tapping the already-selected day again — opens "schedule media on this day". */
  onActivateDate?: (date: string) => void;
  onPrevMonth: () => void;
  onNextMonth: () => void;
}

export function Calendar({ events, monthOffset, selectedDate, onSelectDate, onActivateDate, onPrevMonth, onNextMonth }: CalendarProps) {
  const now = new Date();
  const viewed = new Date(now.getFullYear(), now.getMonth() + monthOffset, 1);
  const year = viewed.getFullYear();
  const month = viewed.getMonth();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const todayStr = toISODate(now);
  const monthLabel = viewed.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });

  const leadingBlanks = (viewed.getDay() + 6) % 7; // weeks start on Monday
  const cells: { day: number; dateStr: string; eventName: string }[] = [];
  for (let d = 1; d <= daysInMonth; d++) {
    const dateStr = `${year}-${pad2(month + 1)}-${pad2(d)}`;
    const weekday = new Date(year, month, d).getDay();
    // Same rule the hub uses: a weekday-restricted event only plays on those days.
    const dayEvents = events.filter((e) => dateStr >= e.start && dateStr <= e.end && (!e.daysOfWeek || e.daysOfWeek.length === 0 || e.daysOfWeek.includes(weekday)));
    cells.push({ day: d, dateStr, eventName: dayEvents.map((e) => e.name).join(', ') });
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <button type="button" className="btn btn-ghost btn-icon" aria-label="Previous month" onClick={onPrevMonth}>
          <Icon name="chevronLeft" size={14} />
        </button>
        <span style={{ fontSize: 12, fontWeight: 600 }}>{monthLabel}</span>
        <button type="button" className="btn btn-ghost btn-icon" aria-label="Next month" onClick={onNextMonth}>
          <Icon name="chevronRight" size={14} />
        </button>
      </div>
      <div className="calendar-grid">
        {WEEKDAY_LABELS.map((wl, i) => (
          <span key={i} className="calendar-weekday">{wl}</span>
        ))}
        {Array.from({ length: leadingBlanks }).map((_, i) => (
          <span key={`blank-${i}`} className="calendar-cell empty" />
        ))}
        {cells.map((cell) => {
          const isToday = cell.dateStr === todayStr;
          const isSelected = cell.dateStr === selectedDate;
          return (
            <button
              type="button"
              key={cell.dateStr}
              title={cell.eventName || (isSelected && onActivateDate ? 'Tap again to schedule media on this day' : undefined)}
              aria-label={`${cell.dateStr}${cell.eventName ? `, ${cell.eventName}` : ''}${isSelected ? ', selected' : ''}`}
              aria-pressed={isSelected}
              className={`calendar-cell${isSelected ? ' is-selected' : ''}${cell.eventName ? ' has-event' : ''}`}
              onClick={() => (isSelected && onActivateDate ? onActivateDate(cell.dateStr) : onSelectDate(cell.dateStr))}
              style={{
                fontWeight: isToday || isSelected ? 800 : 400,
                border: isSelected ? '1px solid var(--color-text)' : isToday ? '1px solid var(--color-accent)' : '1px solid transparent',
              }}
            >
              {cell.day}
              {cell.eventName && <span className="calendar-dot" aria-hidden="true" />}
            </button>
          );
        })}
      </div>
      {onActivateDate && (
        <p className="calendar-hint">Tap a day to see what's on · tap it again to schedule media for it</p>
      )}
    </div>
  );
}

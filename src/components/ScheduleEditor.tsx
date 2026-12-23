import { useLayoutEffect, useState } from 'react';
import { ActiveTag } from './ActiveTag';
import { Calendar } from './Calendar';
import { EventRow } from './EventRow';
import { EverydayRow } from './EverydayRow';
import { Icon } from './icons/Icon';
import { TYPE_ICON, previewImageUrl } from './libraryItemMeta';
import { eventTiming, hiddenBy, isOnDay, nextDay, shortDate, timeLabel, todayISO, type ScheduleTarget } from '../utils/schedule';
import type { LibraryItem, ScheduleEvent } from '../api/types';

export interface ScheduleActions {
  addContent: () => void;
  scheduleMedia: (date?: string) => void;
  editEvent: (event: ScheduleEvent) => void;
  duplicateEvent: (event: ScheduleEvent) => void;
  deleteEvent: (event: ScheduleEvent) => void;
  moveItem: (item: LibraryItem, direction: 'up' | 'down') => void;
  removeItem: (item: LibraryItem) => void;
  setDuration: (item: LibraryItem, seconds: number) => void;
  preview: (item: LibraryItem) => void;
}

interface ScheduleEditorProps {
  target: ScheduleTarget;
  libraryById: Map<string, LibraryItem>;
  actions: ScheduleActions;
  onBack: () => void;
}

/** One group's or single screen's whole schedule: what plays every day, the calendar, and its events. */
export function ScheduleEditor({ target, libraryById, actions, onBack }: ScheduleEditorProps) {
  const [monthOffset, setMonthOffset] = useState(0);
  const [selectedDate, setSelectedDate] = useState(todayISO());
  const [showEnded, setShowEnded] = useState(false);
  // Opened from a row that may be far down the list.
  useLayoutEffect(() => { window.scrollTo(0, 0); }, []);

  const resolve = (ids: string[]) => ids.map((id) => libraryById.get(id)).filter((i): i is LibraryItem => !!i);
  const everyday = resolve(target.defaultPlaylist);
  const [playing, ...alsoPlaying] = resolve(target.active.ids);
  const thumb = playing && previewImageUrl(playing);
  const outsideHours = target.active.label === 'Outside display hours';
  const overridden = target.active.kind === 'forced' || (target.active.kind === 'blackout' && !outsideHours);

  const today = todayISO();
  const ended = target.events.filter((e) => eventTiming(e).state === 'ended');
  const current = target.events
    .filter((e) => !ended.includes(e))
    .map((e) => ({ e, sort: `${nextDay(e, today)} ${e.startTime ?? ''}` }))
    .sort((a, b) => a.sort.localeCompare(b.sort))
    .map(({ e }) => e);
  const dayEvents = target.events.filter((e) => isOnDay(e, selectedDate));
  const allDayTakeover = dayEvents.find((e) => !e.startTime || !e.endTime);

  const eventRow = (e: ScheduleEvent) => (
    <EventRow key={e.id} event={e} libraryById={libraryById} hiddenByName={hiddenBy(target.events, e, today)?.name} onEdit={() => actions.editEvent(e)} onDuplicate={() => actions.duplicateEvent(e)} onDelete={() => actions.deleteEvent(e)} />
  );

  return (
    <div className="home schedule">
      <nav className="lib-breadcrumb" aria-label="Schedule location">
        <span><button type="button" onClick={onBack}><Icon name="chevronLeft" size={14} /> All schedules</button></span>
      </nav>
      <div className="page-head">
        <h1>{target.name}</h1>
        <div className="page-head-actions">
          <button type="button" className="btn btn-primary" onClick={() => actions.scheduleMedia()}><Icon name="plus" size={16} /> Schedule media</button>
        </div>
      </div>

      <div className="device-row schedule-now">
        <button
          type="button"
          className="device-row-thumb"
          style={thumb ? { backgroundImage: `url(${thumb})` } : undefined}
          disabled={!playing}
          aria-label={playing ? `Preview ${playing.name}` : 'Nothing showing'}
          onClick={() => playing && actions.preview(playing)}
        >
          {!thumb && playing && <Icon name={TYPE_ICON[playing.type]} size={24} />}
        </button>
        <div className="device-row-main">
          <div className="device-row-meta"><span>Showing now{target.kind === 'group' ? ` on ${target.screenCount} screen${target.screenCount === 1 ? '' : 's'}` : ''}</span></div>
          <div className="device-row-title">
            <span className="device-row-name">{playing ? playing.name : target.active.door ? target.active.door.title : target.active.kind === 'blackout' ? 'Black screen' : 'Nothing'}{alsoPlaying.length > 0 ? ` +${alsoPlaying.length} more` : ''}</span>
            <ActiveTag active={target.active} />
          </div>
          {target.active.kind === 'room' && <p className="schedule-note">This room is booked, so its door shows the booking. The schedule carries on when the booking ends.</p>}
          {outsideHours && <p className="schedule-note">It's outside the display hours set on the Schedule page.</p>}
          {target.active.kind === 'scene' && <p className="schedule-note">A scheduled scene is on. This schedule carries on when it ends.</p>}
          {overridden && <p className="schedule-note">This schedule is on hold. It carries on when you end the {target.active.kind === 'forced' ? 'override or scene' : 'blackout'} on Home.</p>}
        </div>
      </div>

      <div className="schedule-grid">
        <section className="schedule-everyday">
          <div className="group-head">
            <div className="group-head-title"><h2>Every day</h2><span className="group-head-count">Loops when no event is on</span></div>
            <button type="button" className="btn btn-secondary btn-sm" onClick={actions.addContent}><Icon name="plus" size={14} /> Add content</button>
          </div>
          {everyday.length === 0
            ? <p className="text-muted schedule-empty">Nothing yet. Add content for this schedule to play whenever no event is on.</p>
            : (
              <div className="device-list">
                {everyday.map((item, i) => (
                  <EverydayRow
                    key={item.id}
                    item={item}
                    order={i + 1}
                    isFirst={i === 0}
                    isLast={i === everyday.length - 1}
                    onMove={(direction) => actions.moveItem(item, direction)}
                    onPreview={() => actions.preview(item)}
                    onRemove={() => actions.removeItem(item)}
                    onSetDuration={(s) => actions.setDuration(item, s)}
                  />
                ))}
              </div>
            )}
        </section>

        <section className="schedule-calendar">
          <Calendar
            events={target.events}
            monthOffset={monthOffset}
            selectedDate={selectedDate}
            onSelectDate={setSelectedDate}
            onActivateDate={actions.scheduleMedia}
            onPrevMonth={() => setMonthOffset((o) => o - 1)}
            onNextMonth={() => setMonthOffset((o) => o + 1)}
          />
          <div className="schedule-day" aria-live="polite">
            <div className="group-head">
              <div className="group-head-title"><h2>{selectedDate === today ? 'Today' : shortDate(selectedDate)}</h2></div>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => actions.scheduleMedia(selectedDate)}><Icon name="plus" size={14} /> Schedule this day</button>
            </div>
            <ul>
              {dayEvents.map((e) => {
                const blocker = hiddenBy(target.events, e, selectedDate);
                return (
                  <li key={e.id}>
                    <span className="schedule-day-time">{timeLabel(e)}</span>
                    <span>
                      <button type="button" className="folder-open" onClick={() => actions.editEvent(e)}>{e.name}</button>
                      {blocker && <span className="schedule-clash">Won't show: {blocker.name} is on at the same time and started first</span>}
                    </span>
                  </li>
                );
              })}
              {!allDayTakeover && (
                <li>
                  <span className="schedule-day-time">{dayEvents.length > 0 ? 'Otherwise' : 'All day'}</span>
                  <span className="text-muted">{everyday.length > 0 ? 'Every day content' : 'Nothing to show'}</span>
                </li>
              )}
            </ul>
          </div>
        </section>

        <section className="schedule-events">
          <div className="group-head">
            <div className="group-head-title"><h2>Events</h2><span className="group-head-count">{current.length} on now or coming up</span></div>
          </div>
          {current.length === 0 && <p className="text-muted schedule-empty">No events coming up. Schedule media to replace the everyday content on certain dates or times.</p>}
          <div className="device-list">{current.map(eventRow)}</div>
          {ended.length > 0 && (
            <>
              <button type="button" className="btn btn-ghost btn-sm schedule-ended-toggle" aria-expanded={showEnded} onClick={() => setShowEnded((v) => !v)}>
                <Icon name={showEnded ? 'chevronUp' : 'chevronDown'} size={14} /> {showEnded ? 'Hide' : 'Show'} ended events ({ended.length})
              </button>
              {showEnded && <div className="device-list">{ended.map(eventRow)}</div>}
            </>
          )}
        </section>
      </div>
    </div>
  );
}

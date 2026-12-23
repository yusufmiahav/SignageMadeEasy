import type { ActiveContent } from '../api/resolve';

/** Why a screen or group is showing what it's showing right now. */
export function ActiveTag({ active, hideDefault }: { active: ActiveContent; hideDefault?: boolean }) {
  switch (active.kind) {
    case 'blackout': return <span className="tag tag-warning">{active.label}</span>;
    case 'forced': return <span className="tag tag-accent">Override</span>;
    case 'room': return <span className="tag tag-accent">{active.label}</span>;
    case 'scene': return <span className="tag tag-accent">Scene: {active.label}</span>;
    case 'event': return <span className="tag tag-accent">Event on now</span>;
    case 'default': return hideDefault ? null : <span className="tag tag-neutral">Every day</span>;
  }
}

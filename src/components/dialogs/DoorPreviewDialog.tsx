import { DialogShell } from './DialogShell';
import type { DoorText } from '../../api/types';

/** What a booked room's screen looks like (hub/browser-player draws the real one). */
export function DoorPreviewDialog({ door, onClose }: { door: DoorText; onClose: () => void }) {
  return (
    <DialogShell title={`Preview: ${door.title}`} onClose={onClose}>
      <div className="door-preview">
        <strong>{door.title}</strong>
        {door.subtitle && <span>{door.subtitle}</span>}
      </div>
    </DialogShell>
  );
}

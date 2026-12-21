import { useState } from 'react';
import { DialogShell } from './DialogShell';
import { Icon } from '../icons/Icon';

interface BlackoutDialogProps {
  /** e.g. "this group" or "every screen" — used in the dialog copy only. */
  scopeLabel: string;
  current: boolean;
  /** Bulk selections can be a mix of blacked-out and normal screens — offer both directions. */
  offerEnd?: boolean;
  onConfirm: (blackout: boolean) => Promise<void>;
  onClose: () => void;
}

// A straight confirmation rather than a radio choice: this dialog is only ever
// opened from a button already labelled "Blackout", and the old version opened
// with "Back to normal" pre-selected — so pressing Apply did nothing at all.
export function BlackoutDialog({ scopeLabel, current, offerEnd, onConfirm, onClose }: BlackoutDialogProps) {
  const [busy, setBusy] = useState(false);

  const apply = async (blackout: boolean) => {
    setBusy(true);
    try {
      await onConfirm(blackout);
    } finally {
      setBusy(false);
    }
    onClose();
  };

  return (
    <DialogShell title={current ? 'End blackout?' : 'Blackout?'} onClose={onClose}>
      {current ? (
        <p className="dialog-body" style={{ margin: 0 }}>
          {scopeLabel.charAt(0).toUpperCase() + scopeLabel.slice(1)} is blacked out. End the blackout to go back to normal content.
        </p>
      ) : (
        <>
          <p className="dialog-body" style={{ margin: 0 }}>
            {scopeLabel.charAt(0).toUpperCase() + scopeLabel.slice(1)} will go plain black — above any overridden content or
            announcement — until you end the blackout.
          </p>
          <div className="dialog-warning">
            <Icon name="alertTriangle" size={16} />
            <span>This takes effect immediately.</span>
          </div>
        </>
      )}
      <div className="dialog-actions">
        <button type="button" className="btn btn-secondary" disabled={busy} onClick={onClose}>Cancel</button>
        {offerEnd && !current && (
          <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => void apply(false)}>End blackout</button>
        )}
        {current ? (
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void apply(false)}>End blackout</button>
        ) : (
          <button type="button" className="btn btn-danger" disabled={busy} onClick={() => void apply(true)}>Blackout now</button>
        )}
      </div>
    </DialogShell>
  );
}

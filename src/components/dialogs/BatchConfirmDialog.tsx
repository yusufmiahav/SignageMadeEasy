import { useState, type ReactNode } from 'react';
import { DialogShell } from './DialogShell';
import { useUiSettings } from '../../hooks/useUiSettings';
import type { Device } from '../../api/types';

export interface BatchConfirmDialogProps {
  title: string;
  /** What will happen, in plain words. */
  message: ReactNode;
  /** Screens this acts on — or pass `rows` (with `noun`) for anything else, e.g. library items. */
  devices?: Device[];
  rows?: { id: string; label: string; detail?: string }[];
  /** Singular noun for `rows`, e.g. "item". Defaults to "screen". */
  noun?: string;
  /** Extra note under the list, e.g. what is being kept. */
  note?: ReactNode;
  confirmLabel: string;
  /** Red confirm button — blanks, reboots, reinstalls or removes screens. */
  danger?: boolean;
  /** Mention offline screens (they won't get commands until they're back). */
  warnOffline?: boolean;
  onConfirm: () => Promise<unknown> | void;
  onClose: () => void;
}

/**
 * "Are you sure?" for an action on several screens at once. Names every screen it
 * will touch (so a stray tick in select mode is caught before anything happens)
 * and only runs once the user presses the confirm button.
 */
export function BatchConfirmDialog({ title, message, devices = [], rows, noun = 'screen', note, confirmLabel, danger, warnOffline, onConfirm, onClose }: BatchConfirmDialogProps) {
  const [busy, setBusy] = useState(false);
  const { advancedDeviceInfo } = useUiSettings();
  const offline = devices.filter((d) => d.status !== 'online');
  const count = rows ? rows.length : devices.length;

  const run = async () => {
    setBusy(true);
    try {
      await onConfirm();
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <DialogShell title={title} onClose={busy ? () => {} : onClose}>
      <div className="batch-confirm" role="alertdialog" aria-label={title}>
        <p style={{ margin: 0 }}>{message}</p>
        <p className="batch-confirm-heading">
          {count} {noun}{count === 1 ? '' : 's'}:
        </p>
        <ul className="batch-confirm-list">
          {rows?.map((r) => (
            <li key={r.id}>
              <span className="truncate">{r.label}</span>
              {r.detail && <span className="text-muted">{r.detail}</span>}
            </li>
          ))}
          {!rows && devices.map((d) => (
            <li key={d.id}>
              <span className={`status-dot ${d.status}`} />
              <span className="truncate">{d.name}</span>
              {advancedDeviceInfo && <span className="text-muted">{d.ip}</span>}
            </li>
          ))}
        </ul>
        {note && <p className="text-muted" style={{ margin: 0, fontSize: 13 }}>{note}</p>}
        {warnOffline && offline.length > 0 && (
          <p className="batch-confirm-warn">
            {offline.length} of these {offline.length === 1 ? 'is' : 'are'} offline and may not respond.
          </p>
        )}
      </div>
      <div className="dialog-actions">
        <button type="button" className="btn btn-secondary" onClick={onClose} disabled={busy}>Cancel</button>
        <button type="button" className={`btn ${danger ? 'btn-danger' : 'btn-primary'}`} onClick={() => void run()} disabled={busy} autoFocus>
          {busy ? 'Working…' : confirmLabel}
        </button>
      </div>
    </DialogShell>
  );
}

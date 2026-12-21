import { useState } from 'react';
import { DialogShell } from './DialogShell';
import type { Device } from '../../api/types';

interface BatchEditIpDialogProps {
  devices: Device[];
  /** Resolves to error messages for any screen that couldn't be saved. */
  onSave: (changes: { device: Device; ip: string }[]) => Promise<string[]>;
  onClose: () => void;
}

const IPV4 = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;

/**
 * Edit the IP address of every selected screen in one place — for when screens
 * were re-flashed or the router handed out new addresses. Two steps: type the new
 * addresses, then review exactly what will change and confirm.
 */
export function BatchEditIpDialog({ devices, onSave, onClose }: BatchEditIpDialogProps) {
  const [ips, setIps] = useState<Record<string, string>>(() => Object.fromEntries(devices.map((d) => [d.id, d.ip])));
  const [step, setStep] = useState<'edit' | 'confirm'>('edit');
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);

  const value = (d: Device) => (ips[d.id] ?? '').trim();
  const invalid = devices.filter((d) => !IPV4.test(value(d)));
  const counts = new Map<string, number>();
  devices.forEach((d) => counts.set(value(d), (counts.get(value(d)) ?? 0) + 1));
  const duplicates = devices.filter((d) => value(d) && (counts.get(value(d)) ?? 0) > 1);
  const changes = devices.filter((d) => value(d) !== d.ip).map((d) => ({ device: d, ip: value(d) }));
  const problem = invalid.length
    ? `${invalid.map((d) => d.name).join(', ')}: not a valid IP address (e.g. 192.168.1.50)`
    : duplicates.length
      ? `Two screens can't share an address: ${duplicates.map((d) => d.name).join(', ')}`
      : null;

  const save = async () => {
    setBusy(true);
    try {
      const failed = await onSave(changes);
      if (failed.length) { setErrors(failed); setStep('edit'); } else onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <DialogShell title={step === 'edit' ? 'Edit IP addresses' : 'Confirm IP changes'} onClose={busy ? () => {} : onClose}>
      {step === 'edit' ? (
        <>
          <p className="text-muted" style={{ margin: '0 0 10px', fontSize: 13 }}>
            Change the address the hub uses to reach each screen — e.g. after re-flashing a Pi or a router change.
          </p>
          <div className="batch-ip-list">
            {devices.map((d) => (
              <label key={d.id} className="batch-ip-row">
                <span className="truncate"><span className={`status-dot ${d.status}`} /> {d.name}</span>
                <input
                  className={`input${!IPV4.test(value(d)) || duplicates.includes(d) ? ' is-invalid' : ''}`}
                  aria-label={`IP address for ${d.name}`}
                  inputMode="decimal"
                  value={ips[d.id] ?? ''}
                  onChange={(e) => setIps((prev) => ({ ...prev, [d.id]: e.target.value }))}
                />
              </label>
            ))}
          </div>
          {problem && <p className="batch-confirm-warn" role="alert">{problem}</p>}
          {errors.length > 0 && <p className="batch-confirm-warn" role="alert">{errors.join(' · ')}</p>}
          <div className="dialog-actions">
            <button type="button" className="btn btn-secondary" onClick={onClose}>Cancel</button>
            <button type="button" className="btn btn-primary" disabled={!!problem || changes.length === 0} onClick={() => { setErrors([]); setStep('confirm'); }}>
              {changes.length === 0 ? 'No changes' : `Review ${changes.length} change${changes.length === 1 ? '' : 's'}`}
            </button>
          </div>
        </>
      ) : (
        <>
          <div role="alertdialog" aria-label="Confirm IP changes">
            <p style={{ margin: '0 0 10px' }}>
              The hub will reach {changes.length === 1 ? 'this screen' : 'these screens'} at the new address{changes.length === 1 ? '' : 'es'} from now on.
              If an address is wrong the screen will show as offline until it's fixed.
            </p>
            <ul className="batch-confirm-list">
              {changes.map(({ device, ip }) => (
                <li key={device.id}>
                  <span className="truncate">{device.name}</span>
                  <span className="text-muted">{device.ip} → <strong>{ip}</strong></span>
                </li>
              ))}
            </ul>
          </div>
          <div className="dialog-actions">
            <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => setStep('edit')}>Back</button>
            <button type="button" className="btn btn-primary" disabled={busy} autoFocus onClick={() => void save()}>
              {busy ? 'Saving…' : `Change ${changes.length} IP${changes.length === 1 ? '' : 's'}`}
            </button>
          </div>
        </>
      )}
    </DialogShell>
  );
}

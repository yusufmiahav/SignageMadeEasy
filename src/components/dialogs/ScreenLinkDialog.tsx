import { useEffect, useState } from 'react';
import { DialogShell } from './DialogShell';
import { ScreenLinkPanel } from '../ScreenLinkPanel';
import type { AppState } from '../../hooks/useAppState';
import type { Device, ScreenLink } from '../../api/types';

export function ScreenLinkDialog({ app, device, onClose }: { app: AppState; device: Device; onClose: () => void }) {
  const { getScreenLink, showToast } = app;
  const [link, setLink] = useState<ScreenLink | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    getScreenLink(device.id).then(setLink, (err: unknown) => setError(err instanceof Error ? err.message : 'Could not get the link'));
  }, [getScreenLink, device.id]);

  return (
    <DialogShell title={device.name} onClose={onClose}>
      {link ? <ScreenLinkPanel link={link} showToast={showToast} /> : <p className="dialog-body" style={{ margin: 0 }}>{error ?? 'Loading…'}</p>}
    </DialogShell>
  );
}

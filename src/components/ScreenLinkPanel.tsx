import { Icon } from './icons/Icon';
import { copyText } from '../utils/clipboard';
import type { ScreenLink } from '../api/types';

/** The address to open on a browser-only screen — as a QR code, and to copy. */
export function ScreenLinkPanel({ link, showToast }: { link: ScreenLink; showToast: (message: string) => void }) {
  const copy = async () => {
    showToast((await copyText(link.screenUrl)) ? 'Link copied' : 'Could not copy — select the address and copy it instead');
  };
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12, padding: '6px 0' }}>
      <img src={link.qrDataUrl} alt="QR code for this screen's address" style={{ width: 200, height: 200 }} />
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, width: '100%' }}>
        <input className="input" readOnly aria-label="Screen address" value={link.screenUrl} style={{ flex: 1, fontSize: 12 }} onFocus={(e) => e.currentTarget.select()} />
        <button type="button" className="btn btn-secondary btn-icon" aria-label="Copy link" title="Copy link" onClick={() => void copy()}>
          <Icon name="copy" size={14} />
        </button>
      </div>
      <p className="text-muted" style={{ margin: 0, fontSize: 12 }}>
        On an IAdea signboard: Basic Settings → Set content, enter this address and press Play. Then set it
        as the start page under Advanced → Content → AppStart, so it comes back after a power cut. The screen
        shows as online here within a few seconds of opening it.
      </p>
    </div>
  );
}

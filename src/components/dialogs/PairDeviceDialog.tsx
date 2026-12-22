import { useRef, useState } from 'react';
import { DialogShell } from './DialogShell';
import { Icon } from '../icons/Icon';
import { ScreenLinkPanel } from '../ScreenLinkPanel';
import type { ScreenLink } from '../../api/types';
import { QrScanner } from '../QrScanner';
import type { AppState } from '../../hooks/useAppState';

type PairMode = 'scan' | 'qr' | 'manual' | 'browser';

const NO_GROUP = '__none__';
const LAST_GROUP_KEY = 'signagemadeeasy.lastPairLocation';

function lastPairedGroup(): string {
  try {
    return localStorage.getItem(LAST_GROUP_KEY) ?? NO_GROUP;
  } catch {
    return NO_GROUP;
  }
}

function rememberPairedGroup(groupId: string): void {
  try {
    localStorage.setItem(LAST_GROUP_KEY, groupId);
  } catch {
    // Best-effort — next pairing just won't default to this choice.
  }
}

const CUSTOM_HUB_NETWORK = '__custom__';

// Display-only — pulls a `a.b.c` /24 prefix out of the current hub-address field so
// the "Scanning…" status names the real subnet instead of a stale hardcoded one.
// Returns null for anything that isn't a dotted-quad host (a domain name); the scan
// itself still goes ahead either way, this just can't describe it as precisely.
function subnetPrefixForDisplay(input: string): string | null {
  let host = input.trim();
  try {
    host = new URL(input).hostname;
  } catch {
    host = host.split(':')[0];
  }
  const octets = host.split('.');
  if (octets.length < 3 || !octets.slice(0, 3).every((o) => /^\d{1,3}$/.test(o) && Number(o) <= 255)) return null;
  return octets.slice(0, 3).join('.');
}

interface PairDeviceDialogProps {
  app: AppState;
  onClose: () => void;
}

export function PairDeviceDialog({ app, onClose }: PairDeviceDialogProps) {
  const { groups, locations, addGroup, pairDevice, pairBrowserScreen, scanNetwork, showToast, savedHubNetworks } = app;
  // Remembers whatever was picked last time (including "no group") rather than
  // always defaulting to the first group — a group shouldn't be forced on a screen
  // just because it's the first one in the list; "no group, assign later" is the
  // actual default until someone chooses something else.
  const [groupId, setGroupId] = useState(() => {
    const last = lastPairedGroup();
    return last === NO_GROUP || groups.some((g) => g.id === last) ? last : NO_GROUP;
  });
  const [newGroupName, setNewGroupName] = useState('');
  // Only meaningful for a standalone screen (no group chosen above) — see
  // Device.locationId's comment; purely organizational, same as the group picker's
  // "+ New group" option but for filing this screen under a Location instead.
  const [locationId, setLocationId] = useState<string>('');
  const [mode, setMode] = useState<PairMode>('scan');
  const [scanning, setScanning] = useState(false);
  const [discovered, setDiscovered] = useState<{ id: string; name: string; ip: string }[]>([]);
  const [manualIp, setManualIp] = useState('');
  // Which address this screen is told to poll from now on — the hub otherwise
  // guesses from whatever host this browser used to reach it, which is wrong
  // whenever that's not an address the screen itself can reach: pairing remotely
  // (a tunnel/VPN) while the hub and screen are genuinely on one LAN, or a hub with
  // more than one fixed network address where different screens sit on different
  // ones. Pre-filled with this browser's own address as a reasonable starting
  // guess — correct for same-network pairing, needs overriding otherwise.
  const [hubUrl, setHubUrl] = useState(() => window.location.origin);
  // Once one or more networks are saved (Settings → Network), the hub-address field
  // above becomes a dropdown of them instead of a plain text box — defaulting to
  // whichever saved network matches this browser's own current address, or to the
  // "+ Custom address" option (which reveals the same free-text input as before)
  // when none match. No saved networks at all: skip the dropdown entirely and keep
  // the original always-editable, autofilled-from-this-connection text box.
  const [hubNetworkSelection, setHubNetworkSelection] = useState(() => {
    const match = savedHubNetworks.find((n) => n.url === window.location.origin);
    return match ? match.id : CUSTOM_HUB_NETWORK;
  });
  // Pairing can take a few seconds when the target IP is unreachable (the hub's own
  // identify() call waits out a timeout before giving up and pairing offline — see
  // hub/src/piAgent.ts) - most noticeable trying to pair a screen on a separate,
  // unroutable IP network. Without this the button just sits there with no feedback,
  // which reads as the UI having hung rather than as a normal, if slow, wait.
  const [pairingIp, setPairingIp] = useState<string | null>(null);
  // QrScanner calls onScan on every frame the code is still in view, not just once —
  // this ref (synchronous, unlike the pairingIp state) stops a burst of frames
  // decoded before the first pairFound() call's state update lands from firing
  // pairDevice() more than once for the same scan.
  const qrScanLockRef = useRef(false);

  const [browserName, setBrowserName] = useState('');
  const [creatingScreen, setCreatingScreen] = useState(false);
  const [screenLink, setScreenLink] = useState<ScreenLink | null>(null);

  const isNewGroup = groupId === '__new__';

  const resolveGroupId = async (): Promise<string | null> => {
    if (isNewGroup) {
      const group = await addGroup(newGroupName);
      rememberPairedGroup(group.id);
      return group.id;
    }
    rememberPairedGroup(groupId);
    return groupId === NO_GROUP ? null : groupId;
  };

  const changeMode = (m: PairMode) => {
    setMode(m);
    setDiscovered([]);
    setScanning(false);
  };

  const startScan = () => {
    setScanning(true);
    setDiscovered([]);
    // Passes whatever hub address is currently selected/entered as a subnet hint —
    // the hub unions its own auto-detected subnets with this one, so a genuinely
    // multi-homed hub or a remote-pairing session still finds displays on the
    // network this screen is actually meant to reach.
    scanNetwork(hubUrl).then((found) => {
      setScanning(false);
      setDiscovered(found);
    });
  };

  const pairFound = async (found: { id: string; name: string; ip: string }) => {
    setPairingIp(found.ip);
    try {
      const gid = await resolveGroupId();
      const device = await pairDevice({ name: found.name, ip: found.ip, groupId: gid, locationId: locationId || null, hubUrl: hubUrl.trim() || undefined });
      // This screen's MAC matched one the hub already had (it lost its own local
      // pairing — a re-flash, factory reset, or a stale IP nobody fixed up yet) —
      // the hub re-pointed that EXISTING device at it instead of creating a
      // duplicate, so the group/name picked above were never applied here.
      showToast(device.relinked ? `${device.name} reconnected — kept its existing group and schedule` : `Paired ${found.name}`);
      onClose();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not pair that display');
    } finally {
      setPairingIp(null);
    }
  };

  const handleQrScan = (ip: string) => {
    if (qrScanLockRef.current) return;
    qrScanLockRef.current = true;
    void pairFound({ id: 'qr', name: 'Scanned Display', ip }).finally(() => {
      qrScanLockRef.current = false;
    });
  };

  const createBrowserScreen = async () => {
    setCreatingScreen(true);
    try {
      const gid = await resolveGroupId();
      setScreenLink(await pairBrowserScreen({ name: browserName, groupId: gid, locationId: locationId || null, hubUrl: hubUrl.trim() || undefined }));
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not add that screen');
    } finally {
      setCreatingScreen(false);
    }
  };

  const connectManual = async () => {
    if (!manualIp) return;
    setPairingIp(manualIp);
    try {
      const gid = await resolveGroupId();
      const device = await pairDevice({ name: 'Display', ip: manualIp, groupId: gid, locationId: locationId || null, hubUrl: hubUrl.trim() || undefined });
      // See the scan-mode branch above for what `relinked` means.
      showToast(device.relinked ? `${device.name} reconnected — kept its existing group and schedule` : `Connected to ${manualIp}`);
      onClose();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not pair that display');
    } finally {
      setPairingIp(null);
    }
  };

  // Replaces the whole form: the screen exists now, so there's nothing left to choose.
  if (screenLink) {
    return (
      <DialogShell title="Open this on the screen" onClose={onClose}>
        <ScreenLinkPanel link={screenLink} showToast={showToast} />
        <button type="button" className="btn btn-primary btn-block" onClick={onClose}>Done</button>
      </DialogShell>
    );
  }

  return (
    <DialogShell title="Add a screen" onClose={onClose}>
      <div className="field">
        <label htmlFor="pair-group">Group</label>
        <select className="input" id="pair-group" value={groupId} onChange={(e) => setGroupId(e.target.value)}>
          <option value={NO_GROUP}>No group (can be assigned later)</option>
          {groups.map((g) => (
            <option key={g.id} value={g.id}>{g.name}</option>
          ))}
          <option value="__new__">+ New group</option>
        </select>
      </div>
      {isNewGroup && (
        <div className="field">
          <label htmlFor="new-loc-name">New group name</label>
          <input className="input" id="new-loc-name" placeholder="e.g. Lobby screens" value={newGroupName} onChange={(e) => setNewGroupName(e.target.value)} />
        </div>
      )}
      {groupId === NO_GROUP && locations.length > 0 && (
        <div className="field">
          <label htmlFor="pair-location">Location</label>
          <select className="input" id="pair-location" value={locationId} onChange={(e) => setLocationId(e.target.value)}>
            <option value="">No location</option>
            {locations.map((l) => (
              <option key={l.id} value={l.id}>{l.name}</option>
            ))}
          </select>
        </div>
      )}
      {savedHubNetworks.length > 0 ? (
        <div className="field">
          <label htmlFor="pair-hub-network">Hub address for this screen</label>
          <select
            className="input"
            id="pair-hub-network"
            value={hubNetworkSelection}
            onChange={(e) => {
              const value = e.target.value;
              setHubNetworkSelection(value);
              if (value !== CUSTOM_HUB_NETWORK) {
                const network = savedHubNetworks.find((n) => n.id === value);
                if (network) setHubUrl(network.url);
              }
            }}
          >
            {savedHubNetworks.map((n) => (
              <option key={n.id} value={n.id}>{n.name} ({n.url})</option>
            ))}
            <option value={CUSTOM_HUB_NETWORK}>+ Custom address</option>
          </select>
          {hubNetworkSelection === CUSTOM_HUB_NETWORK && (
            <input
              className="input"
              style={{ marginTop: 6 }}
              value={hubUrl}
              onChange={(e) => setHubUrl(e.target.value)}
              placeholder="http://192.168.1.47:4000"
            />
          )}
          <p className="text-muted" style={{ fontSize: 11, margin: '2px 0 0' }}>
            It needs to be one this specific screen can actually reach, not just one you can.
            Manage the saved list under Settings → Network.
          </p>
        </div>
      ) : (
        <div className="field">
          <label htmlFor="pair-hub-url">Hub address for this screen</label>
          <input className="input" id="pair-hub-url" value={hubUrl} onChange={(e) => setHubUrl(e.target.value)} />
          <p className="text-muted" style={{ fontSize: 11, margin: '2px 0 0' }}>
            Auto-filled from your current connection. Change this if you're pairing remotely (a
            tunnel/VPN) or this hub has more than one network address — it needs to be one this
            specific screen can actually reach, not just one you can. Save it under Settings →
            Network to pick it from a dropdown next time.
          </p>
        </div>
      )}

      <div className="seg" style={{ alignSelf: 'flex-start', flexWrap: 'wrap' }}>
        <label className="seg-opt"><input type="radio" name="pairMode" checked={mode === 'scan'} onChange={() => changeMode('scan')} />Scan network</label>
        <label className="seg-opt"><input type="radio" name="pairMode" checked={mode === 'qr'} onChange={() => changeMode('qr')} />Scan QR code</label>
        <label className="seg-opt"><input type="radio" name="pairMode" checked={mode === 'manual'} onChange={() => changeMode('manual')} />Enter IP</label>
        <label className="seg-opt"><input type="radio" name="pairMode" checked={mode === 'browser'} onChange={() => changeMode('browser')} />Android / browser screen</label>
      </div>

      {mode === 'scan' && !scanning && discovered.length === 0 && (
        <div style={{ textAlign: 'center', padding: '16px 0', display: 'flex', flexDirection: 'column', gap: 10, alignItems: 'center' }}>
          <Icon name="search" size={24} />
          <p className="dialog-body" style={{ margin: 0 }}>Look for signage-ready displays on this Wi-Fi network.</p>
          <button type="button" className="btn btn-primary" onClick={startScan}>Scan network</button>
        </div>
      )}
      {mode === 'scan' && scanning && (
        <div style={{ textAlign: 'center', padding: '20px 0', display: 'flex', flexDirection: 'column', gap: 10, alignItems: 'center' }}>
          <div className="scan-pulse" />
          <p className="text-muted" style={{ margin: 0 }}>
            {(() => {
              const prefix = subnetPrefixForDisplay(hubUrl);
              return prefix ? `Searching ${prefix}.0/24…` : 'Searching your network…';
            })()}
          </p>
        </div>
      )}
      {mode === 'scan' && !scanning && discovered.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          {discovered.map((found) => (
            <div key={found.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '8px 0', borderBottom: '1px solid var(--color-divider)' }}>
              <div>
                <div style={{ fontWeight: 600, fontSize: 13 }}>{found.name}</div>
                <div className="text-muted" style={{ fontSize: 12 }}>{found.ip}</div>
              </div>
              <button type="button" className="btn btn-secondary" disabled={pairingIp === found.ip} onClick={() => void pairFound(found)}>
                {pairingIp === found.ip ? 'Pairing…' : 'Pair'}
              </button>
            </div>
          ))}
          <button type="button" className="btn btn-ghost" style={{ alignSelf: 'flex-start', marginTop: 6 }} onClick={startScan}>Scan again</button>
        </div>
      )}

      {mode === 'qr' && (
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12, padding: '6px 0' }}>
          <QrScanner onScan={handleQrScan} />
          <p className="text-muted" style={{ margin: 0, textAlign: 'center', fontSize: 13 }}>
            {pairingIp !== null ? 'Pairing…' : 'Point your camera at the code shown on the display when it boots.'}
          </p>
        </div>
      )}

      {mode === 'manual' && (
        <>
          <div className="field">
            <label htmlFor="manual-ip">Display IP address</label>
            <input className="input" id="manual-ip" placeholder="192.168.1.42" value={manualIp} onChange={(e) => setManualIp(e.target.value)} />
          </div>
          <button type="button" className="btn btn-primary btn-block" disabled={pairingIp === manualIp && pairingIp !== null} onClick={() => void connectManual()}>
            {pairingIp === manualIp && pairingIp !== null ? 'Connecting…' : 'Connect'}
          </button>
          <p className="text-muted" style={{ fontSize: 12, margin: 0 }}>
            This IP is shown on the display's screen right after it boots.
            {pairingIp === manualIp && pairingIp !== null && ' Trying to reach it now — this can take a few seconds if it\'s unreachable.'}
          </p>
        </>
      )}

      {mode === 'browser' && (
        <>
          <p className="dialog-body" style={{ margin: 0 }}>
            For an IAdea signboard, Android box or smart TV that opens a web page. Shows images, videos and
            announcements — not PDFs, clocks, NDI or TfL boards. Videos play without sound.
          </p>
          <div className="field">
            <label htmlFor="browser-name">Screen name</label>
            <input className="input" id="browser-name" placeholder="e.g. Abbey Room door" value={browserName} onChange={(e) => setBrowserName(e.target.value)} />
          </div>
          <button type="button" className="btn btn-primary btn-block" disabled={creatingScreen} onClick={() => void createBrowserScreen()}>
            {creatingScreen ? 'Adding…' : 'Add screen and get its link'}
          </button>
        </>
      )}
    </DialogShell>
  );
}

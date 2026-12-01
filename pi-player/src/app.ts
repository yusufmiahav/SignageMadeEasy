import express from 'express';
import multer from 'multer';
import path from 'node:path';
import fsSync from 'node:fs';
import { fileURLToPath } from 'node:url';
import QRCode from 'qrcode';
import { agentRouter } from './agent.js';
import { getCachedState } from './poller.js';
import { getLocalIp } from './localIp.js';
import { loadConfig } from './config.js';
import * as mediaCache from './mediaCache.js';
import * as wifiManager from './wifiManager.js';
import * as localContent from './localContent.js';
import * as usbOverride from './usbOverride.js';
import * as underclock from './underclock.js';
import * as staticIp from './staticIp.js';
import * as ndiPlayer from './ndiPlayer.js';
import * as identifyFlash from './identifyFlash.js';
import * as pdfJump from './pdfJump.js';
import * as orientationConfig from './orientationConfig.js';
import * as displayOrientation from './displayOrientation.js';
import * as bootRotation from './bootRotation.js';
import * as displayResolution from './displayResolution.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const localContentUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, localContent.tmpDir()),
    filename: (_req, file, cb) => cb(null, `upload-${Date.now()}${path.extname(file.originalname)}`),
  }),
  // Generous cap — this is a single-file fallback, but the file may well be a video.
  limits: { fileSize: 2 * 1024 * 1024 * 1024 },
});

export function createApp() {
  const app = express();
  app.use(express.json());
  app.use(agentRouter);

  // The player page polls this locally rather than hitting the hub itself — keeps
  // "talk to the hub" and "render the page" decoupled, and means the page always has
  // something to show even mid-reconnect. Output 2's kiosk window (see
  // provision.sh's dual-output sway config) polls this exact same route with
  // ?output=2 — player.js reads its own URL's output param and passes it straight
  // through (see its own pollOnce). localContent/usbOverride/wifi-hotspot-setup
  // stay whole-machine/shared below: the same physical Pi either way, so both
  // outputs seeing the same fallback content or override is the correct behavior,
  // not an oversight.
  app.get('/state', (req, res) => {
    const output = req.query.output === '2' ? 2 : 1;
    const config = loadConfig(output);
    const { state, error } = getCachedState(output);
    // Points the page at locally cached media where available (see mediaCache.ts) —
    // falls back to the hub's own URL for anything not downloaded yet, so playback
    // never blocks waiting on a cache warm-up.
    const resolved = state && { ...state, items: state.items.map((item) => ({ ...item, url: mediaCache.resolveUrl(item) })) };
    const wifiStatus = wifiManager.getStatus();
    // Takes priority over the normal unpaired/connecting/player screens on the
    // kiosk display (see player.js) — while broadcasting its own network there's no
    // real LAN for the control app to reach this Pi on anyway, so the usual QR/IP
    // pairing flow is moot until this resolves.
    const networkSetup = wifiStatus.hotspotActive
      ? { ssid: wifiStatus.hotspotSsid, password: wifiStatus.hotspotPassword, url: `http://${getLocalIp()}:8088/network-setup.html` }
      : null;
    res.json({
      paired: config != null, ip: getLocalIp(), hubUrl: config?.hubUrl ?? null, state: resolved, error, networkSetup, localContent: localContent.get(),
      // Lets network-setup.html hide Wi-Fi/IP and USB-override/orientation/
      // resolution/underclock sections on a Windows player, where none of those
      // have an equivalent yet — see that page's own platform-detection script.
      platform: process.platform,
      // Checked ahead of everything else above in player.js's pollOnce — a manual
      // override wins even over a live, working hub connection. See usbOverride.ts.
      usbOverride: usbOverride.get(),
      // Settings screen's "Identify" button — see identifyFlash.ts. player.js triggers
      // its blink overlay whenever this changes from the previous poll's value.
      flashToken: identifyFlash.getToken(output),
      // DevicePreviewDialog's remote page picker — see pdfJump.ts. player.js jumps
      // the currently-showing PDF to pdfJumpPage whenever pdfJumpToken changes from
      // the previous poll's value, same "token changed" pattern as flashToken above.
      pdfJumpToken: pdfJump.getState(output).token,
      pdfJumpPage: pdfJump.getState(output).page,
    });
  });

  // Field fail-safe: reachable any time the hub can't be reached (unpaired, hub down,
  // wrong IP, not deployed yet — not just the no-network hotspot case above), so this
  // isn't gated on wifiStatus/hotspot state the way /network-setup is. See player.js's
  // pollOnce for where this takes priority over the unpaired/connecting screens, and
  // loses it the moment the hub has real state to show again.
  app.post('/local-content', localContentUpload.single('file'), (req, res) => {
    if (!req.file) return res.status(400).json({ error: 'file is required' });
    try {
      localContent.save(req.file);
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.delete('/local-content', (_req, res) => {
    localContent.clear();
    res.json({ ok: true });
  });

  app.get('/local-content/file', (_req, res) => {
    const file = localContent.filePath();
    if (!file) return res.status(404).end();
    res.sendFile(file);
  });

  // Called by bin/usb-override-mount.sh (as root, via a udev-triggered systemd
  // unit) right after it finishes copying files from an inserted USB stick onto
  // this Pi's own disk — see usbOverride.ts's header comment for the full
  // mechanism. Loopback-only in practice (the mount script calls 127.0.0.1), but
  // not restricted to it here, same "no auth, LAN-trusted" model as agent.ts.
  app.post('/usb-override/activate', (_req, res) => {
    usbOverride.activate();
    res.status(204).end();
  });

  // Clears the override — from this Pi's own local setup page, or relayed from the
  // hub once it's reachable again (see hub/src/piAgent.ts's clearUsbOverride); both
  // call this exact route, there's no separate hub-only endpoint for it.
  app.delete('/usb-override', (_req, res) => {
    usbOverride.clear();
    res.status(204).end();
  });

  app.get('/usb-override/file/:name', (req, res) => {
    const file = usbOverride.filePath(req.params.name);
    if (!file) return res.status(404).end();
    res.sendFile(file);
  });

  // Underclock toggle (see underclock.ts) — a no-heatsink option for running a bare
  // Pi 3B+ cooler, at the cost of some CPU headroom. Only takes effect on reboot,
  // which is what rebootRequired below is for.
  app.get('/underclock/status', async (_req, res) => {
    res.json(await underclock.getStatus());
  });

  app.post('/underclock', async (req, res) => {
    const { enabled } = req.body ?? {};
    if (typeof enabled !== 'boolean') return res.status(400).json({ error: 'enabled must be a boolean' });
    try {
      await underclock.setEnabled(enabled);
      res.json(await underclock.getStatus());
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // A real hardware reboot — deliberately separate from agent.ts's /restart (which
  // only restarts this Node process) and only ever reachable from the local
  // device-setup page a person is physically looking at, never from the hub.
  app.post('/system/reboot', async (_req, res) => {
    try {
      res.json({ ok: true });
      await underclock.reboot();
    } catch {
      // Response already sent — nothing left to do differently if this fails.
    }
  });

  // Static-IP / DHCP toggle (see staticIp.ts) for whichever connection currently
  // holds this Pi's default route.
  app.get('/network-ip/status', async (_req, res) => {
    res.json(await staticIp.getStatus());
  });

  app.post('/network-ip', async (req, res) => {
    const { method, address, gateway, dns } = req.body ?? {};
    try {
      if (method === 'auto') {
        await staticIp.setDhcp();
      } else if (method === 'manual') {
        if (typeof address !== 'string' || !address || typeof gateway !== 'string' || !gateway) {
          return res.status(400).json({ error: 'address and gateway are required for a static IP' });
        }
        await staticIp.setStatic({ address, gateway, dns: typeof dns === 'string' ? dns : '' });
      } else {
        return res.status(400).json({ error: 'method must be "auto" or "manual"' });
      }
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // Field Wi-Fi provisioning (see wifiManager.ts) — reachable at this same address
  // whether that's the real LAN or, when broadcasting its own fallback network, the
  // hotspot's own gateway address a phone joining that network would be given.
  app.get('/network-setup/networks', async (_req, res) => {
    try {
      res.json({ ssids: await wifiManager.scanNetworks() });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/network-setup', async (req, res) => {
    const { ssid, password } = req.body ?? {};
    if (typeof ssid !== 'string' || !ssid) return res.status(400).json({ error: 'ssid is required' });
    const result = await wifiManager.applyCredentials(ssid, typeof password === 'string' ? password : '');
    if (result.ok) res.json({ ok: true });
    else res.status(502).json({ ok: false, error: result.error });
  });

  // Screen rotation (see orientationConfig.ts/displayOrientation.ts) — Pi-local
  // only, reachable whether or not this screen is paired, unlike the old hub-driven
  // design that could never rotate the pairing/QR screen itself (no paired device
  // row existed yet for the hub to attach a setting to).
  app.get('/orientation', (_req, res) => {
    res.json({ value: orientationConfig.loadOrientation(), bootRotation: bootRotation.getStatus() });
  });

  app.post('/orientation', async (req, res) => {
    const { value } = req.body ?? {};
    if (!orientationConfig.isOrientation(value)) {
      return res.status(400).json({ error: "value must be '0', '90', '180', or '270'" });
    }
    orientationConfig.saveOrientation(value);
    const applied = await displayOrientation.applyOrientation(value);
    // Best-effort, same as the live sway transform above — a Pi with nothing
    // connected yet to detect a DRM connector from just leaves this untouched
    // rather than erroring the whole request (see bootRotation.ts's own comment).
    await bootRotation.setOrientation(value).catch(() => {});
    const status = bootRotation.getStatus();
    // The boot splash is drawn once, at boot, before this process (or sway) even
    // starts — there is no live way to make it catch up the way the sway
    // transform above just did, so any non-'0' orientation always needs an
    // explicit reboot to actually show correctly next time, same "write now,
    // apply on reboot" shape as underclock.ts's own rebootRequired.
    const bootRotationRebootRequired = value !== '0' && status.supported;
    res.json({ ok: true, value, applied, bootRotation: status, bootRotationRebootRequired });
  });

  // Forces a specific HDMI output mode instead of trusting the connected
  // display's own EDID negotiation — see displayResolution.ts's header comment
  // for why. Pi-local only, same reasoning as /orientation above; only takes
  // effect on reboot, same "write now, reboot later" shape too.
  app.get('/display-resolution', (_req, res) => {
    res.json(displayResolution.getStatus());
  });

  app.post('/display-resolution', async (req, res) => {
    const { value } = req.body ?? {};
    if (value !== 'auto' && value !== '1920x1080') {
      return res.status(400).json({ error: "value must be 'auto' or '1920x1080'" });
    }
    await displayResolution.setResolution(value).catch(() => {});
    const status = displayResolution.getStatus();
    // Unlike orientation (which also live-applies via sway's own transform, so
    // only a non-'0' value needs the boot splash to separately catch up),
    // nothing here applies live at all — every change, including back to
    // 'auto', needs a reboot to take effect.
    const rebootRequired = status.supported;
    res.json({ ok: true, ...status, rebootRequired });
  });

  // Native NDI playback (Pi 4/5 or an x86 device only — see ndiPlayer.ts). Mirrors the mpv-branch's own
  // /native-<x>/play|status|stop shape: a native process spawned per item, controlled
  // via a tiny HTTP surface the player page (player.js) drives instead of a <video>
  // tag, since NDI has no browser decoder.
  app.post('/native-ndi/play', (req, res) => {
    const { ndiSourceName } = req.body ?? {};
    if (typeof ndiSourceName !== 'string' || !ndiSourceName) return res.status(400).json({ error: 'ndiSourceName is required' });
    res.json({ token: ndiPlayer.play(ndiSourceName) });
  });

  app.get('/native-ndi/status/:token', (req, res) => {
    res.json({ playing: ndiPlayer.isPlaying(Number(req.params.token)) });
  });

  app.post('/native-ndi/stop', (_req, res) => {
    ndiPlayer.stop();
    res.json({ ok: true });
  });

  app.get('/native-ndi/sources', async (_req, res) => {
    try {
      res.json({ sources: await ndiPlayer.findSources() });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // Locally cached media (see mediaCache.ts) — served alongside the hub's own URL,
  // which /state falls back to for anything not cached yet.
  app.get('/media/:id', (req, res) => {
    const file = mediaCache.filePathFor(req.params.id);
    if (!file) return res.status(404).end();
    res.sendFile(file);
  });

  // Encodes this Pi's bare IP address — what the control app's "Scan QR code" pairing
  // mode reads, same info as the "Enter IP" flow just captured with a camera instead.
  app.get('/qr.png', async (_req, res) => {
    const ip = getLocalIp();
    if (!ip) return res.status(503).end();
    res.type('png');
    QRCode.toFileStream(res, ip, { margin: 1, width: 400 });
  });

  // Vendored (not CDN-loaded) so PDF playback keeps working with no internet access —
  // the Pi only needs the LAN to reach the hub, matching the rest of this design.
  app.use('/vendor/pdfjs', express.static(path.resolve(__dirname, '../node_modules/pdfjs-dist/build')));

  // Templates <title> from the request's own ?output= BEFORE any JS runs — registered
  // ahead of the static middleware below so it wins over that middleware's own default
  // handling of "/". This is how a dual-output unit's second Chromium kiosk window gets
  // told apart from the first (see provision.sh's dual-output sway-kiosk.config
  // addendum, which matches on window title since --ozone-platform=wayland left
  // Chromium's --class flag unconfirmed as reliable). Baking the title into the first
  // HTML bytes rather than setting document.title from player.js matters because sway's
  // for_window match happens once, when the window maps — a title only set after the
  // page's own JS has run could lose that race on a cold-started kiosk. Output 1's title
  // is unchanged from before dual-output existed, so a single-output install's sway
  // config (no for_window title rules at all) still works with zero changes.
  app.get('/', (req, res) => {
    const indexHtml = fsSync.readFileSync(path.resolve(__dirname, '../public/index.html'), 'utf8');
    const html = req.query.output === '2'
      ? indexHtml.replace('<title>SignageMadeEasy Player</title>', '<title>SignageMadeEasy Player Output 2</title>')
      : indexHtml;
    res.type('html').send(html);
  });

  app.use(express.static(path.resolve(__dirname, '../public')));

  return app;
}

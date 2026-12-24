# SignageMadeEasy — Hub

The central server every paired Raspberry Pi polls, and the only thing the control
app (`../src`) talks to over the network. One container serves both the REST API
(`/api/*`) and the control app's static build (everything else).

## Deploying on your NAS (Ugreen DXP4800 or similar)

```bash
git clone https://github.com/yusufmiahav/SignageMadeEasy.git
cd SignageMadeEasy
git checkout claude/signage-made-easy-dev-r00fl6
docker compose -f hub/docker-compose.yml up -d --build
```

**That branch checkout matters**: this repo's `main` branch does not yet have
everything described in this README (or in the code) — active work happens on
`claude/signage-made-easy-dev-r00fl6` and gets merged to `main` only
periodically. Deploying from `main` right now would silently miss fixes,
including ones referenced elsewhere in this file.

Then open `http://<nas-ip>:4000` from any phone or laptop on the same LAN — that's
the control app, now talking to a real hub instead of `localStorage`.

## Updating

```bash
cd SignageMadeEasy
git pull
docker compose -f hub/docker-compose.yml up -d --build
```

`git pull` updates whichever branch you're currently on — since the initial
clone above already checked out `claude/signage-made-easy-dev-r00fl6`, this
just needs to run from inside that same checkout. `--build` matters: without
it, `up -d` will happily restart the container using whatever image was built
last time, silently skipping the update. `hub/data` (your library, locations,
paired screens) lives outside the git checkout entirely and is untouched by
either command.

If `git pull` ever refuses because of local changes it doesn't want to
overwrite (rare — nothing in this repo expects to be hand-edited on the NAS),
check `git status` before doing anything destructive; `git stash` is usually
the safe way to get `pull` moving again without losing whatever changed.

## Auto-update (weekly schedule, and/or an on-demand button)

`hub/self-update.sh` scripts the exact two commands above (`git pull` +
`docker compose ... up -d --build`), so a scheduled job on the NAS can run them
unattended instead of you doing it by hand. **Runs on the NAS host itself, not
inside any container** — the hub container deliberately has no Docker access
of its own (mounting the Docker socket into it would hand that container
root-equivalent control of every container on the NAS, not just this one, just
to save running one cron job on the host instead), so it can rebuild/restart
itself from outside, the same way you would over SSH.

**One-time setup**, as root (or whatever user owns the `docker compose`
invocation you already use to run the hub) — `crontab -e`, then add:

```cron
# Weekly auto-update — Sunday 3am UTC; edit the schedule to taste. Logs to
# hub/data/self-update.log.
0 3 * * 0 /path/to/SignageMadeEasy/hub/self-update.sh

# Picks up Settings → Advanced → "Update hub" within a couple of minutes of
# being clicked. Cheap/silent on every run that isn't acting on a real click —
# see self-update.sh's own comment.
*/2 * * * * /path/to/SignageMadeEasy/hub/self-update.sh --check-marker
```

Replace `/path/to/SignageMadeEasy` with your actual checkout path (the
directory you ran `git clone` into above). Keep both lines if you want both
the weekly schedule and the button; drop whichever one you don't want — they
don't depend on each other. `cron`'s schedule times are in whatever timezone
the NAS's own clock is set to, not necessarily yours.

**Needs `flock`** (from `util-linux`) on the `$PATH` the cron job runs with —
already present on essentially every Debian-based NAS/Linux box; it's what
stops the weekly schedule and a manual button click from overlapping if they
land in the same poll window. If a NAS's shell is missing it,
`self-update.sh` will fail immediately and visibly in its own log rather than
running two updates at once.

Settings → Advanced → **Update hub** writes a marker file
(`hub/data/.update-requested`) rather than running `docker compose` itself —
same reasoning as above, the hub container has no Docker access to do that
directly. Clicking it doesn't update anything *instantly*; it just asks
whichever of the two cron lines above includes `--check-marker` to act on it
on its next run (so set that one up if you want the button to actually do
anything — without it, the button writes a marker nothing ever reads). The
hub restarts partway through either path, so the control app may briefly stop
responding while that happens — refresh after a minute or two. Check
`hub/data/self-update.log` (over SSH) to confirm a run actually happened and
see its output, including any `git pull`/build failure.

## Update log and screen versions

Settings shows two things for keeping a fleet of screens in sync:

- **Update log** — every Update/Re-provision ever triggered from a screen's
  Settings row, newest first, with its outcome (in progress/done/failed) and
  when. Lets you see what's been touched across every screen at a glance,
  not just whichever one you're currently looking at.
- **Per-screen version** — each screen reports a plain UTC date (e.g.
  `v2026.10.21`, not a git commit hash) stamped automatically the moment it
  last updated/re-provisioned. If it differs from the hub's own version —
  stamped the same way, at Docker build time — the screen is flagged
  "Update available." A screen built before this feature shipped shows no
  version at all until its next Update/Re-provision.

Both the hub and every Pi stamp this themselves, automatically, at the
moment they're actually built/updated — a Docker build writes the current
UTC date into the image (`hub/Dockerfile`), and provision.sh/self-update.sh
do the same on the Pi right after pulling the latest code. Nothing to bump
by hand, so the version shown can't go stale the way an earlier, hand-edited
`/VERSION` file did (it was never actually kept up to date in practice — see
that file's own history). It's unrelated to the individual `package.json`
`"version"` fields under `hub/`/`pi-player/`/the repo root, which track each
npm package on its own and aren't surfaced anywhere in the control app.

**Networking is not optional here**: the compose file runs the container with
`network_mode: host` on purpose. The hub needs to reach Pi IPs directly (to finish
pairing and to send restart commands) and to scan its own `/24` for unpaired
displays — both require sharing the NAS's actual LAN subnet, which a default Docker
bridge network won't give you. If your platform can't do host networking, use a
macvlan network bound to your LAN interface instead.

Everything persists under `hub/data/` (bind-mounted): `signage.db` (SQLite) and
`uploads/` (the media library). Back that directory up; that's the whole hub's state.

## Running as a non-root user

The hub's server process runs as a non-root user (uid/gid 1000) rather than root,
for defense in depth. Nothing to do on your end — `docker-entrypoint.sh` starts
as root, fixes `hub/data`'s ownership (a host bind mount, so Docker itself never
touches it), and drops to the non-root user before starting the server, every
time the container starts. This self-heals a `hub/data` left root-owned by an
older version of this image too — just rebuild/pull and restart.

If you're instead seeing `EACCES: permission denied, mkdir '/app/data/uploads'`
right now, you're on an image from before this self-healing entrypoint existed —
pull the latest hub image (or rebuild from the latest source) and restart; no
manual `chown` should be needed after that. If you'd rather not rebuild
immediately, running `sudo chown -R 1000:1000 hub/data` once before
`docker compose ... up -d` unblocks the current image too.

## Login PIN

The control app asks for a PIN before showing or changing anything on this hub — a
single shared PIN, not per-user accounts, since this is a small LAN control panel
rather than a multi-tenant system. **Defaults to `Abc123`** if you don't set
anything, so a fresh hub is usable immediately.

**Change it** — the control app shows a red warning banner on every tab until you
do. Create `hub/.env` (git-ignored, so auto-updates never overwrite it) containing:

```
SIGNAGE_PIN=your-new-pin
```

then run `docker compose -f hub/docker-compose.yml up -d`. Changing the PIN logs out
every existing session immediately (the PIN is part of the session signature).
Note: upgrading to the version that introduced this logs everyone out once.

**Wrong-PIN lockout**: after 5 wrong PINs from one address, logins from that
address are refused for a minute, doubling on each further lockout (up to an hour).
Restarting the hub clears lockouts. Behind an HTTPS reverse proxy, set
`SIGNAGE_TRUST_PROXY=loopback` (or the proxy's IP) so the lockout applies to the real
client address rather than locking out everyone who comes through the proxy.

**Cross-origin access**: the hub serves the control app itself, so browsers on other
sites get no API access. If you run the Vite dev server against a hub, allow it
explicitly with `SIGNAGE_ALLOWED_ORIGINS=http://localhost:5173` (comma-separated).

This only gates the management API (library, groups, screens, network scan, backup)
— it does **not** encrypt traffic. Over plain HTTP (the default LAN deployment,
before you set up HTTPS) the PIN and session cookie both travel in the clear, so
anyone on the same network with a packet sniffer could capture them; this is a lock
on the front door, not a wall around the building. Put the hub behind HTTPS (a
reverse proxy with a self-signed or real certificate) before relying on this PIN to
keep out anyone more determined than a casual LAN user.

**Multi-homed NAS / remote pairing**: when pairing a screen, the hub tells it which
address to poll based on whatever host the *browser* used to reach the hub at that
moment — fine as long as that's always an address every Pi can also reach, but two
setups break it: a multi-homed NAS (more than one NIC/subnet, e.g. one on
`192.168.x`, another on `10.21.x`) where a Pi ends up on a different one than the
browser doing the pairing; or pairing screens while accessing the control app
remotely (a Cloudflare tunnel, a VPN) even though the hub and every Pi are genuinely
on one LAN, so the browser's host at pairing time is that remote address/domain, not
the hub's real LAN one. Either way the Pi gets handed an address it can't route to
and sits stuck failing its poll forever — the symptom on the Pi's own screen is
"Last error: Unexpected token '<' … is not valid JSON" (it got an HTML page back —
a proxy's error/login page, or an unrelated device answering on that address —
instead of the hub's JSON API).

If every screen shares one single address the browser doesn't (e.g. you always pair
remotely, but the hub and every Pi are on one LAN), set `SIGNAGE_PUBLIC_HUB_URL`
(e.g. `http://192.168.1.47:4000`) as an environment variable on the hub container to
always hand out that one known-reachable address regardless of which host the
pairing request came in on.

If different screens need *different* addresses — a genuinely multi-homed hub where
some Pis are on `192.168.x` and others on `10.21.x`, for instance — one env var can't
cover both. Use the **"Hub address for this screen"** field in the "Add a screen"
dialog instead: it's pre-filled with a guess (your browser's own current address),
editable per pairing, and always wins over both the guess and `SIGNAGE_PUBLIC_HUB_URL`
when set. Point it at whichever address is actually correct for the specific screen
you're pairing right now.

A screen already paired with the wrong address needs its `hubUrl` fixed directly in
`/opt/signage/config.json` on the Pi (then `sudo systemctl restart signage-player`)
— re-pairing isn't required.

## Pairing a Raspberry Pi

See `../pi-player/README.md` for flashing + provisioning. Once a Pi is running the
player service, pair it from the control app's Settings/Home "Add a screen" dialog —
Scan network, Scan QR, or Enter IP all end up calling this hub's `/api/devices/pair`,
which reaches the Pi directly to complete the handshake.

### A screen is stuck on "Paired, waiting for the hub…" with a timeout error

Each Pi's `/opt/signage/config.json` stores a `hubUrl` captured once, at
pairing (or last re-link) time — it never auto-updates itself. If that address
goes stale (the screen was first paired against a different network before
being physically moved, or the hub itself changed address) while the *screen's
own* IP hasn't changed at all, the Pi keeps retrying the wrong hub address
forever: `Last error: The operation was aborted due to timeout` on its own
screen is this exact symptom (`pi-player/src/poller.ts`'s 4s fetch timeout,
not a pairing/identity problem — a screen's MAC address is purely a stored
inventory field, never used for any pairing/matching logic).

Fix it from Settings without SSH: open that screen's edit (pencil icon) and
re-save its IP, even if the field already shows the correct value — saving
always pushes a fresh `/configure` call using whichever address *your own
browser* reached the hub through, which corrects the Pi's stored `hubUrl`.
(The fast route, if you're already SSH'd into the Pi: hand-edit
`/opt/signage/config.json`'s `hubUrl` and `sudo systemctl restart
signage-player` — editing the file alone doesn't take effect until that
restart, since it's cached in memory on load.)

## Android / browser-only screens

For IAdea signboards, Android boxes, smart TVs: anything that can open a web page but
can't run `../pi-player/`. The screen opens `http://<hub>:4000/screen/<id>` and that page
(`browser-player/`, served by `src/routes/browserPlayer.ts`) polls the hub itself.

It shows images, videos (always muted — browsers won't start a video with sound until
someone touches the screen) and the announcement ticker. PDF, NDI, clock and TfL items are
skipped; if a playlist has nothing it can show, the screen says so. Restart, Identify,
Preview, Update and Re-provision need software on the screen, so they're hidden for these
and refused by the API.

The page is written for **Chrome 68 over plain HTTP** — older than most examples you'll
find, and without service workers or Cache Storage, which need HTTPS. `npm test` checks its
syntax and known-missing APIs. It carries on without the hub, including after a reboot:

| What | Where it's kept on the screen |
| --- | --- |
| The page itself | Ordinary HTTP cache (long-lived; the page renews it every 10 minutes and reloads itself when the hub has a newer version) |
| What to show | `localStorage` |
| Images and videos | IndexedDB, dropped a week after they were last needed |

As on a Pi, turning **Safety hold** off makes a disconnected screen go blank instead.

### Setting up an IAdea signboard

Written for the XDS-1588-A. Don't reflash it.

1. In the signboard's browser content setting, open `http://<nas-ip>:4000/screen/diag` and
   write down the model, firmware, Android and Chromium versions. Every line that isn't
   marked "not needed" should say PASS. Use the NAS's IP address, not a name.
2. In the control app: **Add a screen → Android / browser screen**. Set "Hub address for
   this screen" to the address the signboard can reach, name it, and copy the link. (Later:
   Settings → Groups & Screens → the copy icon on that screen's row.)
3. On the signboard: **Basic Settings → Set content**, enter the link, wait for it to check
   the address, then press **Play**.
4. **Advanced → Content → AppStart**: set the same link, so it comes back after a power cut.
5. Turn **sleep mode** off (firmware 2.2.3 and later can sleep after 10 idle minutes).
6. Turn off **clean web storage / web cache on session start** (2.3.0 and later).
   Otherwise the board forgets its content on every reboot and needs the hub to be up.
7. Check it: change its content (it should follow within about 10 seconds), power-cycle it,
   stop the hub and power-cycle it again, then leave it running overnight.

## Rooms (live-room signage from iVvy)

Give a screen a room and it shows that room's **live playlist** while the room is booked,
and its normal content the rest of the time. Works for Pi and browser screens alike.

1. **Settings → Room bookings**: paste the iVvy feed address, Save, and check today's
   bookings are listed. The address works like a password: it's stored in the hub's
   database, never logged, never returned by the API and left out of backups. **Never commit
   it — this repo is public.** Re-enter it after restoring onto a new hub.
2. **Rooms**: choose each room's live playlist. The Church House rooms and which iVvy spaces
   belong to them are already filled in the first time the hub starts (`src/roomSeed.ts`).
3. **Home → ⋯ → Choose room** (or select several screens first): pick a room for each screen.

"Live" means *booked now*. The feed has no occupancy information, so a meeting that
finishes early stays live until its booked end. Each room can go live early or stay live
late by a set number of minutes. What wins, highest first:

1. The screen's own blackout, then its own forced content
2. Its group's blackout, then its group's forced content
3. **Its room's live playlist** — only while live, and only if it has one
4. A scheduled event
5. The default playlist

**Combined bookings.** iVvy has one space for, say, "Temple Room & Hospitality Suite"; every
room ticked against that space goes live. Booking the whole Temple Room covers Temple Room 1
and 2, but booking one half doesn't affect the other. Whole-building hires are ignored.

**Matching.** Spaces match on iVvy's id. Until an id has been seen, they match on the exact
name — ignoring case and curly versus straight apostrophes, never on part of a name. A space
nobody has mapped is flagged on the Rooms screen and does nothing until it is.

**If the feed stops working**, the hub keeps using the last bookings it got, even across its
own restart, and rooms still go live and end on time. After 15 minutes the control app shows
a warning. A valid feed with nothing in it is believed: nothing is booked. Bookings
marked anything other than `Visible: Yes` are ignored.

**Time zone.** Bookings are always read as Europe/London time, whatever the container uses.
The hub's *other* schedules (events, announcements, plug on/off times) use the container's
own zone, which `docker-compose.yml` sets with `TZ=Europe/London`. Without that line they'd
run on UTC, an hour late by the wall clock in summer.

## Running a second hub for another team

`docker-compose.conference.yml` runs a second, completely separate hub on the same machine:
port 4200, its own data folder, PIN and login, and its own name in the header, login page
and browser tab (`SIGNAGE_NAME`).

```bash
docker compose -f hub/docker-compose.conference.yml up -d --build
```

This branch is that hub's own version, kept apart from the main one. It adds:

- **Doors**: a booked room's screen shows the event name with the room's name under it,
  black on white. The Rooms page can change either for one booking, such as to say what the
  room is used for.
- **Display hours**: screens are black outside them (07:00–19:00 until changed), unless the
  room's booking is still running.
- **Scenes**: content for every room at once, by room, so one can be set up before its screen
  is connected. Using one replaces its screens' everyday content; a scheduled
  one stands in for it while it lasts. Neither covers a booking.
  "Record current screens" saves everyone's current everyday content as a new scene.

What wins, highest first: a screen's blackout, display hours, content forced on the
screen or its group, a live booking, a scheduled scene, scheduled events,
everyday content. The full order is on `activeContentFor` in `src/store.ts`.

To use it through a Cloudflare tunnel as well, put a login in front of that address (Cloudflare
Access) and set `SIGNAGE_PUBLIC_HUB_URL` in `hub/.env` to the local address, so the links given
to screens keep working.

Data goes in `hub/data-conference`, or wherever `CONFERENCE_DATA_DIR` in `hub/.env` points.
Pair each screen with one hub only. `self-update.sh` and Settings' "Update hub" button only
handle the main hub, so update this one with `git pull` and the command above.

## Tests

```bash
npm test
```

Covers feed parsing, live times (overlaps, midnight, summer time, early/late minutes), which
content wins, backups, and the browser player's compatibility. The fixtures are made up;
keep it that way.

## Video: resolution, format, and how the automatic capping works

**Why this matters**: a Raspberry Pi 3B+ decodes video in hardware (the VideoCore IV
GPU), but that hardware decoder is fixed-throughput — it can only decode so many
pixels per second regardless of CPU load, temperature, or how good the source
bitrate is. Confirmed on real Pi 3B+ hardware: a 1920x1080 H.264 source dropped
roughly 65% of frames even with hardware decode active, the display already at its
correct native resolution, and heat/bitrate ruled out as causes — the bottleneck is
decode throughput at the *source* resolution, not anything about the display or the
encode quality. Lowering the source resolution is what actually fixes stutter; a
"better" bitrate or a beefier heatsink doesn't touch this bottleneck at all.

**Best settings to upload, if you're encoding yourself:**
- **Resolution**: 1280x720 (720p) or lower. This is what's confirmed smooth on a
  Pi 3B+ — the automatic cap below defaults to exactly this width for that reason.
  Go lower (e.g. 854x480) if you're still seeing dropped frames on your specific
  hardware/content mix.
- **Codec**: H.264 ("AVC"), in an `.mp4` container. This is the only codec the
  Pi 3B+'s VideoCore IV has a hardware decode path for at all — HEVC/H.265, VP9, and
  AV1 all fall back to slow software decode on this SoC regardless of resolution, so
  a small HEVC file can stutter worse than a larger H.264 one.
- **Profile**: H.264 High or Main profile at a moderate bitrate (a few Mbps is
  plenty for signage content) — the hardware decoder handles either fine; profile
  isn't the bottleneck here, resolution and codec are.

**What the hub does automatically on upload** (`hub/src/videoTranscode.ts`): every
video upload is inspected with `ffprobe`; if it's wider than `1280px` a capped copy
is encoded via `ffmpeg` **in the background**, alongside the untouched original —
neither replaces the other. This means you don't strictly have to pre-encode
correctly yourself — a 4K or 1080p upload gets a capped copy made for it
automatically — but it only checks *resolution*, not codec, so an already-small
HEVC/VP9/AV1 file currently skips capping and still hits slow software decode on
the Pi. If you're not sure your source is H.264, re-encode it yourself first (or
ask for the codec check to be added here too).

Because capping runs in the background, the upload itself responds immediately —
you don't wait through a multi-minute re-encode before the item shows up in the
Library. While it's running, the item's card shows a **"Decoding…"** badge; if it
ever shows **"Full-res only"** instead, capping failed for that file (corrupt
input, an ffmpeg error, a timeout on a very long clip) and every screen just plays
the original, same as if it never needed capping at all.

**Full resolution on a per-screen basis**: each screen (Home screen → its device
card) has a "Video" dropdown — **Optimized video** (default) plays the capped copy
once one exists, falling back to the original while it's still processing;
**Full-resolution video** always plays the original upload regardless of capping
state. Use "Full-resolution video" for a screen on more capable hardware (Pi 4/5)
or a lower-resolution display where the cap buys nothing — every other screen keeps
getting the capped copy from the same upload.

Override the cap width with the `SIGNAGE_MAX_VIDEO_WIDTH` environment variable on
the hub container if your fleet's baseline hardware differs (e.g. everything is
Pi 4/5-class, or you want it lower for an even weaker device) — it only changes
what "capped" means, the per-screen full-resolution option above is independent of
it. A large source video takes real time to re-encode — the NAS is far more capable
than the Pi this protects, but it's not instant, which is exactly why it no longer
blocks the upload response.

**Maximum upload size**: 500MB per file (`hub/src/routes/library.ts`'s `multer`
config) — generous headroom for looped signage clips, which are typically short.

## TfL live status boards

Adding a "TfL status" library item (Library screen → **Add TfL status**) shows a
live red/amber/green line-status board for the Tube/Overground/DLR/Elizabeth line
modes you pick, on any screen — no per-device setup needed, and no restriction to
Pi 4/5 or x86 hardware the way NDI has, since this is plain HTML/CSS rendered by
the player page itself.

The hub polls `https://api.tfl.gov.uk` centrally, once every 2 minutes, and caches
the result in memory — every screen showing a status board just reads from that
cache via its normal ~5s state poll, rather than each screen hitting TfL directly.
Works out of the box with no API key (TfL serves this unauthenticated at a lower
rate limit, plenty for one poll every 2 minutes); for a higher limit, register a
free key at <https://api-portal.tfl.gov.uk> and set it as `TFL_APP_KEY` on the hub
container. If TfL is briefly unreachable, the hub logs it and keeps serving the
last-known-good cache rather than showing nothing.

**Look**: white background with each line's real TfL brand color as a badge (the
classic Underground colors plus the 2024 Overground rebrand's individual line
colors — Lioness, Mildmay, etc.), matching TfL's own app/site rather than this
project's usual dark kiosk theme. A disrupted line also shows TfL's own `reason`
text (e.g. which stations are affected) below its status, not just the one-word
severity. The board lays out in as many columns as needed to fit every selected
line on screen at once (a kiosk display can't scroll, so this is a hard
requirement) — selecting every mode at once (~25 lines) still fits.

Which color counts as "disrupted" (shown in red, with a reason line) is decided
by TfL's own `statusSeverityDescription` text (e.g. "Good Service" vs. anything
else), not its numeric severity code — see `hub/src/tflStatus.ts`'s and
`pi-player/public/player.js`'s comments for why. Line names/ids themselves are
never hardcoded anywhere in this project, so a future TfL renaming (like the 2024
Overground split into Lioness/Mildmay/etc.) needs no code change here — whatever
the API currently reports for your chosen modes is what renders. The 6 individual
2024 Overground brand colors specifically are `pi-player/public/player.js`'s own
best-effort recollection, not independently re-verified against TfL's brand
guidelines — a one-line fix in `TFL_LINE_COLOR` if one looks off.

## TfL station arrivals (live departure boards)

Adding a "TfL arrivals" library item (Library screen → **Add TfL arrivals**) shows
a live per-station countdown board — e.g. "District · Westbound · Platform 1 · 3
min, then 5, 8" — for one or more stations, distinct from the line-status board
above. Search for a station by name in the dialog; if the name resolves to a
multi-line interchange (e.g. "Westminster"), the hub automatically expands it into
the individual per-mode stations under it (Westminster Underground vs. Westminster
Pier, say) so you pick the one you actually mean, then choose which of that
station's lines to show (or leave every line ticked to show all of them).

**Multiple stations on one board**: add more than one station to the same item
(e.g. Westminster, Kings Cross St Pancras, Bank) to show them together on the
same screen — side by side, one column per station, in landscape; stacked one
above the other in portrait. Each station keeps its own name header and its own
line filter, and each is capped to its 8 soonest-departing platforms (a narrow
per-station panel doesn't have room for the single-station board's own
multi-column layout, described below). Use the "Edit options" button on an
existing item's library card to add, remove, or reconfigure a station's lines
without deleting and re-adding it.

The hub polls `https://api.tfl.gov.uk` per-station, once every 30 seconds (more
often than the line-status board's 2 minutes, since a countdown in minutes goes
stale much faster than a red/amber/green status) — only for stations an actual
library item currently references, and only while it's referenced; adding the
same `TFL_APP_KEY` described above raises the rate limit here too. If a poll fails,
the hub keeps serving the last-known-good countdowns rather than a blank board.

**Look**: same white-background, brand-color-badge styling as the line-status
board (see above) for visual consistency between the two TfL content types — one
row per platform+direction, soonest three arrivals shown per row, rows sorted
soonest-first.

## Library folders (media organization)

The Library screen supports organizing content into folders, nested arbitrarily
deep, purely for browsing/tidiness — a folder has no effect on playback, and
every group/device/schedule reference still addresses a library item by its own
id regardless of which folder (if any) it's currently filed under.

Create a folder with the folder-plus button next to "Add"; it's created inside
whichever folder you're currently browsing (the library root by default).
Click a folder tile to open it, or a breadcrumb segment to jump back up. Move
an item (or a folder) into another folder either by dragging its card onto the
destination folder's tile, or via the move icon's "Move to folder" picker —
both end up calling the same API. A folder can't be moved into its own
subtree (the hub rejects that with a 409).

**Deleting a folder never deletes its contents.** Every subfolder and library
item filed directly under it moves up to the deleted folder's own parent (or
the library root, if it had none) — the same "flatten up one level" behavior
as removing a folder in a normal file browser while keeping the files. This
was deliberate: a library item can still be referenced by a playlist or
schedule elsewhere, so losing one as a side effect of tidying up folders would
be a much worse failure mode than a folder move nobody asked for.

Folders round-trip through Settings → Backup/restore alongside everything
else; a backup exported before this feature existed has no `folders` array
and restores as if there were none, rather than being rejected.

## Locations vs. groups

Two separate, both-optional ways to organize screens:

- **Group** — a set of screens sharing one playlist/schedule. This is the
  original "location" concept from earlier versions of this project, renamed:
  every screen in a group shows the exact same content, and force-content/
  force-announcement/blackout act on the whole group at once. A screen not in
  any group is "standalone" — it gets its own independent playlist/schedule
  instead of sharing one.
- **Location** — purely organizational, for browsing/managing a whole site at
  once (e.g. "Warehouse Building", "Reception"). A location owns no content of
  its own — no playlist, no schedule, no forced-content/blackout controls. It
  can hold groups and/or standalone screens side by side.

Both are optional at every level, same as the original "no location" screen
always was: a group need not belong to a location, and a screen need not
belong to a group or a location. Deleting a location (or a group) never
deletes anything filed under it — its groups/screens are simply un-filed
(`locationId`/`groupId` reset to `null`), the same "never destroy, always
un-file" behavior as deleting a library folder above.

## API surface

Mirrors `../src/api/client.ts`'s `SignageApiClient` method-for-method under `/api/library`,
`/api/locations`, `/api/groups`, `/api/devices`, plus two endpoints that only exist for the Pi player:

- `GET /api/player/:deviceId/state` — resolved playlist (forced → event → default),
  each item as a full URL + duration, plus the announcement ticker state.
- `POST /api/devices/:id/heartbeat` — liveness ping; a device goes `offline` after 12s
  without one.

## Local development

```bash
cd hub
npm install
npm run dev     # tsx watch, no Docker, SQLite file under hub/data/
```

The dev server does **not** serve a frontend build (there's no `web-dist` until the
Docker build stage runs it) — point the control app's dev server at it instead via
`VITE_API_BASE_URL=http://localhost:4000 npm run dev` from the repo root.

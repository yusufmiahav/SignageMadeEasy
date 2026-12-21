import { Router, type RequestHandler } from 'express';
import multer from 'multer';
import path from 'node:path';
import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import { UPLOADS_DIR } from '../db.js';
import * as store from '../store.js';
import { countPdfPages } from '../pdfPages.js';
import { getVideoDuration } from '../videoDuration.js';
import { needsCapping, transcodeToCapped } from '../videoTranscode.js';
import { extractPosterFrame } from '../videoPoster.js';
import { convertPptxToPdf } from '../pptxConvert.js';
import * as tflArrivals from '../tflArrivals.js';

export const libraryRouter = Router();

// Exported for app.ts's error-handling middleware too, to format UPLOAD_MAX_BYTES
// into a LIMIT_FILE_SIZE error's message the same way an item's own size shows up
// in the library.
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${(bytes / 1024 / 1024 / 1024).toFixed(1)} GB`;
}

// 4GB, not multer's unbounded default — this hub exists specifically to accept
// source video too large for a Pi to decode directly and cap it down in the
// background (see runCapInBackground/videoTranscode.ts below), so the cap needs
// real headroom above a typical source clip, not just "big enough for a PDF."
// Confirmed as a real-world bug at 500MB: the browser's upload progress bar
// tracks raw bytes sent over the wire, which reaches 100% regardless of what the
// server does with them afterward — multer's own fileSize limit still silently
// truncates the write and rejects the request server-side, so an oversized
// upload looked to the uploader like it had succeeded right up until it
// vanished. See app.ts's error-handling middleware for the now-specific message
// this produces instead of a bare "internal error" when that limit is hit.
// Exported so app.ts's error-handling middleware can name the actual limit in a
// LIMIT_FILE_SIZE error's message rather than duplicating (and risking drifting
// from) this number.
export const UPLOAD_MAX_BYTES = 4 * 1024 * 1024 * 1024;

// Each upload route only accepts the file types it's for. The stored filename
// keeps the original extension (that's what decides the Content-Type the file is
// later served with from /uploads), so without this an .html file sent to the
// image route would be stored and served as a web page from the hub's own origin.
const ALLOWED_EXTENSIONS = {
  image: ['.png', '.jpg', '.jpeg', '.jfif', '.pjpeg', '.gif', '.webp', '.bmp', '.ico', '.svg', '.avif'],
  video: ['.mp4', '.mov', '.m4v', '.avi', '.mkv', '.webm', '.wmv', '.flv', '.3gp', '.mpeg', '.mpg', '.ts', '.ogv'],
  pdf: ['.pdf'],
  pptx: ['.ppt', '.pptx'],
} as const;

class UnsupportedFileTypeError extends Error {}

function uploadFor(kind: keyof typeof ALLOWED_EXTENSIONS) {
  return multer({
    storage: multer.diskStorage({
      destination: UPLOADS_DIR,
      filename: (_req, file, cb) => cb(null, `${randomUUID()}${path.extname(file.originalname).toLowerCase()}`),
    }),
    limits: { fileSize: UPLOAD_MAX_BYTES },
    fileFilter: (_req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase();
      if ((ALLOWED_EXTENSIONS[kind] as readonly string[]).includes(ext)) return cb(null, true);
      cb(new UnsupportedFileTypeError(`"${file.originalname}" isn't a supported ${kind} file (allowed: ${ALLOWED_EXTENSIONS[kind].join(', ')})`));
    },
  }).single('file');
}

// Wraps a multer middleware so a wrong file type comes back as a clear 400 the
// control app can show, instead of falling through to the generic 500 handler.
function accept(kind: keyof typeof ALLOWED_EXTENSIONS): RequestHandler {
  const mw = uploadFor(kind);
  return (req, res, next) => mw(req, res, (err?: unknown) => {
    if (err instanceof UnsupportedFileTypeError) return res.status(400).json({ error: err.message });
    next(err);
  });
}

libraryRouter.get('/', (_req, res) => {
  res.json(store.listLibrary());
});

libraryRouter.put('/reorder', (req, res) => {
  const { ids } = req.body ?? {};
  if (!Array.isArray(ids) || !ids.every((id) => typeof id === 'string')) {
    return res.status(400).json({ error: 'ids must be an array of strings' });
  }
  store.reorderLibrary(ids);
  res.status(204).end();
});

libraryRouter.post('/image', accept('image'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'file is required' });
  const item = store.addLibraryItem({
    name: req.file.originalname,
    type: 'image',
    size: formatBytes(req.file.size),
    thumb: `/uploads/${req.file.filename}`,
  });
  res.status(201).json(item);
});

// Fire-and-forget: runs after the upload response has already gone out (see the
// route below). A Pi 3B+ can't reliably decode full 1080p source video in real time
// (confirmed on real hardware — see videoTranscode.ts), so every upload this large
// gets a capped copy in the background rather than relying on it being pre-encoded
// correctly by hand or making the uploader wait through a multi-minute re-encode
// before the item even shows up in the library.
function runCapInBackground(itemId: string, sourcePath: string, cappedPath: string): void {
  void transcodeToCapped(sourcePath, cappedPath).then((ok) => {
    if (ok) {
      store.setVideoTranscodeResult(itemId, 'done', `/uploads/${path.basename(cappedPath)}`);
    } else {
      store.setVideoTranscodeResult(itemId, 'failed');
    }
  });
}

libraryRouter.post('/video', accept('video'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'file is required' });
  const duration = await getVideoDuration(req.file.path);
  const fullUrl = `/uploads/${req.file.filename}`;
  const shouldCap = await needsCapping(req.file.path);
  // A fast single-frame grab (unlike the potentially multi-minute full capping
  // below) — worth awaiting inline so the item never has a moment of "video with no
  // thumbnail at all" the way a backgrounded job would leave it for.
  const posterPath = path.join(UPLOADS_DIR, `${path.basename(req.file.filename, path.extname(req.file.filename))}.poster.jpg`);
  const posterUrl = (await extractPosterFrame(req.file.path, posterPath)) ? `/uploads/${path.basename(posterPath)}` : undefined;
  const item = store.addLibraryItem({
    name: req.file.originalname,
    type: 'video',
    size: formatBytes(req.file.size),
    duration,
    thumb: fullUrl, // fallback until (if) a capped copy lands, and the permanent value if capping is skipped/fails
    fullUrl,
    posterUrl,
    transcodeStatus: shouldCap ? 'processing' : 'skipped',
  });
  res.status(201).json(item);

  if (shouldCap) {
    const ext = path.extname(req.file.filename);
    const cappedPath = path.join(UPLOADS_DIR, `${path.basename(req.file.filename, ext)}.capped${ext}`);
    runCapInBackground(item.id, req.file.path, cappedPath);
  }
});

libraryRouter.post('/pdf', accept('pdf'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'file is required' });
  const buffer = fs.readFileSync(req.file.path);
  const pageCount = countPdfPages(buffer);
  const item = store.addLibraryItem({
    name: req.file.originalname,
    type: 'pdf',
    size: formatBytes(req.file.size),
    thumb: `/uploads/${req.file.filename}`,
    pageCount,
  });
  res.status(201).json(item);
});

// Converts the upload to PDF via LibreOffice headless (see pptxConvert.ts) and
// stores it as a plain 'pdf' item — the Pi-side player, page navigation, and
// countPdfPages below already handle a PDF generically, so a converted deck needs
// no new item type or player code at all. Done inline (not backgrounded like
// video's capping) since a typical presentation converts in a few seconds; the
// upload progress bar's 100% simply holds a little longer while this runs. The
// original .pptx/.ppt is discarded either way — only the converted PDF is ever
// served, same as the raw source of an uploaded PDF isn't kept separately from itself.
libraryRouter.post('/pptx', accept('pptx'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'file is required' });
  const pdfFilename = `${path.basename(req.file.filename, path.extname(req.file.filename))}.pdf`;
  const pdfPath = path.join(UPLOADS_DIR, pdfFilename);
  const ok = await convertPptxToPdf(req.file.path, pdfPath);
  fs.rmSync(req.file.path, { force: true });
  if (!ok) return res.status(422).json({ error: 'Could not convert this PowerPoint file to PDF' });
  const buffer = fs.readFileSync(pdfPath);
  const pageCount = countPdfPages(buffer);
  const item = store.addLibraryItem({
    name: req.file.originalname,
    type: 'pdf',
    size: formatBytes(fs.statSync(pdfPath).size),
    thumb: `/uploads/${pdfFilename}`,
    pageCount,
  });
  res.status(201).json(item);
});

libraryRouter.post('/announcement', (req, res) => {
  const { name, text } = req.body ?? {};
  if (typeof text !== 'string' || !text.trim()) return res.status(400).json({ error: 'text is required' });
  const item = store.addLibraryItem({ name: (name ?? '').trim() || 'Announcement', type: 'announcement', text });
  res.status(201).json(item);
});

// No file, no extra fields — just the current time of day on a black background,
// rendered live on the Pi (see pi-player/public/player.js's 'clock' branch).
libraryRouter.post('/clock', (req, res) => {
  const { name } = req.body ?? {};
  const item = store.addLibraryItem({ name: (name ?? '').trim() || 'Clock', type: 'clock' });
  res.status(201).json(item);
});

// No file either — the hub only ever stores the NDI source name a Pi 4/5 or x86
// device resolves directly over the LAN at playback time (see pi-player/src/ndiPlayer.ts).
libraryRouter.post('/ndi', (req, res) => {
  const { name, ndiSourceName } = req.body ?? {};
  if (typeof ndiSourceName !== 'string' || !ndiSourceName.trim()) {
    return res.status(400).json({ error: 'ndiSourceName is required' });
  }
  const item = store.addLibraryItem({
    name: (name ?? '').trim() || ndiSourceName.trim(),
    type: 'ndi',
    ndiSourceName: ndiSourceName.trim(),
  });
  res.status(201).json(item);
});

// No file, no live data stored here either — just which TfL modes to show; the
// actual line status is resolved fresh from tflStatus.ts's cache every time this
// item is served (see store.ts's getPlayerState).
const VALID_TFL_MODES = ['tube', 'overground', 'dlr', 'elizabeth-line'];
libraryRouter.post('/tfl-status', (req, res) => {
  const { name, tflModes } = req.body ?? {};
  if (!Array.isArray(tflModes) || tflModes.length === 0 || !tflModes.every((m) => VALID_TFL_MODES.includes(m))) {
    return res.status(400).json({ error: `tflModes must be a non-empty array from: ${VALID_TFL_MODES.join(', ')}` });
  }
  const item = store.addLibraryItem({ name: (name ?? '').trim() || 'TfL status', type: 'tfl-status', tflModes });
  res.status(201).json(item);
});

// One or more stations shown together on the same board — see types.ts's
// LibraryItem.tflStations. No live data stored here either; the actual
// countdowns are resolved fresh from tflArrivals.ts's per-station cache every
// time this item is served (see store.ts's getPlayerState). Each stopPointId
// must already be the real, queryable StopPoint id (e.g. "940GZZLUWSM"), not a
// hub/interchange id — see GET /api/tfl/stations/search, which does that
// resolution for the dialog.
function isValidTflStations(value: unknown): value is { stopPointId: string; stopPointName?: string; lines?: string[] }[] {
  return Array.isArray(value) && value.length > 0 && value.every((s) =>
    s && typeof s === 'object' &&
    typeof (s as Record<string, unknown>).stopPointId === 'string' && (s as Record<string, unknown>).stopPointId !== '' &&
    ((s as Record<string, unknown>).stopPointName === undefined || typeof (s as Record<string, unknown>).stopPointName === 'string') &&
    ((s as Record<string, unknown>).lines === undefined || (Array.isArray((s as Record<string, unknown>).lines) && ((s as Record<string, unknown>).lines as unknown[]).every((l) => typeof l === 'string'))),
  );
}

libraryRouter.post('/tfl-arrivals', (req, res) => {
  const { name, tflStations } = req.body ?? {};
  if (!isValidTflStations(tflStations)) {
    return res.status(400).json({ error: 'tflStations must be a non-empty array of { stopPointId, stopPointName?, lines? }' });
  }
  const stations = tflStations.map((s) => ({ stopPointId: s.stopPointId, stopPointName: s.stopPointName || s.stopPointId, ...(s.lines && s.lines.length > 0 && { lines: s.lines }) }));
  const item = store.addLibraryItem({
    name: (name ?? '').trim() || stations.map((s) => s.stopPointName).join(', ') || 'TfL arrivals',
    type: 'tfl-arrivals',
    tflStations: stations,
  });
  // A head start on the next poll cycle (see tflArrivals.ts's pollNow) — without
  // this, a freshly added station's board sits empty until whatever's left of the
  // current up-to-30s cycle runs out.
  tflArrivals.pollNow(stations.map((s) => s.stopPointId));
  res.status(201).json(item);
});

/** Which places use each item — see store.libraryUsage. Items not listed are unused. */
libraryRouter.get('/usage', (_req, res) => {
  res.json(store.libraryUsage());
});

/**
 * Deletes the given items, but only those that are still unused and unlocked when
 * the request arrives — the list is what the user confirmed, and this re-checks it
 * so something scheduled in the meantime (or locked from another tab) is kept.
 */
libraryRouter.post('/clear-unused', (req, res) => {
  const ids = req.body?.ids;
  if (!Array.isArray(ids) || !ids.every((id) => typeof id === 'string')) {
    return res.status(400).json({ error: 'ids must be an array of library item ids' });
  }
  const usage = store.libraryUsage();
  const existing = new Set(store.listLibrary().map((i) => i.id));
  const removed: string[] = [];
  const kept: string[] = [];
  for (const id of new Set(ids as string[])) {
    if (!existing.has(id) || store.isLibraryItemLocked(id) || usage[id]?.length) { kept.push(id); continue; }
    deleteItemAndFiles(id);
    removed.push(id);
  }
  res.json({ removed, kept });
});

libraryRouter.patch('/:id', (req, res) => {
  const { durationSec, name, tags, folderId, ndiSourceName, tflModes, tflStations, locked } = req.body ?? {};
  if (locked !== undefined) {
    if (typeof locked !== 'boolean') return res.status(400).json({ error: 'locked must be true or false' });
    store.setLibraryItemLocked(req.params.id, locked);
  }
  if (durationSec !== undefined) {
    if (typeof durationSec !== 'number' || !Number.isFinite(durationSec) || durationSec < 1) {
      return res.status(400).json({ error: 'durationSec must be a positive number' });
    }
    store.setItemDuration(req.params.id, Math.round(durationSec));
  }
  if (typeof name === 'string') {
    if (!name.trim()) return res.status(400).json({ error: 'name cannot be empty' });
    store.renameLibraryItem(req.params.id, name.trim());
  }
  if (tags !== undefined) {
    if (!Array.isArray(tags) || tags.some((t) => typeof t !== 'string')) {
      return res.status(400).json({ error: 'tags must be an array of strings' });
    }
    store.setLibraryItemTags(req.params.id, tags);
  }
  // Files this item under a folder (or back to the root, for folderId: null) — see
  // LibraryScreen.tsx's drag-and-drop and "Move to folder" action.
  if (folderId !== undefined) {
    if (folderId !== null && typeof folderId !== 'string') return res.status(400).json({ error: 'folderId must be a string or null' });
    store.setLibraryItemFolder(req.params.id, folderId);
  }
  // Reconfigures an existing 'ndi' item's source name — see AddNdiSourceDialog.tsx's
  // edit mode. Same no-op-if-wrong-type guard as the two TfL branches below.
  if (typeof ndiSourceName === 'string') {
    if (!ndiSourceName.trim()) return res.status(400).json({ error: 'ndiSourceName cannot be empty' });
    store.setLibraryItemNdiSourceName(req.params.id, ndiSourceName.trim());
  }
  // Reconfigures an existing 'tfl-status' item's modes — see AddTflStatusDialog.tsx's
  // edit mode. A no-op (WHERE ... AND type = 'tfl-status' in store.ts) if this id
  // isn't actually a tfl-status item, same defensive posture as the durationSec
  // type-IN clause above.
  if (tflModes !== undefined) {
    if (!Array.isArray(tflModes) || tflModes.length === 0 || !tflModes.every((m) => VALID_TFL_MODES.includes(m))) {
      return res.status(400).json({ error: `tflModes must be a non-empty array from: ${VALID_TFL_MODES.join(', ')}` });
    }
    store.setLibraryItemTflModes(req.params.id, tflModes);
  }
  // Same reasoning, for an existing 'tfl-arrivals' item's whole station list —
  // see AddTflArrivalsDialog.tsx's edit mode. A full replace (can add/remove a
  // station, or change one's line filter), same as at creation time.
  if (tflStations !== undefined) {
    if (!isValidTflStations(tflStations)) {
      return res.status(400).json({ error: 'tflStations must be a non-empty array of { stopPointId, stopPointName?, lines? }' });
    }
    const resolvedStations = tflStations.map((s) => ({ stopPointId: s.stopPointId, stopPointName: s.stopPointName || s.stopPointId, ...(s.lines && s.lines.length > 0 && { lines: s.lines }) }));
    store.setLibraryItemTflStations(req.params.id, resolvedStations);
    // Same head start as the POST /tfl-arrivals route above — covers a newly
    // added station on an existing board, not just a brand-new one.
    tflArrivals.pollNow(resolvedStations.map((s) => s.stopPointId));
  }
  res.status(204).end();
});

/** Removes the item everywhere, then deletes its uploaded files (only ones no other item shares). */
function deleteItemAndFiles(id: string): void {
  const files = store.filesOnlyUsedBy(id);
  store.removeLibraryItem(id);
  for (const name of files) {
    const full = path.resolve(UPLOADS_DIR, name);
    // Never step outside the uploads folder, whatever the stored URL says.
    if (path.dirname(full) !== path.resolve(UPLOADS_DIR)) continue;
    fs.rmSync(full, { force: true });
  }
}

libraryRouter.delete('/:id', (req, res) => {
  if (store.isLibraryItemLocked(req.params.id)) {
    return res.status(409).json({ error: 'This item is locked. Unlock it before deleting.' });
  }
  deleteItemAndFiles(req.params.id);
  res.status(204).end();
});

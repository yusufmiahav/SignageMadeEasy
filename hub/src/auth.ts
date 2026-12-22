import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Request, Response, NextFunction } from 'express';
import { DATA_DIR } from './db.js';

// A single shared PIN gate, not per-user accounts — this is a small LAN control
// panel, not a multi-tenant system. Defaults to a known value ("Abc123") so a fresh
// hub is usable immediately without a setup step; see hub/README.md for how to
// change it via the SIGNAGE_PIN environment variable. The control app shows a
// "change your PIN" banner for as long as the default is still in use (see
// isDefaultPin below). This only protects the management API — the Pi-facing
// endpoints (player state, heartbeat) have no login flow and stay open.
export const DEFAULT_PIN = 'Abc123';

function configuredPin(): string {
  return process.env.SIGNAGE_PIN || DEFAULT_PIN;
}

export function isDefaultPin(): boolean {
  return configuredPin() === DEFAULT_PIN;
}

const SECRET_PATH = path.join(DATA_DIR, '.session-secret');
// Browsers share cookies between ports on the same address, so two hubs on one NAS
// would log each other out if they used the same name.
const PORT = process.env.PORT ?? '4000';
const COOKIE_NAME = PORT === '4000' ? 'signage_session' : `signage_session_${PORT}`;
const SESSION_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

let cachedSecret: string | null = null;

// Persisted to disk (not regenerated per-process) so restarting the hub container —
// a completely routine occurrence for a Docker deployment — doesn't silently log
// everyone out.
function sessionSecret(): string {
  if (cachedSecret) return cachedSecret;
  try {
    cachedSecret = fs.readFileSync(SECRET_PATH, 'utf8').trim();
  } catch {
    cachedSecret = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(SECRET_PATH, cachedSecret, { mode: 0o600 });
  }
  return cachedSecret;
}

// The PIN is mixed into the signing key so that changing SIGNAGE_PIN immediately
// invalidates every existing session — otherwise a leaked/old cookie would keep
// working for up to 30 days after the PIN was rotated.
function sign(value: string): string {
  return crypto.createHmac('sha256', `${sessionSecret()}:${configuredPin()}`).update(value).digest('hex');
}

function issueToken(): string {
  const payload = `${Date.now()}`;
  return `${payload}.${sign(payload)}`;
}

function safeEqual(a: string, b: string): boolean {
  // Hash both sides first so the comparison is constant-time regardless of length.
  const ha = crypto.createHash('sha256').update(a).digest();
  const hb = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(ha, hb);
}

function isValidToken(token: string | undefined): boolean {
  if (!token) return false;
  const dot = token.indexOf('.');
  if (dot === -1) return false;
  const payload = token.slice(0, dot);
  const signature = token.slice(dot + 1);
  if (!safeEqual(sign(payload), signature)) return false;
  const issuedAt = Number(payload);
  return Number.isFinite(issuedAt) && Date.now() - issuedAt < SESSION_MAX_AGE_MS;
}

function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    try {
      out[part.slice(0, eq).trim()] = decodeURIComponent(part.slice(eq + 1).trim());
    } catch {
      // Malformed %-escape in some unrelated cookie — ignore it rather than 500.
    }
  }
  return out;
}

export function checkPin(pin: string): boolean {
  return safeEqual(pin, configuredPin());
}

// — Brute-force protection —
// A 6-character PIN is guessable in minutes without this. Each client IP gets
// MAX_FAILURES wrong attempts, then is locked out; every further lockout doubles
// (capped at an hour). A successful login clears the record.
const MAX_FAILURES = 5;
const BASE_LOCK_MS = 60_000;
const MAX_LOCK_MS = 60 * 60_000;
// Failures older than FAILURE_WINDOW_MS are forgotten, so occasional typos spread
// over weeks never add up to a lockout.
const FAILURE_WINDOW_MS = 15 * 60_000;
const attempts = new Map<string, { failures: number; lockedUntil: number; lockouts: number; lastFailure: number }>();

export function loginLockedFor(ip: string): number {
  const rec = attempts.get(ip);
  if (!rec) return 0;
  return Math.max(0, rec.lockedUntil - Date.now());
}

export function recordLoginFailure(ip: string): void {
  const rec = attempts.get(ip) ?? { failures: 0, lockedUntil: 0, lockouts: 0, lastFailure: 0 };
  if (Date.now() - rec.lastFailure > FAILURE_WINDOW_MS) rec.failures = 0;
  rec.lastFailure = Date.now();
  rec.failures++;
  if (rec.failures >= MAX_FAILURES) {
    rec.lockedUntil = Date.now() + Math.min(MAX_LOCK_MS, BASE_LOCK_MS * 2 ** rec.lockouts);
    rec.lockouts++;
    rec.failures = 0;
  }
  attempts.set(ip, rec);
  // Bound memory if something sprays from many addresses.
  if (attempts.size > 10_000) {
    for (const [key, value] of attempts) if (value.lockedUntil < Date.now()) attempts.delete(key);
  }
}

export function recordLoginSuccess(ip: string): void {
  attempts.delete(ip);
}

export function setSessionCookie(res: Response): void {
  res.cookie(COOKIE_NAME, issueToken(), { httpOnly: true, sameSite: 'strict', maxAge: SESSION_MAX_AGE_MS, path: '/' });
}

export function clearSessionCookie(res: Response): void {
  res.clearCookie(COOKIE_NAME, { path: '/' });
}

export function isAuthenticated(req: Request): boolean {
  return isValidToken(parseCookies(req.headers.cookie)[COOKIE_NAME]);
}

export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  if (isAuthenticated(req)) return next();
  res.status(401).json({ error: 'Not authenticated' });
}

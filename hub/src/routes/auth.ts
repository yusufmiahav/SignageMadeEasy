import { Router } from 'express';
import {
  checkPin, clearSessionCookie, isAuthenticated, isDefaultPin, loginLockedFor,
  recordLoginFailure, recordLoginSuccess, setSessionCookie,
} from '../auth.js';

export const authRouter = Router();

// Shown in the control app's header and on its login page, to tell hubs apart.
const HUB_NAME = process.env.SIGNAGE_NAME?.trim() || undefined;
const HUB_BYLINE = process.env.SIGNAGE_BYLINE?.trim() || undefined;

authRouter.post('/login', (req, res) => {
  const ip = req.ip ?? 'unknown';
  const lockedMs = loginLockedFor(ip);
  if (lockedMs > 0) {
    const secs = Math.ceil(lockedMs / 1000);
    res.set('Retry-After', String(secs));
    return res.status(429).json({ error: `Too many wrong PINs — try again in ${secs < 90 ? `${secs} seconds` : `${Math.ceil(secs / 60)} minutes`}.` });
  }
  const { pin } = req.body ?? {};
  if (typeof pin !== 'string' || !checkPin(pin)) {
    recordLoginFailure(ip);
    return res.status(401).json({ error: 'Incorrect PIN' });
  }
  recordLoginSuccess(ip);
  setSessionCookie(res);
  res.status(204).end();
});

authRouter.post('/logout', (_req, res) => {
  clearSessionCookie(res);
  res.status(204).end();
});

authRouter.get('/status', (req, res) => {
  const authenticated = isAuthenticated(req);
  // defaultPin is only revealed to a logged-in session — it drives the control
  // app's "you're still using the default PIN" warning banner.
  res.json({ authenticated, name: HUB_NAME, byline: HUB_BYLINE, ...(authenticated && { defaultPin: isDefaultPin() }) });
});

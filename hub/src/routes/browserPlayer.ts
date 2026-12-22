// Serves the page an Android signboard (or any other browser-only screen) opens — see
// hub/browser-player/ and hub/README.md's "Android / browser-only screens".
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Router } from 'express';

export const browserPlayerRouter = Router();

const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../browser-player');
const read = (file: string) => fs.readFileSync(path.join(dir, file), 'utf8');

// Sent as one document rather than HTML plus separate CSS/JS, because of how it's
// cached (below): a screen can then never end up with half of an old version.
// Replacer functions, since a plain replacement string would expand any "$&" in the code.
const css = read('player.css');
const js = read('player.js');
const html = read('index.html');
const build = createHash('sha256').update(html + css + js).digest('hex').slice(0, 12);
const page = html
  .replace('/*PLAYER_CSS*/', () => css)
  .replace('/*PLAYER_JS*/', () => js)
  .replace('__PLAYER_BUILD__', () => build);
const diagPage = read('diag.html');

browserPlayerRouter.get('/diag', (_req, res) => {
  res.set('Cache-Control', 'no-store').type('html').send(diagPage);
});

browserPlayerRouter.get('/:deviceId', (_req, res) => {
  // A signboard rebooting while the hub is down has to get this page from somewhere.
  // Service workers — the usual answer — need HTTPS, which a hub on a LAN doesn't have,
  // so it's the ordinary HTTP cache: long-lived, and refreshed by player.js itself
  // (see refreshPage) whenever the hub is reachable.
  res.set('Cache-Control', 'public, max-age=31536000').type('html').send(page);
});

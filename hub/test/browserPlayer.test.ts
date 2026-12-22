import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parse } from 'acorn';

// The signboards run Chrome 68, which can't be tested here, so this at least stops the
// player from using something that browser is known not to have.
const read = (file: string) => fs.readFileSync(new URL(`../browser-player/${file}`, import.meta.url), 'utf8');
const scripts = (html: string) => [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);

test('player.js is ES2017 and avoids APIs missing from Chrome 68 or plain HTTP', () => {
  const js = read('player.js');
  parse(js, { ecmaVersion: 2017 });
  const code = js.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
  for (const api of ['AbortSignal.timeout', 'AbortSignal.any', 'caches', 'serviceWorker', 'replaceChildren', 'structuredClone', 'replaceAll', '.at(', 'allSettled', 'Promise.any', '.flat', 'fromEntries', 'queueMicrotask', 'randomUUID', 'matchAll']) {
    assert.ok(!code.includes(api), `player.js uses ${api}`);
  }
});

test('player.css avoids CSS missing from Chrome 68', () => {
  const css = read('player.css').replace(/\/\*[\s\S]*?\*\//g, '');
  for (const rule of [/\binset\s*:/, /\bgap\s*:/, /aspect-ratio/, /\b(min|max|clamp)\(/, /:(is|where)\(/]) assert.doesNotMatch(css, rule);
});

test('the too-old-browser fallback and the diagnostic page are ES5', () => {
  const [fallback] = scripts(read('index.html'));
  parse(fallback, { ecmaVersion: 5 });
  const [diag] = scripts(read('diag.html'));
  parse(diag, { ecmaVersion: 5 });
});

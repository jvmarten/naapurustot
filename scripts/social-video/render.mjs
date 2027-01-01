/* global window, document */
// Draws the scene frame by frame in headless Chromium. Run prepare.mjs first.
//   node render.mjs <topic> test 0.9,3.4,8.1            stills: t_<time>.png
//   node render.mjs <topic> measure                     every frame's text against the safe zone; exits 1 if any is outside
//   node render.mjs <topic> full <worker> <workers> [from] [to]   frames: f/0000.jpg …
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createRequire } from 'node:module';

const { chromium } = createRequire(import.meta.url)('playwright');
const [name, mode, ...rest] = process.argv.slice(2);
const KIT = import.meta.dirname, OUT = path.join(KIT, '../cache/social-video', name), FPS = 30;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css' };

const server = http.createServer((req, res) => {
  const file = path.basename(req.url) || 'scene.html';
  try {
    const body = fs.readFileSync(path.join(file === 'scene.html' ? KIT : OUT, file));
    res.setHeader('content-type', TYPES[path.extname(file)] ?? 'application/octet-stream');
    res.end(body);
  } catch { res.statusCode = 404; res.end(); }
}).listen(0);
// Cloud sessions carry their own Chromium, whose version need not be the one the repo's Playwright asks for.
const CLOUD = '/opt/pw-browsers/chromium';
const browser = await chromium.launch(fs.existsSync(CLOUD) ? { executablePath: CLOUD } : {});
const page = await browser.newPage({ viewport: { width: 540, height: 960 }, deviceScaleFactor: 2 });
let failed = false;
page.on('pageerror', (e) => { failed = true; console.error('page error:', e.message); });
await page.goto(`http://localhost:${server.address().port}/scene.html`);
await page.evaluate(() => Promise.all([window.ready, document.fonts.ready]).then(() => 1));
const frames = Math.round((await page.evaluate(() => window.DUR)) * FPS);
const draw = (t) => page.evaluate((s) => window.frame(s), t);

if (mode === 'measure') {
  const outside = await page.evaluate(async ([count, fps]) => {
    window.TEXT_ONLY = true;
    const bad = [];
    for (let i = 0; i < count; i++) {
      await window.frame(i / fps);
      for (const id of ['intro', 'card', 'bar', 'end']) {
        const el = document.getElementById(id);
        if (+el.style.opacity < 0.05) continue;
        const walker = document.createTreeWalker(el, 4);
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          if (!node.data.trim()) continue;
          const range = document.createRange();
          range.selectNodeContents(node);
          for (const q of range.getClientRects()) {
            const [l, r, t, b] = [q.left * 2, q.right * 2, q.top * 2, q.bottom * 2];
            if (l < 119 || r > 960 || t < 250 || b > 1440 || (b > 720 && r > 880)) bad.push(`frame ${i} #${id} "${node.data}" x ${l | 0}–${r | 0} y ${t | 0}–${b | 0}`);
          }
        }
      }
    }
    return bad;
  }, [frames, FPS]);
  console.log(`${frames} frames, ${outside.length} texts outside the safe zone`);
  outside.slice(0, 8).forEach((o) => console.log(o));
  failed ||= outside.length > 0;
} else if (mode === 'test') {
  for (const t of rest[0].split(',')) { await draw(+t); await page.screenshot({ path: path.join(OUT, `t_${t}.png`) }); }
} else if (mode === 'full') {
  const [worker, workers, from = 0, to = frames] = rest.map(Number);
  fs.mkdirSync(path.join(OUT, 'f'), { recursive: true });
  for (let i = from + worker; i < to; i += workers) {
    await draw(i / FPS);
    await page.screenshot({ path: path.join(OUT, 'f', `${String(i).padStart(4, '0')}.jpg`), type: 'jpeg', quality: 95 });
  }
} else throw new Error('usage: node render.mjs <topic> test|measure|full …');
const slow = await page.evaluate(() => window.slow || 0);
if (slow) { failed = true; console.error(slow, 'frames were drawn before the map had loaded'); }
await browser.close();
server.close();
process.exitCode = failed ? 1 : 0;

// Neemt de filmpagina op met Chrome (zonder venster) en maakt er een MP4 van.
// Gebruik: node video/record.mjs <werkmap> <ffmpeg.exe> [uit.mp4]
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { serve } from './server.mjs';

const [work, ffmpeg, outArg] = process.argv.slice(2);
const out = outArg || path.join(path.dirname(new URL(import.meta.url).pathname.slice(1)), 'pistemaatjes.mp4');
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const W = 540, H = 960, PORT = 9333, FPS = 20;
const frames = path.join(work, 'frames'); fs.mkdirSync(frames, { recursive: true });
for (const f of fs.readdirSync(frames)) fs.unlinkSync(path.join(frames, f));
const sleep = ms => new Promise(r => setTimeout(r, ms));

const srv = await serve(4173);
const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${path.join(work, 'profile-' + Date.now())}`, `--window-size=${W},${H}`, '--hide-scrollbars', '--mute-audio', '--no-first-run', '--autoplay-policy=no-user-gesture-required', '--lang=nl', 'about:blank'], { stdio: 'ignore' });
let target;
for (let i = 0; i < 40 && !target; i++) { await sleep(250); try { target = (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()).find(t => t.type === 'page'); } catch { } }
if (!target) throw new Error('Chrome start niet');
const ws = new WebSocket(target.webSocketDebuggerUrl); await new Promise(r => ws.onopen = r);
let seq = 0; const wait = new Map();
ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && wait.has(m.id)) { wait.get(m.id)(m.result || m); wait.delete(m.id); } };
const cdp = (method, params = {}) => new Promise(r => { const id = ++seq; wait.set(id, r); ws.send(JSON.stringify({ id, method, params })); });
const js = async expr => (await cdp('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })).result?.value;

await cdp('Page.enable');
await cdp('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 2, mobile: true });
await cdp('Emulation.setTouchEmulationEnabled', { enabled: false });
await cdp('Page.navigate', { url: 'http://localhost:4173/__film/film.html' + (process.env.FILM_ARGS || '') });

// wachten tot de pagina klaar is om te beginnen, dan vaste beelden per seconde vastleggen
for (let i = 0; i < 240 && !(await js('window.__ready === true')); i++) await sleep(250);
await js('void window.__go()');
const t0 = Date.now(); let n = 0, done = false;
while (!done) {
  const due = t0 + n * 1000 / FPS, now = Date.now();
  if (now < due) await sleep(due - now);
  const shot = await cdp('Page.captureScreenshot', { format: 'jpeg', quality: 93, optimizeForSpeed: true });
  // beelden die te laat komen vullen we op door ze te herhalen, zodat de tijd klopt
  const upto = Math.max(n + 1, Math.floor((Date.now() - t0) * FPS / 1000));
  const buf = Buffer.from(shot.data, 'base64');
  for (; n < upto; n++) fs.writeFileSync(path.join(frames, `f${String(n).padStart(5, '0')}.jpg`), buf);
  if (n % 40 === 0) done = await js('window.__done === true');
  if (n > FPS * 200) done = true;
}
console.log('beelden', n, 'duur', ((Date.now() - t0) / 1000).toFixed(1), 's', 'log', await js('JSON.stringify(window.__log || [])'));
fs.writeFileSync(path.join(work, 'marks.json'), await js('JSON.stringify(window.__marks || {})'));
ws.close(); chrome.kill(); srv.close();

if (ffmpeg) {
  const r = spawnSync(ffmpeg, ['-y', '-framerate', String(FPS), '-i', path.join(frames, 'f%05d.jpg'), '-c:v', 'libx264', '-preset', 'slow', '-crf', '20', '-pix_fmt', 'yuv420p', '-r', '30', '-movflags', '+faststart', out], { encoding: 'utf8' });
  console.log(r.status === 0 ? 'video: ' + out + ' ' + (fs.statSync(out).size / 1e6).toFixed(1) + ' MB' : r.stderr.slice(-800));
}
process.exit(0);

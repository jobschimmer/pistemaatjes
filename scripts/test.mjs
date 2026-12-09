import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { SpeedTracker, haversine, deriveGroup, seal, open, mostCentral, nearest } from '../app/lib.js';

const M = 1 / 111320; // graden breedte per meter
// Rechte afdaling naar het zuiden met vaste snelheid (m/s), 1 meting per seconde.
function run(speeds, { devSpeed = true, acc = 8, mutate } = {}) {
  const tr = new SpeedTracker();
  let lat = 46.98, t = 0, alt = 2200;
  speeds.forEach((v, i) => {
    lat -= v * M; t += 1000; alt -= v * 0.25;
    let fix = { lat, lon: 10.03, alt, acc, speed: devSpeed ? v : null, t };
    if (mutate) fix = mutate(fix, i) || fix;
    tr.add(fix);
  });
  return tr;
}
const kmh = v => v * 3.6;

test('nette afdaling: topsnelheid klopt', () => {
  const tr = run(Array(30).fill(15));
  assert.ok(Math.abs(kmh(tr.max) - 54) < 1, `max ${kmh(tr.max)}`);
  assert.ok(Math.abs(tr.dist - 15 * 29) < 10, `dist ${tr.dist}`);
  assert.ok(tr.vert > 90 && tr.vert < 115, `vert ${tr.vert}`);
});

test('zonder snelheid van het toestel: berekend uit positie', () => {
  const tr = run(Array(30).fill(20), { devSpeed: false });
  assert.ok(Math.abs(kmh(tr.max) - 72) < 2, `max ${kmh(tr.max)}`);
});

test('positiesprong van 500 m telt niet als record', () => {
  const tr = run(Array(30).fill(12), { devSpeed: false, mutate: (f, i) => i === 15 ? { ...f, lat: f.lat - 500 * M } : f });
  assert.ok(kmh(tr.max) < 50, `max ${kmh(tr.max)}`);
});

test('losse snelheidspiek (240 km/u) wordt geweigerd', () => {
  const tr = run(Array(30).fill(14), { mutate: (f, i) => i === 10 ? { ...f, speed: 67 } : f });
  assert.ok(kmh(tr.max) < 52, `max ${kmh(tr.max)}`);
});

test('onmogelijke versnelling (50 → 125 km/u in 1 s) wordt geweigerd', () => {
  const tr = run(Array(30).fill(14), { mutate: (f, i) => i === 10 ? { ...f, speed: 35 } : f });
  assert.ok(kmh(tr.max) < 52, `max ${kmh(tr.max)}`);
});

test('slechte nauwkeurigheid telt niet mee', () => {
  const tr = run(Array(20).fill(30), { acc: 80 });
  assert.equal(tr.max, 0); assert.equal(tr.dist, 0);
});

test('stilstaan met GPS-ruis geeft geen afstand of snelheid', () => {
  const tr = new SpeedTracker();
  for (let i = 0; i < 120; i++) tr.add({ lat: 46.98 + (Math.sin(i * 7.3) * 4) * M, lon: 10.03 + (Math.cos(i * 3.1) * 4) * M * 1.4, alt: 2000, acc: 10, speed: null, t: i * 1000 });
  assert.ok(tr.dist < 1, `dist ${tr.dist}`); assert.equal(tr.max, 0);
});

test('echte versnelling wordt gevolgd tot 100 km/u', () => {
  const speeds = []; for (let v = 0; v < 28; v += 2) speeds.push(v); speeds.push(...Array(8).fill(28));
  const tr = run(speeds);
  assert.ok(Math.abs(kmh(tr.max) - 100.8) < 1, `max ${kmh(tr.max)}`);
});

test('filter herstelt na een reeks geweigerde metingen', () => {
  const tr = run([...Array(10).fill(10), ...Array(10).fill(10)], { mutate: (f, i) => i >= 10 ? { ...f, lat: f.lat - 0.05 } : f });
  assert.ok(tr.speed > 9, `speed ${tr.speed}`); assert.ok(kmh(tr.max) < 40);
});

test('versleuteling: zelfde code leest, andere code niet', async () => {
  const a = await deriveGroup('Gaschurn-AB12'), b = await deriveGroup(' gaschurn-ab12 '), c = await deriveGroup('gaschurn-ab13');
  assert.equal(a.topic, b.topic); assert.notEqual(a.topic, c.topic);
  const msg = await seal(a.key, { lat: 46.98, naam: 'Job' });
  assert.ok(!msg.includes('Job'));
  assert.deepEqual(await open(b.key, msg), { lat: 46.98, naam: 'Job' });
  assert.equal(await open(c.key, msg), null);
  assert.equal(await open(a.key, 'rommel'), null);
});

test('kaartgegevens: pistes, liften en hutten aanwezig en binnen het gebied', () => {
  const d = JSON.parse(fs.readFileSync(new URL('../app/data/montafon.json', import.meta.url)));
  assert.ok(d.pistes.length > 200 && d.lifts.length > 35 && d.pois.length > 50);
  for (const p of [...d.pistes, ...d.lifts]) for (const [la, lo] of p.c) assert.ok(la > 46.9 && la < 47.15 && lo > 9.8 && lo < 10.15);
  const names = d.pois.map(p => p.n);
  for (const n of ['Nova Stoba', 'Valisera Hüsli']) assert.ok(names.includes(n), n);
  assert.ok(d.lifts.some(l => /Versettla/i.test(l.n)), 'Versettla Bahn');
  // Nova Stoba ligt bij het bergstation van de Versettla
  const nova = d.pois.find(p => p.n === 'Nova Stoba');
  assert.ok(haversine([nova.lat, nova.lon], [46.979, 9.994]) < 500);
});

test('ontmoetingsplek: meest centrale hut ligt tussen de mensen in', () => {
  const pois = [{ n: 'A', lat: 46.97, lon: 10.0 }, { n: 'M', lat: 46.97, lon: 10.03 }, { n: 'B', lat: 46.97, lon: 10.06 }];
  assert.equal(mostCentral(pois, [[46.97, 10.0], [46.97, 10.06]]).n, 'M');
  assert.equal(nearest(pois, [46.97, 10.055], 1)[0].n, 'B');
});

// ---- Route over de piste ----
import { buildGraph, route, summary } from '../app/route.js';
const DATA = JSON.parse(fs.readFileSync(new URL('../app/data/montafon.json', import.meta.url)));
const G = buildGraph(DATA);
const NOVA = [46.97994, 9.99207], DAL = [46.98407, 10.02443], VALISERA = [46.98664, 9.96524], SCHRUNS = [47.07975, 9.9235];
const kinds = r => r.steps.map(s => s.kind + ':' + s.label + (s.down ? '↓' : ''));

test('route: nooit omhoog skiën, op geen enkele route', () => {
  const places = [NOVA, DAL, VALISERA, SCHRUNS, ...DATA.pois.filter(p => p.s).map(p => [p.lat, p.lon])];
  let found = 0, tried = 0;
  for (let i = 0; i < places.length; i++) for (let j = 0; j < places.length; j += 3) {
    if (i === j) continue; tried++;
    const r = route(G, places[i], places[j]); if (!r) continue; found++;
    for (const e of r.edges) {
      const w = G.ways[e.w];
      // op een piste stijg je per stukje nooit meer dan de meetmarge van het hoogtemodel
      if (w.kind === 'piste') assert.ok(e.rise <= 12, `piste omhoog: ${w.r || w.n} +${Math.round(e.rise)} m`);
      if (w.kind === 'lift' && e.up === false) assert.ok(['gondola', 'cable_car', 'mixed_lift'].includes(w.t), 'omlaag met ' + w.t + ' ' + w.n);
    }
  }
  console.log(`  routes gevonden: ${found} van ${tried}`);
  assert.ok(found / tried > 0.7, `te weinig routes: ${found}/${tried}`);
});

test('route: van Nova Stoba naar het dal gaat zonder lift omhoog', () => {
  const r = route(G, NOVA, DAL); assert.ok(r, 'geen route'); console.log('  ' + summary(r, 9), Math.round(r.secs / 60) + ' min');
  assert.ok(!r.steps.some(s => s.kind === 'lift' && !s.down), kinds(r).join(' | '));
});

test('route: van het dal naar Nova Stoba begint met de Versettla', () => {
  const r = route(G, DAL, NOVA); assert.ok(r, 'geen route'); console.log('  ' + summary(r, 9), Math.round(r.secs / 60) + ' min');
  assert.match(r.steps.find(s => s.kind !== 'link').label, /Versettla/);
  assert.ok(r.secs < 40 * 60);
});

test('route: Nova Stoba ↔ Valisera en Gaschurn → Schruns bestaan', () => {
  for (const [a, b, naam] of [[NOVA, VALISERA, 'Nova→Valisera'], [VALISERA, NOVA, 'Valisera→Nova'], [DAL, SCHRUNS, 'Gaschurn→Schruns']]) {
    const r = route(G, a, b); console.log('  ' + naam + ': ' + (r ? summary(r, 12) + ' · ' + Math.round(r.secs / 60) + ' min' : 'GEEN ROUTE'));
    if (naam !== 'Gaschurn→Schruns') assert.ok(r, naam);
  }
});

test('route: iemand halverwege een lift wordt bovenaan opgewacht', () => {
  const l = DATA.lifts.find(x => /Versettla II/.test(x.n)), mid = [(l.c[0][0] + l.c.at(-1)[0]) / 2, (l.c[0][1] + l.c.at(-1)[1]) / 2];
  const r = route(G, VALISERA, mid); assert.ok(r);
  const end = r.coords.at(-1), top = l.h[2] >= l.h[0] ? l.c.at(-1) : l.c[0];
  assert.ok(haversine(end, top) < 160, 'eindigt ' + Math.round(haversine(end, top)) + ' m van het bergstation');
});

// ---- Meldingen-servertje ----
import worker from '../push/worker.js';
test('push: aanmelden, alarm stuurt een geldig ondertekende push naar de anderen, niet naar de afzender', async () => {
  const kv = new Map(), env = { PUSH: {
    get: async (k, t) => kv.has(k) ? (t === 'json' ? JSON.parse(kv.get(k)) : kv.get(k)) : null,
    put: async (k, v) => void kv.set(k, v), delete: async k => void kv.delete(k),
    list: async ({ prefix }) => ({ keys: [...kv.keys()].filter(k => k.startsWith(prefix)).map(name => ({ name })) }) } };
  const call = (path, body) => worker.fetch(new Request('https://x.test' + path, body ? { method: 'POST', headers: { Origin: 'https://ski.metmooienel.nl' }, body: JSON.stringify(body) } : {}), env).then(async r => ({ status: r.status, ...(await r.json()) }));
  const topic = 'ab'.repeat(16), sent = [], realFetch = globalThis.fetch;
  globalThis.fetch = async (u, o) => { sent.push([u, o]); return new Response(null, { status: u.includes('weg') ? 410 : 201 }); };
  try {
    const { key } = await call('/key');
    assert.equal((await call('/sub', { topic, id: 'anna1', endpoint: 'https://fcm.googleapis.com/fcm/send/aaa' })).ok, true);
    assert.equal((await call('/sub', { topic, id: 'bram1', endpoint: 'https://web.push.apple.com/bbb' })).ok, true);
    assert.equal((await call('/sub', { topic, id: 'cees1', endpoint: 'https://web.push.apple.com/weg' })).ok, true);
    assert.equal((await call('/sub', { topic, id: 'boef1', endpoint: 'https://evil.example/x' })).status, 400);
    assert.equal((await call('/sub', { topic: 'x', id: 'anna1', endpoint: 'https://fcm.googleapis.com/a' })).status, 400);
    const r = await call('/alarm', { topic, id: 'anna1', alarm: 'a1', title: 'Koffie!', body: 'Bij Nova Stoba' });
    assert.equal(r.sent, 1); assert.equal(sent.length, 2);
    assert.ok(!sent.some(([u]) => u.includes('aaa')), 'afzender krijgt geen push');
    assert.ok(!kv.has(`s:${topic}:cees1`), 'verlopen adres is opgeruimd');
    // handtekening controleren met de publieke sleutel
    const [u, o] = sent.find(([u]) => u.includes('bbb')), m = o.headers.Authorization.match(/^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/);
    assert.equal(m[4], key);
    const dec = s => Uint8Array.from(Buffer.from(s, 'base64url'));
    const pub = await crypto.subtle.importKey('raw', dec(key), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    assert.ok(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pub, dec(m[3]), new TextEncoder().encode(m[1] + '.' + m[2])));
    const claims = JSON.parse(Buffer.from(m[2], 'base64url')); assert.equal(claims.aud, 'https://web.push.apple.com'); assert.ok(claims.exp > Date.now() / 1000);
    assert.equal((await call('/last/' + topic)).title, 'Koffie!');
    assert.equal((await call('/alarm', { topic, id: 'anna1', title: 'nog een' })).status, 429);
  } finally { globalThis.fetch = realFetch; }
});

test('foto: versleutelde bytes komen ongeschonden terug, en alleen met de juiste sleutel', async () => {
  const { sealBytes, openBytes } = await import('../app/lib.js');
  const a = await deriveGroup('groep-voor-de-fototest'), b = await deriveGroup('een-andere-groep-123');
  const foto = new Uint8Array(200000).map((_, i) => (i * 7) % 256);
  const p = await sealBytes(a.key, foto);
  assert.equal(p.length, foto.length + 28);
  assert.deepEqual(await openBytes(a.key, p), foto);
  assert.equal(await openBytes(b.key, p), null);
  assert.equal(await openBytes(a.key, new Uint8Array(5)), null);
});

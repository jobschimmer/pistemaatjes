import fs from 'node:fs';
const raw = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const r5 = x => Math.round(x * 1e5) / 1e5;
const hav = (a, b) => { const R = 6371000, p = Math.PI / 180; const dLa = (b[0] - a[0]) * p, dLo = (b[1] - a[1]) * p; const s = Math.sin(dLa / 2) ** 2 + Math.cos(a[0] * p) * Math.cos(b[0] * p) * Math.sin(dLo / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(s)); };
const len = c => c.slice(1).reduce((s, p, i) => s + hav(c[i], p), 0);
// Alleen Silvretta Montafon (Nova, Valisera, Grasjoch, Hochjoch); Golm, Gargellen, Kristberg en Sonnenkopf vallen erbuiten.
const inArea = (lat, lon) => lat > 46.94 && lat < 47.095 && lon > 9.905 && lon < 10.075 && !(lon < 9.94 && lat < 47.03);
const mid = g => g[Math.floor(g.length / 2)];
const pistes = [], lifts = [], pois = [];
const km = {}, liftTypes = {};
for (const e of raw.elements) {
  const t = e.tags || {};
  if (e.type === 'way' && e.geometry && !inArea(mid(e.geometry).lat, mid(e.geometry).lon)) continue;
  if (e.type === 'way' && t['piste:type'] === 'downhill') {
    const c = e.geometry.map(g => [r5(g.lat), r5(g.lon)]);
    const closed = t.area === 'yes' || (c.length > 3 && c[0][0] === c.at(-1)[0] && c[0][1] === c.at(-1)[1]);
    const d = t['piste:difficulty'] || 'unknown';
    if (!closed) km[d] = (km[d] || 0) + len(c) / 1000;
    pistes.push({ n: t['piste:name'] || t.name || '', r: t['piste:ref'] || t.ref || '', d, a: closed ? 1 : 0, c });
  } else if (e.type === 'way' && t.aerialway && !['station', 'pylon', 'goods', 'zip_line'].includes(t.aerialway)) {
    const c = e.geometry.map(g => [r5(g.lat), r5(g.lon)]);
    liftTypes[t.aerialway] = (liftTypes[t.aerialway] || 0) + 1;
    lifts.push({ n: t.name || '', t: t.aerialway, c });
  } else if (t.amenity || t.tourism === 'alpine_hut') {
    if (!t.name) continue;
    const lat = e.lat ?? e.center?.lat, lon = e.lon ?? e.center?.lon;
    if (lat == null || !inArea(lat, lon)) continue;
    pois.push({ n: t.name, k: t.tourism === 'alpine_hut' ? 'hut' : t.amenity, lat: r5(lat), lon: r5(lon), e: t.ele ? Math.round(+t.ele) : undefined });
  }
}
// markeer horeca dicht bij een piste of lift (<=250 m) als "op de berg"
const pts = [];
for (const p of pistes) for (const c of p.c) pts.push(c);
for (const l of lifts) { pts.push(l.c[0]); pts.push(l.c.at(-1)); }
for (const q of pois) { let m = 1e9; for (const c of pts) { if (Math.abs(c[0] - q.lat) > 0.004 || Math.abs(c[1] - q.lon) > 0.006) continue; const d = hav(c, [q.lat, q.lon]); if (d < m) m = d; } q.s = m <= 250 ? 1 : 0; }
// Hoogte van begin, midden en eind per piste en lift (uit scripts/elevation.json, zie fetch-elevation.mjs)
const eleFile = new URL('./elevation.json', import.meta.url);
if (fs.existsSync(eleFile)) {
  const ele = JSON.parse(fs.readFileSync(eleFile, 'utf8')), k = c => c[0] + ',' + c[1];
  let miss = 0;
  for (const w of [...pistes.filter(p => !p.a), ...lifts]) {
    const h = [ele[k(w.c[0])], w.c.length > 2 ? ele[k(w.c[Math.floor(w.c.length / 2)])] : null, ele[k(w.c.at(-1))]];
    if (h[0] == null || h[2] == null) { miss++; continue; }
    w.h = h;
  }
  console.log('hoogtes ontbreken voor', miss, 'lijnen');
}
const out = { made: raw.osm3s.timestamp_osm_base, pistes, lifts, pois };
fs.writeFileSync(process.argv[3], JSON.stringify(out));
const tot = Object.values(km).reduce((a, b) => a + b, 0);
console.log('pistes', pistes.length, 'km', tot.toFixed(1), Object.fromEntries(Object.entries(km).map(([k, v]) => [k, +v.toFixed(1)])));
console.log('lifts', lifts.length, liftTypes);
console.log('pois', pois.length, 'on-slope', pois.filter(p => p.s).length);
console.log(pois.filter(p => p.s).map(p => p.n).join(' | '));
console.log('LIFTS', [...new Set(lifts.map(l => l.n).filter(Boolean))].join(' | '));
console.log('refs', [...new Set(pistes.map(p => p.r).filter(Boolean))].length, 'named', pistes.filter(p => p.n).length);
console.log('bytes', fs.statSync(process.argv[3]).size);

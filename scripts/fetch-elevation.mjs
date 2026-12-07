// Haalt de hoogte op van begin- en eindpunt van elke piste en lift (Open-Meteo, Copernicus-hoogtemodel).
// Nodig om te weten welke kant een piste op loopt: je kunt niet omhoog skiën.
import fs from 'node:fs';
const d = JSON.parse(fs.readFileSync('app/data/montafon.json', 'utf8'));
const file = 'scripts/elevation.json';
const ele = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
const key = c => c[0] + ',' + c[1];
const want = new Set();
for (const w of [...d.pistes.filter(p => !p.a), ...d.lifts]) { want.add(key(w.c[0])); want.add(key(w.c.at(-1))); if (w.c.length > 2) want.add(key(w.c[Math.floor(w.c.length / 2)])); }
const todo = [...want].filter(k => !(k in ele));
console.log('punten', want.size, 'nog op te halen', todo.length);
for (let i = 0; i < todo.length; i += 50) {
  const part = todo.slice(i, i + 50);
  const url = `https://api.open-meteo.com/v1/elevation?latitude=${part.map(k => k.split(',')[0]).join(',')}&longitude=${part.map(k => k.split(',')[1]).join(',')}`;
  let r; for (;;) { r = await fetch(url); if (r.status !== 429) break; console.log('even wachten (limiet)'); await new Promise(z => setTimeout(z, 65000)); }
  if (!r.ok) throw new Error('HTTP ' + r.status + ' ' + await r.text());
  const j = await r.json(); part.forEach((k, n) => ele[k] = Math.round(j.elevation[n]));
  fs.writeFileSync(file, JSON.stringify(ele));
  await new Promise(r => setTimeout(r, 2500));
}
console.log('klaar', Object.keys(ele).length);

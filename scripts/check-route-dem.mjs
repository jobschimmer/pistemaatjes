// Eenmalige controle van buitenaf: haal voor een paar routes de echte hoogte langs het pad op
// (Open-Meteo hoogtemodel) en meet hoeveel je op pistestukken zou moeten klimmen.
import fs from 'node:fs';
import { buildGraph, route, summary } from '../app/route.js';
const D = JSON.parse(fs.readFileSync('app/data/montafon.json', 'utf8')), G = buildGraph(D);
const P = { Nova: [46.97994, 9.99207], Dal: [46.98407, 10.02443], Valisera: [46.98664, 9.96524], Garfrescha: [47.0005, 9.9925] };
for (const [a, b] of [['Nova', 'Dal'], ['Valisera', 'Nova'], ['Nova', 'Valisera'], ['Dal', 'Valisera']]) {
  const r = route(G, P[a], P[b]); if (!r) { console.log(a, '→', b, 'geen route'); continue; }
  // alleen de punten op pistestukken, max 100
  const segs = []; let from = r.coords[0];
  r.edges.forEach((e, i) => { const to = r.coords[i + 1]; if (G.ways[e.w].kind === 'piste') segs.push([from, to, G.ways[e.w].r || G.ways[e.w].n]); from = to; });
  const step = Math.ceil(segs.length / 45), pick = segs.filter((_, i) => i % step === 0);
  const pts = pick.flatMap(s => [s[0], s[1]]);
  let res; for (;;) { res = await fetch(`https://api.open-meteo.com/v1/elevation?latitude=${pts.map(p => p[0]).join(',')}&longitude=${pts.map(p => p[1]).join(',')}`); if (res.status !== 429) break; await new Promise(z => setTimeout(z, 65000)); }
  const el = (await res.json()).elevation; let worst = 0, name = '', climb = 0;
  pick.forEach((s, i) => { const up = el[2 * i + 1] - el[2 * i]; if (up > 0) climb += up; if (up > worst) { worst = up; name = s[2]; } });
  console.log(`${a} → ${b}: ${summary(r, 9)} | ${pick.length} pistestukjes gecontroleerd | grootste stijging ${Math.round(worst)} m (${name}) | totaal omhoog ${Math.round(climb)} m, hoogte ${Math.round(el[0])} → ${Math.round(el.at(-1))} m`);
  await new Promise(z => setTimeout(z, 3000));
}

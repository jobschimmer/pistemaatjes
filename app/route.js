// Route over pistes en liften. Pistes gaan alleen bergaf (richting uit de hoogte van begin en eind),
// liften alleen bergop, behalve gondels en kabelbanen: daar mag je ook mee naar beneden.
import { haversine } from './lib.js';

const SPEED = { gondola: 5, cable_car: 6, mixed_lift: 4.5, chair_lift: 3.5, 't-bar': 3, 'j-bar': 3, platter: 3, rope_tow: 2, magic_carpet: 1 };
const PISTE_SPEED = 5.5;   // m/s gemiddeld, inclusief af en toe stilstaan
const LIFT_WAIT = 240;     // seconden instappen en wachten per lift
const WEIGHT = { novice: 1, easy: 1, intermediate: 1.15, advanced: 1.7, expert: 2.5, freeride: 4, unknown: 1.3 }; // liever een makkelijke piste
const BOTH_WAYS = new Set(['gondola', 'cable_car', 'mixed_lift']);
const FLAT = 12;           // m hoogteverschil waaronder een piste als vlak telt (beide kanten op)
const CELL = 0.002;

export function buildGraph(D) {
  const index = new Map(), pts = [], adj = [], nodeWays = [], ways = [], grid = new Map();
  const node = (c, ele, w) => {
    const k = c[0] + ',' + c[1]; let i = index.get(k);
    if (i == null) {
      i = pts.length; index.set(k, i); pts.push([c[0], c[1], ele]); adj.push([]); nodeWays.push(new Set());
      const g = Math.floor(c[0] / CELL) + ':' + Math.floor(c[1] / CELL); (grid.get(g) || grid.set(g, []).get(g)).push(i);
    }
    nodeWays[i].add(w); return i;
  };
  const edge = (a, b, secs, len, w, up, rise = 0) => adj[a].push({ to: b, secs, len, w, up, rise });
  // hoogte per punt: lineair tussen begin, midden en eind van de lijn
  const heights = (c, h) => {
    const cum = [0]; for (let i = 1; i < c.length; i++) cum.push(cum[i - 1] + haversine(c[i - 1], c[i]));
    const m = Math.floor(c.length / 2), tot = cum.at(-1) || 1;
    return c.map((_, i) => h[1] == null || c.length < 3 ? h[0] + (h[2] - h[0]) * cum[i] / tot
      : i <= m ? h[0] + (h[1] - h[0]) * (cum[m] ? cum[i] / cum[m] : 0) : h[1] + (h[2] - h[1]) * ((cum[i] - cum[m]) / ((tot - cum[m]) || 1)));
  };

  for (const p of D.pistes) {
    if (p.a || !p.h) continue;
    const w = ways.length; ways.push({ kind: 'piste', n: p.n, r: p.r, d: p.d });
    const hs = heights(p.c, p.h), wt = WEIGHT[p.d] || 1.3, m = Math.floor(p.c.length / 2), split = p.h[1] != null && p.c.length > 2;
    const ids = p.c.map((c, i) => node(c, hs[i], w));
    for (let i = 1; i < ids.length; i++) {
      const len = haversine(p.c[i - 1], p.c[i]), secs = len / PISTE_SPEED * wt;
      // richting per helft van de lijn: een piste met een dal in het midden kun je vanaf geen van beide kanten helemaal skiën
      const drop = !split ? p.h[0] - p.h[2] : i <= m ? p.h[0] - p.h[1] : p.h[1] - p.h[2];
      if (drop > -FLAT) edge(ids[i - 1], ids[i], secs, len, w, undefined, hs[i] - hs[i - 1]);
      if (drop < FLAT) edge(ids[i], ids[i - 1], secs, len, w, undefined, hs[i - 1] - hs[i]);
    }
  }
  const stations = [];
  for (const l of D.lifts) {
    if (!l.h) continue;
    const w = ways.length; ways.push({ kind: 'lift', n: l.n, t: l.t, c: l.c });
    const upward = l.h[2] >= l.h[0], bottom = upward ? l.c[0] : l.c.at(-1), top = upward ? l.c.at(-1) : l.c[0];
    const a = node(bottom, Math.min(l.h[0], l.h[2]), w), b = node(top, Math.max(l.h[0], l.h[2]), w);
    const len = l.c.slice(1).reduce((s, q, i) => s + haversine(l.c[i], q), 0), secs = len / (SPEED[l.t] || 3) + LIFT_WAIT;
    edge(a, b, secs, len, w, true);
    if (BOTH_WAYS.has(l.t)) edge(b, a, secs, len, w, false);
    ways[w].top = b; ways[w].bottom = a; stations.push(a, b);
  }
  const near = (i, r) => {
    const [la, lo] = pts[i], out = [], gx = Math.floor(la / CELL), gy = Math.floor(lo / CELL), span = Math.ceil(r / 140);
    for (let x = gx - span; x <= gx + span; x++) for (let y = gy - span; y <= gy + span; y++) for (const j of grid.get(x + ':' + y) || []) {
      if (j === i) continue; const d = haversine(pts[i], pts[j]); if (d <= r) out.push([j, d]);
    }
    return out;
  };
  // Verbindingen te voet of schuivend: van en naar liftstations (tot 150 m) en tussen piste-einden die net niet aansluiten (tot 40 m).
  const LINK = ways.length; ways.push({ kind: 'link' });
  const link = (i, r, climb) => {
    const best = new Map();
    for (const [j, d] of near(i, r)) for (const w of nodeWays[j]) { if (nodeWays[i].has(w)) continue; const o = best.get(w); if (!o || d < o[1]) best.set(w, [j, d]); }
    for (const [j, d] of new Set(best.values())) {
      const secs = d / 1.1 + 20;
      if (pts[j][2] - pts[i][2] <= climb) edge(i, j, secs, d, LINK);
      if (pts[i][2] - pts[j][2] <= climb) edge(j, i, secs, d, LINK);
    }
  };
  for (const s of new Set(stations)) link(s, 150, 25);
  D.pistes.forEach(p => { if (p.a || !p.h) return; for (const c of [p.c[0], p.c.at(-1)]) link(index.get(c[0] + ',' + c[1]), 40, 10); });
  return { pts, adj, ways, grid, near, LINK };
}

// afstand van punt tot lijnstuk (in meters, voor korte stukken nauwkeurig genoeg)
function toSegment(p, a, b) {
  const kx = 111320 * Math.cos(p[0] * Math.PI / 180), ky = 110540;
  const ax = (a[1] - p[1]) * kx, ay = (a[0] - p[0]) * ky, bx = (b[1] - p[1]) * kx, by = (b[0] - p[0]) * ky;
  const dx = bx - ax, dy = by - ay, t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / ((dx * dx + dy * dy) || 1)));
  return Math.hypot(ax + t * dx, ay + t * dy);
}

// Punten in het netwerk waar je vanaf een plek kunt beginnen of aankomen.
function snap(G, p) {
  // wie in een lift zit, komt bovenaan uit
  for (const w of G.ways) if (w.kind === 'lift') for (let i = 1; i < w.c.length; i++) if (toSegment(p, w.c[i - 1], w.c[i]) < 45 && haversine(p, G.pts[w.bottom]) > 80 && haversine(p, G.pts[w.top]) > 80) return [[w.top, 120]];
  const tmp = G.pts.length; G.pts.push(p);
  let c = G.near(tmp, 200); if (!c.length) c = G.near(tmp, 1500).sort((a, b) => a[1] - b[1]).slice(0, 1);
  G.pts.pop();
  return c.sort((a, b) => a[1] - b[1]).slice(0, 12).map(([i, d]) => [i, d / 2]);
}

export function route(G, from, to) {
  const starts = snap(G, from), ends = new Map(snap(G, to));
  if (!starts.length || !ends.size) return null;
  const n = G.pts.length, dist = new Float64Array(n).fill(Infinity), prev = new Int32Array(n).fill(-1), via = new Array(n);
  const heap = []; // binaire heap van [kosten, punt]
  const push = (d, i) => { heap.push([d, i]); let k = heap.length - 1; while (k > 0) { const q = (k - 1) >> 1; if (heap[q][0] <= heap[k][0]) break; [heap[q], heap[k]] = [heap[k], heap[q]]; k = q; } };
  const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let k = 0; for (;;) { let m = k; const l = 2 * k + 1, r = l + 1; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === k) break; [heap[m], heap[k]] = [heap[k], heap[m]]; k = m; } } return top; };
  for (const [i, c] of starts) if (c < dist[i]) { dist[i] = c; push(c, i); }
  let best = Infinity, goal = -1;
  while (heap.length) {
    const [d, i] = pop(); if (d > dist[i]) continue; if (d >= best) break;
    if (ends.has(i) && d + ends.get(i) < best) { best = d + ends.get(i); goal = i; }
    for (const e of G.adj[i]) { const nd = d + e.secs; if (nd < dist[e.to]) { dist[e.to] = nd; prev[e.to] = i; via[e.to] = e; push(nd, e.to); } }
  }
  if (goal < 0) return null;
  const edges = [], coords = [G.pts[goal].slice(0, 2)];
  for (let i = goal; prev[i] >= 0; i = prev[i]) { edges.unshift(via[i]); coords.unshift(G.pts[prev[i]].slice(0, 2)); }
  const steps = [];
  for (const e of edges) {
    const w = G.ways[e.w], label = w.kind === 'piste' ? (w.r ? 'piste ' + w.r : w.n || 'piste') : w.kind === 'lift' ? (w.n || 'lift') : 'stukje lopen';
    const last = steps.at(-1);
    if (last && last.label === label && last.kind === w.kind && last.down === (e.up === false)) { last.len += e.len; continue; }
    steps.push({ kind: w.kind, label, short: w.kind === 'piste' ? (w.r || w.n || 'piste') : label, d: w.d, down: e.up === false, len: e.len });
  }
  const shown = steps.filter(s => s.kind === 'lift' || (s.kind === 'piste' && s.len >= 80) || (s.kind === 'link' && s.len >= 120));
  const merged = []; for (const s of shown) { const l = merged.at(-1); if (l && l.kind === s.kind && l.label === s.label && l.down === s.down) l.len += s.len; else merged.push({ ...s }); }
  return { steps: merged, secs: best, len: edges.reduce((s, e) => s + e.len, 0), coords, edges };
}

export function summary(r, max = 4) {
  if (!r) return '';
  if (!r.steps.length) return 'vlakbij';
  const parts = r.steps.filter(s => s.kind !== 'link').map(s => s.kind === 'lift' ? `🚡 ${s.short}${s.down ? ' ↓' : ''}` : s.short);
  return (parts.length > max ? [...parts.slice(0, max), '…'] : parts).join(' → ');
}

export const minutes = r => Math.max(1, Math.round(r.secs / 60 / 5) * 5 || Math.round(r.secs / 60));

// Pure logica: afstanden, snelheidsfilter, versleuteling. Draait in de browser én in Node (tests).

const RAD = Math.PI / 180;

export function haversine(a, b) {
  const R = 6371000;
  const dLa = (b[0] - a[0]) * RAD, dLo = (b[1] - a[1]) * RAD;
  const s = Math.sin(dLa / 2) ** 2 + Math.cos(a[0] * RAD) * Math.cos(b[0] * RAD) * Math.sin(dLo / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

export function bearing(a, b) {
  const y = Math.sin((b[1] - a[1]) * RAD) * Math.cos(b[0] * RAD);
  const x = Math.cos(a[0] * RAD) * Math.sin(b[0] * RAD) - Math.sin(a[0] * RAD) * Math.cos(b[0] * RAD) * Math.cos((b[1] - a[1]) * RAD);
  return (Math.atan2(y, x) / RAD + 360) % 360;
}

export function compass(deg) {
  return ['N', 'NO', 'O', 'ZO', 'Z', 'ZW', 'W', 'NW'][Math.round(deg / 45) % 8];
}

export function fmtDist(m) {
  if (m == null || !isFinite(m)) return '–';
  return m < 950 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1).replace('.', ',')} km`;
}

export function fmtAgo(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 45) return 'zojuist';
  if (s < 3600) return `${Math.round(s / 60)} min geleden`;
  if (s < 86400) return `${Math.round(s / 3600)} uur geleden`;
  return 'lang geleden';
}

// ---- Snelheidsfilter -------------------------------------------------------
// GPS in de bergen geeft uitschieters (sprongen, reflecties). Zonder filter wint
// een meetfout het klassement. Regels:
//  - metingen met slechte nauwkeurigheid tellen niet mee
//  - sprongen in positie ("teleport") en onmogelijke versnellingen worden geweigerd
//  - de topsnelheid is de mediaan van 3 opeenvolgende goede metingen, dus één
//    losse piek kan nooit een record zijn
export const LIMITS = { maxAcc: 30, maxSpeed: 42, maxAccel: 7, teleport: 60, minMove: 0.8 };

export class SpeedTracker {
  constructor(state) { this.reset(); if (state) Object.assign(this, state); }
  reset() { this.last = null; this.speed = 0; this.max = 0; this.dist = 0; this.vert = 0; this.recent = []; this.altRef = null; this.rejects = 0; }
  snapshot() { return { max: this.max, dist: this.dist, vert: this.vert }; }

  add(fix) {
    if (!(fix.acc <= LIMITS.maxAcc)) return this._reject('nauwkeurigheid', fix);
    const last = this.last;
    if (!last) { this.last = { ...fix, v: 0 }; this.altRef = fix.alt ?? null; return { ok: true, speed: 0 }; }
    const dt = (fix.t - last.t) / 1000;
    if (dt <= 0) return { ok: false, why: 'tijd' };
    const d = haversine([last.lat, last.lon], [fix.lat, fix.lon]);
    const vCalc = d / dt;
    if (vCalc > LIMITS.teleport) return this._reject('sprong', fix);
    let v = (fix.speed != null && fix.speed >= 0) ? fix.speed : vCalc;
    if (fix.speed == null && d < Math.max(fix.acc, 5)) v = 0; // ruis bij stilstaan
    if (v > LIMITS.maxSpeed) return this._reject('te snel', fix);
    if (dt <= 15 && Math.abs(v - last.v) / dt > LIMITS.maxAccel) return this._reject('versnelling', fix);

    this.rejects = 0;
    if (v > LIMITS.minMove) this.dist += d;
    if (fix.alt != null) {
      if (this.altRef == null || fix.alt > this.altRef) this.altRef = fix.alt;
      else if (fix.alt < this.altRef - 5) { this.vert += this.altRef - fix.alt; this.altRef = fix.alt; }
    }
    this.recent.push(v); if (this.recent.length > 3) this.recent.shift();
    if (this.recent.length === 3) {
      const med = [...this.recent].sort((x, y) => x - y)[1];
      if (med > this.max) this.max = med;
    }
    this.speed = v;
    this.last = { ...fix, v };
    return { ok: true, speed: v };
  }

  _reject(why, fix) {
    // Na drie weigeringen op rij opnieuw beginnen vanaf deze meting, anders blijft
    // het filter hangen op een oud referentiepunt (bv. na een tunnel of lift).
    if (++this.rejects >= 3 && fix.acc <= LIMITS.maxAcc) { this.last = { ...fix, v: 0 }; this.recent = []; this.rejects = 0; this.speed = 0; }
    return { ok: false, why };
  }
}

// ---- Versleuteling ---------------------------------------------------------
// De groepscode is het geheim. Daaruit komen (1) een kanaalnaam en (2) een
// AES-sleutel. De berichtendienst ziet alleen de kanaalnaam en versleutelde data.
const enc = new TextEncoder(), dec = new TextDecoder();
const b64 = u8 => btoa(String.fromCharCode(...u8));
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));

export function normCode(code) { return String(code || '').trim().toLowerCase().replace(/[^a-z0-9-]/g, ''); }

export async function deriveGroup(code) {
  const c = normCode(code);
  const base = await crypto.subtle.importKey('raw', enc.encode(c), 'PBKDF2', false, ['deriveBits']);
  const bits = new Uint8Array(await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode('pistemaatjes-v1'), iterations: 150000 }, base, 384));
  const key = await crypto.subtle.importKey('raw', bits.slice(0, 32), 'AES-GCM', false, ['encrypt', 'decrypt']);
  const topic = [...bits.slice(32, 48)].map(b => b.toString(16).padStart(2, '0')).join('');
  return { key, topic };
}

export async function seal(key, obj) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(JSON.stringify(obj))));
  const out = new Uint8Array(12 + ct.length); out.set(iv); out.set(ct, 12);
  return b64(out);
}

export async function open(key, text) {
  try {
    const raw = unb64(text);
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: raw.slice(0, 12) }, key, raw.slice(12));
    return JSON.parse(dec.decode(pt));
  } catch { return null; }
}

// Voor foto's: bytes in, bytes uit, zonder omweg via tekst (dat scheelt een derde aan data).
export async function sealBytes(key, u8) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, u8));
  const out = new Uint8Array(12 + ct.length); out.set(iv); out.set(ct, 12);
  return out;
}

export async function openBytes(key, u8) {
  try { const raw = new Uint8Array(u8); return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: raw.slice(0, 12) }, key, raw.slice(12))); } catch { return null; }
}

// ---- Ontmoetingsplek -------------------------------------------------------
export function nearest(pois, pos, n = 4) {
  return pois.map(p => ({ ...p, d: haversine(pos, [p.lat, p.lon]) })).sort((a, b) => a.d - b.d).slice(0, n);
}

// Hut waar de verste persoon het minst ver vandaan is (hemelsbreed).
export function mostCentral(pois, positions) {
  if (positions.length < 2) return null;
  let best = null;
  for (const p of pois) {
    const worst = Math.max(...positions.map(q => haversine(q, [p.lat, p.lon])));
    if (!best || worst < best.worst) best = { ...p, worst };
  }
  return best;
}

export function randomId(n = 8) {
  const a = crypto.getRandomValues(new Uint8Array(n));
  return [...a].map(b => 'abcdefghjkmnpqrstuvwxyz23456789'[b % 31]).join('');
}

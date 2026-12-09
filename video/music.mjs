// Maakt zelf een vrolijk après-ski deuntje (eigen melodie, geen bestaand nummer) als WAV.
// Gebruik: node video/music.mjs <uit.wav> [seconden]
import fs from 'node:fs';
const [out, secArg] = process.argv.slice(2);
const SR = 44100, BPM = 128, BEAT = 60 / BPM, E = BEAT / 2, BAR = 4 * BEAT, SEC = +secArg || 108;
const N = Math.ceil(SEC * SR), L = new Float32Array(N), R = new Float32Array(N);
const hz = m => 440 * 2 ** ((m - 69) / 12);
let seed = 7; const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32) * 2 - 1;

// één toon: som van boventonen met aanzet en uitklinken
function tone(t0, dur, midi, { harm, gain = .2, att = .008, rel = .06, pan = 0, vib = 0, detune = 0 }) {
  const f = hz(midi) * 2 ** (detune / 1200), a = Math.floor(t0 * SR), n = Math.floor((dur + rel) * SR);
  const gl = gain * (1 - Math.max(0, pan)), gr = gain * (1 + Math.min(0, pan));
  for (let i = 0; i < n && a + i < N; i++) {
    const t = i / SR, env = Math.min(1, t / att) * (t < dur ? 1 - .25 * t / dur : .75 * Math.max(0, 1 - (t - dur) / rel));
    const ph = 2 * Math.PI * f * t + (vib ? vib * Math.sin(2 * Math.PI * 5.5 * t) : 0);
    let s = 0; for (let h = 0; h < harm.length; h++) if (harm[h]) s += harm[h] * Math.sin(ph * (h + 1));
    L[a + i] += s * env * gl; R[a + i] += s * env * gr;
  }
}
function kick(t0, g = .6) { const a = Math.floor(t0 * SR); let ph = 0; for (let i = 0; i < SR * .28 && a + i < N; i++) { const t = i / SR; ph += 2 * Math.PI * (46 + 110 * Math.exp(-t * 32)) / SR; const s = Math.sin(ph) * Math.exp(-t * 11) * g; L[a + i] += s; R[a + i] += s; } }
function noise(t0, dur, g, hp, pan = 0) { const a = Math.floor(t0 * SR); let prev = 0, lp = 0; for (let i = 0; i < SR * dur * 4 && a + i < N; i++) { const t = i / SR, x = rnd(); lp += hp * (x - lp); const s = (hp >= 1 ? x - prev : x - lp) * Math.exp(-t / dur) * g; prev = x; L[a + i] += s * (1 - Math.max(0, pan)); R[a + i] += s * (1 + Math.min(0, pan)); } }

const ACC = [1, .55, .38, .22, .16, .1, .07, .05], BASS = [1, .5, .22, .1], LEAD = [1, .35, .45, .12, .2, .06, .1];
const CH = { C: [48, 60, 64, 67], F: [41, 60, 65, 69], G: [43, 59, 62, 67] };
const A = { ch: ['C', 'C', 'F', 'F', 'G', 'G', 'C', 'C'], mel: [
  [[64, 1], [67, 1], [72, 2], [76, 2], [74, 1], [72, 1]], [[67, 2], [72, 2], [76, 4]],
  [[65, 1], [69, 1], [72, 2], [77, 2], [76, 1], [74, 1]], [[72, 2], [69, 2], [65, 4]],
  [[67, 1], [71, 1], [74, 2], [79, 2], [77, 1], [74, 1]], [[71, 2], [74, 2], [79, 4]],
  [[76, 2], [74, 2], [72, 2], [71, 2]], [[72, 6], [0, 2]]] };
const B = { ch: ['F', 'F', 'C', 'C', 'G', 'G', 'C', 'C'], mel: [
  [[77, 2], [77, 1], [76, 1], [74, 2], [72, 2]], [[69, 2], [72, 2], [77, 4]],
  [[76, 2], [76, 1], [74, 1], [72, 2], [67, 2]], [[64, 2], [67, 2], [72, 4]],
  [[74, 2], [74, 1], [76, 1], [77, 2], [79, 2]], [[83, 2], [79, 2], [74, 4]],
  [[72, 1], [76, 1], [79, 2], [76, 1], [72, 1], [67, 2]], [[72, 6], [0, 2]]] };

function bar(t, chord, mel, { drums = true, lead = true, high = false, fill = false }) {
  const c = CH[chord];
  for (let b = 0; b < 4; b++) {
    const tb = t + b * BEAT;
    if (drums) { kick(tb); if (b % 2) noise(tb, .05, .32, .35); noise(tb + E, .018, .16, 1, .3); }
    tone(tb, E * .8, b % 2 ? c[0] + 7 - 12 * (c[0] + 7 > 50) : c[0], { harm: BASS, gain: .3, rel: .04 });          // bas: grondtoon en kwint
    for (const m of c.slice(1)) for (const d of [-7, 7]) tone(tb + E, E * .55, m, { harm: ACC, gain: .045, detune: d, pan: d / 14, rel: .05 }); // accordeon op de naslag
  }
  if (fill) for (let i = 0; i < 4; i++) noise(t + 3 * BEAT + i * E / 2, .04, .22 + i * .05, .35);
  if (!lead || !mel) return;
  let p = t;
  for (const [m, len] of mel) {
    if (m) { for (const d of [-6, 6]) tone(p, len * E * .9, m, { harm: LEAD, gain: .12, detune: d, pan: -d / 12, vib: .05, att: .012, rel: .08 }); if (high) tone(p, len * E * .9, m + 12, { harm: [1, .3, .1], gain: .035, vib: .05, rel: .08 }); }
    p += len * E;
  }
}

let t = 0, k = 0;
for (let i = 0; i < 4; i++, t += BAR) bar(t, i < 2 ? 'C' : 'G', null, { drums: i > 0, lead: false, fill: i === 3 });  // intro
while (t < SEC) {
  const part = k % 2 ? B : A, round = Math.floor(k / 2);
  for (let i = 0; i < 8 && t < SEC; i++, t += BAR) bar(t, part.ch[i], part.mel[i], { high: round % 2 === 1, fill: i === 7 });
  k++;
}

// zachte begrenzer, in- en uitfaden, op niveau brengen
let peak = 0; for (let i = 0; i < N; i++) { L[i] = Math.tanh(L[i] * 1.1); R[i] = Math.tanh(R[i] * 1.1); peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i])); }
const buf = Buffer.alloc(44 + N * 4), fade = 3.5 * SR;
buf.write('RIFF', 0); buf.writeUInt32LE(36 + N * 4, 4); buf.write('WAVEfmt ', 8); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(2, 22);
buf.writeUInt32LE(SR, 24); buf.writeUInt32LE(SR * 4, 28); buf.writeUInt16LE(4, 32); buf.writeUInt16LE(16, 34); buf.write('data', 36); buf.writeUInt32LE(N * 4, 40);
for (let i = 0; i < N; i++) { const g = .85 / peak * Math.min(1, i / (.3 * SR), (N - i) / fade); buf.writeInt16LE(Math.round(L[i] * g * 32767), 44 + i * 4); buf.writeInt16LE(Math.round(R[i] * g * 32767), 46 + i * 4); }
fs.writeFileSync(out, buf); console.log('muziek', out, SEC + ' s', 'piek', peak.toFixed(2));

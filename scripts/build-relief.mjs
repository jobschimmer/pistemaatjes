// Maakt de reliëf-achtergrond van de pistekaart: schaduw, hoogtetint en hoogtelijnen in één grijs plaatje.
// Bron: open hoogtedata (Terrain Tiles op AWS, o.a. SRTM). Gebruik: node scripts/build-relief.mjs [zoom]
import zlib from 'node:zlib';
import fs from 'node:fs';

const Z = +(process.argv[2] || 12), AREA = [[46.93, 9.89], [47.105, 10.09]];
const n = 2 ** Z, tx = lon => (lon + 180) / 360 * n, ty = lat => (1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * n;
const lonOf = x => x / n * 360 - 180, latOf = y => Math.atan(Math.sinh(Math.PI * (1 - 2 * y / n))) * 180 / Math.PI;
const x0 = Math.floor(tx(AREA[0][1])), x1 = Math.floor(tx(AREA[1][1])), y0 = Math.floor(ty(AREA[1][0])), y1 = Math.floor(ty(AREA[0][0]));

function decodePng(buf) { // 8-bit RGB of RGBA, zonder interlace
  let p = 8, w, h, ch; const idat = [];
  while (p < buf.length) {
    const len = buf.readUInt32BE(p), type = buf.toString('latin1', p + 4, p + 8), d = buf.subarray(p + 8, p + 8 + len);
    if (type === 'IHDR') { w = d.readUInt32BE(0); h = d.readUInt32BE(4); ch = d[9] === 6 ? 4 : d[9] === 2 ? 3 : 0; if (d[8] !== 8 || !ch || d[12]) throw new Error('onbekend png-formaat'); }
    if (type === 'IDAT') idat.push(d);
    p += 12 + len;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat)), row = w * ch, out = Buffer.alloc(h * row);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (row + 1)], s = y * (row + 1) + 1, o = y * row;
    for (let i = 0; i < row; i++) {
      const a = i >= ch ? out[o + i - ch] : 0, b = y ? out[o - row + i] : 0, c = y && i >= ch ? out[o - row + i - ch] : 0;
      let v = raw[s + i];
      if (f === 1) v += a; else if (f === 2) v += b; else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) { const pa = Math.abs(b - c), pb = Math.abs(a - c), pc = Math.abs(a + b - 2 * c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      out[o + i] = v;
    }
  }
  return { w, h, ch, data: out };
}
function encodeGrey(w, h, px) {
  const raw = Buffer.alloc(h * (w + 1)); for (let y = 0; y < h; y++) { raw[y * (w + 1)] = 0; px.copy(raw, y * (w + 1) + 1, y * w, (y + 1) * w); }
  const crcT = new Int32Array(256).map((_, i) => { let c = i; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
  const crc = b => { let c = -1; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };
  const chunk = (t, d) => { const o = Buffer.alloc(12 + d.length); o.writeUInt32BE(d.length, 0); o.write(t, 4, 'latin1'); d.copy(o, 8); o.writeUInt32BE(crc(o.subarray(4, 8 + d.length)), 8 + d.length); return o; };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 3; // kleurenpalet: de sneeuwtint zit in het bestand zelf, niet in een filter van de browser
  const plte = Buffer.alloc(768); for (let v = 0; v < 256; v++) { const t = (v - 140) / 115, c = (a, b) => Math.max(0, Math.min(255, Math.round(a + (b - a) * t))); plte[v * 3] = c(138, 248); plte[v * 3 + 1] = c(154, 252); plte[v * 3 + 2] = c(176, 255); }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('PLTE', plte), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

const W = (x1 - x0 + 1) * 256, H = (y1 - y0 + 1) * 256, ele = new Float32Array(W * H);
for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
  const r = await fetch(`https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${Z}/${x}/${y}.png`, { headers: { 'User-Agent': 'pistekaart-build' } });
  if (!r.ok) throw new Error(`tegel ${x}/${y}: ${r.status}`);
  const t = decodePng(Buffer.from(await r.arrayBuffer()));
  for (let j = 0; j < 256; j++) for (let i = 0; i < 256; i++) { const o = (j * 256 + i) * t.ch; ele[((y - y0) * 256 + j) * W + (x - x0) * 256 + i] = t.data[o] * 256 + t.data[o + 1] + t.data[o + 2] / 256 - 32768; }
}
// uitsnede in pixels
const cx0 = Math.floor((tx(AREA[0][1]) - x0) * 256), cx1 = Math.ceil((tx(AREA[1][1]) - x0) * 256), cy0 = Math.floor((ty(AREA[1][0]) - y0) * 256), cy1 = Math.ceil((ty(AREA[0][0]) - y0) * 256);
const w = cx1 - cx0, h = cy1 - cy0, px = Buffer.alloc(w * h);
const mpp = 40075016.7 * Math.cos(47 * Math.PI / 180) / n / 256;
const E = (i, j) => ele[Math.min(H - 1, Math.max(0, j)) * W + Math.min(W - 1, Math.max(0, i))];
const az = 315 * Math.PI / 180, alt = 45 * Math.PI / 180, lx = Math.sin(az) * Math.cos(alt), ly = Math.cos(az) * Math.cos(alt), lz = Math.sin(alt);
let lo = 1e9, hi = -1e9;
for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
  const x = cx0 + i, y = cy0 + j, e = E(x, y); lo = Math.min(lo, e); hi = Math.max(hi, e);
  const dx = (E(x + 1, y) - E(x - 1, y)) / (2 * mpp) * 1.4, dy = (E(x, y - 1) - E(x, y + 1)) / (2 * mpp) * 1.4; // dy: noord positief
  const len = Math.hypot(dx, dy, 1), shade = Math.max(0, (-dx * lx - dy * ly + lz) / len);   // 0..1, vlak ≈ 0,71
  let v = 0.84 + (shade - 0.707) * 0.5;                                  // schaduw
  v += Math.min(1, Math.max(0, (e - 900) / 1500)) * 0.07 - 0.05;          // dal iets donkerder, hoog lichter
  // hoogtelijnen om de 100 m (dikker om de 500 m)
  const band = (s) => { const a = Math.floor(e / s); return a !== Math.floor(E(x + 1, y) / s) || a !== Math.floor(E(x, y + 1) / s); };
  if (band(500)) v -= 0.10; else if (band(100)) v -= 0.045;
  px[j * w + i] = Math.round(Math.min(1, Math.max(0.55, v)) * 255);
}
const out = encodeGrey(w, h, px);
fs.writeFileSync(new URL('../app/data/relief.png', import.meta.url), out);
const bounds = [[latOf(y0 + cy1 / 256), lonOf(x0 + cx0 / 256)], [latOf(y0 + cy0 / 256), lonOf(x0 + cx1 / 256)]].map(p => p.map(v => +v.toFixed(6)));
console.log(JSON.stringify({ w, h, kb: Math.round(out.length / 1024), hoogte: [Math.round(lo), Math.round(hi)], bounds }));

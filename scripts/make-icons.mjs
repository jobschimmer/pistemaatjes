// Tekent het app-icoon als PNG (zonder extra software): berg, zon en een rode piste.
import zlib from 'node:zlib'; import fs from 'node:fs';
const crcT = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = b => { let c = ~0; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return ~c >>> 0; };
const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
const inTri = (p, a, b, c) => { const s = (u, v, w) => (u[0] - w[0]) * (v[1] - w[1]) - (v[0] - w[0]) * (u[1] - w[1]); const d1 = s(p, a, b), d2 = s(p, b, c), d3 = s(p, c, a); return !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0)); };
function color(x, y) { // coördinaten 0..512
  const p = [x, y];
  const t = (y - 250) / 170; if (t >= 0 && t <= 1) { const cx = 250 - 100 * t * t; if (Math.abs(x - cx) < 9 && y > 250 && y < 420) return [216, 30, 44]; }
  if (inTri(p, [210, 150], [165, 222], [255, 222])) return [207, 225, 245];
  if (inTri(p, [40, 420], [210, 150], [380, 420]) || inTri(p, [230, 420], [350, 220], [472, 420])) return [255, 255, 255];
  if ((x - 380) ** 2 + (y - 130) ** 2 < 46 ** 2) return [242, 183, 5];
  return [11, 42, 74];
}
for (const size of [180, 512]) {
  const ss = 3, raw = Buffer.alloc(size * (size * 3 + 1));
  for (let y = 0; y < size; y++) { raw[y * (size * 3 + 1)] = 0; for (let x = 0; x < size; x++) { let r = 0, g = 0, b = 0; for (let i = 0; i < ss; i++) for (let j = 0; j < ss; j++) { const c = color((x + (i + .5) / ss) * 512 / size, (y + (j + .5) / ss) * 512 / size); r += c[0]; g += c[1]; b += c[2]; } const o = y * (size * 3 + 1) + 1 + x * 3; raw[o] = r / 9; raw[o + 1] = g / 9; raw[o + 2] = b / 9; } }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 2;
  fs.writeFileSync(`app/icon-${size}.png`, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
}

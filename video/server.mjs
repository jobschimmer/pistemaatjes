// Kleine server voor de opname: de app op /, de filmpagina op /__film/
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url)), app = path.join(here, '..', 'app');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
export function serve(port = 4173) {
  const srv = http.createServer((req, res) => {
    let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    const root = p.startsWith('/__film/') ? here : app;
    if (p.startsWith('/__film/')) p = p.slice(7);
    if (p.endsWith('/')) p += 'index.html';
    const f = path.join(root, p);
    if (!f.startsWith(root)) { res.writeHead(403); return res.end(); }
    fs.readFile(f, (e, buf) => {
      if (e) { res.writeHead(404); return res.end('nf'); }
      // alleen voor de film: in de testmodus skiet niet iedereen even hard
      if (p === '/app.js') buf = Buffer.from(buf.toString().replace('const v = 14 + 8 * Math.sin(t / 7)', 'const v = 12 + (2.5 + (h % 6) * 0.7) * (1 + Math.sin(t / 7))'));
      // alleen voor de film: iedereen skiet rond Gaschurn, en elke opname gelijk
      if (p === '/app.js') buf = Buffer.from(buf.toString().replace('const cand = D.pistes.filter(p => !p.a && p.c.length > 10)', 'const cand = D.pistes.filter(p => !p.a && p.c.length > 10 && p.c[0][0] > 46.975 && p.c[0][0] < 47.035 && p.c[0][1] > 9.94 && p.c[0][1] < 10.04)').replace('const h = [...S.me.id].reduce(', "const h = [...(qs.get('u') + (qs.get('seed') || ''))].reduce("));
      res.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
      res.end(buf);
    });
  });
  return new Promise(r => srv.listen(port, '127.0.0.1', () => r(srv)));
}

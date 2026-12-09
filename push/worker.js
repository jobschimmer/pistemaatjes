// Pistemaatjes meldingen: kleine server (Cloudflare Worker) die telefoons wakker maakt bij een alarm.
// Het bewaart per groep alleen: de push-adressen van de telefoons en de tekst van het laatste alarm (2 uur).
// Geen locaties. De sleutel waarmee het zich bij Apple/Google meldt maakt het zelf aan en verlaat de server niet.
const ORIGINS = ['https://ski.metmooienel.nl', 'http://localhost:4173'];
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /\.push\.apple\.com$/, /^updates\.push\.services\.mozilla\.com$/, /\.notify\.windows\.com$/];
const CONTACT = 'https://ski.metmooienel.nl';
const SUB_TTL = 21 * 86400, ALARM_TTL = 2 * 3600;

const b64u = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const okTopic = t => typeof t === 'string' && /^[0-9a-f]{32}$/.test(t);
const okId = s => typeof s === 'string' && /^[A-Za-z0-9_-]{4,24}$/.test(s);
const text = (s, n) => (typeof s === 'string' ? s : '').replace(/[\u0000-\u001f]/g, ' ').slice(0, n);

async function vapid(env) {
  let jwk = await env.PUSH.get('vapid', 'json');
  if (!jwk) {
    const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign']);
    jwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
    await env.PUSH.put('vapid', JSON.stringify(jwk));
  }
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const raw = Uint8Array.from(atob((s => s.replace(/-/g, '+').replace(/_/g, '/'))(jwk.x)), c => c.charCodeAt(0));
  const rawY = Uint8Array.from(atob((s => s.replace(/-/g, '+').replace(/_/g, '/'))(jwk.y)), c => c.charCodeAt(0));
  const pub = new Uint8Array(65); pub[0] = 4; pub.set(raw, 1); pub.set(rawY, 33);
  return { key, pub: b64u(pub) };
}

async function sendPush(v, endpoint) {
  const enc = new TextEncoder(), aud = new URL(endpoint).origin;
  const head = b64u(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const body = b64u(enc.encode(JSON.stringify({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: CONTACT })));
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, v.key, enc.encode(head + '.' + body));
  // Zonder inhoud: de telefoon haalt de tekst zelf op. Zo is er geen versleuteling per toestel nodig.
  return fetch(endpoint, { method: 'POST', headers: { Authorization: `vapid t=${head}.${body}.${b64u(sig)}, k=${v.pub}`, TTL: '3600', Urgency: 'high', 'Content-Length': '0' } });
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url), origin = req.headers.get('Origin');
    const cors = { 'Access-Control-Allow-Origin': ORIGINS.includes(origin) ? origin : ORIGINS[0], 'Access-Control-Allow-Methods': 'GET,POST,OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type', Vary: 'Origin' };
    const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    try {
      if (req.method === 'GET' && url.pathname === '/key') return json({ key: (await vapid(env)).pub });
      const last = url.pathname.match(/^\/last\/([0-9a-f]{32})$/);
      // Testmelding voor één toestel: die krijgt een eigen tekst in plaats van het laatste alarm.
      const who = url.searchParams.get('id');
      if (req.method === 'GET' && last && okId(who) && await env.PUSH.get(`x:${last[1]}:${who}`)) { await env.PUSH.delete(`x:${last[1]}:${who}`); return json({ id: 'test', title: '🔔 Testmelding', body: 'Meldingen werken op deze telefoon.', t: Date.now() }); }
      if (req.method === 'GET' && last) return json((await env.PUSH.get('a:' + last[1], 'json')) || {});
      if (req.method !== 'POST') return json({ error: 'onbekend' }, 404);
      if (origin && !ORIGINS.includes(origin)) return json({ error: 'niet toegestaan' }, 403);
      if (+req.headers.get('Content-Length') > 4000) return json({ error: 'te groot' }, 413);
      const b = await req.json();
      if (!okTopic(b.topic) || !okId(b.id)) return json({ error: 'ongeldig' }, 400);

      if (url.pathname === '/sub') {
        let u; try { u = new URL(b.endpoint); } catch { return json({ error: 'ongeldig adres' }, 400); }
        if (u.protocol !== 'https:' || !PUSH_HOSTS.some(r => r.test(u.hostname)) || b.endpoint.length > 1000) return json({ error: 'ongeldig adres' }, 400);
        await env.PUSH.put(`s:${b.topic}:${b.id}`, b.endpoint, { expirationTtl: SUB_TTL });
        return json({ ok: true });
      }
      if (url.pathname === '/test') {
        const ep = await env.PUSH.get(`s:${b.topic}:${b.id}`); if (!ep) return json({ ok: false, error: 'niet aangemeld' });
        await env.PUSH.put(`x:${b.topic}:${b.id}`, '1', { expirationTtl: 120 });
        const r = await sendPush(await vapid(env), ep);
        return json({ ok: r.ok, status: r.status, detail: r.ok ? '' : text(await r.text(), 140) });
      }
      if (url.pathname === '/unsub') { await env.PUSH.delete(`s:${b.topic}:${b.id}`); return json({ ok: true }); }
      if (url.pathname === '/alarm') {
        const prev = await env.PUSH.get('a:' + b.topic, 'json');
        if (prev && Date.now() - prev.t < 5000) return json({ error: 'te snel' }, 429);
        await env.PUSH.put('a:' + b.topic, JSON.stringify({ id: text(b.alarm, 24), title: text(b.title, 90), body: text(b.body, 160), t: Date.now() }), { expirationTtl: ALARM_TTL });
        const v = await vapid(env), list = await env.PUSH.list({ prefix: `s:${b.topic}:`, limit: 60 });
        const res = await Promise.all(list.keys.filter(k => k.name !== `s:${b.topic}:${b.id}`).map(async k => {
          const ep = await env.PUSH.get(k.name); if (!ep) return 0;
          try { const r = await sendPush(v, ep); if (r.status === 404 || r.status === 410) await env.PUSH.delete(k.name); return r.ok ? 1 : 0; } catch { return 0; }
        }));
        return json({ ok: true, sent: res.reduce((a, x) => a + x, 0) });
      }
      return json({ error: 'onbekend' }, 404);
    } catch (e) { return json({ error: 'fout' }, 500); }
  },
};

import { buildGraph, route, summary, minutes } from './route.js';
import { haversine, bearing, compass, fmtDist, fmtAgo, SpeedTracker, deriveGroup, seal, open, sealBytes, openBytes, nearest, mostCentral, randomId, normCode } from './lib.js';

// ---------- hulpjes ----------
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const qs = new URLSearchParams(location.search);
const NS = 'pm.' + (qs.get('u') || '') + '.'; // ?u=… geeft een tweede identiteit in dezelfde browser (testen)
const store = {
  get(k, d) { try { const v = localStorage.getItem(NS + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(NS + k, JSON.stringify(v)); } catch { } },
  del(k) { try { localStorage.removeItem(NS + k); } catch { } },
};
const today = () => new Date().toLocaleDateString('sv-SE');
const hhmm = t => new Date(t).toLocaleTimeString('nl-NL', { hour: '2-digit', minute: '2-digit' });
const kmh = v => Math.round((v || 0) * 3.6);
const r5 = x => Math.round(x * 1e5) / 1e5;
let toastT; function toast(msg) { const el = $('#toast'); el.textContent = msg; el.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => el.hidden = true, 3200); }

const KINDS = {
  koffie: { em: '☕', t: 'Koffie-alarm', call: 'Koffie!' },
  bier: { em: '🍺', t: 'Weißbier-alarm', call: 'Weißbier!' },
  lunch: { em: '🍽️', t: 'Lunch', call: 'Lunch!' },
  hulp: { em: '🆘', t: 'Hulp nodig', call: 'Hulp nodig!' },
};
// Vaste keuze per alarm, zodat iedereen dezelfde tekst ziet.
const pick = (arr, seed) => arr[[...String(seed)].reduce((a, c) => a + c.charCodeAt(0), 0) % arr.length];
const CALLS = {
  koffie: n => [`${n} roept: Koffie!`, `${n} kan niet meer zonder koffie`, `Koffie! ${n} houdt alvast een tafel vrij`, `${n} ruikt Apfelstrudel`],
  bier: n => [`${n} roept: Weißbier!`, `${n} heeft dorst. Ernstige dorst.`, `Prost! ${n} staat al aan de bar`, `${n} vindt dat het vijf uur is`],
  lunch: n => [`${n} roept: Lunch!`, `${n} ruikt Kaiserschmarrn`, `${n} skiet niet verder op een lege maag`],
};
const SENT = { koffie: 'Koffie-alarm verstuurd. Tafel vrijhouden!', bier: 'Weißbier-alarm verstuurd. Prost!', lunch: 'Lunch-alarm verstuurd. Guten Appetit!', hulp: 'Hulpoproep verstuurd naar de groep' };
const speedLabel = v => v < 3 ? '' : v < 12 ? 'Liftsnelheid 🚡' : v < 30 ? 'Zondagsrijder 🐌' : v < 50 ? 'Lekker bezig ⛷️' : v < 70 ? 'Nu gaat het hard 💨' : v < 90 ? 'Pistenraket 🚀' : 'Weet je moeder dit? 😳';
const POI_KIND = { hut: 'berghut', restaurant: 'restaurant', bar: 'bar', pub: 'bar', cafe: 'café', biergarten: 'biergarten', fast_food: 'snack' };
const COLORS = ['#e6194b', '#f58231', '#d4a400', '#3cb44b', '#00a3a3', '#0a5fd6', '#7a3cc2', '#e0409a', '#5a4633', '#111827'];
const DIFF = { novice: ['#1e6fd9', 'blauw'], easy: ['#1e6fd9', 'blauw'], intermediate: ['#d81e2c', 'rood'], advanced: ['#111', 'zwart'], expert: ['#111', 'zwart'], freeride: ['#e07b00', 'skiroute'], unknown: ['#6b7c8d', 'piste'] };
// De afspeellijst van de groep: Voll Gass(churn)!!
const PLAYLIST = '7CafgsKhULOjrNyB91zbFp';
// Adres van de meldingenserver (zie push/worker.js). Leeg = meldingen alleen als de app open staat.
const PUSH_URL = 'https://pistemaatjes-push.pistemaatjes-d09.workers.dev';
const BROKERS = ['wss://broker.hivemq.com:8884/mqtt', 'wss://broker.emqx.io:8084/mqtt', 'wss://test.mosquitto.org:8081'];
// Eén vaste groep voor iedereen die de app opent: geen code nodig. Een link met #g=… geeft nog wel een aparte, besloten groep.
const DEFAULT_GROUP = 'pistemaatjes-montafon-2026';
const VILLAGES = [['Gaschurn', 46.985, 10.027], ['St. Gallenkirch', 47.021, 9.974], ['Schruns', 47.079, 9.919]];
const AREA = [[46.94, 9.905], [47.095, 10.075]];
const HOME = [46.985, 9.992];

// ---------- toestand ----------
const S = {
  me: store.get('me', null), code: null, group: null, members: new Map(), alarm: null,
  pos: null, share: store.get('share', true),
  sim: qs.has('sim'), rsvp: store.get('rsvp', null), bat: null, geoErr: null,
};
let D = { pistes: [], lifts: [], pois: [] }, slopePois = [];
const saved = store.get('stats', null);
const tr = new SpeedTracker(saved && saved.day === today() ? saved.s : null);
const seen = new Set(store.get('seen', []));

// ---------- geluid ----------
let ac, ringT;
function audio() { try { ac ??= new (window.AudioContext || window.webkitAudioContext)(); if (ac.state === 'suspended') ac.resume(); } catch { } return ac; }
function tone(f, at, dur, type = 'sine', vol = .3, f2) {
  const o = ac.createOscillator(), g = ac.createGain(), t0 = ac.currentTime + at;
  o.type = type; o.frequency.setValueAtTime(f, t0); if (f2) o.frequency.linearRampToValueAtTime(f2, t0 + dur);
  g.gain.setValueAtTime(0.0001, t0); g.gain.linearRampToValueAtTime(vol, t0 + .02); g.gain.exponentialRampToValueAtTime(.001, t0 + dur);
  o.connect(g).connect(ac.destination); o.start(t0); o.stop(t0 + dur + .05);
}
const TUNES = {
  koffie() { [[988, 0], [784, .38], [988, 1.0], [784, 1.38]].forEach(([f, t]) => { tone(f, t, .9, 'sine', .35); tone(f * 2, t, .5, 'sine', .1); }); },
  bier() { [0, .9].forEach((b, i) => { tone(i ? 87 : 116, b, .28, 'square', .22); [.3, .6].forEach(c => { tone(349, b + c, .16, 'triangle', .22); tone(440, b + c, .16, 'triangle', .22); tone(523, b + c, .16, 'triangle', .18); }); }); tone(698, 1.8, .35, 'triangle', .25); },
  lunch() { [0, .28, .56].forEach(t => tone(1319, t, .6, 'triangle', .3)); },
  hulp() { [0, .8, 1.6].forEach(t => tone(620, t, .75, 'sawtooth', .3, 1250)); },
};
function playTune(kind, loops = 1) {
  if (!audio()) return; stopTune(); let n = 0;
  const go = () => { try { TUNES[kind]?.(); } catch { } if (++n >= loops) stopTune(); };
  go(); if (loops > 1) ringT = setInterval(go, 2600);
}
function stopTune() { clearInterval(ringT); ringT = null; }
addEventListener('pointerdown', () => audio(), { passive: true });

// ---------- controle van binnenkomende berichten ----------
// Alles wat van buiten komt wordt eerst opgeschoond: alleen verwachte velden, met het juiste type en begrensde lengte.
const str = (v, n) => typeof v === 'string' ? v.slice(0, n) : '';
const num = v => typeof v === 'number' && isFinite(v) ? v : null;
const okId = v => typeof v === 'string' && /^[a-z0-9]{6,16}$/.test(v);
const okTime = t => num(t) != null && t <= Date.now() + 120000;
const okColor = c => /^#[0-9a-fA-F]{6}$/.test(c) ? c : '#555555';
function cleanMember(o) {
  if (!o || !okId(o.id) || !okTime(o.t)) return null;
  const lat = num(o.lat), lon = num(o.lon), pos = lat != null && lon != null && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;
  return { id: o.id, name: str(o.name, 16).trim() || '?', color: okColor(o.color), t: o.t, day: str(o.day, 10), max: Math.min(Math.max(num(o.max) ?? 0, 0), 42), dist: Math.max(num(o.dist) ?? 0, 0), vert: Math.max(num(o.vert) ?? 0, 0), bat: num(o.bat), sim: o.sim === 1,
    rsvp: o.rsvp && okId(o.rsvp.id) && ['ja', 'nee'].includes(o.rsvp.a) ? { id: o.rsvp.id, a: o.rsvp.a } : null,
    lat: pos ? lat : null, lon: pos ? lon : null, pt: num(o.pt), alt: num(o.alt), acc: num(o.acc), spd: Math.min(Math.max(num(o.spd) ?? 0, 0), 42) };
}
function cleanAlarm(o) {
  if (!o || !Object.hasOwn(KINDS, o.kind) || !okId(o.id) || !okTime(o.t) || num(o.at) == null || !o.from || !okId(o.from.id)) return null;
  const p = o.place, place = p && num(p.lat) != null && num(p.lon) != null && Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180 ? { n: str(p.n, 60) || 'plek', lat: p.lat, lon: p.lon } : null;
  return { id: o.id, kind: o.kind, from: { id: o.from.id, name: str(o.from.name, 16).trim() || '?' }, place, at: o.at, t: o.t, cancelled: o.cancelled === true };
}

// ---------- verbinding ----------
const clients = []; let bc, base, lastPub = 0;
const EXPIRY = 48 * 3600; // berichten verdwijnen na 48 uur van de berichtendiensten
function connect() {
  base = `pm1/${S.group.topic}`;
  if (window.mqtt) for (const url of BROKERS) {
    try {
      const c = window.mqtt.connect(url, { clientId: 'pm_' + randomId(10), protocolVersion: 5, keepalive: 15, reconnectPeriod: 4000, connectTimeout: 9000, clean: true });
      c.on('connect', () => { c.subscribe([`${base}/m/+`, `${base}/alarm`, `${base}/c/+`], { qos: 1 }); updateConn(); publishMe(true); flushChat(); if (pendAlarm) send('alarm', pendAlarm); });
      c.on('close', updateConn); c.on('error', () => { }); c.live = url.includes('emqx'); // deze dienst geeft alleen live door en bewaart niets
      c.on('message', (topic, buf) => { const s = topic.slice(base.length + 1); incoming(s, s.startsWith('p/') ? buf : buf.toString()); });
      clients.push(c);
    } catch { }
  }
  if (!qs.has('nobc')) try { bc = new BroadcastChannel('pm-' + S.group.topic); bc.onmessage = e => incoming(e.data.s, e.data.p); } catch { }
  updateConn();
}
// Een verbinding kan stil wegvallen terwijl hij nog 'verbonden' lijkt. Dan helpt alleen opnieuw verbinden; de diensten sturen het laatste alarm daarna vanzelf mee.
let lastRe = 0;
function reconnectAll() {
  if (Date.now() - lastRe < 6000) return; lastRe = Date.now();
  for (const c of clients) try { c.end(true, {}, () => c.reconnect()); } catch { }
}
addEventListener('online', reconnectAll);
// Eigen alarm: wachten tot het terugkomt van een dienst. Komt het niet, dan opnieuw verbinden en nog eens sturen.
let pendAlarm = null, pendT;
function sendAlarm(a) {
  pendAlarm = a; send('alarm', a); clearTimeout(pendT);
  const check = n => { pendT = setTimeout(() => { if (pendAlarm !== a) return; if (n < 1 || Date.now() - a.t > 10 * 60000) { pendAlarm = null; return; } lastRe = 0; reconnectAll(); check(n - 1); }, 4000); };
  check(8);
}
// Tweede weg: de meldingenserver weet welk alarm of bericht het laatste was. Kennen wij dat nog niet, dan is de verbinding stil: opnieuw verbinden.
let nudged = 0;
setInterval(async () => {
  if (!PUSH_URL || !S.group || document.hidden) return;
  try {
    const a = await fetch(`${PUSH_URL}/last/${S.group.topic}`, { cache: 'no-store' }).then(r => r.json());
    const age = Date.now() - a.t; if (!a.id || a.t <= nudged || age > 15 * 60000 || age < 6000) return;
    nudged = a.t;
    if (!(a.id.startsWith('m-') ? chat.has(a.id.slice(2)) : S.alarm?.id === a.id)) reconnectAll();
  } catch { }
}, 20000);
function updateConn() {
  const n = clients.filter(c => c.connected).length;
  $('#conn').className = 'dot ' + (n ? 'on' : 'off');
  $('#conn-detail').textContent = n ? `Verbonden via ${n} van ${BROKERS.length} berichtendiensten.` : 'Geen verbinding. Kaart en snelheid werken wel; locaties en alarmen komen door zodra er weer bereik is.';
}
async function send(suffix, obj, retain = true, expiry = EXPIRY) { sendBytes(suffix, await seal(S.group.key, obj), expiry, retain); }
function sendBytes(suffix, p, expiry = EXPIRY, retain = true) {
  for (const c of clients) if (c.connected) c.publish(`${base}/${suffix}`, p, { retain, qos: 1, properties: { messageExpiryInterval: expiry } });
  try { bc?.postMessage({ s: suffix, p }); } catch { }
}
async function incoming(suffix, payload) {
  if (!payload) return;
  if (suffix.startsWith('p/')) return onPhoto(suffix.slice(2), payload);
  const raw = await open(S.group.key, payload); if (!raw || typeof raw !== 'object') return;
  if (suffix.startsWith('m/')) {
    const o = cleanMember(raw);
    if (!o || o.id !== suffix.slice(2) || o.id === S.me.id) return;
    const old = S.members.get(o.id); if (old && old.t >= o.t) return;
    if (Date.now() - o.t > 3 * 864e5) return;
    S.members.set(o.id, o); renderMembers();
  } else if (suffix === 'alarm') {
    const o = cleanAlarm(raw); if (!o) return;
    if (pendAlarm && o.id === pendAlarm.id && o.t === pendAlarm.t) pendAlarm = null;
    if (S.alarm && (S.alarm.t > o.t || (S.alarm.id === o.id && S.alarm.cancelled))) return;
    S.alarm = o; renderAlarm(); maybeRing();
  } else if (suffix.startsWith('c/')) {
    const o = cleanMsg(raw); if (o && o.id === suffix.slice(2)) onMsg(o);
  }
}
function myState() {
  const o = { id: S.me.id, name: S.me.name, color: S.me.color, t: Date.now(), day: today(), max: tr.max, dist: tr.dist, vert: tr.vert, rsvp: S.rsvp, bat: S.bat };
  if (S.share && S.pos) Object.assign(o, { lat: r5(S.pos.lat), lon: r5(S.pos.lon), alt: S.pos.alt == null ? null : Math.round(S.pos.alt), acc: Math.round(S.pos.acc), spd: tr.speed, pt: S.pos.t }, S.sim ? { sim: 1 } : {});
  return o;
}
function publishMe(force) {
  if (!S.group) return;
  const now = Date.now(), every = tr.speed > 1 ? 10000 : 45000;
  if (!force && now - lastPub < every) return;
  lastPub = now; const st = myState(); S.members.set(S.me.id, st); send(`m/${S.me.id}`, st); renderMembers();
}
setInterval(() => publishMe(false), 15000);

// ---------- locatie & snelheid ----------
let watchId, simT, ecoT, geoMode = 'zuinig';
const fixLog = []; // laatste metingen, alleen in het geheugen, om het snelheidsfilter te kunnen bijstellen
function onFix(fix) {
  const first = !S.pos;
  S.geoErr = null; S.pos = fix; const res = tr.add(fix);
  fixLog.push([Math.round(fix.t / 1000), r5(fix.lat), r5(fix.lon), fix.alt == null ? '' : Math.round(fix.alt), Math.round(fix.acc), fix.speed == null ? '' : fix.speed.toFixed(1), res.ok ? 'ok' : res.why]);
  if (fixLog.length > 4000) fixLog.shift();
  store.set('stats', { day: today(), s: tr.snapshot() });
  renderSpeed(); publishMe(first); updateMeOnMap();
  if (first && view === 'alarm') fitGroup();
  if (routeTarget && Date.now() - routeAt > 12000) drawRoute(false);
}
const geoOk = p => onFix({ lat: p.coords.latitude, lon: p.coords.longitude, alt: p.coords.altitude, acc: p.coords.accuracy, speed: p.coords.speed, t: p.timestamp || Date.now() });
const geoFail = e => { S.geoErr = e.code === 1 ? 'Locatie is geweigerd. Sta locatie toe voor deze site in de instellingen van je browser en herlaad.' : 'Nog geen GPS-signaal. Ga naar buiten of wacht even.'; renderSpeed(); };
// Twee standen om de batterij te sparen: 'vol' (continu, alleen op het snelheidsscherm) en
// 'zuinig' (één meting per 30 seconden; daartussen kan de GPS-chip uit).
function startGeo() {
  stopGeo();
  if (S.sim) return startSim();
  if (!navigator.geolocation || !isSecureContext) { S.geoErr = 'Locatie werkt alleen via een beveiligde (https) link.'; return renderSpeed(); }
  if (geoMode === 'vol') watchId = navigator.geolocation.watchPosition(geoOk, geoFail, { enableHighAccuracy: true, maximumAge: 2000, timeout: 30000 });
  else {
    const once = () => { if (document.visibilityState === 'visible') navigator.geolocation.getCurrentPosition(geoOk, geoFail, { enableHighAccuracy: true, maximumAge: 10000, timeout: 25000 }); };
    once(); ecoT = setInterval(once, 30000);
  }
}
function setGeoMode(m) { if (m === geoMode) return; geoMode = m; if (S.group && !S.sim) startGeo(); }
function stopGeo() { if (watchId != null) navigator.geolocation.clearWatch(watchId); watchId = null; clearInterval(simT); simT = null; clearInterval(ecoT); ecoT = null; }
function startSim() {
  const len = c => c.slice(1).reduce((s, p, i) => s + haversine(c[i], p), 0);
  const cand = D.pistes.filter(p => !p.a && p.c.length > 10).map(p => ({ p, l: len(p.c) })).filter(x => x.l > 1200).sort((a, b) => b.l - a.l).slice(0, 24);
  if (!cand.length) return;
  const h = [...S.me.id].reduce((a, c) => a * 31 + c.charCodeAt(0) >>> 0, 7);
  const c = cand[h % cand.length].p.c; let i = 0, off = 0, t = h % 40, alt = 2300;
  simT = setInterval(() => {
    t++; const v = 14 + 8 * Math.sin(t / 7); let step = v;
    while (i < c.length - 1) { const d = haversine(c[i], c[i + 1]); if (off + step < d) { off += step; break; } step -= d - off; off = 0; i++; }
    if (i >= c.length - 1) { i = 0; off = 0; alt = 2300; }
    const d = haversine(c[i], c[i + 1]) || 1, f = off / d;
    alt -= v * .22;
    onFix({ lat: c[i][0] + (c[i + 1][0] - c[i][0]) * f, lon: c[i][1] + (c[i + 1][1] - c[i][1]) * f, alt, acc: 6, speed: v, t: Date.now() });
  }, 1000);
}
function renderSpeed() {
  const v = Math.min(kmh(tr.speed), 199), ARC = 377, top = 120;
  $('#spd').textContent = v;
  $('#spd-label').textContent = speedLabel(v);
  $('#g-val').style.strokeDasharray = `${Math.min(v / top, 1) * ARC} 400`;
  const m = Math.min(kmh(tr.max) / top, 1) * ARC;
  $('#g-max').style.strokeDasharray = tr.max > 0 ? `0.1 ${Math.max(m - .1, 0)} 3 400` : '0 400';
  $('#st-max').textContent = kmh(tr.max);
  $('#st-dist').textContent = (tr.dist / 1000).toFixed(1).replace('.', ',');
  $('#st-vert').textContent = Math.round(tr.vert);
  $('#st-alt').textContent = S.pos?.alt != null ? Math.round(S.pos.alt) : '–';
  $('#gps-status').textContent = S.geoErr || (S.pos ? `${S.sim ? 'Testmodus · ' : ''}GPS nauwkeurig tot ${Math.round(S.pos.acc)} m${S.pos.acc > 30 ? ' (te onnauwkeurig, telt niet mee)' : ''}` : 'Wacht op GPS…');
}
let wake;
async function toggleWake() {
  if (wake) { await wake.release().catch(() => { }); wake = null; }
  else try { wake = await navigator.wakeLock.request('screen'); wake.addEventListener('release', () => { if (document.visibilityState === 'visible') return; }); } catch { toast('Dit toestel kan het scherm niet aan houden'); }
  $('#btn-wake').textContent = wake ? '🔆 Scherm blijft aan ✓' : '🔆 Scherm aan houden';
  $('#btn-wake').classList.toggle('ghost', !wake);
  store.set('wake', !!wake);
}
let view = 'alarm';
async function syncWake() {
  const want = view === 'snelheid' && store.get('wake', false) && document.visibilityState === 'visible';
  if (want && !wake && navigator.wakeLock) try { wake = await navigator.wakeLock.request('screen'); } catch { }
  if (!want && wake) { await wake.release().catch(() => { }); wake = null; }
}
let hiddenAt = 0;
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') { hiddenAt = Date.now(); return; }
  syncWake(); if (!S.group) return;
  // Na een tijd op de achtergrond is de verbinding vaak stil verbroken: meteen opnieuw verbinden, dan komt een gemist alarm direct binnen.
  if (hiddenAt && Date.now() - hiddenAt > 15000) reconnectAll();
  startGeo(); publishMe(true); renderNotif(); syncPush();
});

// ---------- meldingen als de app dicht is ----------
async function pushPost(path, body) {
  if (!PUSH_URL || !S.group) return;
  try { return await (await fetch(PUSH_URL + path, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify({ topic: S.group.topic, id: S.me.id, ...body }), keepalive: true })).json(); } catch { return null; }
}
let pushState = ''; // '' = nog bezig, 'ok', 'uit', of een zin die zegt wat er misgaat
const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
async function syncPush() {
  if (!PUSH_URL || !S.group) return false;
  pushState = await (async () => {
    if (!('serviceWorker' in navigator) || !('PushManager' in window) || !window.Notification) return ios ? 'Zet de app eerst op je beginscherm en open hem daar. Dan kun je hier meldingen aanzetten.' : 'Deze browser kan geen meldingen ontvangen.';
    if (Notification.permission === 'denied') return 'Meldingen zijn geblokkeerd: zet ze aan in de instellingen van je telefoon, bij deze app.';
    if (Notification.permission !== 'granted') return 'uit';
    try {
      const reg = await Promise.race([navigator.serviceWorker.ready, new Promise((_, no) => setTimeout(() => no(new Error('de app is nog niet klaar, open hem opnieuw')), 8000))]);
      let sub = await reg.pushManager.getSubscription();
      if (!sub) {
        const { key } = await fetch(PUSH_URL + '/key').then(r => r.json());
        const raw = Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
        sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: raw });
      }
      await (await caches.open('pm-cfg')).put('push', new Response(JSON.stringify({ url: PUSH_URL, topic: S.group.topic, id: S.me.id })));
      return (await pushPost('/sub', { endpoint: sub.endpoint }))?.ok === true ? 'ok' : 'De meldingenserver is nu niet bereikbaar. Probeer het later opnieuw.';
    } catch (e) { return `Aanmelden voor meldingen lukte niet (${String(e?.message || e).slice(0, 90)}).`; }
  })();
  renderNotif();
  return pushState === 'ok';
}
const alarmText = a => ({
  title: a.kind === 'hulp' ? `${a.from.name} heeft hulp nodig` : `${KINDS[a.kind].em} ${pick(CALLS[a.kind](a.from.name), a.id)}`,
  body: [a.place ? (a.kind === 'hulp' ? 'Locatie: ' : 'Bij ') + a.place.n : '', a.kind === 'hulp' ? '' : whenText(a)].filter(Boolean).join(' · '),
});

// ---------- route over de piste ----------
let G; const routeCache = new Map();
function routeTo(p) {
  if (!S.pos || !p || p.lat == null || !D.pistes.length) return null;
  try { G ??= buildGraph(D); } catch { return null; }
  const key = [S.pos.lat, S.pos.lon, p.lat, p.lon].map(x => x.toFixed(4)).join();
  if (!routeCache.has(key)) { if (routeCache.size > 60) routeCache.clear(); let r = null; try { r = route(G, [S.pos.lat, S.pos.lon], [p.lat, p.lon]); } catch { } routeCache.set(key, r); }
  return routeCache.get(key);
}
const routeLine = r => r ? (r.steps.length ? `${summary(r)} · ±${minutes(r)} min` : 'vlakbij') : '';

// ---------- leden ----------
const others = () => [...S.members.values()].filter(m => m.id !== S.me.id);
const posAge = m => Date.now() - (m.pt ?? m.t); // leeftijd van de positie, niet van het laatste bericht
const fresh = m => posAge(m) < 5 * 60000;
const recent = m => m.id === S.me.id || Date.now() - m.t < 864e5; // wie een dag stil is, verdwijnt uit de lijst
const initials = n => esc((n || '?').trim().slice(0, 2).toUpperCase());
const av = m => `<span class="av" style="background:${esc(m.color || '#555')}">${initials(m.name)}</span>`;
function relTo(m) {
  if (m.lat == null || !S.pos) return null;
  const a = [S.pos.lat, S.pos.lon], b = [m.lat, m.lon];
  return { d: haversine(a, b), dir: compass(bearing(a, b)), dh: (m.alt != null && S.pos.alt != null) ? Math.round(m.alt - S.pos.alt) : null };
}
function renderMembers() {
  const all = [...S.members.values()].filter(recent).sort((a, b) => (a.id === S.me.id ? -1 : b.id === S.me.id ? 1 : a.name.localeCompare(b.name)));
  const n = all.length;
  $('#groep-count').textContent = n > 1 ? `${n} maatjes` : 'Groep';
  $('#member-list').innerHTML = all.map(m => {
    const mine = m.id === S.me.id, r = mine ? null : relTo(m), ok = mine || fresh(m);
    const bits = [mine ? (S.share ? (S.pos ? 'locatie wordt gedeeld' : 'wacht op GPS') : 'locatie delen staat uit') : m.lat == null ? 'deelt geen locatie' : ok ? fmtAgo(posAge(m)) : 'laatst gezien ' + fmtAgo(posAge(m))];
    if (mine ? S.sim : m.sim && m.lat != null) bits.unshift('🧪 testmodus, niet de echte plek');
    if (!mine && ok && m.spd > 1.5) bits.push(`${kmh(m.spd)} km/u`);
    if (m.bat != null && m.bat <= 20) bits.push(`🔋 ${m.bat}%`);
    const rt = !mine && ok && r && r.d > 150 ? routeLine(routeTo(m)) : '';
    return `<button class="item ${ok ? '' : 'stale'}" data-member="${esc(m.id)}">${av(m)}<span class="grow"><b>${esc(m.name)}${mine ? ' (jij)' : ''}</b><small>${bits.join(' · ')}</small>${rt ? `<small class="rt">🧭 ${esc(rt)}</small>` : ''}</span>${r ? `<span class="right">${fmtDist(r.d)}<br><small>${r.dir}${r.dh != null ? ` · ${r.dh > 0 ? '↑' : '↓'}${Math.abs(r.dh)} m` : ''}</small></span>` : ''}</button>`;
  }).join('');
  $('#alarm-hint').textContent = n < 2 ? 'Nog niemand anders hier. Deel de link in de groepsapp, dan verschijnen ze vanzelf.' : '';
  // klassement
  const rank = all.filter(m => m.day === today() && m.max > 0).sort((a, b) => b.max - a.max);
  $('#board').innerHTML = rank.length ? rank.map((m, i) => `<div class="item"><span class="rank">${rank.length > 2 && i === rank.length - 1 ? '🐌' : ['🥇', '🥈', '🥉'][i] || i + 1}</span>${av(m)}<span class="grow"><b>${esc(m.name)}</b><small>${(m.dist / 1000).toFixed(1).replace('.', ',')} km · ${Math.round(m.vert)} hm</small></span><span class="right">${kmh(m.max)} km/u</span></div>`).join('') : '<p class="hint">Nog geen afdalingen vandaag. Wie durft?</p>';
  updateMarkers(); if (S.alarm) renderAlarm();
}
setInterval(renderMembers, 30000);

// ---------- alarm ----------
const alarmLive = a => a && !a.cancelled && Date.now() < a.at + 60 * 60000;
function whenText(a) { const mins = Math.round((a.at - Date.now()) / 60000); return mins > 1 ? `om ${hhmm(a.at)} (over ${mins} min)` : mins < -1 ? `sinds ${hhmm(a.at)}` : 'nu'; }
function placeRel(a) { if (!a.place || !S.pos) return ''; const p = [a.place.lat, a.place.lon], me = [S.pos.lat, S.pos.lon]; return `${fmtDist(haversine(me, p))} van jou, richting ${compass(bearing(me, p))}`; }
function renderAlarm() {
  const a = S.alarm, el = $('#alarm-card');
  if (!alarmLive(a)) { el.innerHTML = ''; updateMeet(); return; }
  const k = KINDS[a.kind], mine = a.from.id === S.me.id;
  const chips = [...S.members.values()].filter(recent).filter(m => m.id !== a.from.id).map(m => {
    const ans = m.rsvp?.id === a.id ? m.rsvp.a : null;
    return `<span class="chip ${ans || ''}">${ans === 'ja' ? '✓' : ans === 'nee' ? '✗' : '…'} ${esc(m.name)}</span>`;
  }).join('');
  const my = S.rsvp?.id === a.id ? S.rsvp.a : null;
  el.innerHTML = `<div class="card live ${a.kind}"><h3>${k.em} ${esc(k.call)} ${a.place ? 'bij ' + esc(a.place.n) : ''}</h3>
    <div class="meta">${esc(a.from.name)} · ${whenText(a)}${placeRel(a) ? ' · ' + placeRel(a) : ''}</div>${a.place && routeTo(a.place)?.steps.length ? `<div class="meta rt">🧭 ${esc(routeLine(routeTo(a.place)))}</div>` : ''}
    <div class="chips">${chips}</div>
    <div class="row">${mine ? '<button class="btn ghost" data-act="cancel">Annuleer alarm</button>' : `<button class="btn ${my === 'ja' ? '' : 'ghost'}" data-act="ja">${my === 'ja' ? '✓ Ik kom eraan' : 'Ik kom eraan!'}</button><button class="btn ghost" data-act="nee">${my === 'nee' ? '✗ Nog één afdaling' : 'Nog één afdaling'}</button>`}${a.place ? '<button class="btn ghost" data-act="map">Route</button>' : ''}</div></div>`;
  updateMeet();
}
setInterval(renderAlarm, 30000);
function answer(a) { S.rsvp = { id: S.alarm.id, a }; store.set('rsvp', S.rsvp); publishMe(true); renderAlarm(); }
$('#alarm-card').addEventListener('click', e => {
  const act = e.target.closest('[data-act]')?.dataset.act; if (!act) return;
  if (act === 'ja' || act === 'nee') answer(act);
  if (act === 'map') showPlace(S.alarm.place, 15, S.alarm.place.n);
  if (act === 'cancel') { S.alarm = { ...S.alarm, cancelled: true, t: Date.now() }; sendAlarm(S.alarm); renderAlarm(); toast('Alarm geannuleerd'); }
});
function maybeRing() {
  const a = S.alarm;
  if (!alarmLive(a) || a.from.id === S.me.id || seen.has(a.id) || Date.now() - a.t > 15 * 60000) { if (a?.cancelled && !$('#ring').hidden) closeRing(); return; }
  seen.add(a.id); store.set('seen', [...seen].slice(-30));
  const k = KINDS[a.kind];
  $('#ring').className = 'overlay ring ' + a.kind;
  $('#rg-em').textContent = k.em;
  $('#rg-title').textContent = a.kind === 'hulp' ? `${a.from.name} heeft hulp nodig` : pick(CALLS[a.kind](a.from.name), a.id);
  $('#rg-place').textContent = a.place ? (a.kind === 'hulp' ? 'Locatie: ' : 'Bij ') + a.place.n : '';
  $('#rg-when').textContent = a.kind === 'hulp' ? '' : whenText(a);
  $('#rg-dist').textContent = [placeRel(a), a.place ? routeLine(routeTo(a.place)) : ''].filter(Boolean).join(' · ');
  $('#rg-yes').textContent = 'Ik kom eraan!';
  $('#rg-no').textContent = a.kind === 'hulp' ? 'Ik kan niet komen' : 'Nog één afdaling';
  $('#rg-map').hidden = !a.place;
  $('#ring').hidden = false;
  playTune(a.kind, 10);
  try { navigator.vibrate?.([400, 150, 400, 150, 800]); } catch { }
  if (document.hidden && window.Notification?.permission === 'granted') navigator.serviceWorker?.ready.then(r => r.showNotification($('#rg-title').textContent, { body: [$('#rg-place').textContent, $('#rg-when').textContent].filter(Boolean).join(' · '), tag: 'alarm', renotify: true, icon: 'icon-512.png', vibrate: [400, 150, 400] })).catch(() => { });
}
function closeRing() { stopTune(); $('#ring').hidden = true; }
$('#rg-yes').onclick = () => { closeRing(); answer('ja'); };
$('#rg-no').onclick = () => { closeRing(); answer('nee'); };
$('#rg-map').onclick = () => { closeRing(); showPlace(S.alarm.place, 15, S.alarm.place.n); };

// alarm samenstellen
let draft;
function placeOptions(kind) {
  const opts = [];
  if (S.pos) opts.push({ label: 'Hier, waar ik nu sta', n: `de plek van ${S.me.name}`, lat: r5(S.pos.lat), lon: r5(S.pos.lon), sub: 'mijn huidige plek' });
  if (kind === 'hulp') return opts;
  const pts = [...S.members.values()].filter(m => m.lat != null && (fresh(m) || m.id === S.me.id)).map(m => [m.lat, m.lon]);
  const cen = mostCentral(slopePois, pts);
  if (cen) opts.push({ n: cen.n, lat: cen.lat, lon: cen.lon, sub: `meest centraal voor de groep · verste maatje ${fmtDist(cen.worst)} hemelsbreed` });
  if (S.pos) for (const p of nearest(slopePois, [S.pos.lat, S.pos.lon], 4)) if (!opts.some(o => o.n === p.n)) opts.push({ n: p.n, lat: p.lat, lon: p.lon, sub: `${POI_KIND[p.k] || 'horeca'} · ${fmtDist(p.d)} van jou` });
  return opts;
}
function openSheet(kind, preset) {
  const k = KINDS[kind], opts = placeOptions(kind);
  if (preset) opts.unshift({ ...preset, sub: 'gekozen op de kaart' });
  draft = { kind, place: opts[0] || null, opts };
  $('#sh-title').textContent = `${k.em} ${k.t}`;
  let h = '';
  if (kind === 'hulp') h += `<p>Iedereen in de groep krijgt een luid alarm met jouw locatie. Bij een ongeluk: bel eerst de <a href="tel:140"><b>Bergrettung 140</b></a> of <a href="tel:112"><b>112</b></a>.</p>`;
  h += '<h4>Waar?</h4><div class="list" id="sh-places">';
  h += opts.length ? opts.map((o, i) => `<button class="item ${i ? '' : 'sel'}" data-i="${i}"><span class="grow"><b>${esc(o.label || o.n)}</b><small>${esc(o.sub)}</small></span></button>`).join('') : '<p class="hint">Nog geen GPS, dus er gaat geen plek mee. Je kunt ook op de kaart een hut aantikken en daar een alarm starten.</p>';
  h += '</div>';
  $('#sh-body').innerHTML = h;
  $('#sh-send').textContent = kind === 'hulp' ? 'Stuur hulpoproep' : 'Verstuur alarm';
  $('#sheet').hidden = false;
}
$('#sh-body').addEventListener('click', e => {
  const p = e.target.closest('#sh-places [data-i]');
  if (p) { draft.place = draft.opts[+p.dataset.i]; $$('#sh-places .item').forEach(x => x.classList.toggle('sel', x === p)); }
});
$('#sh-cancel').onclick = () => $('#sheet').hidden = true;
$('#sh-send').onclick = () => {
  const now = Date.now(), pl = draft.place;
  S.alarm = { id: randomId(8), kind: draft.kind, from: { id: S.me.id, name: S.me.name }, place: pl ? { n: pl.n, lat: pl.lat, lon: pl.lon } : null, at: now, t: now };
  S.rsvp = null; store.set('rsvp', null);
  sendAlarm(S.alarm); renderAlarm(); $('#sheet').hidden = true;
  pushPost('/alarm', { alarm: S.alarm.id, ...alarmText(S.alarm) }).then(r => { if (r?.sent === 0 && others().length) toast('Let op: niemand heeft meldingen aan. Alleen wie de app open heeft, hoort dit alarm.'); });
  playTune(draft.kind, 1);
  const n = others().length, on = clients.some(c => c.connected);
  toast(!on ? 'Geen verbinding: het alarm gaat weg zodra er weer bereik is' : n ? SENT[draft.kind] : 'Verstuurd, maar er is nog niemand anders in de groep');
};
$$('.alarm-btn').forEach(b => b.onclick = () => openSheet(b.dataset.kind));
$('#member-list').addEventListener('click', e => { const id = e.target.closest('[data-member]')?.dataset.member; const m = S.members.get(id); if (id === S.me.id) { if (S.pos) { routeTarget = null; show('kaart'); drawRoute(); $('.legend').hidden = false; map?.setView([S.pos.lat, S.pos.lon], 16); } } else if (m?.lat != null) showPlace(m, 16); });

// ---------- kaart ----------
let map, markers = new Map(), meMarker, meAcc, meetMarker;
function initMap() {
  if (map || !window.L) return;
  map = L.map('map', { preferCanvas: true, zoomControl: false, attributionControl: true }).setView(HOME, 13);
  map.attributionControl.setPrefix(false);
  // Twee achtergronden: een strakke pistekaart zonder tegels (werkt altijd, ook zonder bereik) en een bergkaart met reliëf.
  const TOPO = 'https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png';
  const relief = L.imageOverlay('data/relief.png', [[46.929869, 9.889755], [47.105186, 10.090256]], { pane: 'tilePane', className: 'relief', interactive: false, zIndex: 2 });
  const piste = L.layerGroup([relief, ...VILLAGES.map(v => L.marker([v[1], v[2]], { interactive: false, icon: L.divIcon({ className: '', iconSize: [0, 0], html: `<span class="lbl dorp">${v[0]}</span>` }) }))]);
  const topo = L.tileLayer(TOPO, { maxZoom: 17, crossOrigin: true, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>, SRTM · <a href="https://opentopomap.org">OpenTopoMap</a> (CC-BY-SA)' });
  (store.get('base', 'piste') === 'topo' ? topo : piste).addTo(map);
  map.attributionControl.addAttribution('© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>');
  L.control.layers({ 'Pistekaart': piste, 'Bergkaart': topo }, null, { position: 'topright' }).addTo(map);
  map.on('baselayerchange', e => store.set('base', e.layer === topo ? 'topo' : 'piste'));
  // Buiten het skigebied (thuis, onderweg) heeft de pistekaart geen ondergrond: daar een gewone kaart tonen.
  const osm = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 18, crossOrigin: true });
  const syncOutside = () => { const c = map.getCenter(), out = !(c.lat > AREA[0][0] && c.lat < AREA[1][0] && c.lng > AREA[0][1] && c.lng < AREA[1][1]); if (out && map.hasLayer(piste)) osm.addTo(map); else if (map.hasLayer(osm)) map.removeLayer(osm); };
  map.on('moveend baselayerchange', syncOutside);
  for (const p of D.pistes) {
    const [col, label] = DIFF[p.d] || DIFF.unknown, title = `<b>${esc(p.n || 'Piste')}</b>${p.r ? ' · nr. ' + esc(p.r) : ''}<br>${label}`;
    if (p.a) L.polygon(p.c, { color: col, weight: 1, fillOpacity: .18, interactive: false }).addTo(map);
    else L.polyline(p.c, { color: col, weight: 4, opacity: .9, dashArray: p.d === 'freeride' ? '6 6' : null }).bindPopup(title).addTo(map);
  }
  for (const l of D.lifts) L.polyline(l.c, { color: '#333', weight: 2, dashArray: '2 5' }).bindPopup(`<b>🚡 ${esc(l.n || 'Lift')}</b>`).addTo(map);
  D.pois.forEach((p, i) => {
    if (!p.s) return;
    L.circleMarker([p.lat, p.lon], { radius: 7, color: '#fff', weight: 2, fillColor: '#7a3cc2', fillOpacity: 1 })
      .bindPopup(() => `<b>${esc(p.n)}</b><br>${POI_KIND[p.k] || 'horeca'}${S.pos ? ' · ' + fmtDist(haversine([S.pos.lat, S.pos.lon], [p.lat, p.lon])) : ''}<div class="row"><button class="btn" data-poi="${i}" data-kind="koffie">☕</button><button class="btn" data-poi="${i}" data-kind="bier">🍺</button><button class="btn" data-poi="${i}" data-kind="lunch">🍽️</button><button class="btn ghost" data-poi="${i}" data-kind="route">🧭</button></div>`).addTo(map);
  });
  // Pistenummers en hutnamen, alleen ingezoomd, zodat het overzicht rustig blijft.
  const labels = L.layerGroup(), longest = new Map();
  const plen = c => c.slice(1).reduce((s, q, i) => s + haversine(c[i], q), 0);
  for (const p of D.pistes) { if (p.a || !p.r || p.r.length > 4) continue; const l = plen(p.c), o = longest.get(p.r); if (!o || l > o.l) longest.set(p.r, { p, l }); }
  for (const { p } of longest.values()) L.marker(p.c[Math.floor(p.c.length / 2)], { interactive: false, icon: L.divIcon({ className: '', iconSize: [0, 0], html: `<span class="lbl nr" style="background:${(DIFF[p.d] || DIFF.unknown)[0]}">${esc(p.r)}</span>` }) }).addTo(labels);
  for (const p of D.pois) if (p.s) L.marker([p.lat, p.lon], { interactive: false, icon: L.divIcon({ className: '', iconSize: [0, 0], html: `<span class="lbl hut">${esc(p.n)}</span>` }) }).addTo(labels);
  const syncLabels = () => map.getZoom() >= 14 ? labels.addTo(map) : labels.remove();
  map.on('zoomend', syncLabels); syncLabels();
  $('#map').addEventListener('click', e => { const b = e.target.closest('[data-poi]'); if (!b) return; const p = D.pois[+b.dataset.poi]; map.closePopup(); if (b.dataset.kind === 'route') showPlace(p, 15, p.n); else openSheet(b.dataset.kind, { n: p.n, lat: p.lat, lon: p.lon }); });
  updateMarkers(); updateMeOnMap(); updateMeet();
}
const mkIcon = (m, cls = '') => L.divIcon({ className: '', iconSize: [0, 0], html: `<div class="mk ${cls}" style="transform:translate(-50%,-19px);position:absolute">${av(m)}<span>${esc(m.name)}</span></div>` });
function updateMarkers() {
  if (!map) return;
  const ids = new Set();
  for (const m of others()) {
    if (m.lat == null || !recent(m)) continue; ids.add(m.id);
    let mk = markers.get(m.id);
    if (!mk) { mk = L.marker([m.lat, m.lon], { zIndexOffset: 500 }).addTo(map); markers.set(m.id, mk); }
    mk.setLatLng([m.lat, m.lon]).setIcon(mkIcon(m, fresh(m) ? '' : 'stale'));
    const r = relTo(m);
    mk.bindPopup(`<b>${esc(m.name)}</b><br>${m.sim ? '🧪 testmodus, niet de echte plek<br>' : ''}${fresh(m) ? '' : 'laatst gezien '}${fmtAgo(posAge(m))}${m.alt != null ? ` · ${m.alt} m hoogte` : ''}${r ? `<br>${fmtDist(r.d)} van jou, richting ${r.dir}` : ''}${m.bat != null ? `<br>🔋 ${m.bat}%` : ''}`);
  }
  for (const [id, mk] of markers) if (!ids.has(id)) { mk.remove(); markers.delete(id); }
  if (view === 'alarm' && ids.size + (S.pos ? 1 : 0) > fitted) fitGroup();
}
function updateMeOnMap() {
  if (!map || !S.pos) return;
  const ll = [S.pos.lat, S.pos.lon];
  if (!meMarker) { meAcc = L.circle(ll, { radius: S.pos.acc, color: '#0a5fd6', weight: 1, fillOpacity: .12, interactive: false }).addTo(map); meMarker = L.circleMarker(ll, { radius: 9, color: '#fff', weight: 3, fillColor: '#0a5fd6', fillOpacity: 1 }).bindPopup('Jij').addTo(map); }
  meMarker.setLatLng(ll); meAcc.setLatLng(ll).setRadius(Math.min(S.pos.acc, 300));
}
function updateMeet() {
  if (!map) return;
  meetMarker?.remove(); meetMarker = null;
  const a = S.alarm; if (!alarmLive(a) || !a.place) return;
  meetMarker = L.marker([a.place.lat, a.place.lon], { zIndexOffset: 900, icon: mkIcon({ name: a.place.n, color: '#fff' }, 'meet') }).addTo(map);
  meetMarker.getElement()?.querySelector('.av')?.replaceChildren(KINDS[a.kind].em);
}
let routeTarget = null, routeLayer = null, routeAt = 0;
function showPlace(p, z = 15, name) {
  show('kaart'); if (!map || !p) return;
  routeTarget = { get: typeof p.id === 'string' && S.members.has(p.id) ? () => S.members.get(p.id) : () => p, name: name || p.name || p.n || 'deze plek' };
  if (!drawRoute(true)) map.setView([p.lat, p.lon], Math.max(map.getZoom(), z));
}
function drawRoute(fit) {
  routeLayer?.remove(); routeLayer = null;
  const el = $('#route'); if (!routeTarget || !map) { el.hidden = true; return false; }
  const t = routeTarget.get(), r = t && routeTo(t); routeAt = Date.now();
  const straight = t && S.pos ? fmtDist(haversine([S.pos.lat, S.pos.lon], [t.lat, t.lon])) : '';
  let h = `<button id="route-x" aria-label="Sluit route">✕</button><h3>Naar ${esc(routeTarget.name)}</h3>`;
  if (r && r.steps.length) {
    const pts = [[S.pos.lat, S.pos.lon], ...r.coords, [t.lat, t.lon]];
    routeLayer = L.layerGroup([L.polyline(pts, { color: '#fff', weight: 11, opacity: .95, interactive: false }), L.polyline(pts, { color: '#12b886', weight: 6, interactive: false })]).addTo(map);
    if (fit) map.fitBounds(pts, { paddingTopLeft: [30, 70], paddingBottomRight: [30, 230], maxZoom: 16 });
    h += `<p class="meta">±${minutes(r)} min · ${fmtDist(r.len)} · ${straight} hemelsbreed</p><ol>` + r.steps.map(s =>
      s.kind === 'lift' ? `<li><span class="ic">🚡</span>Lift <b>${esc(s.label)}</b>${s.down ? ' naar beneden' : ''}</li>`
        : s.kind === 'piste' ? `<li><span class="ic dot" style="background:${(DIFF[s.d] || DIFF.unknown)[0]}"></span><b>${esc(s.label[0].toUpperCase() + s.label.slice(1))}</b> <small>${(DIFF[s.d] || DIFF.unknown)[1]} · ${fmtDist(s.len)}</small></li>`
          : `<li><span class="ic">🚶</span>Lopen <small>${fmtDist(s.len)}</small></li>`).join('') + `<li><span class="ic">🏁</span>${esc(routeTarget.name)}</li></ol><p class="hint">De app weet niet welke liften en pistes open zijn. Tijden zijn een schatting.</p>`;
  } else if (r) h += `<p class="meta">Vlakbij: ${straight}</p>`;
  else h += `<p class="meta">${S.pos ? 'Geen route over de pistes gevonden. ' + straight + ' hemelsbreed.' : 'Nog geen GPS-positie, dus geen route.'}</p>`;
  el.innerHTML = h; el.hidden = false; $('.legend').hidden = true;
  return !!(r && r.steps.length);
}
$('#route').addEventListener('click', e => { if (e.target.closest('#route-x')) { routeTarget = null; drawRoute(); $('.legend').hidden = false; } });
$('#map-me').onclick = () => S.pos ? map.setView([S.pos.lat, S.pos.lon], Math.max(map.getZoom(), 15)) : toast(S.geoErr || 'Nog geen GPS-positie');
$('#map-groep').onclick = () => { const pts = [...others().filter(m => m.lat != null).map(m => [m.lat, m.lon]), ...(S.pos ? [[S.pos.lat, S.pos.lon]] : [])]; pts.length ? map.fitBounds(pts, { padding: [60, 60], maxZoom: 16 }) : toast('Nog niemand met een locatie'); };
let fitted = 0;
function fitGroup() {
  if (!map) return;
  // alleen wie in het skigebied is: iemand die nog thuis of in het hotel ver weg zit, maakt de kaart niet onleesbaar klein
  const inArea = p => p[0] > AREA[0][0] && p[0] < AREA[1][0] && p[1] > AREA[0][1] && p[1] < AREA[1][1];
  const all = [...others().filter(m => m.lat != null && recent(m)).map(m => [m.lat, m.lon]), ...(S.pos ? [[S.pos.lat, S.pos.lon]] : [])], pts = all.filter(inArea);
  fitted = all.length;
  // niemand in het skigebied (thuis proberen, onderweg): dan gewoon tonen waar iedereen wel is
  const show = pts.length ? pts : all;
  if (show.length) map.fitBounds(show, { padding: [45, 45], maxZoom: 15, animate: false }); else map.setView(HOME, 12, { animate: false });
}
$('#map-gebied').onclick = () => map.setView(HOME, 13);

// ---------- berg: sneeuw & weer ----------
const WMO = c => c === 0 ? ['☀️', 'zonnig'] : c <= 2 ? ['🌤️', 'licht bewolkt'] : c === 3 ? ['☁️', 'bewolkt'] : c <= 48 ? ['🌫️', 'mist'] : c <= 67 ? ['🌧️', 'regen'] : c <= 77 ? ['🌨️', 'sneeuw'] : c <= 82 ? ['🌧️', 'buien'] : c <= 86 ? ['🌨️', 'sneeuwbuien'] : ['⛈️', 'onweer'];
async function loadWeather() {
  const cache = store.get('wx', null);
  if (cache) renderWeather(cache);
  if (cache && Date.now() - cache.t < 20 * 60000) return;
  try {
    const url = (la, lo, el) => `https://api.open-meteo.com/v1/forecast?latitude=${la}&longitude=${lo}&elevation=${el}&current=temperature_2m,snow_depth,wind_speed_10m,wind_gusts_10m,weather_code&daily=snowfall_sum,temperature_2m_max,temperature_2m_min,weather_code&timezone=Europe%2FVienna&forecast_days=4`;
    const [berg, dal] = await Promise.all([fetch(url(46.98, 9.992, 2000)).then(r => r.json()), fetch(url(46.985, 10.027, 1000)).then(r => r.json())]);
    if (!berg.current || !dal.current) throw 0;
    const wx = { t: Date.now(), berg, dal }; store.set('wx', wx); renderWeather(wx);
  } catch { if (!cache) $('#weer').innerHTML = '<p class="hint">Weer kon niet geladen worden (geen verbinding).</p>'; }
}
function renderWeather({ t, berg, dal }) {
  const card = (naam, d) => { const c = d.current, [em, tx] = WMO(c.weather_code); return `<div class="wx"><small>${naam}</small><div class="snow">${Math.round(c.snow_depth * 100)}<i> cm sneeuw</i></div><p>${em} ${tx}, ${Math.round(c.temperature_2m)}°C</p><p>💨 ${Math.round(c.wind_speed_10m)} km/u, vlagen ${Math.round(c.wind_gusts_10m)}</p></div>`; };
  const d = berg.daily, days = d.time.map((day, i) => { const [em] = WMO(d.weather_code[i]); return `<div>${i ? new Date(day).toLocaleDateString('nl-NL', { weekday: 'short' }) : 'vandaag'}<b>${em} ${Math.round(d.temperature_2m_min[i])}° / ${Math.round(d.temperature_2m_max[i])}°</b>${d.snowfall_sum[i] >= 1 ? `❄️ +${Math.round(d.snowfall_sum[i])} cm` : 'geen sneeuw'}</div>`; }).join('');
  $('#weer').innerHTML = card('Berg · Nova 2000 m', berg) + card('Dal · Gaschurn 1000 m', dal) + `<div class="wx full"><small>Vooruitzicht op de berg · bijgewerkt ${hhmm(t)}</small><div class="days">${days}</div></div>`;
}

// ---------- après ----------
let shownPl;
function renderPlayer() {
  const id = PLAYLIST;
  $('#open-spotify').href = `https://open.spotify.com/playlist/${id}`;
  if (!$('#v-apres').classList.contains('active') || shownPl === id) return;
  shownPl = id;
  $('#player').innerHTML = `<iframe title="Spotify-afspeellijst" src="https://open.spotify.com/embed/playlist/${encodeURIComponent(id)}" allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture" loading="lazy"></iframe>`;
}

// ---------- berichten ----------
// Een bericht staat 7 dagen bij de berichtendiensten; de telefoon bewaart zelf wat hij gezien heeft.
// Een foto reist apart (p/…) en wordt pas opgehaald als hij in beeld komt: dat spaart data op de berg.
const CHAT_EXPIRY = 7 * 86400, CHAT_KEEP = 8 * 864e5, PHOTO_MAX = 600e3;
const chat = new Map(store.get('chat', []).filter(m => Date.now() - m.t < CHAT_KEEP).map(m => [m.id, m]));
let chatRead = store.get('chatRead', 0), photoDraft = null;
const photoUrl = new Map(), photoWait = new Map(), photoMem = new Map();
const saveChat = () => store.set('chat', [...chat.values()].sort((a, b) => a.t - b.t).slice(-200));
function cleanMsg(o) {
  if (!o || !okId(o.id) || !okTime(o.t) || !o.from || !okId(o.from.id)) return null;
  if (o.del === true) return { id: o.id, from: { id: o.from.id }, t: o.t, del: true };
  const im = o.img, dim = v => Math.min(Math.max(Math.round(num(v) ?? 1), 1), 4000);
  const img = im && okId(im.id) ? { id: im.id, w: dim(im.w), h: dim(im.h), th: typeof im.th === 'string' && im.th.length < 6000 && /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(im.th) ? im.th : '' } : null;
  const text = str(o.text, 500).trim();
  if (!text && !img) return null;
  return { id: o.id, from: { id: o.from.id, name: str(o.from.name, 16).trim() || '?', color: okColor(o.from.color) }, t: o.t, text, img };
}
function onMsg(o) {
  if (Date.now() - o.t > CHAT_KEEP) return;
  const old = chat.get(o.id);
  if (old) {
    if (o.del && !old.del && old.from.id === o.from.id) { dropPhoto(old.img?.id); chat.set(o.id, o); }
    else if (old.pend && !o.del) delete old.pend; // ons eigen bericht komt terug van de dienst: aangekomen
    else return;
    saveChat(); return renderChat();
  }
  chat.set(o.id, o); saveChat(); renderChat();
  if (!o.del && o.from.id !== S.me.id && view !== 'chat' && Date.now() - o.t < 120000) { toast(`💬 ${o.from.name}: ${o.text || '📷 foto'}`); try { if (audio()) tone(880, 0, .25, 'sine', .2); } catch { } }
}
// foto's: bewaard op de telefoon zelf, zodat ze er ook zonder bereik zijn
const photoCache = () => window.caches ? caches.open('pm-foto') : Promise.reject();
async function keepPhoto(id, blob) { photoMem.set(id, blob); try { await (await photoCache()).put('/foto/' + id, new Response(blob, { headers: { 'Content-Type': 'image/jpeg' } })); photoMem.delete(id); } catch { } }
async function loadPhoto(id) { if (photoMem.has(id)) return photoMem.get(id); try { const r = await (await photoCache()).match('/foto/' + id); return r ? await r.blob() : null; } catch { return null; } }
function dropPhoto(id) { if (!id) return; photoMem.delete(id); const u = photoUrl.get(id); if (u) URL.revokeObjectURL(u); photoUrl.delete(id); photoCache().then(c => c.delete('/foto/' + id)).catch(() => { }); }
const urlFor = (id, blob) => { if (!photoUrl.has(id)) photoUrl.set(id, URL.createObjectURL(blob)); return photoUrl.get(id); };
async function onPhoto(id, bytes) {
  if (!okId(id) || !bytes || bytes.length < 30 || bytes.length > PHOTO_MAX || photoUrl.has(id)) return;
  if (!photoWait.has(id) && ![...chat.values()].some(m => m.img?.id === id)) return; // alleen foto's waar een bericht bij hoort
  const raw = await openBytes(S.group.key, bytes);
  if (!raw || raw[0] !== 0xff || raw[1] !== 0xd8) return; // alleen JPEG
  const blob = new Blob([raw], { type: 'image/jpeg' });
  await keepPhoto(id, blob); const u = urlFor(id, blob);
  photoWait.get(id)?.done(u); photoWait.delete(id); showPhoto(id, u);
}
function getPhoto(id) {
  if (photoUrl.has(id)) return Promise.resolve(photoUrl.get(id));
  if (photoWait.has(id)) return photoWait.get(id).p;
  let done; const p = new Promise(r => done = r); photoWait.set(id, { p, done });
  (async () => {
    const b = await loadPhoto(id);
    if (b) { photoWait.delete(id); return done(urlFor(id, b)); }
    // Eerst bij één dienst vragen; komt er niets, dan ook bij de volgende.
    const t = `${base}/p/${id}`, asked = [];
    for (const c of clients.filter(c => c.connected).sort((a, b) => a.live - b.live)) { c.subscribe(t, { qos: 1 }); asked.push(c); await Promise.race([p, new Promise(r => setTimeout(r, 2500))]); if (photoUrl.has(id)) break; }
    if (!photoUrl.has(id)) await Promise.race([p, new Promise(r => setTimeout(r, 6000))]);
    for (const c of asked) try { c.unsubscribe(t); } catch { }
    if (!photoUrl.has(id)) { photoWait.delete(id); done(null); }
  })();
  return p;
}
const showPhoto = (id, u) => $$(`#chat-list .ph[data-img="${id}"] img`).forEach(i => { i.src = u; i.classList.remove('th'); });
const photoSeen = window.IntersectionObserver ? new IntersectionObserver(es => es.forEach(e => { if (!e.isIntersecting) return; photoSeen.unobserve(e.target); const id = e.target.dataset.img; getPhoto(id).then(u => u && showPhoto(id, u)); }), { root: null, rootMargin: '300px' }) : null;
const dayLabel = t => { const d = new Date(t).toLocaleDateString('sv-SE'); return d === today() ? 'vandaag' : d === new Date(Date.now() - 864e5).toLocaleDateString('sv-SE') ? 'gisteren' : new Date(t).toLocaleDateString('nl-NL', { weekday: 'long', day: 'numeric', month: 'long' }); };
function renderChat(toEnd) {
  const el = $('#chat-list'), list = [...chat.values()].filter(m => !m.del).sort((a, b) => a.t - b.t);
  const unread = list.filter(m => m.from.id !== S.me?.id && m.t > chatRead).length, bd = $('#chat-badge');
  bd.hidden = !unread || view === 'chat'; bd.textContent = unread > 9 ? '9+' : unread;
  if (view !== 'chat') return;
  if (unread) { chatRead = Date.now(); store.set('chatRead', chatRead); }
  const atEnd = toEnd || el.scrollHeight - el.scrollTop - el.clientHeight < 120;
  let day = '';
  el.innerHTML = list.length ? list.map(m => {
    const mine = m.from.id === S.me.id, d = dayLabel(m.t), head = d !== day ? `<div class="day">${d}</div>` : ''; day = d;
    const ph = m.img ? `<button class="ph" data-img="${esc(m.img.id)}" style="aspect-ratio:${m.img.w}/${m.img.h}" aria-label="Foto groot bekijken"><img class="${photoUrl.has(m.img.id) ? '' : 'th'}" src="${esc(photoUrl.get(m.img.id) || m.img.th)}" alt="Foto van ${esc(m.from.name)}"></button>` : '';
    return `${head}<div class="msg ${mine ? 'me' : ''}">${mine ? '' : av(m.from)}<div class="bub">${mine ? '' : `<b>${esc(m.from.name)}</b>`}${ph}${m.text ? `<p>${esc(m.text)}</p>` : ''}<small>${mine ? `<button class="del" data-del="${esc(m.id)}">verwijder</button>` : ''}${m.pend ? '⏳ ' : ''}${hhmm(m.t)}</small></div></div>`;
  }).join('') : '<p class="hint">Nog geen berichten. Stuur de eerste, met of zonder foto.</p>';
  $$('#chat-list .ph').forEach(b => photoUrl.has(b.dataset.img) || (photoSeen ? photoSeen.observe(b) : getPhoto(b.dataset.img).then(u => u && showPhoto(b.dataset.img, u))));
  if (atEnd) el.scrollTop = el.scrollHeight;
}
async function publishMsg(m) {
  if (!clients.some(c => c.connected) && !bc) return;
  if (m.img && !m.del) { const b = await loadPhoto(m.img.id); if (b) sendBytes(`p/${m.img.id}`, await sealBytes(S.group.key, new Uint8Array(await b.arrayBuffer())), CHAT_EXPIRY); }
  const { pend, ...o } = m; send(`c/${m.id}`, o, true, CHAT_EXPIRY);
}
// Wat zonder bereik is geschreven, gaat alsnog weg zodra er weer verbinding is.
let flushT; function flushChat() { clearTimeout(flushT); flushT = setTimeout(() => { for (const m of chat.values()) if (m.pend && Date.now() - m.t > 4000) publishMsg(m); }, 1500); }
function setDraft(d) { if (photoDraft) URL.revokeObjectURL(photoDraft.url); photoDraft = d; $('#chat-draft').hidden = !d; if (d) $('#chat-draft-img').src = d.url; $('#chat-file').value = ''; }
// Foto verkleinen voor het versturen: lange zijde 1280, ongeveer 150 kB.
async function shrink(file) {
  let src, w, h;
  try { src = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
  catch { src = await new Promise((res, rej) => { const i = new Image(), u = URL.createObjectURL(file); i.onload = () => { URL.revokeObjectURL(u); res(i); }; i.onerror = rej; i.src = u; }); }
  const sw = src.width || src.naturalWidth, sh = src.height || src.naturalHeight;
  const draw = max => { const s = Math.min(1, max / Math.max(sw, sh)), c = document.createElement('canvas'); c.width = w = Math.max(1, Math.round(sw * s)); c.height = h = Math.max(1, Math.round(sh * s)); c.getContext('2d').drawImage(src, 0, 0, w, h); return c; };
  const jpg = (c, q) => new Promise(r => c.toBlob(r, 'image/jpeg', q));
  const th = draw(28).toDataURL('image/jpeg', .5);
  let blob = await jpg(draw(1280), .72);
  if (blob && blob.size > 240e3) blob = await jpg(draw(1280), .5);
  if (blob && blob.size > 240e3) blob = await jpg(draw(900), .5);
  if (!blob || blob.size > PHOTO_MAX - 100) throw 0;
  return { id: randomId(10), blob, w, h, th, url: URL.createObjectURL(blob) };
}
$('#chat-file').onchange = async e => { const f = e.target.files?.[0]; if (!f) return; try { setDraft(await shrink(f)); $('#chat-text').focus(); } catch { setDraft(null); toast('Deze foto kon niet gelezen worden'); } };
$('#chat-draft-x').onclick = () => setDraft(null);
$('#chat-form').onsubmit = async e => {
  e.preventDefault();
  const text = $('#chat-text').value.trim().slice(0, 500), ph = photoDraft;
  if (!text && !ph) return;
  const m = { id: randomId(10), from: { id: S.me.id, name: S.me.name, color: S.me.color }, t: Date.now(), text, img: ph ? { id: ph.id, w: ph.w, h: ph.h, th: ph.th } : null, pend: true };
  $('#chat-text').value = '';
  if (ph) { await keepPhoto(ph.id, ph.blob); photoUrl.set(ph.id, ph.url); photoDraft = null; setDraft(null); }
  chat.set(m.id, m); saveChat(); renderChat(true);
  await publishMsg(m);
  // De tekst zelf gaat niet naar de meldingenserver: alleen dat er een bericht is, en van wie.
  pushPost('/alarm', { alarm: 'm-' + m.id, title: `💬 Bericht van ${S.me.name}`, body: ph ? 'Met een foto. Tik om te kijken.' : 'Tik om te lezen.' });
  if (!clients.some(c => c.connected)) toast('Geen bereik: het bericht gaat weg zodra er weer verbinding is');
};
$('#chat-list').addEventListener('click', e => {
  const del = e.target.closest('[data-del]')?.dataset.del, ph = e.target.closest('.ph')?.dataset.img;
  if (del) {
    const m = chat.get(del); if (!m || m.from.id !== S.me.id || !confirm('Dit bericht verwijderen voor iedereen?')) return;
    if (m.img) { for (const c of clients) if (c.connected) c.publish(`${base}/p/${m.img.id}`, '', { retain: true, qos: 1 }); dropPhoto(m.img.id); }
    const tomb = { id: m.id, from: { id: S.me.id }, t: m.t, del: true }; chat.set(m.id, tomb); saveChat(); renderChat(); send(`c/${m.id}`, tomb, true, CHAT_EXPIRY);
  } else if (ph && photoUrl.has(ph)) { $('#viewer-img').src = photoUrl.get(ph); $('#viewer').hidden = false; }
});
$('#viewer').onclick = () => { $('#viewer').hidden = true; };
// Toetsenbord op de telefoon: houd het invoerveld in beeld.
window.visualViewport?.addEventListener('resize', () => { const kb = view === 'chat' && innerHeight - visualViewport.height > 120; document.body.style.height = kb ? visualViewport.height + 'px' : ''; if (kb) { scrollTo(0, 0); const el = $('#chat-list'); el.scrollTop = el.scrollHeight; } });

// ---------- groep & instellingen ----------
const inviteUrl = () => `${location.origin}${location.pathname}${S.code === DEFAULT_GROUP ? '' : '#g=' + S.code}`;
function renderGroup() {
  $('#in-name').value = S.me.name; $('#sw-share').checked = S.share; $('#sw-sim').checked = S.sim;
  $('#colors').innerHTML = COLORS.map(c => `<button style="background:${c}" data-c="${c}" class="${c === S.me.color ? 'sel' : ''}" aria-label="kleur"></button>`).join('');
  $('#code-show').textContent = location.host + (S.code === DEFAULT_GROUP ? '' : ' (besloten groep)');
  try { const q = window.qrcode(0, 'M'); q.addData(inviteUrl()); q.make(); $('#qr').innerHTML = q.createSvgTag({ cellSize: 4, margin: 2, scalable: true }); } catch { $('#qr').hidden = true; }
  renderNotif();
}
$('#in-name').onchange = e => { const v = e.target.value.trim(); if (!v) return; S.me.name = v; store.set('me', S.me); publishMe(true); };
$('#colors').addEventListener('click', e => { const c = e.target.dataset.c; if (!c) return; S.me.color = c; store.set('me', S.me); renderGroup(); publishMe(true); });
$('#sw-share').onchange = e => { S.share = e.target.checked; store.set('share', S.share); publishMe(true); };
$('#sw-sim').onchange = e => { S.sim = e.target.checked; store.del?.('sim'); S.pos = null; tr.last = null; startGeo(); renderSpeed(); publishMe(true); toast(S.sim ? 'Testmodus aan: de groep ziet een gespeelde plek, tot je de app sluit' : 'Testmodus uit'); };
// Zonder meldingen hoor je een alarm alleen met de app open op het scherm: dat zeggen we op het openingsscherm.
function renderNotif() {
  const el = $('#notif'), ok = pushState === 'ok', busy = pushState === '', off = pushState === 'uit';
  $('#btn-notif').hidden = ok || busy; $('#btn-notif').textContent = off ? '🔔 Meldingen toestaan' : '🔔 Meldingen opnieuw proberen';
  $('#btn-ptest').hidden = !ok;
  $('#notif-state').hidden = busy; $('#notif-state').textContent = ok ? 'Meldingen staan aan op dit toestel.' : off ? 'Meldingen staan uit: je hoort een alarm alleen als de app open op je scherm staat.' : pushState;
  if (ok || busy || !S.me) return void (el.hidden = true);
  const can = off || window.Notification?.permission === 'granted';
  $('#notif-title').textContent = off ? '🔔 Meldingen staan uit' : '🔔 Meldingen werken nog niet';
  $('#notif-go').hidden = !can; $('#notif-go').textContent = off ? 'Zet meldingen aan' : 'Probeer opnieuw';
  $('#notif-text').textContent = 'Je hoort een alarm nu alleen als de app open op je scherm staat. ' + (off ? 'Met meldingen gaat je telefoon ook af als hij in je zak zit.' : pushState);
  el.hidden = false;
}
$('#btn-notif').onclick = $('#notif-go').onclick = async () => {
  if (window.Notification?.permission === 'default') await Notification.requestPermission().catch(() => { });
  const ok = await syncPush();
  toast(ok ? 'Meldingen staan aan' : pushState === 'uit' ? 'Meldingen zijn niet toegestaan' : 'Meldingen aanzetten lukte niet');
};
$('#btn-ptest').onclick = async () => {
  const r = await pushPost('/test', {});
  if (r?.error === 'niet aangemeld') { await syncPush(); return toast('Dit toestel was nog niet aangemeld. Probeer het nu nog eens.'); }
  toast(r?.ok ? 'Testmelding verstuurd: hij verschijnt binnen enkele seconden' : `Testmelding mislukt${r?.status ? ' (code ' + r.status + ')' : ': geen verbinding met de meldingenserver'}`);
};
$('#btn-copy').onclick = async () => { try { await navigator.clipboard.writeText(inviteUrl()); toast('Link gekopieerd'); } catch { toast(inviteUrl()); } };
$('#btn-share').onclick = async () => { const data = { title: 'Pistemaatjes', text: 'Doe mee met onze groep in Pistemaatjes (Montafon):', url: inviteUrl() }; if (navigator.share) navigator.share(data).catch(() => { }); else $('#btn-copy').click(); };
$('#btn-leave').onclick = async () => {
  // eigen gegevens bij de berichtendiensten wissen voordat je de groep verlaat
  for (const c of clients) if (c.connected) c.publish(`${base}/m/${S.me.id}`, '', { retain: true, qos: 1 });
  await Promise.all([new Promise(r => setTimeout(r, 700)), pushPost('/unsub', {}), navigator.serviceWorker?.ready.then(r => r.pushManager?.getSubscription()).then(s => s?.unsubscribe()).catch(() => { })]);
  store.del('me'); store.del('rsvp'); store.del('stats'); store.del('chat'); store.del('chatRead'); await window.caches?.delete('pm-foto').catch(() => { }); location.reload();
};
$('#btn-wake').onclick = toggleWake;
$('#btn-offline').onclick = async e => {
  const btn = e.currentTarget;
  if (!navigator.serviceWorker?.controller) return toast('Open de app eerst opnieuw; dan kan de kaart bewaard worden');
  const tiles = [], rad = Math.PI / 180;
  for (let z = 12; z <= 15; z++) {
    const X = lon => Math.floor((lon + 180) / 360 * 2 ** z), Y = lat => Math.floor((1 - Math.log(Math.tan(lat * rad) + 1 / Math.cos(lat * rad)) / Math.PI) / 2 * 2 ** z);
    for (let x = X(AREA[0][1]); x <= X(AREA[1][1]); x++) for (let y = Y(AREA[1][0]); y <= Y(AREA[0][0]); y++) tiles.push(`https://${'abc'[Math.abs(x + y) % 3]}.tile.opentopomap.org/${z}/${x}/${y}.png`);
  }
  btn.disabled = true; let done = 0, fail = 0;
  const next = async () => { while (tiles.length) { const u = tiles.pop(); try { const r = await fetch(u, { mode: 'cors' }); if (!r.ok) fail++; } catch { fail++; } done++; if (done % 10 === 0) btn.textContent = `Bezig… ${done} kaartdelen`; } };
  await Promise.all([next(), next(), next()]);
  btn.disabled = false; btn.textContent = fail ? `⬇️ Bergkaart bewaren (${fail} mislukt, probeer opnieuw)` : '✓ Bergkaart bewaard voor zonder bereik';
};
$('#btn-log').onclick = async () => {
  if (!fixLog.length) return toast('Nog geen metingen in deze sessie');
  const csv = 'tijd,lat,lon,hoogte,nauwkeurigheid,snelheid_ms,filter\n' + fixLog.map(r => r.join(',')).join('\n');
  try { await navigator.clipboard.writeText(csv); toast(`${fixLog.length} metingen gekopieerd`); } catch { toast('Kopiëren lukte niet'); }
};

// ---------- installeren ----------
let deferredInstall;
const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
function renderInstall() {
  const el = $('#install'); if (standalone || store.get('noinstall', false)) return void (el.hidden = true);
  if (deferredInstall) { $('#install-text').textContent = 'Dan opent hij als een gewone app, ook zonder bereik.'; $('#install-go').hidden = false; }
  else if (ios) $('#install-text').innerHTML = 'Open deze pagina in <b>Safari</b>, tik op de deel-knop <b>⬆️</b> onderaan en kies <b>"Zet op beginscherm"</b>.';
  else $('#install-text').innerHTML = 'Tik in je browser op het menu <b>⋮</b> en kies <b>"App installeren"</b> of <b>"Toevoegen aan startscherm"</b>.';
  el.hidden = false;
}
addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferredInstall = e; renderInstall(); });
addEventListener('appinstalled', () => { $('#install').hidden = true; });
$('#install-go').onclick = async () => { if (!deferredInstall) return; deferredInstall.prompt(); await deferredInstall.userChoice.catch(() => { }); deferredInstall = null; $('#install').hidden = true; };
$('#install-x').onclick = () => { store.set('noinstall', true); $('#install').hidden = true; };

// ---------- navigatie ----------
function show(v) {
  $$('.view').forEach(x => x.classList.toggle('active', x.id === 'v-' + v));
  $$('#tabs button').forEach(b => b.classList.toggle('active', b.dataset.v === v));
  view = v; setGeoMode(v === 'snelheid' ? 'vol' : 'zuinig'); syncWake();
  if (v === 'kaart' || v === 'alarm') { // één kaart: klein op het openingsscherm, groot op het kaartscherm
    initMap(); const host = v === 'alarm' ? $('#home-map') : $('#v-kaart'), el = $('#map');
    if (el.parentNode !== host) host.prepend(el);
    map?.invalidateSize(false); // meteen de nieuwe maat, anders zoomt een route vanaf het openingsscherm veel te ver uit
    setTimeout(() => { map?.invalidateSize(); if (v === 'alarm') fitGroup(); }, 60);
  }
  if (v === 'berg') loadWeather();
  if (v === 'apres') renderPlayer();
  if (v === 'groep') renderGroup();
  renderChat(v === 'chat');
}
$$('#tabs button').forEach(b => b.onclick = () => show(b.dataset.v));
$('#home-map-open').onclick = () => show('kaart');
$('#btn-groep').onclick = () => show('groep');

// ---------- start ----------
async function start() {
  store.set('me', S.me);
  S.group = await deriveGroup(S.code);
  S.members.set(S.me.id, myState());
  renderGroup(); renderMembers(); renderSpeed(); renderPlayer(); renderAlarm(); renderInstall(); renderChat();
  connect(); startGeo(); syncPush(); renderNotif(); show(view);
  navigator.getBattery?.().then(b => { const u = () => S.bat = Math.round(b.level * 100); u(); b.onlevelchange = u; }).catch(() => { });
}
async function boot() {
  try { D = await fetch('data/montafon.json').then(r => r.json()); } catch { toast('Kaartgegevens konden niet geladen worden'); }
  slopePois = D.pois.filter(p => p.s);
  const hashCode = normCode((location.hash.match(/g=([^&]+)/) || [])[1]);
  S.code = hashCode.length >= 12 ? hashCode : DEFAULT_GROUP;
  if (S.me?.name) return start();
  $('#ob-name').value = '';
  $('#onboard').hidden = false;
  $('#ob-go').onclick = () => {
    const name = $('#ob-name').value.trim();
    if (!name) return toast('Vul je naam in');
    audio();
    S.me = { id: S.me?.id || randomId(10), name, color: S.me?.color || COLORS[Math.floor(Math.random() * COLORS.length)] };
    $('#onboard').hidden = true; start();
  };
}
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) navigator.serviceWorker.register('sw.js').catch(() => { });
boot();
window.__pm = { S, tr, clients }; // voor testen in de console

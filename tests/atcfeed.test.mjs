// שירות התרגום וההגשה של תמלול קשר המגדל (ops/atc/feed)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFeed } from '../ops/atc/feed/feed.mjs';

const fakeProxy = async () => ({ ok: true, json: async () => ({ ac: [
  { flight: 'ELY001  ', t: 'B789', r: '4X-EDF', alt_baro: 2500, lat: 32.1, lon: 34.7 },
  { flight: 'WZZ907E', t: 'A21N', alt_baro: 'ground', lat: 32.0, lon: 34.88 },
] }) });

async function start(opts = {}) {
  const f = createFeed({ token: 'secret-token', proxyUrl: 'https://proxy.test/', fetchImpl: fakeProxy, log: () => {}, ...opts });
  await new Promise(r => f.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${f.server.address().port}`;
  return { ...f, base, close: () => new Promise(r => f.server.close(r)) };
}
const post = (base, body, token = 'secret-token') => fetch(`${base}/ingest`, {
  method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify(body) });

test('ingest: בלי טוקן נכון – 401', async () => {
  const s = await start();
  try {
    assert.equal((await post(s.base, { text: 'x' }, 'wrong')).status, 401);
    assert.equal((await post(s.base, { text: 'x' }, '')).status, 401);
    assert.equal(s.items.length, 0);
  } finally { await s.close(); }
});

test('ingest: מתרגם, משייך למטוס ברדאר ומחזיר בפיד', async () => {
  const s = await start();
  try {
    const r = await post(s.base, { t: 1700000000000, dur: 3.2, text: 'El Al zero zero one, runway three zero, cleared to land.', logprob: -0.3, nsp: 0.01 });
    assert.equal(r.status, 200);
    const feed = await (await fetch(`${s.base}/feed`)).json();
    assert.equal(feed.items.length, 1);
    const it = feed.items[0];
    assert.equal(it.callsign, 'ELY001');
    assert.equal(it.match, 'exact');
    assert.equal(it.from, 'atc');
    assert.equal(it.he, 'מסלול 30, מאושר לנחות');
    assert.deepEqual(it.plane, { type: 'B789', altM: 762, distKm: 20 });
    assert.equal(feed.active, true);
  } finally { await s.close(); }
});

test('ingest: הזיה של Whisper ("thank you") לא נכנסת לפיד', async () => {
  const s = await start();
  try {
    await post(s.base, { text: 'Thank you.' });
    await post(s.base, { text: '   ' });
    assert.equal(s.items.length, 0);
  } finally { await s.close(); }
});

test('feed: since מחזיר רק חדשים, עובד גם תחת /atc, ועם CORS לאתר', async () => {
  const s = await start();
  try {
    await post(s.base, { text: 'wizz air nine zero seven echo hold short runway two six' });
    await post(s.base, { text: 'hold short runway two six wizz air nine zero seven echo' });
    const r = await fetch(`${s.base}/atc/feed?since=1`);
    assert.equal(r.headers.get('access-control-allow-origin'), 'https://ackerme.github.io');
    const j = await r.json();
    assert.deepEqual(j.items.map(i => [i.id, i.from]), [[2, 'pilot']]);
    assert.equal((await fetch(`${s.base}/atc/healthz`)).status, 200);
    assert.equal((await fetch(`${s.base}/nope`)).status, 404);
  } finally { await s.close(); }
});

test('feed: שומר רק את ה-N האחרונים', async () => {
  const s = await start({ keep: 3 });
  try {
    for (let i = 0; i < 5; i++) await post(s.base, { text: `squawk one two three ${i}` });
    assert.deepEqual(s.items.map(i => i.id), [3, 4, 5]);
  } finally { await s.close(); }
});

test('demand: want=true רק כשמישהו לחץ האזנה (listen=1) ב-45 השניות האחרונות', async () => {
  let t = 1_000_000;
  const s = await start({ now: () => t });
  try {
    assert.equal((await (await fetch(`${s.base}/demand`)).json()).want, false);
    await fetch(`${s.base}/feed`);                                   // סתם פתיחת העמוד – לא מפעיל תמלול
    assert.equal((await (await fetch(`${s.base}/demand`)).json()).want, false);
    await fetch(`${s.base}/feed?listen=1`);
    assert.equal((await (await fetch(`${s.base}/demand`)).json()).want, true);
    t += 46_000;
    assert.equal((await (await fetch(`${s.base}/atc/demand`)).json()).want, false);
  } finally { await s.close(); }
});

test('ingest: משפט שהתבניות לא כיסו נשלח לתרגום מכונה עם הסוד; משפט מלא – לא', async () => {
  const sent = [];
  const fetchImpl = async (url, opts) => {
    if (String(url).endsWith('/translate')) { sent.push({ h: opts.headers['X-Atc-Token'], b: JSON.parse(opts.body).text }); return { ok: true, json: async () => ({ he: 'זהירות, ציפורים בגישה הסופית' }) }; }
    return fakeProxy();
  };
  const s = await start({ fetchImpl, translateToken: 'mt-secret' });
  try {
    await post(s.base, { text: 'caution birds reported on final' });
    await post(s.base, { text: 'El Al zero zero one runway three zero cleared to land' });
    assert.deepEqual(sent, [{ h: 'mt-secret', b: 'caution birds reported on final' }]);
    assert.equal(s.items[0].mt, 'זהירות, ציפורים בגישה הסופית');
    assert.equal(s.items[1].mt, null);
  } finally { await s.close(); }
});

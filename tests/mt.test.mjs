// /translate – תרגום מכונה לתמלול קשר המגדל (natbag-proxy)
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { translateRoute, _resetCache } from '../natbag-aws/src/proxy/mt.mjs';

const env = { ATC_TOKEN_PARAM: '/natbag/atc/token', STATS_TABLE: 'natbag-watch', MT_DAILY_CHARS: '100' };
function deps(over = {}) {
  const calls = { reserve: [], translate: [] };
  return { calls, d: {
    getToken: async () => 'sekret',
    reserve: async (date, n, cap) => { calls.reserve.push([date, n, cap]); return true; },
    translate: async t => { calls.translate.push(t); return 'תרגום'; },
    ...over,
  } };
}
const ev = (body, token = 'sekret') => ({ headers: { 'X-Atc-Token': token }, body: JSON.stringify(body) });
beforeEach(() => _resetCache());

test('בלי סוד נכון – 401, ולא נוגע במונה ובתרגום', async () => {
  const { d, calls } = deps();
  assert.equal((await translateRoute(ev({ text: 'hi' }, 'wrong'), { deps: d, env })).statusCode, 401);
  _resetCache();
  assert.equal((await translateRoute({ headers: {}, body: '{"text":"hi"}' }, { deps: d, env })).statusCode, 401);
  assert.equal(calls.reserve.length + calls.translate.length, 0);
});

test('תקין – מתרגם, וסופר את התווים במונה של היום (שעון ישראל)', async () => {
  const { d, calls } = deps();
  const r = await translateRoute(ev({ text: 'caution birds' }), { deps: d, env, now: Date.UTC(2026, 11, 28, 22, 30) });
  assert.equal(r.statusCode, 200);
  assert.deepEqual(JSON.parse(r.body), { he: 'תרגום' });
  assert.deepEqual(calls.reserve, [['2026-12-29', 13, 100]]);
});

test('התקרה היומית נוצלה – 429 בלי לתרגם', async () => {
  const { d, calls } = deps({ reserve: async () => false });
  assert.equal((await translateRoute(ev({ text: 'x' }), { deps: d, env })).statusCode, 429);
  assert.equal(calls.translate.length, 0);
});

test('טקסט ריק / ארוך מדי / JSON שבור', async () => {
  const { d } = deps();
  assert.equal((await translateRoute(ev({ text: '' }), { deps: d, env })).statusCode, 400);
  assert.equal((await translateRoute(ev({ text: 'x'.repeat(501) }), { deps: d, env })).statusCode, 413);
  assert.equal((await translateRoute({ headers: { 'x-atc-token': 'sekret' }, body: '{' }, { deps: d, env })).statusCode, 400);
});

test('לא מופעל (staging, בלי הגדרות) – 404', async () => {
  assert.equal((await translateRoute(ev({ text: 'x' }), { deps: deps().d, env: {} })).statusCode, 404);
});

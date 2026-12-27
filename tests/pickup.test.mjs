// "מתי לצאת לאסוף" – החישובים
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const P = createRequire(import.meta.url)('../pickup-core.js');
const MIN = 60e3;

test('ilToMs: שעון ישראל → UTC, בחורף ובקיץ', () => {
  assert.equal(new Date(P.ilToMs('2026-12-27T14:05:00')).toISOString(), '2026-12-27T12:05:00.000Z');   // חורף +2
  assert.equal(new Date(P.ilToMs('2026-07-01T14:05:00')).toISOString(), '2026-07-01T11:05:00.000Z');   // קיץ +3
  assert.ok(isNaN(P.ilToMs(null)));
});

test('parseQuery: מספר טיסה, ספרות בלבד, אות קריאה', () => {
  assert.deepEqual(P.parseQuery('ly 001'), { iata: 'LY', digits: '1' });
  assert.deepEqual(P.parseQuery('580'), { iata: null, digits: '580' });
  assert.deepEqual(P.parseQuery('W6 2311'), { iata: 'W6', digits: '2311' });
  assert.deepEqual(P.parseQuery('ELY001'), { icao: 'ELY', digits: '1' });
  assert.equal(P.parseQuery('hello'), null);
});

const now = P.ilToMs('2026-12-27T14:00:00');
const board = [
  { iata: 'LY', icao: 'ELY', digits: '1', dir: 'A', sched: '2026-12-27T15:00:00', est: '2026-12-27T15:10:00', statusEn: 'DELAYED', terminal: '3' },
  { iata: 'LY', icao: 'ELY', digits: '1', dir: 'D', sched: '2026-12-27T17:00:00' },
  { iata: 'W6', icao: 'WZZ', digits: '1', dir: 'A', sched: '2026-12-27T14:20:00' },
  { iata: 'LY', icao: 'ELY', digits: '1', dir: 'A', sched: '2026-12-28T15:00:00' },
];

test('arrivalsFor: רק נחיתות, של החברה שהוקלדה, הקרובה קודם', () => {
  const a = P.arrivalsFor(board, P.parseQuery('LY1'), now);
  assert.equal(a.length, 2);
  assert.equal(a[0].sched, '2026-12-27T15:00:00');
  assert.equal(P.arrivalsFor(board, P.parseQuery('1'), now)[0].iata, 'W6');        // בלי חברה – הכי קרוב בזמן
  assert.equal(P.arrivalsFor(board, P.parseQuery('ELY001'), now).length, 2);
});

test('landingEstimate: נחת / על הקרקע / ברדאר / לפי הלוח / בוטל', () => {
  const f = board[0];
  assert.equal(P.landingEstimate({ ...f, statusEn: 'LANDED' }, null, now).source, 'landed');
  assert.equal(P.landingEstimate({ ...f, statusEn: 'CANCELED' }, null, now).source, 'canceled');
  assert.deepEqual(P.landingEstimate(f, null, now), { t: P.ilToMs(f.est), source: 'board' });
  // על הקרקע בנתב"ג
  assert.equal(P.landingEstimate(f, { lat: 32.0, lon: 34.88, alt_baro: 'ground', gs: 10 }, now).source, 'ground');
  // 50 ק"מ מנתב"ג, 400 קשר → בערך 8 דקות
  const r = P.landingEstimate(f, { lat: 32.45, lon: 34.88, alt_baro: 9000, gs: 400 }, now);
  assert.equal(r.source, 'radar');
  assert.ok(r.t - now >= 6 * MIN && r.t - now <= 10 * MIN, `${(r.t - now) / MIN} דקות`);
  assert.equal(r.altM, 2743);
  // 1000 ק"מ, 450 קשר → (900/833)*60+15 ≈ 80 דקות
  const far = P.landingEstimate(f, { lat: 41.0, lon: 34.88, alt_baro: 37000, gs: 450 }, now);
  assert.ok(Math.abs((far.t - now) / MIN - 80) < 3);
  // מטוס עם אותו מספר אבל 5 שעות מזמן הלוח – לא הטיסה הזו
  const wrong = P.landingEstimate({ ...f, est: '2026-12-27T20:00:00' }, { lat: 32.45, lon: 34.88, alt_baro: 9000, gs: 400 }, now);
  assert.equal(wrong.source, 'board');
});

test('exitPlan: ישראלי עם מזוודות ~51 דק\', בלי מזוודות ~31, זר בשעת עומס ארוך יותר', () => {
  const land = P.ilToMs('2026-12-27T15:00:00');
  const a = P.exitPlan(land, { bags: true });
  assert.equal((a.exitT - land) / MIN, 51);
  assert.deepEqual(a.steps.map(s => s.key), ['land', 'gate', 'off', 'passport', 'bags', 'out']);
  assert.equal((P.exitPlan(land, { bags: false }).exitT - land) / MIN, 31);
  const night = P.exitPlan(P.ilToMs('2026-12-27T23:30:00'), { bags: true, foreign: true });
  assert.equal(night.peak, true);
  assert.equal((night.exitT - P.ilToMs('2026-12-27T23:30:00')) / MIN, 76);
  // הזמנים מצטברים
  for (let i = 1; i < a.steps.length; i++) assert.ok(a.steps[i].t >= a.steps[i - 1].t);
});

test('leaveAt + driveMinutesFrom', () => {
  const exit = P.ilToMs('2026-12-27T15:51:00');
  assert.equal(new Date(P.leaveAt(exit, 30)).toISOString(), '2026-12-27T13:16:00.000Z');   // 15:16 בישראל
  const jlm = P.driveMinutesFrom(31.7683, 35.2137);     // ירושלים ~40 ק"מ אוויר
  assert.ok(jlm >= 50 && jlm <= 65, String(jlm));
  assert.equal(P.driveMinutesFrom(32.0, 34.88), 10);    // ליד השדה – מינימום
});

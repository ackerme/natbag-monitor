// המתרגם של שפת הפיקוח – משפטים אמיתיים בסגנון נתב"ג
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalize, findCallsign, translate } from '../ops/atc/feed/translate.mjs';

const radar = [{ cs: 'ELY001' }, { cs: 'ELY582' }, { cs: 'WZZ907E' }, { cs: 'ISR123' }, { cs: 'RYR4AB' }, { cs: 'DLH686' }];

test('normalize: מילים לספרות, תדרים, אלפים, FL', () => {
  assert.equal(normalize('El Al zero zero one, runway three zero'), 'elal 001 runway 30');
  assert.equal(normalize('contact tower one one eight decimal two'), 'contact tower 118.2');
  assert.equal(normalize('descend five thousand five hundred feet'), 'descend 5500 feet');
  assert.equal(normalize('climb flight level two four zero'), 'climb FL240');
  assert.equal(normalize('niner tree fife'), '935');
  assert.equal(normalize('squawk seven seven zero zero'), 'squawk 7700');
  // Whisper מוסיף פיסוק; נקודה נשמרת רק בין ספרות
  assert.equal(normalize('Contact tower 118.2. Good day.'), 'contact tower 118.2 good day');
});

test('findCallsign: מדויק, עם אות בסוף, וטעות של ספרה אחת', () => {
  assert.equal(findCallsign(normalize('el al zero zero one'), radar).callsign, 'ELY001');
  const w = findCallsign(normalize('wizz air nine zero seven echo'), radar);
  assert.deepEqual([w.callsign, w.match], ['WZZ907E', 'exact']);
  // שמע 581, ברדאר יש רק 582 – מתקן ומסמן "fuzzy"
  const f = findCallsign(normalize('el al five eight one'), radar);
  assert.deepEqual([f.callsign, f.match], ['ELY582', 'fuzzy']);
  // לא ברדאר – משאיר את מה שנשמע
  const n = findCallsign(normalize('israir four five six'), radar);
  assert.deepEqual([n.callsign, n.match], ['ISR456', 'none']);
  assert.equal(findCallsign(normalize('runway three zero'), radar), null);
});

test('translate: אישור נחיתה מהפקח, עם רוח', () => {
  const r = translate('El Al zero zero one, wind two niner zero degrees one two knots, runway three zero cleared to land', radar);
  assert.equal(r.callsign, 'ELY001');
  assert.equal(r.from, 'atc');
  assert.equal(r.he, 'רוח מ-290 מעלות, 12 קשר, מסלול 30, מאושר לנחות');
  assert.equal(r.confidence, 'high');
});

test('translate: חזרה של הטייס (אות קריאה בסוף)', () => {
  const r = translate('cleared to land runway three zero, El Al zero zero one', radar);
  assert.equal(r.from, 'pilot');
  assert.equal(r.he, 'מאושר לנחות במסלול 30');
});

test('translate: העברת תדר, טיפוס, פנייה, squawk', () => {
  assert.equal(translate('wizzair nine zero seven echo contact approach one two zero decimal five', radar).he, 'עבור לתדר הגישה, 120.5');
  assert.equal(translate('Lufthansa six eight six climb and maintain flight level two four zero', radar).he, 'טפס לגובה טיסה 240');
  assert.equal(translate('israir one two three turn left heading two seven zero descend four thousand feet', radar).he,
               'פנה שמאלה לכיוון 270, רד ל-4,000 רגל');
  assert.equal(translate('ryanair four alfa bravo squawk four five two one', radar).he, 'הגדר משדר-מענה (squawk) 4521');
});

test('translate: קרקע – המתנה לפני מסלול, היכנס והמתן, המראה', () => {
  assert.equal(translate('El Al five eight two hold short runway two six', radar).he, 'המתן לפני מסלול 26');
  assert.equal(translate('El Al five eight two runway two six line up and wait', radar).he, 'מסלול 26, היכנס והמתן');
  assert.equal(translate('El Al five eight two wind calm runway two six cleared for takeoff', radar).he, 'אין רוח, מסלול 26, מאושר להמריא');
});

test('translate: גישה מוחמצת וגישת ILS', () => {
  assert.equal(translate('El Al zero zero one go around', radar).he, 'גישה מוחמצת – לבצע הקפה (go-around)');
  assert.equal(translate('El Al zero zero one cleared ILS approach runway one two', radar).he, 'מאושר לגישת ILS למסלול 12');
});

test('translate: מילה לא מוכרת נשארת באנגלית, והוודאות יורדת', () => {
  const r = translate('El Al zero zero one cleared to land runway three zero caution birds reported on final', radar);
  assert.match(r.he, /^מאושר לנחות במסלול 30, \[/);
  assert.match(r.he, /birds/);
  assert.notEqual(r.confidence, 'high');
});

test('translate: בלי אף תבנית – he=null, ודאות נמוכה', () => {
  const r = translate('the coffee machine on the fourth floor is broken', radar);
  assert.equal(r.he, null);
  assert.equal(r.confidence, 'low');
});

test('translate: ביטוי שחוזר ברצף מוצג פעם אחת', () => {
  const r = translate('runway two one cleared to land cleared to land cleared to land cleared to land', []);
  assert.equal(r.he, 'מסלול 21, מאושר לנחות');
});

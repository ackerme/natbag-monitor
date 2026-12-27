/* pickup-core.js – "מתי לצאת לאסוף": החישובים (בלי DOM; נבדק ב-tests/pickup.test.mjs)
 *
 *  1. landingEstimate – מתי המטוס נוחת באמת: נחת כבר (לוח) → על הקרקע בנתב"ג (רדאר) → בדרך (רדאר: מרחק ומהירות) → לפי הלוח
 *  2. exitPlan       – מתי הנוסע יוצא מהטרמינל: הסעה לשער, ירידה מהמטוס, ביקורת גבולות, מזוודות, הליכה ליציאה
 *  3. leaveAt        – מתי לצאת מהבית, לפי זמן הנסיעה
 * הזמנים הם הערכה. השלב הבא: ללמוד אותם מדיווחי "הנוסע יצא" של המשתמשים.
 */
(function (root) {
  "use strict";
  var TLV = { lat: 32.0055, lon: 34.8854 }, MIN = 60e3, D = Math.PI / 180;

  function haversineKm(lat1, lon1, lat2, lon2) {
    var a = Math.pow(Math.sin((lat2 - lat1) * D / 2), 2) +
            Math.cos(lat1 * D) * Math.cos(lat2 * D) * Math.pow(Math.sin((lon2 - lon1) * D / 2), 2);
    return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(a)));
  }

  /** ההפרש של שעון ישראל מ-UTC (דקות) ברגע נתון – כולל שעון קיץ */
  function israelOffsetMin(ms) {
    var parts = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Jerusalem", hourCycle: "h23",
      year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(new Date(ms));
    var g = {}; parts.forEach(function (p) { g[p.type] = p.value; });
    var asUtc = Date.UTC(+g.year, +g.month - 1, +g.day, +g.hour, +g.minute);
    return Math.round((asUtc - Math.floor(ms / MIN) * MIN) / MIN);
  }
  /** "2026-12-27T14:05:00" בשעון ישראל (כמו בלוח של רשות שדות התעופה) → epoch ms */
  function ilToMs(s) {
    if (!s) return NaN;
    var naive = Date.parse(String(s).slice(0, 19) + "Z");
    if (isNaN(naive)) return NaN;
    var t1 = naive - israelOffsetMin(naive) * MIN;                 // ניחוש ראשון
    return naive - israelOffsetMin(t1) * MIN;                       // תיקון סביב מעבר לשעון קיץ/חורף
  }
  function ilHour(ms) {
    return +new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Jerusalem", hour: "2-digit", hourCycle: "h23" }).format(new Date(ms));
  }

  /**
   * מה המשתמש הקליד → { iata, icao, digits }: "LY001" / "ly 1" / "580" / "ELY001" (אות קריאה)
   */
  function parseQuery(q) {
    var s = String(q || "").toUpperCase().replace(/[\s-]/g, "");
    var m = /^([A-Z]{3})(\d{1,4})[A-Z]?$/.exec(s);
    if (m) return { icao: m[1], digits: String(+m[2]) };
    m = /^([A-Z][A-Z0-9]|[0-9][A-Z])?(\d{1,5})$/.exec(s);
    if (!m || (m[1] && m[2].length > 4)) return null;
    return { iata: m[1] || null, digits: String(+m[2]) };
  }

  /** מתוך תשובת /flight: רק נחיתות שמתאימות לחברה שהוקלדה, הקרובות לעכשיו קודם */
  function arrivalsFor(matches, query, now) {
    return (matches || []).filter(function (f) {
      if (f.dir !== "A") return false;
      if (query && query.iata && f.iata !== query.iata) return false;
      if (query && query.icao && f.icao !== query.icao) return false;
      return true;
    }).sort(function (a, b) {
      return Math.abs(ilToMs(a.est || a.sched) - now) - Math.abs(ilToMs(b.est || b.sched) - now);
    });
  }

  var LANDED = /LANDED|נחת/, CANCELED = /CANCEL|מבוטל/;

  /**
   * מתי המטוס נוחת. flight = רשומה מהלוח, live = { lat, lon, alt_baro, gs } מהרדאר (או null).
   * מחזיר { t, source: landed|ground|radar|board|canceled, distKm?, altM? }
   */
  function landingEstimate(flight, live, now) {
    var status = String(flight.statusEn || "") + String(flight.statusHe || "");
    var boardT = ilToMs(flight.est || flight.sched);
    if (CANCELED.test(status)) return { t: boardT, source: "canceled" };
    if (LANDED.test(status)) return { t: Math.min(isNaN(boardT) ? now : boardT, now), source: "landed" };
    if (live && live.lat != null && live.lon != null) {
      var dist = haversineKm(live.lat, live.lon, TLV.lat, TLV.lon);
      if (live.alt_baro === "ground") {
        if (dist < 5) return { t: now, source: "ground", distKm: dist };
      } else if (live.gs > 80) {
        var kmh = live.gs * 1.852, min;
        // 100 הק"מ האחרונים (ירידה וגישה) – בערך רבע שעה; לפני זה – במהירות השיוט
        if (dist > 100) min = (dist - 100) / kmh * 60 + 15;
        else min = dist / ((kmh + 260) / 2) * 60 + (dist < 15 ? 1 : 3);
        var t = now + Math.max(1, Math.round(min)) * MIN;
        // מטוס עם אותו מספר אבל רחוק מאוד מהזמן שבלוח – כנראה טיסה אחרת; סומכים על הלוח
        if (isNaN(boardT) || Math.abs(t - boardT) < 3 * 60 * MIN)
          return { t: t, source: "radar", distKm: dist, altM: typeof live.alt_baro === "number" ? Math.round(live.alt_baro * 0.3048) : null };
      }
    }
    return { t: boardT, source: "board" };
  }

  /**
   * מהנחיתה עד שהנוסע בחוץ. opts: { bags: bool, foreign: bool, terminal: "1"|"3" }
   * דקות לכל שלב – הערכה שמרנית לנתב"ג; בשעות העומס (22:00–02:00, 04:00–07:00) ביקורת הגבולות ארוכה יותר.
   */
  function exitPlan(landT, opts) {
    opts = opts || {};
    var h = ilHour(landT), peak = h >= 22 || h < 2 || (h >= 4 && h < 7);
    var steps = [
      { key: "land", label: "נחיתה", min: 0 },
      { key: "gate", label: "המטוס מגיע לשער", min: opts.terminal === "1" ? 6 : 8 },
      { key: "off", label: "הנוסע יורד מהמטוס", min: 8 },
      { key: "passport", label: "ביקורת גבולות", min: (opts.foreign ? 25 : 10) + (peak ? 10 : 0) },
    ];
    if (opts.bags !== false) steps.push({ key: "bags", label: "איסוף מזוודות", min: 20 });
    steps.push({ key: "out", label: "יוצא מהטרמינל", min: 5 });
    var t = landT;
    steps.forEach(function (s) { t += s.min * MIN; s.t = t; });
    return { steps: steps, exitT: t, peak: peak, spreadMin: opts.bags !== false ? 15 : 10 };
  }

  /** מתי לצאת: להגיע 5 דקות לפני שהנוסע יוצא */
  function leaveAt(exitT, driveMin) { return exitT - (Math.max(0, driveMin || 0) + 5) * MIN; }

  /** זמן נסיעה משוער מנקודה לנתב"ג: קו אווירי × 1.35 (כבישים), 60 קמ"ש ממוצע, +5 דקות חניה, מעוגל ל-5 */
  function driveMinutesFrom(lat, lon) {
    var km = haversineKm(lat, lon, TLV.lat, TLV.lon) * 1.35;
    return Math.max(10, Math.round((km / 60 * 60 + 5) / 5) * 5);
  }

  var api = { TLV: TLV, haversineKm: haversineKm, israelOffsetMin: israelOffsetMin, ilToMs: ilToMs, ilHour: ilHour,
              parseQuery: parseQuery, arrivalsFor: arrivalsFor, landingEstimate: landingEstimate, exitPlan: exitPlan,
              leaveAt: leaveAt, driveMinutesFrom: driveMinutesFrom };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.Pickup = api;
})(typeof globalThis !== "undefined" ? globalThis : this);

// translate.mjs – מתרגם את שפת הפיקוח (באנגלית) לעברית, ומזהה את המטוס לפי הרדאר.
//
// למה תבניות ולא מודל תרגום: שפת הפיקוח קבועה מאוד (ICAO phraseology). "cleared to land runway 30" תמיד
// אומר אותו דבר, ולכן תבנית מתרגמת אותו בדיוק, בלי "לנחש". מה שלא מתאים לאף תבנית – נשאר באנגלית ומסומן.
//
//   1. normalize   – מילים למספרים ("three zero" → 30, "one one eight decimal two" → 118.2, "flight level two four zero" → FL240)
//   2. findCallsign – "el al zero zero one" → ELY001, ובדיקה מול המטוסים שברדאר עכשיו (גם עם טעות של ספרה אחת)
//   3. translate   – תבניות → עברית, ורמת ודאות לפי כמה מהמשפט כוסה בתבניות

// ───────── מספרים ─────────
const DIGIT = { zero: "0", oh: "0", one: "1", wun: "1", two: "2", too: "2", three: "3", tree: "3", four: "4", fower: "4",
  five: "5", fife: "5", six: "6", seven: "7", eight: "8", ait: "8", nine: "9", niner: "9" };
const PHONETIC = { alfa: "A", alpha: "A", bravo: "B", charlie: "C", delta: "D", echo: "E", foxtrot: "F", golf: "G", hotel: "H",
  india: "I", juliet: "J", juliett: "J", kilo: "K", lima: "L", mike: "M", november: "N", oscar: "O", papa: "P", quebec: "Q",
  romeo: "R", sierra: "S", tango: "T", uniform: "U", victor: "V", whiskey: "W", xray: "X", "x-ray": "X", yankee: "Y", zulu: "Z" };
const HEB_LETTER = { A: "אלפא", B: "בראבו", C: "צ'רלי", D: "דלתא", E: "אקו", F: "פוקסטרוט", G: "גולף", H: "הוטל", I: "אינדיה",
  J: "ג'ולייט", K: "קילו", L: "לימה", M: "מייק", N: "נובמבר", O: "אוסקר", P: "פאפא", Q: "קבק", R: "רומיאו", S: "סיירה",
  T: "טנגו", U: "יוניפורם", V: "ויקטור", W: "וויסקי", X: "אקס-ריי", Y: "יאנקי", Z: "זולו" };

/**
 * טקסט מהתמלול → טקסט מנורמל: אותיות קטנות, ספרות מחוברות, "decimal" → נקודה, אלפים ומאות, FL.
 */
export function normalize(text) {
  let s = ` ${String(text || "").toLowerCase().replace(/[^a-z0-9.\s-]/g, " ").replace(/(?<!\d)\.|\.(?!\d)/g, " ").replace(/\s+/g, " ")} `;
  s = s.replace(/\bel al\b|\belal\b|\bell al\b/g, "elal").replace(/\bsun d or\b|\bsun dor\b/g, "sundor").replace(/\bwizz air\b|\bwiz air\b/g, "wizzair")
       .replace(/\bx ray\b/g, "xray").replace(/\bfl\b/g, "flight level").replace(/\bfeet\b|\bft\b/g, "feet");
  // מילים לספרות
  s = s.split(" ").map(w => DIGIT[w] ?? w).join(" ");
  // "1 1 8 decimal 2" → "118.2"
  s = s.replace(/(\d(?: \d)*) (?:decimal|point|dot) (\d(?: \d)*)/g, (_, a, b) => `${a.replace(/ /g, "")}.${b.replace(/ /g, "")}`);
  // "5 thousand 5 hundred" → 5500, "3 thousand" → 3000, "1 1 thousand" → 11000
  s = s.replace(/(\d(?: \d)?) thousand(?: (\d) hundred)?/g, (_, a, b) => String(+a.replace(/ /g, "") * 1000 + (b ? +b * 100 : 0)));
  s = s.replace(/\b(\d) hundred\b/g, (_, a) => String(+a * 100));
  // ספרות רצופות → מספר אחד: "3 0" → "30"
  s = s.replace(/\b\d(?: \d)+\b/g, m => m.replace(/ /g, ""));
  s = s.replace(/flight level (\d{2,3})\b/g, "FL$1");
  return s.trim().replace(/\s+/g, " ");
}

// ───────── אות קריאה ─────────
// שם הקריאה בקשר (telephony) → קוד ICAO של החברה. החברות הנפוצות בנתב"ג.
export const TELEPHONY = {
  elal: "ELY", israir: "ISR", arkia: "AIZ", sundor: "ERO", wizzair: "WZZ", ryanair: "RYR", easy: "EZY", lufthansa: "DLH",
  speedbird: "BAW", airfrans: "AFR", "air france": "AFR", turkish: "THY", aegean: "AEE", delta: "DAL", united: "UAL",
  american: "AAL", swiss: "SWR", austrian: "AUA", klm: "KLM", emirates: "UAE", etihad: "ETD", skydubai: "FDB", sunturk: "PGT",
  itarrow: "ITY", transavia: "TRA", "france soleil": "TVF", aeroflot: "AFL", lot: "LOT", tarom: "ROT", "air serbia": "ASL",
  jat: "ASL", olympic: "OAL", cyprus: "CYP", ethiopian: "ETH", "air india": "AIC", "air canada": "ACA", "blue bird": "BBG",
  bluebird: "BBG", "air haifa": "HFA", "hainan": "CHH", "air china": "CCA", "cathay": "CPA", vueling: "VLG", jet2: "EXS", "jet 2": "EXS",
};
const TEL_RE = new RegExp(`\\b(${Object.keys(TELEPHONY).sort((a, b) => b.length - a.length).map(k => k.replace(/ /g, "\\s")).join("|")})\\s(\\d{1,4})((?:\\s(?:${Object.keys(PHONETIC).join("|")}))*)\\b`);

const numPart = cs => { const m = /^([A-Z]{3})0*(\d+)([A-Z]*)$/.exec(cs || ""); return m ? { icao: m[1], n: m[2], suf: m[3] } : null; };
const oneDigitOff = (a, b) => a.length === b.length && [...a].filter((c, i) => c !== b[i]).length === 1;

/**
 * מוצא את אות הקריאה בטקסט המנורמל ומשייך למטוס ברדאר.
 * aircraft: [{ cs: "ELY001", ... }] – המטוסים באזור עכשיו.
 * מחזיר { spoken, callsign, aircraft, match: exact|fuzzy|none, index, end } או null
 */
export function findCallsign(norm, aircraft = []) {
  const m = TEL_RE.exec(norm);
  if (!m) return null;
  const icao = TELEPHONY[m[1].replace(/\s/g, " ")] || TELEPHONY[m[1].replace(/\s/g, "")];
  const suf = (m[3] || "").trim().split(" ").filter(Boolean).map(w => PHONETIC[w]).join("");
  const n = String(+m[2]);
  const heard = `${icao}${n}${suf}`;
  const live = aircraft.map(a => ({ a, p: numPart(String(a.cs || a.flight || "").trim().toUpperCase()) })).filter(x => x.p && x.p.icao === icao);
  let hit = live.find(x => x.p.n === n && x.p.suf === suf) || live.find(x => x.p.n === n);
  let match = hit ? "exact" : "none";
  if (!hit) {
    const near = live.filter(x => oneDigitOff(x.p.n, n));
    if (near.length === 1) { hit = near[0]; match = "fuzzy"; }      // למשל "ELY 581" כשברדאר יש רק ELY 582
  }
  const cs = hit ? String(hit.a.cs || hit.a.flight).trim().toUpperCase() : heard;
  return { spoken: m[0].trim(), callsign: cs, aircraft: hit ? hit.a : null, match, index: m.index, end: m.index + m[0].length };
}

// ───────── התבניות ─────────
const RWY = "(?:runway )?(\\d{1,2}(?: ?(?:left|right|center|l|r|c)\\b)?)";
const side = s => s.replace(/ ?(left|l)$/, " שמאל").replace(/ ?(right|r)$/, " ימין").replace(/ ?(center|c)$/, " מרכז");
// "לגובה טיסה 240" / "ל-4,000 רגל"
const toAlt = v => v.startsWith("FL") ? `לגובה טיסה ${v.slice(2)}` : `ל-${(+v).toLocaleString("en-US")} רגל`;
const atAlt = v => v.startsWith("FL") ? `גובה טיסה ${v.slice(2)}` : `${(+v).toLocaleString("en-US")} רגל`;
const UNIT = {
  tower: "המגדל", ground: "הקרקע", approach: "הגישה", departure: "ההמראות", radar: "המכ\"ם", director: "מכוון הגישה",
  delivery: "מסירת האישורים", clearance: "מסירת האישורים", control: "בקרת האזור", center: "בקרת האזור", apron: "הרחבה",
};
const unitHe = u => UNIT[u] || u;
const NUM = "(FL\\d{2,3}|\\d{3,5})";

/** כל תבנית: [regex, (התאמה) → עברית]. הסדר חשוב – הספציפיות קודם */
export const PATTERNS = [
  [new RegExp(`cleared to land ${RWY}`), m => `מאושר לנחות במסלול ${side(m[1])}`],
  [new RegExp(`cleared for take ?off ${RWY}`), m => `מאושר להמריא ממסלול ${side(m[1])}`],
  [new RegExp(`${RWY} cleared for take ?off`), m => `מסלול ${side(m[1])}, מאושר להמריא`],
  [new RegExp(`${RWY} cleared to land`), m => `מסלול ${side(m[1])}, מאושר לנחות`],
  [/cleared for take ?off/, () => "מאושר להמריא"],
  [/cleared to land/, () => "מאושר לנחות"],
  [new RegExp(`line up and wait ${RWY}`), m => `היכנס למסלול ${side(m[1])} והמתן`],
  [new RegExp(`${RWY} line up and wait`), m => `מסלול ${side(m[1])}, היכנס והמתן`],
  [/line up and wait/, () => "היכנס למסלול והמתן"],
  [new RegExp(`hold(?:ing)? short(?: of)? ${RWY}`), m => `המתן לפני מסלול ${side(m[1])}`],
  [/(?:go around|going around)/, () => "גישה מוחמצת – לבצע הקפה (go-around)"],
  [new RegExp(`cleared (ils|rnav|rnp|visual|vor) (?:approach )?${RWY}`), m => `מאושר לגישת ${m[1].toUpperCase()} למסלול ${side(m[2])}`],
  [new RegExp(`expect (ils|rnav|rnp|visual|vor) (?:approach )?${RWY}`), m => `צפה לגישת ${m[1].toUpperCase()} למסלול ${side(m[2])}`],
  [/continue approach/, () => "המשך בגישה"],
  [/established (?:on )?(?:the )?(localizer|localiser|ils|glide ?slope)/, m => /glide/.test(m[1]) ? "מיוצב על מישור הגלישה" : "מיוצב על ציר הגישה (לוקלייזר)"],
  [/wind (\d{3}) (?:degrees )?(?:at )?(\d{1,2})(?: knots)?(?: gusting (\d{1,2}))?/, m => `רוח מ-${m[1]} מעלות, ${m[2]} קשר${m[3] ? `, משבים עד ${m[3]}` : ""}`],
  [/wind calm/, () => "אין רוח"],
  [/contact (tower|ground|approach|departure|radar|director|delivery|clearance|control|center|apron)(?: on)? (\d{3}\.\d{1,3})/, m => `עבור לתדר ${unitHe(m[1])}, ${m[2]}`],
  [/(?:monitor|contact) (tower|ground|approach|departure|radar|director|delivery|control|center)/, m => `עבור ל${unitHe(m[1])}`],
  [new RegExp(`climb(?:ing)?(?: and maintain| to)? ${NUM}(?: feet)?`), m => `טפס ${toAlt(m[1])}`],
  [new RegExp(`descend(?:ing)?(?: and maintain| to)? ${NUM}(?: feet)?`), m => `רד ${toAlt(m[1])}`],
  [new RegExp(`maintain ${NUM}(?: feet)?`), m => `שמור על ${atAlt(m[1])}`],
  [/turn (left|right) (?:heading )?(\d{3})/, m => `פנה ${m[1] === "left" ? "שמאלה" : "ימינה"} לכיוון ${m[2]}`],
  [/fly heading (\d{3})/, m => `טוס בכיוון ${m[1]}`],
  [/(?:reduce|increase) (?:speed )?(?:to )?(\d{3}) (?:knots)?/, m => `שנה מהירות ל-${m[1]} קשר`],
  [/maintain (\d{3}) knots/, m => `שמור על מהירות ${m[1]} קשר`],
  [/squawk (\d{4})/, m => `הגדר משדר-מענה (squawk) ${m[1]}`],
  [/(?:qnh|altimeter) (\d{3,4})/, m => `לחץ ברומטרי (QNH) ${m[1]}`],
  [new RegExp(`information (${Object.keys(PHONETIC).join("|")})`), m => `מידע ATIS ${HEB_LETTER[PHONETIC[m[1]]]}`],
  [new RegExp(`taxi(?: to)?(?: holding point)? ${RWY}(?: via ([a-z0-9 ]+?))?(?= |$)`), m => `הסע לנקודת ההמתנה של מסלול ${side(m[1])}${m[2] ? ` דרך ${m[2]}` : ""}`],
  [/vacate (?:the runway )?(left|right)/, m => `פנה מהמסלול ${m[1] === "left" ? "שמאלה" : "ימינה"}`],
  [/(?:start ?up|startup) approved/, () => "מאושר להתניע"],
  [/push ?back approved/, () => "מאושר לדחיפה לאחור"],
  [/radar contact/, () => "יש קשר מכ\"ם"],
  [/report (?:established|final|ready)/, () => "דווח כשתהיה מוכן"],
  [/number (\d)(?: for landing)?/, m => `מספר ${m[1]} בתור לנחיתה`],
  [/\bwilco\b/, () => "יבוצע"],
  [/\broger\b/, () => "התקבל"],
  [/\baffirm(?:ative)?\b/, () => "חיובי"],
  [/\bnegative\b/, () => "שלילי"],
  [/\bstandby\b|\bstand by\b/, () => "המתן"],
  [/\bsay again\b/, () => "חזור שוב"],
  [/\bgood day\b|\bshalom\b|\bbye\b/, () => "יום טוב"],
];

const FILLER = /^(?:and|the|to|for|please|now|thank you|thanks|on|of|a|via|at|ben gurion|tel aviv|is|you|are)$/;

/**
 * הטקסט באנגלית (מהתמלול) + המטוסים ברדאר → { en, he, callsign, aircraft, match, from, confidence, coverage }
 *   from: "atc" כשהמשפט מתחיל באות קריאה (הפקח פונה למטוס), "pilot" כשאות הקריאה בסוף (חזרה של הטייס), אחרת null
 *   confidence: high (≥80% מהמילים כוסו בתבניות), medium (≥50%), low
 */
export function translate(text, aircraft = []) {
  const en = normalize(text);
  const cs = findCallsign(en, aircraft);
  let rest = en;
  let from = null;
  if (cs) {
    from = cs.index <= 2 ? "atc" : cs.end >= en.length - 2 ? "pilot" : null;
    rest = (en.slice(0, cs.index) + " " + en.slice(cs.end)).trim();
  }
  // מוצאים את כל התבניות לפי מיקום במשפט, בלי חפיפות
  const hits = [];
  const taken = new Array(rest.length).fill(false);
  for (const [re, fn] of PATTERNS) {
    const g = new RegExp(re.source, "g");
    let m;
    while ((m = g.exec(rest))) {
      if (m[0].length === 0) { g.lastIndex++; continue; }
      const a = m.index, b = a + m[0].length;
      if (taken.slice(a, b).some(Boolean)) continue;
      for (let i = a; i < b; i++) taken[i] = true;
      hits.push({ a, b, he: fn(m) });
    }
  }
  hits.sort((x, y) => x.a - y.a);
  // מה שלא כוסה – נשאר באנגלית
  const leftover = rest.split("").map((c, i) => (taken[i] ? " " : c)).join("").split(/\s+/).filter(w => w && !FILLER.test(w));
  const words = rest.split(/\s+/).filter(w => w && !FILLER.test(w)).length || 1;
  const coverage = hits.length ? Math.max(0, 1 - leftover.length / words) : 0;
  const confidence = coverage >= 0.8 ? "high" : coverage >= 0.5 ? "medium" : "low";
  // Whisper לפעמים "נתקע" וחוזר על אותו ביטוי – בעברית מציגים כל ביטוי רצוף פעם אחת
  const parts = hits.map(h => h.he).filter((t, i, a) => i === 0 || (t !== a[i - 1] && !a[i - 1].endsWith(t)));
  if (leftover.length && hits.length) parts.push(`[${leftover.join(" ")}]`);
  const he = hits.length ? parts.join(", ") : null;
  return { en, he, callsign: cs?.callsign ?? null, spoken: cs?.spoken ?? null, aircraft: cs?.aircraft ?? null,
           match: cs?.match ?? "none", from, confidence, coverage: Math.round(coverage * 100) / 100 };
}

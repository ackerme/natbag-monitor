// feed.mjs – מקבל את התמלולים מ-asr, מתרגם לעברית ומשייך למטוסים ברדאר, ומגיש לאתר.
//
//   POST /ingest   (Authorization: Bearer <INGEST_TOKEN>)  ← מ-asr בלבד
//        { t, dur, text, logprob, nsp }
//   GET  /feed?since=<id>   → { now, active, items: [...] }   ← האתר (CORS לאתר בלבד)
//   GET  /healthz
// דרך Tailscale Funnel הנתיבים מוגשים תחת /atc (למשל https://…ts.net/atc/feed) – הקידומת מוסרת כאן.
//
// בזיכרון: 200 השידורים האחרונים. בדיסק: קובץ JSONL לכל יום (7 ימים), כדי למדוד דיוק ולשפר תבניות.

import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { timingSafeEqual } from "node:crypto";
import { fileURLToPath } from "node:url";
import { translate } from "./translate.mjs";

const TLV = { lat: 32.0055, lon: 34.8854 };
const D = Math.PI / 180;
const distKm = (a, b) => {
  const x = Math.sin((b.lat - a.lat) * D / 2) ** 2 + Math.cos(a.lat * D) * Math.cos(b.lat * D) * Math.sin((b.lon - a.lon) * D / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(x));
};

const safeEq = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && timingSafeEqual(x, y); };

// הזיות מוכרות של Whisper על רעש/שקט – לא שידור אמיתי
const HALLUCINATION = /^(?:thank you\.?|thanks for watching\.?|you\.?|bye\.?|\.+|okay\.?|so\.?)$/i;

export function createFeed({
  token, proxyUrl, siteOrigin = "https://ackerme.github.io", dataDir = null, translateToken = "",
  fetchImpl = fetch, now = () => Date.now(), keep = 200, aircraftTtlMs = 15_000,
  log = (msg, extra = {}) => console.log(JSON.stringify({ t: new Date().toISOString(), msg, ...extra })),
} = {}) {
  if (!token) throw new Error("חסר INGEST_TOKEN");
  const items = [];
  let seq = 0, lastIngestAt = 0, lastViewAt = 0;
  let acCache = { at: 0, list: [] };

  async function aircraft() {
    if (now() - acCache.at < aircraftTtlMs) return acCache.list;
    try {
      const r = await fetchImpl(`${String(proxyUrl).replace(/\/?$/, "/")}aircraft?lat=${TLV.lat}&lon=${TLV.lon}&dist=54`,
        { headers: { "User-Agent": "natbag-atcfeed/1.0" }, signal: AbortSignal.timeout(6000) });
      if (r.ok) {
        const j = await r.json();
        acCache = { at: now(), list: (j.ac || []).filter(a => a.flight).map(a => ({
          cs: String(a.flight).trim().toUpperCase(), type: a.t || null, reg: a.r || null,
          altM: typeof a.alt_baro === "number" ? Math.round(a.alt_baro * 0.3048) : a.alt_baro === "ground" ? 0 : null,
          distKm: a.lat != null ? Math.round(distKm(TLV, a)) : null,
        })) };
      }
    } catch (e) { log("לא הצלחתי להביא מטוסים", { error: e.message }); }
    return acCache.list;
  }

  function persist(item) {
    if (!dataDir) return;
    try {
      const day = new Date(item.t).toISOString().slice(0, 10);
      fs.appendFileSync(path.join(dataDir, `atc-${day}.jsonl`), JSON.stringify(item) + "\n");
      // ניקיון: קבצים מעל 7 ימים
      for (const f of fs.readdirSync(dataDir)) {
        const m = /^atc-(\d{4}-\d{2}-\d{2})\.jsonl$/.exec(f);
        if (m && now() - Date.parse(m[1]) > 8 * 864e5) fs.unlinkSync(path.join(dataDir, f));
      }
    } catch (e) { log("שמירה לדיסק נכשלה", { error: e.message }); }
  }

  // משפט שהתבניות לא תרגמו במלואו → Amazon Translate (דרך natbag-proxy, עם סוד). כשל = נשאר בלי.
  async function machineTranslate(text) {
    if (!translateToken) return null;
    try {
      const r = await fetchImpl(`${String(proxyUrl).replace(/\/?$/, "/")}translate`, {
        method: "POST", headers: { "Content-Type": "application/json", "X-Atc-Token": translateToken },
        body: JSON.stringify({ text: text.slice(0, 500) }), signal: AbortSignal.timeout(6000) });
      if (!r.ok) { log("תרגום מכונה נכשל", { status: r.status }); return null; }
      return (await r.json()).he || null;
    } catch (e) { log("תרגום מכונה נכשל", { error: e.message }); return null; }
  }

  async function ingest(body) {
    const text = String(body?.text || "").trim().slice(0, 600);
    if (!text || HALLUCINATION.test(text)) return null;
    const r = translate(text, await aircraft());
    const mt = r.confidence === "high" ? null : await machineTranslate(text);
    const item = {
      id: ++seq, t: Number(body.t) || now(), dur: Math.round((Number(body.dur) || 0) * 10) / 10,
      en: text, he: r.he, mt, callsign: r.callsign, match: r.match, from: r.from, confidence: r.confidence,
      plane: r.aircraft ? { type: r.aircraft.type, altM: r.aircraft.altM, distKm: r.aircraft.distKm } : null,
      asr: { logprob: body.logprob ?? null, nsp: body.nsp ?? null },
    };
    items.push(item);
    while (items.length > keep) items.shift();
    lastIngestAt = now();
    persist(item);
    log("שידור", { id: item.id, cs: item.callsign, match: item.match, conf: item.confidence, en: text.slice(0, 120) });
    return item;
  }

  const cors = { "Access-Control-Allow-Origin": siteOrigin, "Vary": "Origin" };
  const send = (res, code, obj, extra = {}) => {
    res.writeHead(code, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...cors, ...extra });
    res.end(JSON.stringify(obj));
  };

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://x");
    const p = url.pathname.replace(/^\/atc(?=\/|$)/, "") || "/";
    if (req.method === "OPTIONS") { res.writeHead(204, { ...cors, "Access-Control-Allow-Methods": "GET", "Access-Control-Max-Age": "86400" }).end(); return; }
    if (p === "/healthz") return send(res, 200, { ok: true, items: items.length, lastIngestAt });
    // asr שואל: מישהו לחץ "האזנה ותמלול"? (האתר שולח listen=1 כל 3 שניות רק כשזה מופעל)
    if (p === "/demand") return send(res, 200, { want: now() - lastViewAt < 45_000, lastViewAt });
    if (p === "/feed" && req.method === "GET") {
      if (url.searchParams.get("listen") === "1") lastViewAt = now();
      const since = Number(url.searchParams.get("since")) || 0;
      const out = items.filter(i => i.id > since).slice(-50);
      return send(res, 200, { now: now(), active: now() - lastIngestAt < 10 * 60e3, lastIngestAt, items: out });
    }
    if (p === "/ingest" && req.method === "POST") {
      const auth = String(req.headers.authorization || "").replace(/^Bearer /, "");
      if (!safeEq(auth, token)) return send(res, 401, { error: "unauthorized" });
      let raw = "";
      req.on("data", c => { raw += c; if (raw.length > 8000) req.destroy(); });
      req.on("end", async () => {
        try { send(res, 200, { ok: true, item: await ingest(JSON.parse(raw || "{}")) }); }
        catch (e) { send(res, 400, { error: e.message }); }
      });
      return;
    }
    send(res, 404, { error: "not found" });
  });
  return { server, ingest, items };
}

const isMain = process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url));
if (isMain) {
  const dataDir = process.env.DATA_DIR || null;
  if (dataDir) fs.mkdirSync(dataDir, { recursive: true });
  const { server } = createFeed({
    token: process.env.INGEST_TOKEN,
    proxyUrl: process.env.PROXY_URL || "https://ivm4jwhxpy5vr5hw6lrdy7uyl40zcvnq.lambda-url.us-east-1.on.aws/",
    siteOrigin: process.env.SITE_ORIGIN || "https://ackerme.github.io",
    dataDir,
    translateToken: process.env.TRANSLATE_TOKEN || "",
  });
  const port = Number(process.env.PORT || 8200);
  server.listen(port, () => console.log(`atcfeed על פורט ${port}`));
  for (const sig of ["SIGTERM", "SIGINT"]) process.on(sig, () => { server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 2000).unref(); });
}

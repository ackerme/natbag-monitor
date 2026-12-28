// mt.mjs – תרגום מכונה (Amazon Translate) לשידורי קשר המגדל שהתבניות לא תרגמו.
//
//   POST /translate   Header: X-Atc-Token: <הסוד מ-SSM /natbag/atc/token>   Body: {"text": "..."}
//   → {"he": "..."}
// רק שירות התמלול (ops/atc/feed) קורא לזה. הגנות על העלות:
//   • בלי הסוד הנכון – 401 (והסוד נקרא מ-SSM, לא ממשתנה גלוי)
//   • עד 500 תווים לבקשה
//   • תקרה יומית של תווים (MT_DAILY_CHARS, ברירת מחדל 50,000 ≈ 1.5M בחודש – בתוך 2M החינמיים של השנה הראשונה),
//     מונה אטומי ב-DynamoDB ‏(mt#YYYY-MM-DD) – גם כמה מופעים של ה-Lambda לא עוברים אותה
//   • וממילא: התמלול רץ רק כשמישהו בעמוד, ורק משפטים שהתבניות לא כיסו נשלחים

import { timingSafeEqual } from "node:crypto";

const TTL_MS = 5 * 60_000;
let tokenCache = { t: 0, v: undefined };

const safeEq = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length > 0 && x.length === y.length && timingSafeEqual(x, y); };
export const ilDate = (ms = Date.now()) => new Date(ms).toLocaleDateString("sv-SE", { timeZone: "Asia/Jerusalem" });

async function defaultDeps(env) {
  const [{ SSMClient, GetParameterCommand }, { DynamoDBClient, UpdateItemCommand }, { TranslateClient, TranslateTextCommand }] = await Promise.all([
    import("@aws-sdk/client-ssm"), import("@aws-sdk/client-dynamodb"), import("@aws-sdk/client-translate"),
  ]);
  const ssm = new SSMClient({}), ddb = new DynamoDBClient({}), tr = new TranslateClient({});
  return {
    getToken: async () => (await ssm.send(new GetParameterCommand({ Name: env.ATC_TOKEN_PARAM, WithDecryption: true })))?.Parameter?.Value || "",
    // מוסיף את מספר התווים למונה של היום – רק אם עוד לא עברנו את התקרה
    reserve: async (date, n, cap) => {
      try {
        await ddb.send(new UpdateItemCommand({
          TableName: env.STATS_TABLE, Key: { pk: { S: `mt#${date}` } },
          UpdateExpression: "ADD chars :n, requests :one",
          ConditionExpression: "attribute_not_exists(chars) OR chars < :cap",
          ExpressionAttributeValues: { ":n": { N: String(n) }, ":one": { N: "1" }, ":cap": { N: String(cap - n) } },
        }));
        return true;
      } catch (e) {
        if (e.name === "ConditionalCheckFailedException") return false;
        throw e;
      }
    },
    translate: async text => (await tr.send(new TranslateTextCommand({ Text: text, SourceLanguageCode: "en", TargetLanguageCode: "he" }))).TranslatedText,
  };
}

/** event של Function URL → { statusCode, body } */
export async function translateRoute(event, { deps, env = process.env, now = Date.now() } = {}) {
  const json = (statusCode, obj) => ({ statusCode, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }, body: JSON.stringify(obj) });
  if (!env.ATC_TOKEN_PARAM || !env.STATS_TABLE) return json(404, { error: "לא מופעל" });
  const d = deps || await defaultDeps(env);

  let token;
  if (tokenCache.v !== undefined && now - tokenCache.t < TTL_MS) token = tokenCache.v;
  else {
    try { token = await d.getToken(); tokenCache = { t: now, v: token }; }
    catch (e) { console.error(JSON.stringify({ level: "error", route: "mt-token", details: [String(e?.name || e)] })); return json(503, { error: "לא זמין" }); }
  }
  const hdr = Object.fromEntries(Object.entries(event.headers || {}).map(([k, v]) => [k.toLowerCase(), v]));
  if (!token || !safeEq(hdr["x-atc-token"] || "", token)) return json(401, { error: "unauthorized" });

  let text;
  try {
    const raw = event.isBase64Encoded ? Buffer.from(event.body || "", "base64").toString("utf8") : (event.body || "");
    text = String(JSON.parse(raw).text || "").trim();
  } catch { return json(400, { error: "גוף לא תקין" }); }
  if (!text) return json(400, { error: "אין טקסט" });
  if (text.length > 500) return json(413, { error: "ארוך מדי" });

  const cap = Number(env.MT_DAILY_CHARS || 50_000);
  try {
    if (!(await d.reserve(ilDate(now), text.length, cap))) return json(429, { error: "התקרה היומית נוצלה" });
    return json(200, { he: await d.translate(text) });
  } catch (e) {
    console.error(JSON.stringify({ level: "error", route: "mt", details: [String(e?.name || e?.message || e)] }));
    return json(502, { error: "התרגום נכשל" });
  }
}

export function _resetCache() { tokenCache = { t: 0, v: undefined }; }

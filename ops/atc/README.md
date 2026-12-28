# תמלול ותרגום קשר המגדל (atc.html)

```
ממסר שלוחה 5 (ops/relay) ──▶ asr: פיצול לשידורים + Whisper (קשר פיקוח) ──▶ feed: תרגום לעברית + אות קריאה מול הרדאר
                                                                              └──▶ Tailscale Funnel /atc/feed ──▶ atc.html
```

השמע משמש באישור LiveATC.net.

## הרכיבים

- **asr** (`asr/asr.py`, Python): מושך את הממסר עם ffmpeg, מפצל את הזרם לשידורים לפי עוצמה (סף מסתגל לרעש), ומתמלל כל שידור עם faster-whisper. מגבלה קשיחה: 1GB זיכרון ו-1.5 ליבות. תור של 6 שידורים – כשהוא מלא, הוותיק נזרק.
- **feed** (`feed/feed.mjs`, Node בלי תלויות): מקבל תמלולים (עם טוקן), מתרגם עם `feed/translate.mjs`, משייך למטוסים ברדאר (מ-natbag-proxy), שומר 200 אחרונים בזיכרון וקובץ JSONL לכל יום (7 ימים), ומגיש `GET /feed?since=<id>` לאתר בלבד (CORS).
- **המודל:** Whisper שאומן על קשר פיקוח, אחרי המרה ל-int8 ב-`.github/workflows/atc-models.yml` (ה-Release `atc-models-v1`):
  - `medium-int8` (ברירת המחדל) – jacktol/whisper-medium.en-fine-tuned-for-ATC, רישיון MIT.
  - `small-int8` – jlvdoorn/whisper-small.en-atco2-asr, רישיון Apache-2.0. קל יותר ופחות מדויק.

## התקנה (על השרת של הממסר, כ-root)

```bash
curl -fsSL https://raw.githubusercontent.com/ackerme/natbag-monitor/main/ops/atc/ec2-install.sh | bash
```

הסקריפט מוריד את המודל (פעם אחת), בונה ומפעיל את שני הקונטיינרים, ומוסיף ל-Funnel את הנתיב `/atc`. אחר כך:

```bash
docker logs -f natbag-atc-asr-1      # "המודל נטען" ואז "תומלל" על כל שידור (rtf < 1 = עומד בקצב)
curl -s localhost:8200/feed | head -c 600
```

**אם המודל הבינוני לא נכנס בזיכרון** (`docker ps` מראה את asr מופעל מחדש, או `OOMKilled` ב-`docker inspect`): עוברים לקטן –
```bash
echo MODEL=small-int8 >> /opt/natbag-atc/.env
curl -fsSL https://raw.githubusercontent.com/ackerme/natbag-monitor/main/ops/atc/ec2-install.sh | bash
```

**עצירה:** `docker compose -p natbag-atc down`.

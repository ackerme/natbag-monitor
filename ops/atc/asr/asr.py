"""asr.py – מתמלל את קשר המגדל של נתב"ג: שומע את הממסר, מפצל לשידורים, ושולח כל שידור ל-feed.

  ממסר (mp3) → ffmpeg → 16kHz מונו → פיצול לפי עוצמה (כל לחיצה על כפתור הדיבור = שידור אחד)
  → faster-whisper (מודל שאומן על קשר פיקוח) → POST http://127.0.0.1:8200/ingest

הגבלות כדי לא להפריע לשרת: מגבלת זיכרון ומעבד בקונטיינר, ותור קטן – כשהתור מלא, השידור הוותיק נזרק.
"""
import json
import os
import queue
import subprocess
import threading
import time
import urllib.request

import numpy as np

SR = 16000
FRAME = 480                      # 30ms
PRE_ROLL = 10                    # 300ms לפני תחילת הדיבור
HANG = 24                        # 720ms שקט = סוף השידור
MIN_FRAMES = 20                  # שידור קצר מ-0.6 שנייה – רעש
MAX_FRAMES = 1000                # 30 שניות לכל היותר
ALIVE = "/tmp/asr-alive"         # מתעדכן כל 5 שניות כשמגיע שמע (HEALTHCHECK)

PROMPT = ("Ben Gurion Tower, Ben Gurion Ground, Tel Aviv Approach. El Al, Israir, Arkia, Sundor, Wizz Air, Ryanair, "
          "Lufthansa, Speedbird, Aegean, Turkish. Runway three zero, one two, two six, zero eight, two one. "
          "Cleared to land, cleared for takeoff, line up and wait, hold short, wind, QNH, squawk, flight level, "
          "contact tower one one eight decimal two.")


def log(msg, **extra):
    print(json.dumps({"t": time.strftime("%Y-%m-%dT%H:%M:%S"), "msg": msg, **extra}, ensure_ascii=False), flush=True)


class Segmenter:
    """מפצל זרם דגימות לשידורים לפי עוצמה. סף מסתגל: פי 3 מרמת הרעש (לפחות min_rms)."""

    def __init__(self, min_rms=0.012, on_segment=None):
        self.min_rms = min_rms
        self.noise = min_rms / 3
        self.on_segment = on_segment or (lambda audio, t0: None)
        self.pre = []
        self.cur = None
        self.quiet = 0
        self.loud = 0
        self.t0 = 0.0

    def feed(self, frame, now):
        rms = float(np.sqrt(np.mean(frame * frame)) + 1e-9)
        thr = max(self.noise * 3, self.min_rms)
        if self.cur is None:
            self.pre.append(frame)
            if len(self.pre) > PRE_ROLL:
                self.pre.pop(0)
            if rms > thr:
                self.loud += 1
                if self.loud >= 3:
                    self.cur = list(self.pre)
                    self.t0 = now - len(self.cur) * FRAME / SR
                    self.quiet = 0
            else:
                self.loud = 0
                self.noise = 0.995 * self.noise + 0.005 * rms      # לומד את רמת הרעש רק בשקט
            return
        self.cur.append(frame)
        self.quiet = self.quiet + 1 if rms <= thr else 0
        if self.quiet >= HANG or len(self.cur) >= MAX_FRAMES:
            seg = self.cur[: len(self.cur) - min(self.quiet, HANG) + 4]
            self.cur, self.pre, self.loud, self.quiet = None, [], 0, 0
            if len(seg) >= MIN_FRAMES:
                self.on_segment(np.concatenate(seg), self.t0)


def reader(url, segmenter, stop, want=lambda: True):
    """ffmpeg מושך את הממסר ומחזיר PCM – רק כשמישהו ביקש תמלול. בלי ביקוש לא מתחברים לממסר בכלל,
    וכך גם הממסר לא מושך מ-LiveATC (חוץ ממתקשרים לשלוחה 5)."""
    while not stop.is_set():
        if not want():
            open(ALIVE, "w").close()        # הבדיקה של Docker: השירות חי, פשוט ממתין
            time.sleep(3)
            continue
        cmd = ["ffmpeg", "-nostdin", "-loglevel", "error", "-reconnect", "1", "-reconnect_streamed", "1",
               "-reconnect_delay_max", "10", "-i", url, "-ac", "1", "-ar", str(SR), "-f", "s16le", "-"]
        log("מתחבר לממסר")
        p = subprocess.Popen(cmd, stdout=subprocess.PIPE)
        try:
            beat = 0.0
            while not stop.is_set():
                if time.time() - beat > 5:              # דופק לבדיקת הבריאות של Docker: מקבלים שמע
                    beat = time.time()
                    open(ALIVE, "w").close()
                    if not want():                      # כולם סגרו – מתנתקים מהממסר
                        log("אין ביקוש – מתנתק מהממסר")
                        break
                buf = p.stdout.read(FRAME * 2)
                if len(buf) < FRAME * 2:
                    break
                segmenter.feed(np.frombuffer(buf, dtype=np.int16).astype(np.float32) / 32768.0, time.time())
        finally:
            p.kill()
        time.sleep(2)


def post(feed_url, token, item):
    req = urllib.request.Request(feed_url, data=json.dumps(item).encode(), method="POST",
                                 headers={"Content-Type": "application/json", "Authorization": f"Bearer {token}"})
    with urllib.request.urlopen(req, timeout=10) as r:
        return r.status


def wanted(feed_url, cache={"t": 0.0, "v": False}):
    """יש מישהו בעמוד קשר המגדל? (נשאל את feed, שמור 10 שניות). בלי צופים לא מתמללים – לא מעמיסים על השרת."""
    if time.time() - cache["t"] < 10:
        return cache["v"]
    try:
        with urllib.request.urlopen(feed_url.replace("/ingest", "/demand"), timeout=3) as r:
            cache["v"] = bool(json.loads(r.read()).get("want"))
    except Exception:  # noqa: BLE001
        cache["v"] = False
    cache["t"] = time.time()
    return cache["v"]


def repetitive(text):
    """Whisper "נתקע": אותו רצף מילים חוזר שוב ושוב"""
    w = text.lower().split()
    return len(w) >= 12 and len(set(w)) / len(w) < 0.3


def worker(q, model, feed_url, token):
    while True:
        audio, t0 = q.get()
        if not wanted(feed_url):
            continue
        started = time.time()
        try:
            segs, _ = model.transcribe(audio, language="en", beam_size=2, temperature=0.0, vad_filter=False,
                                       condition_on_previous_text=False, without_timestamps=True, initial_prompt=PROMPT,
                                       compression_ratio_threshold=2.2, no_repeat_ngram_size=4)
            segs = list(segs)
            text = " ".join(s.text.strip() for s in segs).strip()
            if not text:
                continue
            logprob = float(np.mean([s.avg_logprob for s in segs]))
            nsp = float(max(s.no_speech_prob for s in segs))
            dur = len(audio) / SR
            rtf = (time.time() - started) / max(dur, 0.1)
            if nsp > 0.6 or logprob < -1.3 or repetitive(text):
                log("דילוג – כנראה לא דיבור", text=text[:80], nsp=round(nsp, 2), logprob=round(logprob, 2))
                continue
            post(feed_url, token, {"t": int(t0 * 1000), "dur": round(dur, 1), "text": text,
                                   "logprob": round(logprob, 2), "nsp": round(nsp, 2)})
            log("תומלל", dur=round(dur, 1), rtf=round(rtf, 2), text=text[:120])
        except Exception as e:  # noqa: BLE001 – שירות שרץ תמיד: נרשם וממשיכים
            log("שגיאה בתמלול", error=repr(e))


def main():
    relay = os.environ["RELAY_URL"]
    feed_url = os.environ.get("FEED_URL", "http://127.0.0.1:8200/ingest")
    token = os.environ["INGEST_TOKEN"]
    model_name = os.environ.get("MODEL", "/models/small-int8")      # תיקייה מקומית (הורדה מה-Release)
    from faster_whisper import WhisperModel
    log("טוען מודל", model=model_name)
    model = WhisperModel(model_name, device="cpu", compute_type=os.environ.get("COMPUTE_TYPE", "int8"),
                         cpu_threads=int(os.environ.get("CPU_THREADS", "2")))
    log("המודל נטען")
    q = queue.Queue(maxsize=int(os.environ.get("QUEUE", "6")))

    def on_segment(audio, t0):
        if q.full():
            try:
                q.get_nowait()
                log("התור מלא – שידור ותיק נזרק")
            except queue.Empty:
                pass
        q.put((audio, t0))

    stop = threading.Event()
    threading.Thread(target=worker, args=(q, model, feed_url, token), daemon=True).start()
    reader(relay, Segmenter(on_segment=on_segment), stop, want=lambda: wanted(feed_url))


if __name__ == "__main__":
    try:
        main()
    except Exception as e:  # noqa: BLE001 – שגיאה קטלנית נרשמת בלוג לפני היציאה
        import traceback
        log("שגיאה קטלנית", error=repr(e), trace=traceback.format_exc()[-1500:])
        raise

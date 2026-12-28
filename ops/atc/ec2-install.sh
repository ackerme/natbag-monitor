#!/bin/bash
# ec2-install.sh – מתקין (או מעדכן) את תמלול קשר המגדל על אותו שרת שבו רץ ממסר שלוחה 5.
#   1. מוריד את ops/atc מ-GitHub אל /opt/natbag-atc/src
#   2. יוצר פעם אחת /opt/natbag-atc/.env: טוקן אקראי בין asr ל-feed, וכתובת הממסר (מהנתיב הסודי שלו)
#   3. מוריד את מודל התמלול (int8, מה-Release של הפרויקט) ובונה ומפעיל את שני הקונטיינרים
#   4. מפרסם את feed דרך Tailscale Funnel בנתיב /atc (אם Tailscale מותקן)
# הרצה (כ-root):  curl -fsSL https://raw.githubusercontent.com/ackerme/natbag-monitor/main/ops/atc/ec2-install.sh | bash
set -euo pipefail

DIR=/opt/natbag-atc
REF="${REF:-main}"                  # ענף או SHA של קומיט (הפריסה מ-GitHub שולחת SHA)
RELAY_ENV=/opt/natbag-relay/.env

command -v docker >/dev/null || { echo "Docker לא מותקן"; exit 1; }
[ -f "$RELAY_ENV" ] || { echo "ממסר שלוחה 5 לא מותקן (חסר $RELAY_ENV) – קודם ops/relay/ec2-install.sh"; exit 1; }

echo "== מוריד ($REF)"
mkdir -p "$DIR" && rm -rf "$DIR/src.new" && mkdir -p "$DIR/src.new"
curl -fsSL "https://codeload.github.com/ackerme/natbag-monitor/tar.gz/$REF" \
  | tar -xz -C "$DIR/src.new" --strip-components=3 --wildcards "*/ops/atc/*"
test -f "$DIR/src.new/docker-compose.yml" || { echo "ההורדה נכשלה"; exit 1; }
rm -rf "$DIR/src" && mv "$DIR/src.new" "$DIR/src"

if [ ! -f "$DIR/.env" ]; then
  echo "== יוצר הגדרות (פעם אחת)"
  MOUNT=$(grep '^MOUNT=' "$RELAY_ENV" | cut -d= -f2)
  PORT=$(grep '^RELAY_PORT=' "$RELAY_ENV" | cut -d= -f2 || true); PORT=${PORT:-8100}
  ( umask 077; printf 'INGEST_TOKEN=%s\nRELAY_URL=http://127.0.0.1:%s%s\n' "$(openssl rand -hex 24)" "$PORT" "$MOUNT" > "$DIR/.env" )
fi

MODEL=$(grep '^MODEL=' "$DIR/.env" 2>/dev/null | cut -d= -f2 || true); MODEL=${MODEL:-small-int8}     # הבינוני (מדויק יותר) לא נכנס ב-1GB בשרת המשותף
if [ ! -f "$DIR/models/$MODEL/model.bin" ]; then
  echo "== מוריד את המודל $MODEL (פעם אחת)"
  mkdir -p "$DIR/models"
  curl -fL --retry 3 "https://github.com/ackerme/natbag-monitor/releases/download/atc-models-v1/$MODEL.tar.gz" | tar -xz -C "$DIR/models"
  test -f "$DIR/models/$MODEL/model.bin" || { echo "הורדת המודל נכשלה"; exit 1; }
fi
du -sh "$DIR/models/$MODEL"

echo "== בונה ומפעיל (בפעם הראשונה: כמה דקות)"
export MODEL
cd "$DIR/src"
docker compose --env-file "$DIR/.env" -p natbag-atc up -d --build --remove-orphans

if command -v tailscale >/dev/null; then
  echo "== Funnel: :8443/atc → feed"
  # לא על 443! השרת משותף, ו-443 שייך לשרת האינטרנט של אתר אחר (Caddy). Funnel על 443 מונע ממנו לעלות.
  tailscale funnel --bg --https=8443 --set-path /atc http://127.0.0.1:8200 >/dev/null
  tailscale funnel status
fi

echo "== בודק"
for i in $(seq 1 15); do curl -fsS http://127.0.0.1:8200/healthz 2>/dev/null && { echo; break; }; sleep 2; done
echo "== asr (30 שורות אחרונות)"; sleep 45; docker logs --tail 30 natbag-atc-asr-1 2>&1 || true
docker inspect -f 'asr: OOMKilled={{.State.OOMKilled}} ExitCode={{.State.ExitCode}} Restarts={{.RestartCount}} Status={{.State.Status}}' natbag-atc-asr-1 || true
docker stats --no-stream --format '{{.Name}} {{.MemUsage}} {{.CPUPerc}}' | grep -E 'natbag|hagefen' || true
free -m | head -2
dmesg -T 2>/dev/null | grep -iE 'memory cgroup out of memory|oom-kill' | tail -3 || true
echo "המודל נטען ברקע. מעקב: docker logs -f natbag-atc-asr-1   (מחכים ל\"המודל נטען\" ואז ל\"תומלל\")"

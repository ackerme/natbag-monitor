#!/bin/bash
# ec2-install.sh – מתקין (או מעדכן) את ממסר השמע של שלוחה 5 על שרת EC2 שכבר מריץ Docker.
#
# מה הוא עושה:
#   1. מוריד את ops/relay מ-GitHub (הענף main) אל /opt/natbag-relay/src – בלי git
#   2. יוצר פעם אחת /opt/natbag-relay/.env עם נתיב סודי אקראי לשידור (MOUNT), כדי שרק מי שיש לו
#      את הכתובת המלאה (ימות המשיח) יוכל להאזין – האישור של LiveATC הוא לאתר ולקו, לא לשידור פתוח
#   3. בונה ומפעיל את הקונטיינר בפרויקט נפרד (natbag-relay), מחובר רק ל-127.0.0.1:8100
#      – לא נוגע בקונטיינרים אחרים על השרת, לא פותח פורט לאינטרנט
#   4. בודק /healthz ומדפיס את הנתיב הסודי
#
# הרצה (על השרת, כ-root):  curl -fsSL https://raw.githubusercontent.com/ackerme/natbag-monitor/main/ops/relay/ec2-install.sh | bash
# אפשר להריץ שוב בכל עדכון – ה-.env (והכתובת בימות המשיח) נשמרים.
set -euo pipefail

DIR=/opt/natbag-relay
REF="${REF:-main}"                  # ענף או SHA של קומיט (הפריסה מ-GitHub שולחת SHA)
PORT=8100

command -v docker >/dev/null || { echo "Docker לא מותקן על השרת"; exit 1; }
docker compose version >/dev/null 2>&1 || { echo "חסר docker compose (התוסף)"; exit 1; }

echo "== מוריד את הממסר ($REF)"
mkdir -p "$DIR"
rm -rf "$DIR/src.new" && mkdir -p "$DIR/src.new"
curl -fsSL "https://codeload.github.com/ackerme/natbag-monitor/tar.gz/$REF" \
  | tar -xz -C "$DIR/src.new" --strip-components=3 --wildcards "*/ops/relay/*"
test -f "$DIR/src.new/relay.mjs" || { echo "ההורדה נכשלה"; exit 1; }
rm -rf "$DIR/src" && mv "$DIR/src.new" "$DIR/src"

if [ ! -f "$DIR/.env" ]; then
  echo "== יוצר נתיב סודי (פעם אחת)"
  ( umask 077
    printf 'MOUNT=/%s.mp3\nRELAY_BIND=127.0.0.1\nRELAY_PORT=%s\nALWAYS_ON=false\n' "$(openssl rand -hex 12)" "$PORT" > "$DIR/.env" )
fi

# הממסר מתחבר ל-LiveATC רק כשיש מאזין (מתקשר לשלוחה 5 או "האזנה ותמלול" באתר), לא כל הזמן
sed -i 's/^ALWAYS_ON=true$/ALWAYS_ON=false/' "$DIR/.env"
echo "== בונה ומפעיל"
cd "$DIR/src"
docker compose --env-file "$DIR/.env" -p natbag-relay up -d --build --remove-orphans

echo "== בודק"
for i in $(seq 1 20); do
  if curl -fsS "http://127.0.0.1:$PORT/healthz" 2>/dev/null; then echo; break; fi
  sleep 2
done
MOUNT=$(grep '^MOUNT=' "$DIR/.env" | cut -d= -f2)
BYTES=$(curl -s --max-time 12 "http://127.0.0.1:$PORT$MOUNT" -o /dev/null -w '%{size_download}' || true)
echo "קיבלתי ${BYTES:-0} בייטים של שמע ב-12 שניות (תקין: יותר מ-20000)"
echo "הנתיב הסודי: $MOUNT"

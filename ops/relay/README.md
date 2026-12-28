# ממסר השמע – שלוחה 5 (קולות הקשר של נתב"ג)

השידור של LiveATC (`http://d.liveatc.net/llbg2`) מפנה לשרת שידור שמשתנה (למשל `s1-bos.liveatc.net`), וימות המשיח לא מקבלת אותו ישירות. הממסר מושך את השידור ומשדר אותו מחדש בכתובת קבועה אחת, שאותה מגדירים בימות המשיח.

השידור משמש באישור LiveATC.net, והקרדיט להם מופיע בשלוחה.

```
LiveATC ──(הפניה)──▶ s1-xxx.liveatc.net ──▶ relay.mjs ──▶ Tailscale Funnel (https) ──▶ ימות המשיח ──▶ שלוחה 5
```

## איך הממסר עובד

- **חיבור יחיד ל-LiveATC:** הממסר פותח חיבור אחד בלבד, גם כשמחוברים הרבה מאזינים.
- **רק כשיש מאזין:** הוא מתחבר כשמאזין נכנס, ומתנתק 30 שניות אחרי שהמאזין האחרון יוצא, כדי לא להעמיס על LiveATC.
- **עוקב אחרי הפניות:** כש-LiveATC מחליפים שרת, הכתובת בימות המשיח לא משתנה.
- **התחברות מחדש:** אם השידור נופל או נתקע 30 שניות, הממסר מתחבר מחדש לבד.
- **בלי תלויות:** Node בלבד. הקונטיינר רץ בלי root, עם `read_only`, `cap_drop: ALL` ומגבלת זיכרון.
- **בדיקות:** `/healthz` מחזיר את מצב הממסר, ו-`/metrics` מחזיר מדדים ל-Prometheus. הבדיקות האוטומטיות נמצאות ב-`tests/relay.test.mjs`.

## בדיקה על מכונה וירטואלית (VirtualBox)

1. **יוצרים מכונה ב-VirtualBox:**
   - Ubuntu Server 24.04, עם 2 מעבדים, 2GB זיכרון ו-20GB דיסק.
   - ב-Network בוחרים **Bridged Adapter**, כדי שלמכונה תהיה כתובת ברשת הביתית.
   - בהתקנה מסמנים **Install OpenSSH server**.
2. **מוצאים את הכתובת שלה:** במכונה מריצים `ip -4 addr`, ומחפשים כתובת כמו `192.168.1.60`.
3. **מ-WSL, מגדירים כניסה עם מפתח:**
   ```bash
   ssh-keygen -t ed25519            # אם עוד אין מפתח
   ssh-copy-id myuser@192.168.1.60
   ```
4. **ב-`ops/ansible/inventory.ini`:** מורידים את ה-`#` בשורה של `natbag-vm` ומתקנים את הכתובת ואת המשתמש.
5. **מריצים:**
   ```bash
   cd ops/ansible && ansible-playbook relay.yml --ask-become-pass
   ```
6. **בודקים במכונה:**
   ```bash
   curl -s localhost:8000/healthz
   curl -s --max-time 20 localhost:8000/llbg.mp3 -o t.mp3 && ls -lh t.mp3
   ```
   בתוך 20 שניות צריך להתקבל קובץ של כ-80KB.

## חשיפה לאינטרנט (בשביל ימות המשיח)

ימות המשיח צריכה להגיע לממסר מהאינטרנט. הדרך המומלצת היא **Tailscale Funnel**: הוא נותן כתובת https קבועה, בלי לפתוח פורטים בראוטר. Ansible כבר מתקין את Tailscale. במכונה עושים פעם אחת:

```bash
sudo tailscale up                 # מתחברים לחשבון Tailscale (קישור בדפדפן)
sudo tailscale funnel --bg 8000   # בפעם הראשונה הוא יבקש לאשר Funnel בחשבון
tailscale funnel status           # מציג את הכתובת
```

הכתובת שמכניסים בימות המשיח, בלשונית "שידור חי אינטרנטי":
```
https://<שם-המכונה>.<tailnet>.ts.net/llbg.mp3
```

**אם ימות המשיח מקבלת רק http:** מפנים בראוטר פורט, למשל 8000, לכתובת של המכונה. ב-inventory מגדירים `relay_bind=0.0.0.0`, ומשתמשים בכתובת `http://<ה-IP הציבורי שלכם>:8000/llbg.mp3`. החיסרון: ה-IP הביתי משתנה מדי פעם, ופורט פתוח בבית.

## על שרת EC2 קיים (בלי SSH, דרך Session Manager)

מתאים לשרת שכבר מריץ Docker ושירותים אחרים: הממסר רץ בפרויקט Docker נפרד (`natbag-relay`), מוגבל ל-128MB ולרבע ליבה, ומחובר רק ל-`127.0.0.1:8100`. הוא לא פותח פורט לאינטרנט ולא נוגע בקונטיינרים האחרים.

1. **התחברות לשרת** מ-CloudShell של החשבון שבו השרת נמצא:
   ```bash
   aws ssm start-session --region <האזור> --target <מזהה השרת>
   sudo -i
   ```
2. **התקנה** (גם לעדכון בהמשך – אותה פקודה):
   ```bash
   curl -fsSL https://raw.githubusercontent.com/ackerme/natbag-monitor/main/ops/relay/ec2-install.sh | bash
   ```
   בסוף מודפס **הנתיב הסודי**, למשל `/3f9a…c2.mp3`. הוא נשמר ב-`/opt/natbag-relay/.env` ולא משתנה בעדכונים. רק מי שיש לו את הכתובת המלאה יכול להאזין, כי האישור של LiveATC הוא לאתר ולקו – לא לשידור פתוח.
3. **כתובת https עם Tailscale Funnel** (בלי לפתוח פורט ב-Security Group):
   ```bash
   curl -fsSL https://tailscale.com/install.sh | sh
   tailscale up --hostname natbag-relay      # מדפיס קישור – פותחים אותו בדפדפן ומתחברים לחשבון Tailscale
   tailscale funnel --bg --https=8443 8100   # בפעם הראשונה: קישור לאישור Funnel בחשבון
   tailscale funnel status                   # הכתובת: https://natbag-relay.<tailnet>.ts.net:8443
   ```
   **לא על 443** כשהשרת משותף: Funnel תופס את 443 (על כתובת ה-Tailscale), ושרת אינטרנט אחר על אותו שרת שמנסה לפתוח 443 לא עולה. Funnel מאפשר 443, 8443 או 10000.
4. **כתובת בלי פורט לימות המשיח.** ימות המשיח לא מקבלת כתובת עם פורט, ולכן CloudFront מקבל על 443 ומעביר ל-Funnel על 8443 (חינם, בלי מטמון). פעם אחת, ב-CloudShell של חשבון השרת:
   ```bash
   curl -fsSLO https://raw.githubusercontent.com/ackerme/natbag-monitor/main/ops/ec2-deploy/relay-cdn.yaml
   aws cloudformation deploy --region il-central-1 --stack-name natbag-relay-cdn --template-file relay-cdn.yaml
   aws cloudformation describe-stacks --region il-central-1 --stack-name natbag-relay-cdn --query 'Stacks[0].Outputs[0].OutputValue' --output text
   ```
   בשלוחה 5, "שידור חי אינטרנטי": `https://<הכתובת שיצאה>.cloudfront.net/<הנתיב הסודי>.mp3`
5. **בדיקה מבחוץ:** `curl -s --max-time 10 https://natbag-relay.<tailnet>.ts.net:8443/<הנתיב>.mp3 -o t.mp3 && ls -l t.mp3`.

**ניטור:** `.github/workflows/uptime.yml` בודק כל 10 דקות ש-`/healthz` עונה ושהממסר מחובר לשידור (`upstream: true`). אם לא – הריצה נכשלת ו-GitHub שולח מייל.

**ניהול:** `docker logs natbag-relay-relay-1` (לוגים), `docker compose -p natbag-relay down` (עצירה). `/healthz` לא חושף את הנתיב הסודי.

## מעבר לשרת בענן עם Ansible

מוסיפים את השרת לקבוצה `[relay]` ב-inventory ומריצים את אותו playbook.

# לוח טיסות ב-Grafana Cloud

`natbag-flights-dashboard.json` מציג את הטיסות סביב נתב"ג ישירות מ-natbag-proxy, דרך התוסף Infinity. לא צריך להתקין שום דבר על שרת.

1. **Administration → Plugins and data → Plugins** → מחפשים **Infinity** → **Install**.
2. **Connections → Data sources → Add new data source → Infinity**:
   - שם: `natbag`
   - **Security → Allowed hosts:** `https://ivm4jwhxpy5vr5hw6lrdy7uyl40zcvnq.lambda-url.us-east-1.on.aws`
   - **Save & test**
3. **Dashboards → New → Import** → מעלים את `natbag-flights-dashboard.json` → בוחרים את מקור הנתונים `natbag` → **Import**.

הלוח מתעדכן כל דקה: מטוסים באוויר, נחיתות והמראות היום, דקות בחריגה, זמינות, שיחות לקו, גרף לפי שעה מול הממוצע, 7 ימים, טבלת המטוסים (קוד חירום מסומן באדום) והחברות הפעילות.

**היסטוריה ארוכה:** Infinity מראה את המצב הנוכחי ואת מה שנשמר ב-`/stats` (היום ו-7 ימים). לגרפים לאורך חודשים מוסיפים מקור נתונים **CloudWatch** (namespace `Natbag`).

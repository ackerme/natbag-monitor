# פריסה מ-GitHub לשרת ה-EC2

כל שינוי ב-`ops/relay` או ב-`ops/atc` שנכנס ל-main נפרס לשרת אוטומטית (`.github/workflows/deploy-ec2.yml`):

```
push ל-main ──▶ GitHub Actions ──OIDC──▶ AWS (חשבון השרת) ──SSM: natbag-deploy(ref=SHA)──▶ השרת מריץ ec2-install.sh של אותו קומיט
                                                                                              └──▶ בדיקה מבחוץ: /healthz, /atc/healthz
```

**מה GitHub יכול לעשות בשרת:** רק להריץ את מסמך ה-SSM `natbag-deploy`. הפרמטרים שלו מוגבלים: הרכיב (`relay`/`atc`/`all`) ו-SHA של קומיט. GitHub לא יכול להריץ פקודה חופשית, לא שרת אחר, ושום שירות AWS אחר. אין מפתחות גישה: הכניסה היא OIDC, ורק מה-repo הזה ומהסביבה `ec2`.

## הקמה (פעם אחת)

ב-CloudShell של החשבון שבו השרת נמצא (al-hagefen, `il-central-1`):

```bash
# אם כבר יש בחשבון OIDC provider של GitHub – CreateOIDCProvider=false
aws iam list-open-id-connect-providers --query 'OpenIDConnectProviderList[].Arn' --output text

curl -fsSLO https://raw.githubusercontent.com/ackerme/natbag-monitor/main/ops/ec2-deploy/ec2-deploy-role.yaml
aws cloudformation deploy --region il-central-1 --stack-name natbag-ec2-deploy \
  --template-file ec2-deploy-role.yaml --capabilities CAPABILITY_NAMED_IAM \
  --parameter-overrides CreateOIDCProvider=true
```

אחר כך ב-GitHub: **Actions → Deploy EC2 → Run workflow**. מכאן והלאה הפריסה אוטומטית.

**אישור ידני לפני כל פריסה (לא חובה):** Settings → Environments → `ec2` → Required reviewers.

# نشر الموقع والتطبيق على Vercel (مشروع واحد)

الهدف: `https://lughati-king.vercel.app/` يخدم **الشرح التسويقي** في الجذر (`/` و`/en` و`/privacy`) و**تطبيق الدراسة** تحت `/app`، وتبقى لوحة الإدارة في `/admin`.

## كيف يعمل
- `site/` موقع ثابت مُولَّد (`python3 scripts/build-site.py`)، وتطبيق الويب يُبنى وقت النشر إلى `site/app/` (مُتجاهَل في git): `npm run export:web` = `expo export --platform web --output-dir site/app`. `app.json` يضبط `experiments.baseUrl = "/app"` فكل الروابط والأصول تحت `/app`.
- `site/vercel.json` (الجذر = `site`، كما في المشروع الحالي): `installCommand: cd .. && npm ci`، `buildCommand: cd .. && npm run export:web`، `outputDirectory: .`، إعادة كتابة `/app/*` إلى `/app/index.html` (SPA)، ورؤوس أمان **بسياسة CSP لكل جزء**: صفحات الموقع (بلا اتصال خارجي)، `/admin` (Supabase فقط)، `/app` (نفس الأصل + `*.supabase.co`، بلا سكربتات خارجية). لا يُطبَّق أكثر من CSP على أي صفحة.
- `vercel.json` في جذر المستودع نسخة مطابقة لحالة ضبط **Root Directory = `.`** (اختبار `vercelConfig.test.ts` يضمن تطابق الرؤوس وإعادة الكتابة).

## إعداد Supabase العام
عنوان المشروع ومفتاحه العام (publishable) محفوظان في `scripts/web-public-config.json` ويستعملهما `npm run export:web` دائماً؛ أي قيمة مختلفة في متغيرات Vercel تُتجاهل مع تحذير في سجل البناء. المفتاح العام آمن في المستودع بالتصميم (يُدمج في كل نسخة، وRLS يحمي البيانات). لا يوضع هناك `service_role`/`sb_secret` أبداً (الفحص يرفضه).

## ما يجب ضبطه في Vercel (اختياري الآن)
1. **Settings → Environment Variables** (Production + Preview): `EXPO_PUBLIC_SUPABASE_URL` و`EXPO_PUBLIC_SUPABASE_ANON_KEY` (مفتاح anon/publishable العام فقط؛ لا `service_role`). بدونهما يُبنى التطبيق لكن **تسجيل الدخول يفشل بالتصميم** (`UnconfiguredAuthService`).
2. **Settings → General → "Include source files outside of the Root Directory in the Build Step"**: مفعّل (الافتراضي) لأن البناء يعمل من `site` ويصعد إلى `..`. إن عُطّل فغيّر Root Directory إلى `.` (يلتقط `vercel.json` الجذري).
3. **Supabase → Authentication → URL Configuration:** أضف `https://lughati-king.vercel.app/app/**` (وأي نطاق مخصص لاحقاً) إلى Redirect URLs، واجعل Site URL مناسباً. بدونها لا تعمل روابط الاسترجاع/التحقق على الويب.
4. للذكاء الاصطناعي من المتصفح: `supabase secrets set AI_ALLOWED_ORIGINS=https://lughati-king.vercel.app` ثم `supabase functions deploy ai-gateway` (انظر `AI_DEPLOYMENT.md`).

## سلوك الفشل وطريقة الفحص
- `scripts/check-web-env.js` يعمل قبل التصدير: في نشر **الإنتاج** على Vercel يُفشل البناء إن غاب أحد المتغيرين أو كان عنوان URL بمسار/مسافات أو كان المفتاح `service_role`، ويكتب السبب في سجل البناء (دون طباعة القيم). في غير ذلك يكتفي بتحذير.
- فشل البناء في Vercel لا يستبدل نشر الإنتاج الحالي (يبقى الموقع القديم حياً). ادفع الفرع أولاً وافحص **رابط المعاينة (Preview)** قبل الدمج في `main`؛ الدمج في `main` ينشر الإنتاج تلقائياً.
- محلياً: `npm run export:web && npm run smoke:web` (يخدم `site/app` تحت `/app` ويطبّق CSP الإنتاج).

## الحالة الحية (2026-12-01)
- بناء الإنتاج على Vercel (من جذر `site` مع `cd ..`) ينجح، و`check-web-env` يقبل الإعداد من `scripts/web-public-config.json`.
- إنشاء حساب على `https://lughati-king.vercel.app/app` نجح على مشروع Supabase الحي.
- ما زال غير مُتحقَّق: رابط استرجاع كلمة المرور الفعلي، المزامنة بين جهازين، المساعدون الأذكياء (انظر `AI_DEPLOYMENT.md`).

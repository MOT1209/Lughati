# خارطة تنفيذ الويب والسبورة

مكمّلة لـ `WEB_COMPATIBILITY_AUDIT.md`. لا تغيّر `IMPLEMENTATION_ROADMAP.md` الحالية.

## 1. المراحل المقترحة

| المرحلة | المحتوى | يعتمد على |
|---|---|---|
| 1 (تمّت) | تدقيق، `react-native-web` + `@expo/metro-runtime`، `app.json` للويب، سكربتات، `secureStorage.web.ts`، RTL على الويب، وثائق | — |
| 2 (تمّت جزئياً، انظر `PHASE_2_REPORT.md`) | **تأكيدات موحّدة** (`confirm()` بدل `Alert.alert`) في settings/lesson/LessonQuiz/admin؛ **CORS** في `ai-gateway` (مع قائمة أصول مسموحة لا `*`)؛ صفحة 404 مترجمة؛ حفظ الوجهة بعد الدخول | 1 |
| 3 | **تخطيط متجاوب**: مكوّن `ContentContainer` (حد أقصى ≈ 720–960px ومركزة)، أعمدة للوحة التحكم عند ≥ 900px، تنقل جانبي بدل الشريط السفلي على سطح المكتب (`useWindowDimensions` + نقاط توقف في `theme/`) | 2 |
| 4 | **المصادقة على الويب**: `redirectTo` وشاشة استقبال لرابط الاسترجاع/التحقق، إعداد Redirect URLs، اختبار حي لتسجيل الدخول والمزامنة | 2 + متغيرات Supabase |
| 5 | **نشر الويب** (انظر §4) + CSP + اختبار E2E | 3, 4 |
| 6 | **السبورة** (انظر §5) | 3 |

## 2. التبعيات والإصدارات

كلها مأخوذة من `node_modules/expo/bundledNativeModules.json` (SDK 58):

| الحزمة | الإصدار | المرحلة |
|---|---|---|
| `react-native-web` | ~0.21.4 | 1 (مثبتة) |
| `@expo/metro-runtime` | ~58.0.17 | 1 (مثبتة) |
| `react-native-gesture-handler` | ~3.3.0 | 6 (اختياري) |
| `react-native-reanimated` / `react-native-worklets` | 4.7.1 / 0.13.0 | 6 (اختياري) |
| `@shopify/react-native-skia` | 2.14.0 | **لا** (انظر §5) |

التثبيت عبر `npx expo install <pkg>` عند توفر الشبكة، وإلا الإصدار أعلاه بالضبط.

## 3. استراتيجية الاختبار

- **موجود:** jest (764)، `tsc`، lint، `expo export` لكل منصة.
- **يُضاف:** (1) اختبار وحدة لكل ملف `.web.ts` ولكل فرع `Platform.OS === 'web'`؛ (2) اختبار دخان Playwright يخدم `dist/` ويتحقق من: لا أخطاء console، `dir/lang`، حارس المسارات، عرض 390/768/1440 (السكربت المستعمل في هذه الجلسة نموذج أولي)؛ (3) بعد المرحلة 4 اختبارات E2E ضد مشروع Supabase تجريبي (لا الإنتاج)؛ (4) خطوة CI: `npx expo export --platform web` مع متغيرات وهمية.
- **يدوي:** أندرويد على Expo Go، وSafari/Firefox.

## 4. استراتيجية النشر (لا تغيير في هذه المرحلة)

التوصية: **مشروع Vercel ثانٍ منفصل** للتطبيق، لا دمجه في `lughati`:

- `lughati` (الجذر `site`) يبقى للموقع التسويقي وبـ CSP الصارم كما هو.
- مشروع جديد (مثلاً `lughati-app`): الجذر = جذر المستودع، أمر البناء `npx expo export --platform web`، المخرجات `dist`، إعادة كتابة SPA (`/(.*)` ← `/index.html`) لأن `web.output = "single"`، ومتغيرا `EXPO_PUBLIC_SUPABASE_URL/ANON_KEY` كمتغيرات بيئة. أصل مناسب: نطاق فرعي مثل `app.<الدومين>` عند توفر نطاق.
- CSP للتطبيق: `connect-src 'self' https://*.supabase.co`، نص `script-src 'self'` (+ ما يتطلبه تحميل Metro)، دون طرف ثالث. التخزين في localStorage يجعل ذلك شرطاً.
- بدائل رُفضت: مسار `/app` داخل `site/` (يخلط CSP ويلوّث الموقع الثابت المولَّد)؛ `output: "static"` (يُولِّد HTML لكل مسار لكن المسارات كلها محمية بجلسة، فلا فائدة SEO وتزيد مخاطر hydration).
- لا تُغيَّر نطاقات/DNS/مشاريع Vercel قبل موافقة المالك.

## 5. السبورة (LUGHATI WHITEBOARD) — تقييم وبنية

### التقييم
- **`react-native-svg` 15.16 يصلح للمرحلة الأولى من السبورة**: يعمل على أندرويد (أصلي) والويب (SVG في DOM)، موجود أصلاً، لا حزمة جديدة. حدّه: الأداء مع آلاف المسارات — مقبول لسبورة تعليمية (مئات الضربات) إذا بُسِّطت المسارات.
- **Skia**: أسرع لكن حزمة كبيرة (CanvasKit wasm على الويب)، وعمل إضافي للويب، وتحتاج بناءً مخصصاً قد لا يعمل في Expo Go. لا تُضاف إلا إذا أثبت القياس عجز SVG.
- **الإدخال (فأرة/لمس/قلم):** `PanResponder` المدمج يعمل على الويب عبر RN-web لكنه لا يعطي ضغط القلم ولا يمنع تمرير الصفحة جيداً. الأفضل على الويب **Pointer Events** مباشرة (`onPointerDown/Move/Up` على عنصر الويب مع `touch-action: none` و`pointerType`/`pressure`) عبر `Whiteboard.web.tsx`؛ وعلى أندرويد `react-native-gesture-handler` (Pan) — ويعمل في Expo Go. Reanimated غير لازم للرسم نفسه (يلزم فقط إن أردنا تحريك الضربات/تكبير سلس).
- **قيود:** قلم أندرويد يصل كلمس عادي (بلا ضغط موثوق في RN)؛ منع التمرير أثناء الرسم يتطلب `scrollEnabled=false` ← `touch-action` على الويب؛ تنسيق RTL للنص يحتاج SVG `<text direction>`؛ التعرف على الكتابة اليدوية خارج النطاق.

### البنية المقترحة
```
src/features/whiteboard/
  model.ts        // أنواع: Board, Stroke{id,tool,color,width,points[]}, Shape, TextNote, Annotation
  reducer.ts      // دوال صرفة: add/erase/undo/redo (سجل أوامر)، قابلة للاختبار بـ jest
  simplify.ts     // تبسيط النقاط (Ramer–Douglas–Peucker) وتنعيم المسار
  serialize.ts    // JSON إصداري {v:1,...} + تحقق دفاعي (كباقي مخازن التطبيق)
  WhiteboardCanvas.tsx        // عرض SVG مشترك (react-native-svg)
  useDrawingInput.native.ts   // gesture-handler
  useDrawingInput.web.ts      // Pointer Events (ضغط/قلم)
  Toolbar.tsx                 // قلم، ألوان، سماكة، ممحاة، تراجع/إعادة
src/app/(app)/whiteboard/[id].tsx   // شاشة رقيقة
```
المنطق (الأدوات/التراجع/التسلسل) في دوال صرفة بلا واجهة، والمنصة فقط تُغذّي نقاطاً. الأشكال/الجداول/الشروح تُضاف كأنواع عناصر لاحقاً دون تغيير العرض.

### الحفظ عبر Supabase
- جدول `whiteboards(id uuid pk, user_id uuid fk auth.users, lesson_id text null, title text, doc jsonb, doc_version int, updated_at timestamptz, deleted_at timestamptz null)` + RLS «المالك فقط» (نمط جداول المستخدم الحالية) + هجرة جديدة في `supabase/migrations/` واختبارات في `supabase/tests/rls.sql`.
- حد حجم `doc` (مثلاً ≤ 512 KB) عبر `CHECK`، وحفظ مبسَّط لا خام.
- التزامن: عبر `services/sync` الحالي (state-to-state، آخر تعديل يفوز لكل لوحة)؛ لا حذف محلي من المزامنة.
- ربط الدرس: `lesson_id` (معرّف مثل `ar-a1-3`).
- شروح الذكاء الاصطناعي: ميزة سابعة في `ai-gateway` تعيد خطوات منظمة (JSON مُتحقَّق منه) تُرسم كعناصر؛ لا يُرسم شيء غير مُتحقَّق منه. تتبع نفس قواعد الحدود والتوجيه.
- خصوصية: محتوى اللوحات بيانات مستخدم جديدة → تحديث سياسة الخصوصية وData Safety قبل الإطلاق.

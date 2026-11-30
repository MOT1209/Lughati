# تقرير المرحلة 1 — تدقيق المستودع وأساس الويب

التاريخ: 2026-11-30 · الفرع `ccr-bbc095ff-1jk90v` · **لا commit ولا push ولا نشر** (التعديلات في شجرة العمل فقط).

## الحالة عند البدء
شجرة نظيفة؛ لا ملفات ويب ولا وثائق المرحلة. (التحقق مذكور في المحادثة.)

## التغييرات
| الملف | التغيير |
|---|---|
| `package.json` / `package-lock.json` | إضافة `react-native-web ~0.21.4` و`@expo/metro-runtime ~58.0.17`؛ سكربتا `web` و`export:web` |
| `app.json` | قسم `web`: `bundler: metro`, `output: single`, `favicon` |
| `src/services/backend/secureStorage.web.ts` (جديد) | تخزين جلسة Supabase في localStorage على الويب (SecureStore فارغ هناك) |
| `src/services/direction.ts` | على الويب: ضبط `<html dir>` |
| `src/services/appLanguage.ts` | على الويب: ضبط `<html lang>` |
| `src/services/direction.test.ts` | اختبار جديد لفرع الويب |
| `docs/WEB_COMPATIBILITY_AUDIT.md`, `docs/WEB_IMPLEMENTATION_ROADMAP.md`, `docs/PHASE_1_REPORT.md` | جديدة |

لم يُحذف ولا يُعدَّل أي شيء في `site/` أو ميزات الذكاء الاصطناعي الست أو أندرويد (ملف `.web.ts` والفروع المشروطة بـ `Platform.OS === 'web'` فقط). لم تُكتب أسرار ولا مفاتيح.

## الاعتماديات
أُضيفتا بـ `npm install` بالإصدارات الواردة في `bundledNativeModules.json` لأن `npx expo install` فشل (لا اتصال بخوادم Expo). لم يُرفع Expo/RN. أبلغ npm عن ثغرات `audit` سابقة، لم تُعالَج.

## الأوامر ونتائجها (نُفِّذت فعلاً)
| الأمر | النتيجة |
|---|---|
| `npm ci` | نجح |
| `npm run typecheck` (قبل وبعد) | نجح |
| `npm run lint` (قبل وبعد) | نجح |
| `npx jest` | قبل: 763 ناجح؛ بعد: **764/764** (41 ملفاً) |
| `npx expo export --platform web` | نجح (`dist/`، مُتجاهَل في git) |
| `npx expo export --platform android` | نجح |
| `npx expo-doctor` | 18/20؛ فشل فحصان لانعدام الشبكة (`exp.host`, دليل RN) — لتشغيله: `npx expo-doctor` مع اتصال |
| Playwright على `dist/` (390px و1440px، `ar-SA`) | يعمل، لا أخطاء console، `dir=rtl lang=ar` بعد الإصلاح؛ فحص 8 مسارات: الحارس يعيد المحمي إلى `/onboarding`، صفحات auth تُعرض |

## غير مُتحقَّق (لا ندّعي نجاحه)
- أي شاشة بعد تسجيل الدخول على الويب، تسجيل الدخول/التسجيل الحقيقي، المزامنة، طلبات الذكاء الاصطناعي، الصوت على الويب، تشغيل أندرويد على جهاز/Expo Go، Safari/Firefox، `expo start --web` تفاعلياً (استُخدم التصدير + خادم ثابت).
- المطلوب: `.env.local` بمتغيري Supabase ثم `npx expo start --web`.

## مشاكل معروفة (تفاصيل في تقرير التدقيق)
1. `Alert.alert` لا يعمل على الويب ← حذف الحساب وحارس مغادرة الدرس وتأكيدات الإدارة معطّلة هناك.
2. `ai-gateway` بلا CORS ← الذكاء الاصطناعي سيفشل من المتصفح.
3. لا حد لعرض المحتوى على سطح المكتب؛ لا تنقل متجاوب.
4. استرجاع كلمة المرور/تحقق البريد بلا مسار ويب.
5. التوجيه العميق المحمي يفقد الوجهة؛ صفحة 404 غير مترجمة.
6. التوصية بنشر منفصل: لا يُستخدم `site/vercel.json` (CSP لا يسمح بـ Supabase).

## توصيات المرحلة 2 (بانتظار موافقتك)
1. طبقة `confirm()` موحّدة بدل `Alert.alert`.
2. CORS في `ai-gateway` (أصول مسموحة صريحة) + اختبار.
3. `ContentContainer` وتخطيط متجاوب (جوال/لوح/سطح مكتب).
4. تدفقات الاسترجاع والتحقق على الويب + Redirect URLs.
5. اختبار دخان Playwright في CI.
6. بعدها: النشر المنفصل ثم السبورة (انظر الخارطة).

**لم تبدأ المرحلة 2.**

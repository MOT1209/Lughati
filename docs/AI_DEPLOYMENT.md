# نشر نظام الذكاء الاصطناعي

> الحالة (2026-12-02): دالة `ai-gateway` **منشورة بالكود الحالي** (CORS، تسجيل كل طلب مع سبب الفشل، سجل التدقيق، التعليمات الإضافية، نقطة الفحص الساعي)، وهجرات `20261202000001/2` **مطبَّقة**. `AI_ALLOWED_ORIGINS=https://lughati-king.vercel.app` مضبوط. ما زال ناقصاً: سرّا مزوّد صحيحان من مزوّد واحد (عنوان OpenCode Zen الرسمي مع مفتاح جديد، فالمفتاح السابق انكشف)، ونموذج مفعّل وموجَّه من `/admin`؛ لذلك لم يُجرَّب طلب ذكاء اصطناعي ناجح حياً. الفحص الساعي مجدول لكنه خامل حتى تُضاف أسرار Vault و`HEALTH_CHECK_TOKEN` (`docs/ADMIN_PANEL.md`).

> **منذ 2026-12-03:** المزوّدون ومفاتيحهم يُدارون من لوحة الإدارة («المزوّدون»، المفاتيح في Vault)، وكذلك تشغيل/إيقاف كل ميزة والحدود العامة («المساعد الذكي»). الأسرار أدناه صارت **اختيارية**: `OPENCODE_ZEN_*` تخدم نماذج المزوّد القديم `opencode-zen` إلى أن يُضاف من اللوحة، و`AI_*_LIMIT` قيم افتراضية تتجاوزها اللوحة. يلزم مرة واحدة: `supabase db push` للهجرة `20261203000001` ثم `supabase functions deploy ai-gateway` (`docs/ADMIN_PANEL.md`).

1. **الهجرة:** `supabase db push` (الملف `20261104000001_ai_platform.sql`؛ مطبَّق حياً بالفعل).
2. **التوثيق الرسمي لـ OpenCode Zen** (https://opencode.ai/docs/zen/ و https://dev.opencode.ai/console/models): خذ منه عنوان API وطريقة المصادقة وقائمة النماذج المجانية الحالية وحدودها.
3. **الأسرار:**
   ```bash
   supabase secrets set OPENCODE_ZEN_API_KEY=... OPENCODE_ZEN_BASE_URL=...
   # اختياري إن لم تكن قائمة النماذج تحت العنوان الأساسي:
   # supabase secrets set OPENCODE_ZEN_MODELS_URL=https://…/models
   supabase secrets set AI_DAILY_REQUEST_LIMIT=40 AI_MINUTE_LIMIT=6 AI_MAX_OUTPUT_TOKENS=700   # اختياري
   ```
4. **النشر:** تم (انظر الحالة أعلاه). للتحديث: `supabase functions deploy ai-gateway` (لا تعطّل `verify_jwt`). الدالة القديمة `ai-tutor` (Anthropic) ما زالت منشورة على المشروع من مرحلة سابقة ولم تعد مستخدمة؛ احذفها من لوحة Supabase.
5. **مشرف:** اجعل حسابك مشرفاً (SQL في `AI_MODEL_REGISTRY.md`).
6. **التحقق من النماذج وتفعيلها:** حسب خطوات `AI_MODEL_REGISTRY.md`، ثم `routing.set` للمهام الست (أساسي مجاني + احتياطي مجاني).
7. **تجربة:** من التطبيق: المعلّم بالعربية («اشرح لي Akkusativ بالعربية») وبالألمانية؛ تحقق من `ai_usage_logs`.
8. **قبل النشر العام:** حدّث سياسة الخصوصية وData Safety (المحادثات تُخزَّن؛ حُدّثت في المستودع)، وأعد توليد `site/` عند الإطلاق.


## أصول تطبيق الويب (CORS)
لاستدعاء `ai-gateway` من المتصفح اضبط السر `AI_ALLOWED_ORIGINS` (أصول مفصولة بفواصل، مطابقة تامة، بلا `*`)، مثل `supabase secrets set AI_ALLOWED_ORIGINS=https://app.example.com`، ثم أعد النشر. التطبيقات الأصلية لا ترسل Origin ولا تتأثر. غير مُتحقَّق حياً أن بوابة `verify_jwt` تمرّر طلب OPTIONS؛ إن رفضته فاضبط `verify_jwt=false` لهذه الدالة مع إبقاء التحقق داخل المعالج (يقرأ المستخدم من الرمز أصلاً) بعد مراجعة أمنية.


## نشر بأمر واحد
`bash scripts/deploy-backend.sh` (من جهازك، مع Supabase CLI مسجّل الدخول): يربط المشروع، يطبّق الهجرات المعلّقة (ومنها `whiteboards`)، يضبط `AI_ALLOWED_ORIGINS=https://lughati-king.vercel.app`، وينشر `ai-gateway`. بعده اضبط سرّي المزوّد (`OPENCODE_ZEN_BASE_URL` و`OPENCODE_ZEN_API_KEY`، أي واجهة متوافقة مع OpenAI `/chat/completions`) وفعّل نموذجاً من `/admin`.

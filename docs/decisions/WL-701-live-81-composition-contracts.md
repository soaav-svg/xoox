# WL-701 — `LIVE-81`: تحليلُ الاعتماديّاتِ وعقودُ الربطِ للوحداتِ الأربعِ غيرِ المركَّبة

> **التاريخ:** 2026-12-12.
>
> **المرجع:**
>
> - تصنيف `config/unmounted-libraries.yaml` (‏`WL-669`، و`WL-687`/`WL-688`).
> - `docs/decisions/WL-673-live-81-vision-and-inputs.md` (‏المدخلاتُ م1–م9).
> - `scripts/measure-runtime-reach.mjs`.
> - حدودُ `WL-700` المعلنةُ لتركيبِ `LIVE-81` (‏`EGRESS-R5`/`EGRESS-R9`).
>
> **هذه مراجعةٌ ذاتيّة** من المنفِّذ، لا مراجعةٌ مستقلّة. **ولا تُركِّبُ شيئاً:** الوحداتُ الأربعُ تبقى غيرَ مبلوغةٍ من
> أيِّ مسارٍ يُشغَّل (‏`tests/tooling/unmounted-libraries.test.mjs` ‏6/6 بلا تغيير). وتصميمُ جذرِ تركيبِ الخروجِ
> (‏حصرُ إصدارِ الناقلِ المختوم، `EGRESS-R8`) لـ`WL-697` ولا يُكرَّرُ هنا.
>
> **قاعدةُ هذه الوثيقة:** لا مدخلَ مالكٍ مختلَق — لا مزوِّدُ استدلالٍ ولا مفتاحُه، ولا قنواتُ إشعارٍ ولا معرِّفاتُها،
> ولا مناوبونَ مسمَّون، ولا أسرارُ إنتاج. وكلُّ بديلِ اختبارٍ في الاختباراتِ المرافقةِ غيرُ إنتاجيٍّ باسمِه.

## 1 — مسارُ النداءِ اليوم (‏مقيس)

| الوحدة | من يستوردُها في `src/` | من يستوردُها من مسارٍ يُشغَّل | مستهلِكُها المقصود |
| --- | --- | --- | --- |
| `egress` | `src/inference/adapters/https.mjs` (‏`EgressGate.isGenuine`)، وأنواعٌ في `src/notifications/channels/email.mjs` | لا أحد | قناتا `notifications` ومُوائمُ `inference` — بوابةٌ **محقونةٌ** لا مستورَدة |
| `inference` | لا أحد خارجَها | لا أحد | لا مستهلِك (‏م3) |
| `notifications` | لا أحد خارجَها | لا أحد | المقصودُ `incident-response` — **لكنّ عقدَه غيرُ عقدِها** (‏ع-٩) |
| `owner-identity` | لا أحد خارجَها | لا أحد | `notifications` وحدَها — ولا تستوردُها: الوجهةُ نصٌّ يُمرَّرُ إلى `dispatch` |

**العدُّ المقيسُ (‏2026-12-13، بعدَ دمجِ رأسِ التكامل `eff6b8b1`)** —
`node scripts/measure-runtime-reach.mjs scripts/production-entry.mjs src/production/entrypoint.mjs src/production/sovereign-console.mjs scripts/serve-state.mjs`
(‏إغلاقُ الاستيرادِ المتعدّي من نقاطِ الدخولِ الإنتاجيّةِ وخادمِ التطوير):

| الفئة | موصولٌ من الإنتاج / الإجمالي | من أدواتِ `scripts/` كلِّها | مسارُ الاستدعاءِ إن وُجد |
| --- | --- | --- | --- |
| `egress` | 0/3 | 1/3 | `scripts/guard-inference.mjs` ⇒ `src/inference/providers.mjs` ⇒ `src/inference/adapters/https.mjs` ⇒ `src/egress/egress-gate.mjs` — حاجزُ فحصٍ لا مسارُ إنتاج |
| `inference` | 0/8 | 5/8 | الحاجزُ نفسُه وحدَه |
| `notifications` | 0/5 | 0/5 | لا أحد |
| `owner-identity` | 0/4 | 0/4 | لا أحد |

ولا `import()` ديناميكيٌّ في `src/production/**` ولا `scripts/serve-state.mjs` يبلغُ أيّاً منها (‏ما فيهما من `import(…)`
تعليقاتُ أنواع JSDoc). فـ`LIVE-81` قائمٌ بحالِه: **0 من 20** ملفّاً في الفئاتِ الأربعِ موصولٌ في مسارِ الإنتاج.

والرابطُ الوحيدُ المبنيُّ بينها اليوم: `inference` ⇒ `egress` (‏`WL-686`). أمّا `notifications` ⇒ `egress` فحقنٌ
بشكلٍ بنيويٍّ (‏`{ send }`)، وكلُّ اختباراتِه السابقةِ بوابةٌ مزيَّفةٌ تُرجِعُ ما تتوقّعُه القناة.

## 2 — مسارُ النداءِ المطلوب (‏حينَ تُعطى المدخلات)

```text
جذرُ التركيب (‏محميّ: `scripts/production-entry.mjs` / `src/production/**` — بإذنِ المالك)
  ├─ PersistentEventLog مختومٌ بخاتمِ الإنتاج (‏`src/root-of-trust/**`، محميّ)
  │    └─ sealedAudit(log)                       ← ع-١
  ├─ EnforcementPoint(سياساتُ المالك: مَن يخرجُ وإلى أين)   ← ع-٥ (‏م7)
  ├─ EgressGate({ destinations: سجلُّ المالك (‏م7)، classifier إلزاميٌّ في الإنتاج، transport: مقبضٌ مختومٌ يُصدِرُه الجذرُ (‏`WL-697`) })
  │    ├─ TelegramBotChannel / EmailChannel   ← ع-٢، ع-٣، ع-٤، ع-٦
  │    │    └─ NotificationDispatcher(audit)  ← ع-٨
  │    │         ↑ الوجهةُ من owner-identity (‏م6) إن isDeliverable   ← ع-١٠
  │    │         ↑ مُوائمُ Notifier لـincident-response              ← ع-٩
  │    └─ createDeclaredHttpsAdapter (‏م1، م2) ⇐ مستهلِكٌ (‏م3)           ← ع-١١
```

## 3 — عقودُ الربط

كلُّ عقدٍ: ما يلزمُ المُركِّبَ، وحالتُه بعدَ `WL-701`.

- **ع-١ السجلّ.** `sealedAudit(PersistentEventLog المختوم)` لنقطةِ التفويضِ والبوابةِ والمُرسِلِ معاً — لا
  `createSealedEventSink` (‏يُرفَضُ عندَ بناءِ البوابة، B1). قيدُ المحاولةِ بـ`appendSealed` منتظَراً، والخاتمتانِ
  عبرَ `append` غيرِ المنتظَر، فيُستدعى `flush()` عندَ الإيقاف وفشلُه يُعامَلُ فشلَ تدقيق. والكشفُ بشكلِ السجلّ
  (‏N-2). **الحالة:** مقيسٌ في `WL-700`، ومُطبَّقٌ في اختبارِ التركيبِ هنا.
- **ع-٢ شكلُ نتيجةِ الناقل.** الناقلُ الوحيدُ في `src/` (‏`createHttpsEgressTransport`) يُرجِعُ `{ status, text, overflow }`.
  **قناةُ Telegram كانت تنتظرُ `{ ok }` كائناً**، فكلُّ إرسالٍ ناجحٍ يُقيَّدُ `failed` «نتيجة غير متوقعة» وسجلُّ
  الخروجِ يقولُ `egress.sent` (‏`TG-1`، أحمرُ على `5715c8fe`). **الحالة: أُصلِحَ في هذا الطلب، وصفُّ `LIVE-85` مفتوحٌ حتى الدمجِ والمراجعة** (‏حلُّ `text`، والنجاحُ حالةٌ 2xx
  و`ok: true` معاً، `TG-6`). وقناةُ البريدِ تنتظرُ `{ messageId }` — ولا ناقلَ SMTP في `src/` أصلاً (‏ع-٦).
- **ع-٣ دلالةُ الفشل.** رفضُ البوابةِ قبلَ النقلِ غيرُ فشلِ النقلِ بعدَ قيدِ المحاولة (‏`afterAttempt: true` —
  ربّما وصلت). **قناةُ Telegram كانت تَسِمُ الاثنين `EGRESS_REFUSED`** (‏`TG-3`، أحمر). **الحالة: أُصلِحَ في هذا الطلب، وصفُّ `LIVE-86` مفتوحٌ حتى الدمجِ والمراجعة** — `EGRESS_TRANSPORT_FAILED (afterAttempt=true, attemptId=…؛ ربّما وصلت الرسالة)`
  والرفضُ `EGRESS_REFUSED (<الرمز>)` (‏`TG-4`). **باقٍ:** قناةُ البريدِ تُفرِّقُ منذُ 2026-10-17 لكن بلا
  `attemptId`، ومُوائمُ الاستدلالِ يلفُّ `EGRESS_TRANSPORT_FAILED` في `TRANSPORT_FAILED` بلا علامةِ «ربّما وصل» —
  عملانِ صغيرانِ بلا أسرار (‏§5).
- **ع-٤ رمزُ بوتِ Telegram — عقدٌ مفتوحٌ لا يُحَلُّ بتخمين.** Bot API يطلبُ الرمزَ في **مسارِ العنوان**
  (‏`/bot<token>/sendMessage`)، والبوابةُ تكتبُ `uri` الجهةِ في `egress.attempted`/`egress.sent`، والناقلُ لا يقبلُ إلا
  ترويساتٍ في الظرف. فالقناةُ تقرأُ `getToken()` ولا تملكُ أن تُمرِّرَه (‏`TG-5` يقيسُ أنّه لا يخرجُ ولا يُكتَب).
  فتركيبُ Telegram اليومَ إمّا يكتبُ الرمزَ في السجلِّ المختوم (‏إن وُضِعَ في `uri`) وإمّا لا يُوثِّقُ نفسَه. **ما يلزم:**
  قدرةٌ في الناقلِ لجزءِ مسارٍ سرّيٍّ يُحَلُّ من مخزنِ الأسرارِ وقتَ النقلِ ويُحجَبُ في كلِّ أثر — تغييرٌ في `src/egress`
  يُنسَّقُ مع `WL-697` (‏جذرُ الإصدار)، لا يُكتَبُ هنا. ومسجَّلٌ عقداً مفتوحاً في قوسِ `LIVE-81`، وأُبلِغَ به منفِّذُ `WL-697`.
- **ع-٥ الفاعلُ والسياسة.** فاعلُ القناتَين الافتراضيُّ `system:notifications` (‏Telegram بلا دور، والبريدُ `role: system`)،
  وسياسةُ `pol:egress-approved-destinations` تعتمدُ `federation:audit-mirror` و`federation:archive` وحدَهما. فأيُّ
  فاعلٍ يخرجُ باسمِ الإشعاراتِ وإلى أيِّ جهةٍ **قرارُ سياسةٍ للمالك** (‏م7). الاختبارُ يُضيفُ `telegram-api` في نسخةٍ
  مؤقّتةٍ ويُمرِّرُ فاعلَ المِسنَد، ولا يُغيِّرُ `config/policies.yaml`. وفجوةُ نوعٍ مقيسة: نوعُ `TelegramBotChannel` يصفُ الفاعلَ `{ id }` والبوابةُ تطلبُ `PolicyActor` كاملاً (‏`tsc` يرفضُ تمريرَ البوابةِ الحقيقيّة)، فالاختبارُ يُحوِّلُ صراحةً ولا يُغيِّرُ الفاعلَ الافتراضيّ.
- **ع-٦ معرِّفاتُ الجهات.** Telegram يُثبِّتُ `telegram-api`؛ والبريدُ يستعملُ `config.host` معرِّفاً، ويحتاجُ ناقلَ
  SMTP لا يوجد (‏الهيكلُ في `tests/notifications/external-delivery.test.mjs` متخطّى ولا يُشغَّل). فإمّا ناقلُ SMTP
  مختومٌ (‏تصميمٌ في `src/egress`، يُنسَّقُ مع `WL-697`) وإمّا مزوِّدُ بريدٍ بواجهةِ `https` (‏قرارُ المالك، م4).
- **ع-٧ المُصنِّف.** البوابةُ في الإنتاجِ تُرفَضُ بلا مُصنِّف (‏`CLASSIFIER_REQUIRED_IN_PRODUCTION`)، والقناتانِ
  تُعلِنانِ `internal`. أيُّ تصنيفٍ لمحتوى التنبيهِ مسموحٌ بخروجِه قرارُ حوكمةِ البيانات.
- **ع-٨ قيدُ المُرسِل.** `NotificationDispatcher` يُنادي `audit.append` بلا انتظار. على `sealedAudit` بعدَ فشلِ ختمٍ
  يرمي `append` متزامناً فيرفضُ `dispatch` **بعدَ** أن أرسلت القناة (‏نظيرُ `R5R9-6`). ويُكتَبُ `messageSubject` في
  القيد — فالعنوانُ لا يحملُ بياناتٍ حسّاسة، أو يُقنَّع. ومعرِّفُ المحادثةِ مُقنَّعٌ في كلِّ قيد (‏`TG-5`).
- **ع-٩ مستهلِكُ الإشعارات.** `incident-response` له `Notifier` بعقدِه (‏`sender.send(url, method, payload)` ⇒
  `{ status, delivered }`) لا `NotificationDispatcher`. فالتركيبُ يحتاجُ مُوائماً بينهما يحوِّلُ نقطةَ التسليمِ إلى
  هويّةِ مالكٍ وقناة. والمُوائمُ نفسُه بلا أسرار (‏§5)، وما يربطُه بأشخاصٍ (‏م8) للمالك.
- **ع-١٠ هويّةُ المالك.** تُمرَّرُ `identityValue` وجهةً إن `isDeliverable` (‏نشطةٌ وموافَقٌ عليها وغيرُ ملغاة)،
  و`secretRef` اسمُ متغيّرٍ لا قيمة. القيمُ نفسُها م6.
- **ع-١١ الاستدلال.** مربوطٌ بالبوابةِ منذُ `WL-686`؛ ويلزمُه م1 وم2 وم3، وجهةُ المزوِّدِ في سجلِّ م7.

- **ع-١٢ الغيابُ رفضٌ (‏عقدٌ عامّ).** كلُّ مدخلِ مالكٍ غائبٍ يُرفَضُ برمزٍ مسمّى قبلَ أيِّ بايتٍ يخرج — لا قيمةٌ
  افتراضيّةٌ ولا وجهةٌ فارغة. **الحالة: مقيسٌ لكلِّ فئةٍ** في `tests/notifications/live81-owner-inputs-fail-closed.test.mjs`
  (‏11/11) على الوحداتِ والإعدادِ الحقيقيَّين، وخادمٌ محلّيٌّ يعدُّ الاتّصالات: م1/م2 مفتاحُ المزوِّدِ ⇒ `INFERENCE_ADAPTER_KEY_ABSENT`
  (‏`FC-1`)، والبوابةُ غائبةٌ ⇒ `INFERENCE_ADAPTER_EGRESS_GATE_REQUIRED` (‏`FC-2`)؛ م7 سجلُّ الجهاتِ ⇒ `EGRESS_DESTINATION_UNKNOWN`
  و0 اتّصال (‏`FC-3`)، وجهةٌ بلا إذنٍ في `config/policies.yaml` ⇒ رفضٌ و0 اتّصال (‏`FC-4`)؛ والإنتاجُ بلا مُصنِّفٍ ⇒
  `EGRESS_CLASSIFIER_REQUIRED_IN_PRODUCTION` (‏`FC-5`)؛ م5 رمزُ البوت ⇒ `not_configured` (‏`FC-6`)؛ م6 معرِّفُ المحادثة ⇒
  `TELEGRAM_CHAT_ID_INVALID` (‏`FC-7`، **كانَ يخرجُ بوجهةٍ فارغة — `LIVE-90`، أُصلِح**) وصيغتُه تطابقُ `owner-identity`
  (‏`FC-7b`)؛ م4 إعدادُ SMTP ⇒ `not_configured` (‏`FC-8`)؛ وهويّةٌ بلا قيمةٍ أو موافقةٍ لا تُسلَّم (‏`FC-8b`). **وحدٌّ
  مقيس:** `NotificationDispatcher` يُبنى بلا سجلٍّ ويُرسِلُ بلا أثر (‏`FC-9` — `LIVE-91`، مفتوح، مع ط-٣). وم8 (‏المناوبون)
  مقيسٌ قبلاً: `person: null` ⇒ رمزُ الخروجِ 78 في منفِّذِ التمرين (‏`WL-687`/`WL-696`).

## 4 — المدخلاتُ التي يملكُها المالكُ وحدَه

لا جديدَ يُختلَق؛ هي م1–م9 من `docs/decisions/WL-673-live-81-vision-and-inputs.md` §3 بنصِّها، ويُضافُ إليها
تحديدٌ لا مدخل:

- **م7 يشملُ الفاعل:** لا قائمةُ الجهاتِ وحدَها، بل مَن (‏أيُّ دورٍ) يخرجُ إليها باسمِ الإشعاراتِ (‏ع-٥).
- **م4 يشملُ نوعَ الواجهة:** SMTP مباشرةً (‏يلزمُه ناقلٌ جديد) أو مزوِّدُ بريدٍ بـ`https` (‏ع-٦).

## 5 — ما يُنجَزُ بلا سرٍّ، طلباتٌ مستقلّة

| # | العمل | الموضع | الحالة |
| --- | --- | --- | --- |
| ط-١ | قناةُ Telegram تقرأُ ردَّ الناقلِ الحقيقيِّ وتُفرِّقُ الرفضَ من فشلِ ما بعدَ المحاولة (‏ع-٢، ع-٣) | `src/notifications/channels/telegram-bot.mjs` | **هذا الطلب** (‏`WL-701`) |
| ط-٢ | `attemptId` في سببِ فشلِ البريد، و«ربّما وصل» في خطأِ مُوائمِ الاستدلال (‏ع-٣) | `src/notifications/channels/email.mjs`، `src/inference/adapters/https.mjs` | مفتوح |
| ط-٣ | قيدُ المُرسِلِ بـ`appendSealed` منتظَراً أو صريحِ الحدّ (‏ع-٨) | `src/notifications/dispatcher.mjs` | مفتوح |
| ط-٤ | مُوائمُ `Notifier` ⇒ `NotificationDispatcher` باختبارِ تركيبٍ وبدائلَ صريحة (‏ع-٩) | `src/incident-response/` أو `src/notifications/` | مفتوح |
| ط-٥ | جزءُ مسارٍ سرّيٌّ في الناقل (‏ع-٤)، وناقلُ SMTP إن قُرِّر (‏ع-٦) | `src/egress/` — **بالتنسيقِ مع `WL-697`** | مفتوح، تصميم |
| ط-٦ | الغيابُ رفضٌ لكلِّ مدخلِ مالك (‏ع-١٢)، وفحصُ معرِّفِ المحادثة (‏`LIVE-90`) | `src/notifications/channels/telegram-bot.mjs`، `tests/notifications/live81-owner-inputs-fail-closed*.test.mjs` | **هذا الطلب** (‏`WL-701`) |

ولا شيءَ منها يُركِّبُ وحدةً في مسارٍ يُشغَّل: التركيبُ في جذرٍ محميٍّ بإذنِ المالكِ وبمدخلاتِه.

## 6 — الدليل

- `tests/notifications/live81-telegram-composition.test.mjs` — هويّةُ مالكٍ ⇒ `NotificationDispatcher` ⇒ `TelegramBotChannel` ⇒
  `EgressGate` الحقيقيّة ⇒ `createHttpsEgressTransport` المختوم ⇒ خادمُ `https` محلّيٌّ بديلٌ لـBot API، والسجلُّ
  `PersistentEventLog` بـ`sealedAudit`. على `5715c8fe`: ‏1/5 (‏`TG-1`…`TG-4` حمراء، و`TG-5` حدٌّ مقيس). بعدَ الإصلاح ‏6/6.
- `tests/notifications/live81-telegram-composition-mutations.test.mjs` — ضابطٌ وخمسُ طفراتٍ في القناةِ تسقطُ كلُّها.
- `tests/notifications/live81-owner-inputs-fail-closed.test.mjs` — ع-١٢ لكلِّ فئة؛ قبلَ إصلاحِ `LIVE-90` ‏9/11 (‏`FC-7`/`FC-7b` حمراء،
  `docs/external-review/evidence/wl701-live90-chat-id-2026-12-13/red-before-fix.tap`)، وبعدَه 11/11.
- `tests/notifications/live81-owner-inputs-fail-closed-mutations.test.mjs` — ضابطٌ وأربعُ طفراتٍ في فحصِ المعرِّفِ تسقطُ كلُّها.

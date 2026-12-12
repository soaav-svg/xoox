# مراجعة أمنيّة مستقلّة — `EGRESS-R8` (‏`WL-692`)، الكوميت `5a121cfa`

- **المراجِع:** وكيل مراجعة مستقلّ (‏ليس المنفِّذ)، `/root/egress_r8_security_reviewer`.
- **الكوميت المراجَع:** `5a121cfa421cb17498153b056aafc7dc16af6f6a` (‏الفرع `wl-692-egress-r8-sealed-transport`) فوقَ رأسِ التكامل `b5996312`.
- **التاريخ:** 2026-12-12.
- **البيئة:** Node `v20.20.2`، و`npm ci` منفَّذٌ مسبقاً. **لم يُعدَّل أيُّ ملفٍّ في المستودع** (‏`git status --short | wc -l` ⇒ `0`)، ولا كوميت ولا دفع. المسابير في `review-WL-692/probes/`، ونسخةُ الأساس للمقارنة في `/tmp/r8-base` (‏`git archive b5996312` مع ملفّات `src/root-of-trust/*.mjs` المبنيّة).

## الحكم النهائي: **موافقة بشروط**

العيبُ الذي يصفه `EGRESS-R8` أُغلِق في نموذج التهديد المعلَن. في الأساس `b5996312` يفتح النداءُ المباشرُ للناقل مِقبساً، وفي `5a121cfa` يُرفَض (‏P00). والمقبضُ لا يُزوَّر بالنسخ ولا بـProxy ولا بالوراثة، ولا يُربَط مرّتين، ولا يستهلكه بناءٌ مرفوض. والاختباراتُ تقيس سلوكاً حقيقيّاً، وطفراتُها حقيقيّةٌ وترسب. **لا ملاحظةَ حاجبة.** وهناك شرطان قبل الدمج (‏M-1 وM-2) لأنّ الختمَ ينكسر بتعديل `WeakMap.prototype`، والتعليقُ في الشفرة يَعِدُ بما لا يتحقّق.

## الأوامر ونتائجها

| الأمر | النتيجة |
|---|---|
| `node --version` | `v20.20.2` |
| `git diff --stat b5996312 5a121cfa` | 6 ملفّات، `+623/−98` (‏`src/egress/egress-gate.mjs`، `src/egress/https-transport.mjs`، اختباران جديدان، `tests/helpers/inference-egress.mjs`، `tests/inference/https-egress.test.mjs`). **لا تغييرَ في `docs/`.** |
| `node --test --test-concurrency=1 tests/egress/ tests/inference/ tests/tooling/guard-inference-i13.test.mjs tests/fence/effects.test.mjs` | `tests 154 / pass 153 / fail 0 / skipped 1`، `EXIT=0` (‏~70 ثانية). وعلامتا `# SKIP` بيئيّتان في ملفّاتٍ لم يمسّها الفرق: `E6 cgroup.kill` (‏`XUUX_CGROUP_PARENT` غير مضبوط) و`WL-541` (‏`DATABASE_URL` غير معلَنة). |
| (‏من الناتج نفسه) طفرات `R8-M0..R8-M9` | `ok 25`…`ok 34`: الشجرةُ غيرُ المطفَّرة تنجح، وكلُّ طفرةٍ من الطفرات التسع يرسب عليها اختبارُ `R8-n` المتوقَّع. |
| `npm run guard:inference` | ✅ ينجح (‏`I13`/`I14` وبقيّة الحواجز). |
| `node probes/p00-baseline-direct-call.mjs` | على الأساس: `typeof=function call=Error:no-net sockets=1`. وعلى الرأس: `typeof=object call=TypeError:t is not a function sockets=0`. |
| `node probes/p01-weakmap-set.mjs` | `stolen impl: function` … `sockets opened without gate: ["attacker.invalid:undefined/exfil"]` ⇒ **BYPASS** |
| `node probes/p02-weakmap-get.mjs` | `entry captured: true bound: true` ثمّ `second bind after reset: OK` ثمّ مِقبسٌ بلا بوابة ⇒ **BYPASS** |
| `node probes/p03-weakmap-preload.mjs` | تعديلٌ قبلَ التحميل مع `?v=1`: `stolen impls: 1`، `sockets: 1` ⇒ **BYPASS**. ومقبضُ `?v=1` مختومٌ في الوحدة القانونيّة (‏`true`) لا في `egress-gate.mjs?v=2` (‏`false`). |
| `node probes/p04-fake-ep-gate.mjs` | بوابةٌ بنقطة تفويضٍ وسجلٍّ مزيَّفَين، ومقبضٌ جديد، واستيرادٌ بصيغتَي N-1/N-2 ⇒ `sockets: ["attacker.invalid/exfil"]` (‏الحدّ المعلَن، `LIVE-81`). |
| `node probes/p05-misc.mjs` | Proxy/وراثة ⇒ `EGRESS_DEPENDENCY_MISSING`؛ نداء المقبض و`Reflect.apply` ⇒ `TypeError`؛ خصائص المقبض `["label"]` ونموذجه `[Symbol.toStringTag]` مجمَّدٌ بنموذجٍ `null`؛ خطاطيف `Function.prototype.call/apply/bind` لا ترى الدالّة (‏`[]`)؛ مُعيِّنات `Object.prototype.impl/bound` لا تلتقط شيئاً (‏تحقّقٌ منفصلٌ في `/tmp/opleak.mjs` ⇒ `[]`)؛ الربط المزدوج ⇒ `EGRESS_TRANSPORT_ALREADY_BOUND`؛ رفض الإنتاج ثمّ بناءٌ صحيح ⇒ `OK`؛ إعادة ختم المقبض ⇒ `DEPENDENCY_MISSING`؛ الصنف الفرعي لا يرى حقولاً (‏`[]`)، والبوابة مجمَّدة؛ `util.inspect` لا يكشف شيئاً؛ سباق 3 بُناة ⇒ `[fulfilled, rejected, rejected]`؛ مُحصِّل `transport` يُقرأ مرّةً واحدة؛ `socketsOpened: 0`. |
| `node probes/p05b-send-hooks.mjs` | خطاطيف `Function.prototype` أثناء `send` حقيقيّ لا ترى دالّة النقل: `[]`. |
| `node probes/p06-cause.mjs` | `refusal.cause` يحمل رمز الناقل (‏`EGRESS_HTTPS_HEADER_FORBIDDEN`/`DESTINATION_MISMATCH`)، ولا دالّةَ يمكن بلوغُها من الأخطاء أو السجلّ: `[]`. لكنّ رمياً **متزامناً** من `requestFn` يصل خاماً في `cause` (‏`cause keys: stack,message,code`). |
| `node probes/p07-hardened-sketch.mjs` | تصميمٌ بديلٌ بحقولٍ خاصّة: `{"stolen":0,"second":"ALREADY_BOUND","frozen":true,"proxySealed":false,"inheritSealed":false}`. |

## الملاحظات

### حاجبة
لا يوجد.

### مطلوبة قبل الدمج

**M-1 — الختمُ ينكسر بتعديل `WeakMap.prototype`، ويمكن إعادةُ ضبط الربط (‏P01/P02/P03).**
تستدعي الشفرةُ `SEALED_TRANSPORTS.set/get/has` من النموذج العامّ لحظةَ النداء:
- إن عُدِّل `WeakMap.prototype.set` في أيّ وقتٍ قبل `createHttpsEgressTransport()`، التُقِط `{ impl }` ونُودِيَت الدالّةُ الحقيقيّة مباشرةً، فيُفتَح مِقبسٌ بلا بوابة ولا تفويض ولا `egress.attempted`.
- وإن عُدِّل `WeakMap.prototype.get` قبل البناء، التُقِط المدخلُ القابلُ للتعديل `{ impl, bound }`. حينها يُعاد `bound=false` فيُربَط المقبضُ ببوابةٍ ثانية، أو تُنادى `impl` مباشرةً.
- ويصحّ ذلك أيضاً قبل التحميل ومع `?v=`.

وهذا ينقض ما يعِدُ به التعليقُ في `egress-gate.mjs`: «الدالّةُ لا تُرَدُّ ولا تُقرأُ بعدَ الختم» و«لا يُزوِّرُه … وكيلٌ». ولا يكشف أيُّ اختبارٍ هذا الطريق، فكلُّ الاختبارات تنجح مع هذا الهجوم.

السياق الذي يخفّف الخطر: من يملك تنفيذ شفرةٍ داخل العمليّة يستطيع غالباً استيراد `node:https` (‏`src/transport/tls.mjs` يستورده، و`fetch` موجودٌ في `src/root-of-trust/key-provider-remote.mjs`)، ولا يحرس ذلك إلا فحصٌ ساكن. فالأثرُ الإضافيّ محدود، ولذلك ليست الملاحظةُ حاجبة. لكنّ العلاج رخيصٌ ويجعل الوعدَ صادقاً. **المطلوب:**
1. استبدالُ الـWeakMap بصنفٍ له حقولٌ خاصّة (`#impl` و`#bound`)، وفحصِ العضويّة بـ`#impl in c`. فالحقول الخاصّة لا تمرّ بأيّ نموذجٍ عامّ، وقد أثبت P07 أنّها تصمد. وإلّا فيُكتفى على الأقلّ بالتقاط `WeakMap.prototype.get/set/has` عند تحميل الوحدة، مع إعلان أنّ التعديل قبل التحميل يبقى خارج الحماية.
2. إضافةُ اختبارٍ يعدّل `WeakMap.prototype.set/get` ثمّ يؤكّد أنّ المِقبس لم يُفتح، وإضافةُ طفرةٍ تقابله.

**M-2 — سجلُّ الديون لم يُحدَّث، والإغلاقُ يحتاج إعلانَ حدوده بصدق (‏P04).**
لم يعدّل الفرقُ `docs/roadmap/06-debt-register.md`. ويُظهر P04 أنّ أيّ شفرةٍ تستورد المصنعَ والبوابةَ تحصل على مقبضٍ جديد، فتبني بوابةً بنقطة تفويضٍ وسجلٍّ مزيَّفَين، ثمّ تفتح مِقبساً إلى جهةٍ تختارها. يتمّ هذا بصيغتَي N-1 (‏`eg.EgressGate`) وN-2 (‏`'https-' + 'transport.mjs?v=1'`) اللتين لا يلتقطهما `I13`/`I14`. أمّا داخل `src/` و`scripts/` فيلتقط الاختبار `R8-7` صيغةَ `import()` غير الحرفيّة، وقد قاسته الطفرة `R8-M7`. فالمحقَّق هو «لا مِقبسَ إلا وأمامه `EgressGate.send`»، وليس «قدرةٌ لا يملكها إلا جذر التركيب». وهذا يطابق معيار الإغلاق حرفيّاً («ناقلٌ مختومٌ لا يعمل إلا ببوابة»)، ويطابق ما أعلنه المنفِّذ في التعليق. **المطلوب:** أن يحدّد صفُّ `EGRESS-R8` نطاقَ الإغلاق وأن يحيل الباقي صراحةً إلى `LIVE-81` أو إلى دَينٍ جديد. والباقي هو صدقُ نقطة التفويض المحقونة، أي أنّ البوابة لا تتحقّق من أصالة `EnforcementPoint`، ومعه مسألةُ قدرة المصنع على إصدار مقبضٍ لكلّ مستورد. ويُذكَر M-1 في الصفّ كذلك إن لم يُعالَج.

### غير حاجبة

- **N-a — `refusal.cause` يحمل الخطأ الخامّ عند الرمي المتزامن (‏P06).** يرمي الناقل `EgressError` بعد تنقيح رسالته (‏S-6). لكنّ الرمي المتزامن من `requestFn` داخل منفِّذ الـPromise يصل خاماً، والسطر الجديد `refusal.cause = error` يعيده إلى المُنادي دون تنقيح. ومع `https.request` الحقيقيّة تكون هذه الرسائل غالباً عن وسائطَ يملكها المُنادي أصلاً، فالخطرُ منخفض. والأفضل: ألّا يُعلَّق `cause` إلا إن كان `EgressError` برمزٍ من `EGRESS_HTTPS_ERRORS`، أو أن يُلفّ النداءُ المتزامن في `try` داخل الناقل. ملاحظةٌ مجاورة سابقةٌ للفرق: رسالةُ الخطأ نفسُها تدخل `egress.refused` في هذا المسار.
- **N-b — البوابة ما زالت تقبل دالّةً خامّاً ناقلاً.** هذا ضروريٌّ للمزيَّفات والمسابير في `docs/external-review/probes`، ولا يمنح قدرةً جديدة. لكنّه يعني أنّ «لا ناقلَ إلا مختوماً» ليس ثابتاً في الإنتاج. يُقترح في `LIVE-81` اشتراطُ مقبضٍ مختومٍ عند `STATE_ENV=production`.
- **N-c — اختبارُ `R8-7` نصّيٌّ بأفضل جهد.** وهو معلَنٌ مكمِّلاً لا بديلاً، ومقيسٌ بثلاث طفرات. يتجاوزه مثلاً `globalThis['imp'+'ort']`، لكنّه لا يحمل الإغلاق، والسلوكُ يحمله `R8-1..R8-6`.

### خارج النطاق (‏معروفةٌ لدى المنفِّذ، وليست حاجبةً لـR8)
- `HaltFencedTransport` في `src/fence/effects.mjs` يمرّر `record.signal`، والناقل يقرأ `envelope.signal`، ولا يستطيع لفَّ مقبضٍ مختوم. لا يستعمله أيُّ ملفٍّ في `src/` أو `scripts/` غيرُ ملفّه (‏`grep -rn HaltFencedTransport src scripts` ⇒ لا شيء)، فلا ارتدادَ اليوم. لكنّ تركيبَ السياج مع `https` يجب أن يُصمَّم داخل البوابة أو المصنع ضمن `LIVE-81`.
- صدقُ نقطة التفويض المحقونة من جذر التركيب (‏`LIVE-81`)، وانظر M-2.
- مسارات خروجٍ أخرى خارج البوابة (‏`fetch` في `key-provider-remote.mjs`). خارج R8.

## تقييم الاختبارات

- **السلوك:** `R8-1..R8-6` تشغيليّة. `R8-1/2` تنادي المقبضَ وكلَّ صادرٍ دالّيّ، وتعدّ المقابس عبر `requestFn`. `R8-3` تبني بوابةً بستّة تزويرات. `R8-4/5` تبني فعلاً وترفض بالرمز المسمّى. `R8-6` تقيس الترتيب الحقيقيّ: `egress.attempted` وخصمُ الحصّة قبل المِقبس، ولا مِقبسَ لفاعلٍ غير مأذون. أمّا `R8-7` فنصّيٌّ ومعلَنٌ كذلك.
- **الطفرات:** تسعٌ حقيقيّة. تفشل على الاستبدال إن لم ينطبق (`assert.notEqual(after, before)`)، وتشترط رسوبَ معرّف الاختبار المقصود بعينه، وتتحقّق أولاً من أنّ الشجرة غيرَ المطفَّرة تنجح (`R8-M0`). وأوّلها يعيد شكلَ ما قبل الإصلاح. والنقص الوحيد هو طفرةُ وهجومُ النموذج العامّ (‏M-1).
- **لا تخفيف:** لا `skip` ولا `only` ولا `todo` في الفرق، ولا رفعَ لمُهل (‏`timeoutMs: 300` نُقل كما هو إلى المِسنَد). أُزيلت 4 أسطر `assert.` وأُضيف 49. والأربعة المحذوفة في `https-egress.test.mjs` استُبدل كلٌّ منها بتوكيدٍ مكافئٍ عبر البوابة. وصار التوكيد أدقّ: يشترط `TRANSPORT_FAILED` ومعه `cause.code` المسمّى، أي أنّ الناقل بُلِغ فعلاً ورفض بالسبب المقصود، ويضيف «لا مِقبسَ فُتِح». والمِسنَد صار يعدّ `transported` عند حدّ المِقبس، وهذا أصدق من عدّه عند حدّ الدالّة. والتغطية التي فُقدت هي تمريرُ سجلّ جهةٍ مخالفٍ للمسجَّل إلى الناقل مباشرةً، وصار ذلك مستحيلاً بنيويّاً، وما زال الدفاع الثاني مقيساً بـ`expectedUri`.

## مواضع الإنشاء والاستيراد والنداء

`git grep -n -E "https-transport|createHttpsEgressTransport|sealEgressTransport|isSealedEgressTransport" 5a121cfa -- src scripts docs/external-review/probes tests`:
- `src/egress/https-transport.mjs` يعرّف المصنع ويختم الناقل. و`src/egress/egress-gate.mjs` يعرّف `seal/isSealed`. و`src/inference/adapters/https.mjs` يذكره في تعليقٍ ورسالةِ خطأٍ فقط، بلا استيراد.
- `scripts/guard-inference.mjs` يقرأ النصّ ولا يستورد (`readFile`).
- `docs/external-review/probes/*` لا يذكر الناقل. يستورد `createEgressGate` بناقلٍ مزيَّفٍ دالّيّ، وما زال مقبولاً (‏N-b).
- في الاختبارات: المِسنَد، و`https-egress.test.mjs` (‏بناءٌ لفحص `timeoutMs: 0` فقط)، و`guard-inference-i13.test.mjs` (‏نصوصُ طفرات).
- الديناميكيّ: في `src/` لا يوجد `import()` غيرُ حرفيٍّ إلا `loadHandler` في `src/execution/handlers.mjs`، وسجلّه مجمَّدٌ ومقيسٌ في `R8-7`. ولا يوجد إنشاءٌ للناقل في الإنتاج اليوم، فجذرُ التركيب هو `LIVE-81`.

## المسابير
`review-WL-692/probes/`: `p00-baseline-direct-call.mjs`، `p01-weakmap-set.mjs`، `p02-weakmap-get.mjs`، `p03-weakmap-preload.mjs`، `p04-fake-ep-gate.mjs`، `p05-misc.mjs`، `p05b-send-hooks.mjs`، `p06-cause.mjs`، `p07-hardened-sketch.mjs`. تشتغل من أيّ مجلّد، و`XUUX=<root>` يغيّر الشجرة المستهدفة، مثلاً `XUUX=/tmp/r8-base` للأساس.

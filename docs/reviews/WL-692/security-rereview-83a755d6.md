# إعادة مراجعة أمنيّة مستقلّة — `EGRESS-R8` (‏`WL-692`)، الكوميت `83a755d6`

- **المراجِع:** وكيل مراجعة مستقلّ (‏ليس المنفِّذ)، `/root/egress_r8_security_reviewer`.
- **الكوميت:** `83a755d683cdee583ba4be618ba9d47c5108e352` فوقَ `5a121cfa` (‏والأساس `b5996312`). المراجعة السابقة: `security-5a121cfa.md`.
- **التاريخ:** 2026-12-12. **البيئة:** Node `v20.20.2`.
- **لم أعدّل المستودع.** عند بدء المراجعة كان `git status --short | wc -l` يساوي `0`. وعند نهايتها ظهر `M docs/roadmap/06-debt-register.md` في شجرة العمل، و`HEAD` باقٍ على `83a755d6`. لم يأتِ هذا التعديل من أيّ أمرٍ نفّذتُه، فكلُّ أوامري قراءةٌ أو كتابةٌ في `review-WL-692/` و`/tmp`. والأرجح أنّه تحرير المنفِّذ الجاري لـM-2، ولم أراجعه هنا.

## الحكم: **موافقة بشروط**

M-1 وN-a عولجا وتحقّقتُ منهما تشغيليّاً. الشرط الوحيد الباقي هو M-2: كوميت السجلّ الذي وعد به المنفِّذ، بنطاق R8 الحرفيّ وبالدَّينين `LIVE-83` و`LIVE-84`. سأراجع صياغة صفوفه حين يصل. ولا ملاحظةَ حاجبةً جديدة.

## الأوامر ونتائجها

| الأمر | النتيجة |
|---|---|
| `git diff --stat 5a121cfa 83a755d6` | 4 ملفّات: `src/egress/egress-gate.mjs`، `tests/egress/egress-r8-mutations.test.mjs`، `tests/egress/egress-r8-sealed-transport.test.mjs`، `tests/egress/fixtures/r8-global-tamper.mjs` (‏جديد)، `+239/−61`. |
| `node --test --test-concurrency=1 tests/egress/ tests/inference/ tests/tooling/guard-inference-i13.test.mjs tests/fence/effects.test.mjs` | `tests 156 / pass 155 / fail 0 / skipped 1`، `EXIT=0`. والتخطّي بيئيٌّ وسابق. |
| (‏منه) `R8-M0` + 10 طفرات + `R8-1..R8-8` | كلّها `ok` (‏25–43). ومنها `ok 28`: طفرة «جدول جانبيّ عبر `WeakMap`» يرسب عليها `R8-8`. |
| `npm run guard:inference` | ✅ |
| `node tests/egress/fixtures/r8-global-tamper.mjs` | `{"sockets":0,"captured":81,"rebound":false}`. التقط 81 دالّة، فالمسبار ليس أعمى. |
| `p00` | `typeof=object call=TypeError … sockets=0` |
| `p01-weakmap-set` | `stolen impl: undefined`، `sockets []` ⇒ **held** (‏كان BYPASS) |
| `p02-weakmap-get` | `entry captured: false` (‏ينتهي المسبار بـ`TypeError` لأنّه لا مدخلَ يُلتقَط) ⇒ **held** (‏كان BYPASS) |
| `p03-weakmap-preload` | `stolen impls: 0`، `sockets: 0` ⇒ **held** (‏كان BYPASS) |
| `p04-fake-ep-gate` | ما زال يفتح مِقبساً عبر بوابةٍ مبنيّةٍ ذاتيّاً بنقطة تفويضٍ مزيَّفة. هذا الحدّ معلَنٌ الآن في التعليق، ويُحال إلى `LIVE-83`/`LIVE-81`. |
| `p05-misc` / `p05b` | النتائج نفسها: Proxy/وراثة ⇒ `DEPENDENCY_MISSING`، ربطٌ مزدوج ⇒ `ALREADY_BOUND`، سباق ⇒ `[fulfilled, rejected, rejected]`، `Function.prototype` ⇒ `[]`، `socketsOpened: 0`. |
| `p06-cause` | الرمي المتزامن الخامّ ⇒ `cause` غائب (‏كان الخطأَ الخامّ). والمسمّى (‏`HEADER_FORBIDDEN`/`DESTINATION_MISMATCH`) باقٍ. ⇒ N-a عولج. |
| `p07-hardened-sketch` | `stolen 0`، أي يطابق التصميم المعتمَد. |
| `p08-private-field-attacks` (‏جديد) | انظر أدناه. |

### P08: هجمات على تصميم الحقول الخاصّة

```json
{ "handleFrozen": false, "classLeaked": "SealedTransportHandle", "classStatics": ["length","name","prototype"],
  "protoKeys": ["constructor"], "addedProp": true, "mintedSealed": true, "subSealed": true,
  "reentrant": { "inner": "OK", "outer": "EGRESS_TRANSPORT_ALREADY_BOUND" },
  "syncThrow": { "code": "EGRESS_TRANSPORT_FAILED", "cause": "undefined", "msgHasSecret": true },
  "socketsOutsideGate": 0 }
```

- **أ) تبديل `Object.setPrototypeOf`/`Object.freeze` بدالّتين لا تفعلان شيئاً قبل التحميل.** يُسرِّب هذا الصنفَ غيرَ المصدَّر عبر `constructor`، ويُبقي المقبضَ غيرَ مجمَّد، فتُضاف إليه خاصّيّة `impl`. **لكن لا يتحقّق أيُّ مكسب:**
  - للصنف ثلاثُ خاصّيّاتٍ ثابتة فقط (`length` و`name` و`prototype`)، ودوالُّ `isSealedHandle`/`bindHandle` متغيّراتٌ في نطاق الوحدة لا تُعلَّق عليه.
  - الخاصّيّة المضافة لا تقرؤها البوابة، فهي تقرأ `#impl` وحده.
  - `Reflect.construct` والصنف الفرعيّ لا يصنعان إلا مقابضَ لدوالِّ المُنادي نفسه، وهذا ما يتيحه `sealEgressTransport` المصدَّر أصلاً.
  - بقي `socketsOutsideGate: 0`.
- **ب) إعادة الدخول.** مُحصِّل `destinations` يبني بوابةً ثانيةً بالمقبض نفسه أثناء بناء الأولى. تنجح الداخلية، وترفض الخارجيّةُ `ALREADY_BOUND` عند `bindHandle`، لأنّه يعيد الفحص ويضبط الربط ذرّيّاً. فلا بوابتان بدالّةٍ واحدة.
- **ج) الرمي المتزامن.** لا `cause`. لكنّ نصَّ رسالة الرفض في البوابة ما زال يحمل رسالةَ الخطأ الخامّ (`msgHasSecret: true`). هذا المسار (`#refuse` برسالة `error.message`) كان قبل `WL-692`، وذكرتُه في المراجعة السابقة ملاحظةً مجاورة. فهو خارج نطاق R8.

## الملاحظات

### حاجبة
لا يوجد.

### مطلوبة قبل الإغلاق/الدمج
- **M-2 (‏مفتوحة، والمنفِّذ التزم بها):** كوميت `docs/roadmap/06-debt-register.md`. يُطلب فيه:
  - إغلاق R8 بنطاق «لا مِقبسَ لهذا الناقل إلا عبر `EgressGate.send`».
  - `LIVE-83`، ويغطّي: صدقَ نقطة التفويض، وإصدارَ المقبض لكلّ مستورد، واشتراطَ مقبضٍ مختومٍ في الإنتاج (‏N-b). ومانعه `LIVE-81`.
  - `LIVE-84` لـ`HaltFencedTransport`.

  وأقترح أن يذكر `LIVE-83` صراحةً أنّ صيغتَي N-1/N-2 تجعلان مسار p04 غيرَ مرئيٍّ للحواجز الساكنة.

### غير حاجبة
- **N-d (‏جديدة، معلوماتيّة):** تبديل `Object.setPrototypeOf`/`Object.freeze` قبل التحميل يكشف `SealedTransportHandle` ويُبقي المقبض غيرَ مجمَّد (‏P08-أ)، بلا أيّ قدرة نقل. للتقوية الاختياريّة: التقاط `Object.freeze`/`Object.setPrototypeOf`/`Object.defineProperty` عند تحميل الوحدة. وتعليق «نموذجُ نسخِه يُستبدَل فلا يُبلَغ بانيه» صحيحٌ ما لم تُبدَّل النماذج العامّة قبل التحميل. فلا حاجة إلى تغييرٍ قبل الدمج.
- **N-e (‏سابقة لـ`WL-692`، خارج R8):** رسالة `EGRESS_TRANSPORT_FAILED` تُدرِج `error.message` الخامّ عند الرمي المتزامن من `requestFn` (‏P08-ج). يُقترح التقاط الرمي المتزامن داخل الناقل وتمريره عبر `fail()` المنقَّح، ضمن دَينٍ أو بندٍ في `LIVE-83`.
- **N-b وN-c:** كما في المراجعة السابقة، وتُحالان إلى `LIVE-83` بحسب خطّة المنفِّذ.

## تقييم التغييرات في الاختبارات
- **`R8-8` سلوكيّ وغير أعمى.** يعمل في عمليّةٍ مستقلّة، ويبدّل 11 نموذجاً ودالّةً عامّة قبل الاستيراد. ثمّ ينادي كلَّ دالّةٍ ملتقَطة بسجلّ نقلٍ صالح، ويعيد `bound=false` على أيّ مدخلٍ ملتقَط، ثمّ يحاول ربطاً ثانياً. ويشترط ثلاثة أمور: `captured > 0`، و`sockets = 0`، و`rebound = false`. وطفرة «الجدول الجانبيّ» تثبت أنّه يرسب على شكل ما قبل M-1.
- **الطفرات ما زالت تنطبق فعلاً.** صار كلّ زوج استبدالٍ يُلزَم بالانطباق (`assert.notEqual`). وطفرة «لا فحصَ للربط المكرَّر» تُطفئ الفحصَين معاً، المبكّر وداخل `bindHandle`، فلا تنجح بنصف تعطيل. وطفرة «الربط قبل اكتمال البناء» نُقلت بأمانة إلى الشكل الجديد.
- **`R8-6`** يشترط الآن `cause === undefined` للخطأ الخامّ.
- **لا تخفيف:** لا `skip` ولا رفعَ لمُهل، ولا حذفَ لتوكيدٍ في هذا الفرق.

## المسابير
`review-WL-692/probes/`: `p00`…`p07` (‏أُعيد تشغيلها) و`p08-private-field-attacks.mjs` (‏جديد).

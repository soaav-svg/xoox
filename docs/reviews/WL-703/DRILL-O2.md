# مراجعةُ إغلاقٍ مستقلّة — `DRILL-O2` (‏R13، PR #702)

- **المراجِع:** وكيلٌ مستقلٌّ (‏Perplexity Computer) بدورِ مراجعٍ تقنيٍّ لا منفِّذ. مراجعةٌ آليّة، لا موافقةٌ بشريّة.
- **الشجرةُ المراجَعة:** `origin/wl-532-533-integration` على `eff6b8b17d48648904d80b0660e6a59f7dac5e30` (‏فيها دمجُ #702 في `085cdb82` ودمجُ #708 في `eff6b8b1`).
- **البيئة:** نسخةٌ مستقلّة `/home/user/workspace/review` (‏`git clone` + `npm ci`)، ‏Node `v20.20.2`. المسابيرُ والطفراتُ على نسخٍ مؤقّتة (‏`git archive HEAD` في `/tmp/rvo2` و`/tmp/rvred`)؛ الشجرةُ لم تُعدَّل.
- **المعيارُ (‏صفُّ `DRILL-O2` في `docs/roadmap/06-debt-register.md`):** «اختباراتُ `R13-M1`…`M28` في `tests/tooling/guard-incident-response-r13.test.mjs` تُسقِطُ الحاجزَ على كلِّ نمطٍ والحدُّ `B1` يمرّ، وإحدى عشرةَ طفرةً على الحاجزِ تُسقِطُها (‏`guard-incident-response-r13-mutations.test.mjs`)؛ ويُعلَّمُ مُغلَقاً بعدَ الدمجِ وCI على الشجرةِ المدموجةِ ومراجعةٍ مستقلّة».

## الأوامرُ والنتائج

| # | الأمر | النتيجة |
| --- | --- | --- |
| 1 | `node --test --test-concurrency=1 tests/tooling/guard-incident-response-r13.test.mjs tests/tooling/guard-incident-response-r13-mutations.test.mjs` | **42/42** ناجحة، 0 راسبة، 0 تخطٍّ (‏~4د44ث): `R13-M0`…`M28` و`B1` (‏30) + `R13-MM0` وإحدى عشرةَ طفرة (‏12) |
| 2 | `node scripts/guard-incident-response.mjs` (‏نسخةٌ نظيفة) | خروج 0، «إغلاقُهما 25 وحدةً» |
| 3 | إعادةُ إنتاجِ الدليلِ الأحمر: حاجزُ `9059d3af` (‏`git show 9059d3af:scripts/guard-incident-response.mjs`) مع الاختبارِ الملتزَم، `--test-name-pattern="R13-M(0\|1[89]\|2[0-8])"` | **M0 ناجح، و`R13-M18`…`M28` الأحدَ عشرَ راسبة** — يطابقُ `docs/external-review/evidence/wl693-r13-network-imports-2026-12-12/red-review-f1-f2-9059d3af.tap` (‏pass 1 / fail 11) |
| 4 | CI على الشجرةِ المدموجة | `push` على `085cdb82` (‏دمجُ #702): **success** (‏run `49007821112`). وعلى `eff6b8b1` (‏دمجُ #708): run `49040783246` **success** |

### مسابيرُ التجاوز (‏سطرٌ يُلحَقُ بملفٍّ ثمّ `node scripts/guard-incident-response.mjs` ثمّ استعادة؛ السكربت `docs/reviews/WL-703/probe.sh.txt`)

المسابيرُ التي كانت ❌ في `docs/reviews/WL-693/review-9059d3af.md`:

| المسبار | الموضع | خروج | الرمز | الحكم |
| --- | --- | --- | --- | --- |
| `import pg from 'pg'` | الإغلاق (`src/incident-response/notifier.mjs`) | 1 | `R13/CLOSURE` | ✅ F-1 |
| `import { Client } from 'pg'` / `export { default } from 'pg'` | الإغلاق | 1 | `R13/CLOSURE` | ✅ F-1 |
| `import 'pkcs11js'` | الإغلاق | 1 | `R13/CLOSURE` | ✅ F-1 |
| `const { binding } = process; binding('tcp_wrap')` | facts و`incident-drill.mjs` | 1 | `R13/ESCAPE` | ✅ F-2 |
| `const { dlopen } = process` / `const { _linkedBinding: lb } = process` | facts | 1 | `R13/ESCAPE` | ✅ F-2 |
| `Reflect.get(process, 'getBuilt' + 'inModule')('node:' + 'net')` | facts و`incident-drill.mjs` | 1 | `R13/ESCAPE` | ✅ F-2 |
| `''.constructor.constructor('return imp' + 'ort(…)')()` | facts و`incident-drill.mjs` | 1 | `R13/ESCAPE` | ✅ F-2 |

مسابيرُ إضافيّةٌ من عندي (‏متغيّراتٌ على F-2):

| المسبار | خروج | الحكم |
| --- | --- | --- |
| `import proc from 'node:process'; proc.binding(…)` / `proc.getBuiltinModule(…)` / `import * as P …; P.default.dlopen` / `import { binding as b } from 'node:process'` | 1 `R13/ESCAPE` | ✅ |
| `''['constructor']['constructor'](…)` و`` ''[`constructor`] `` و`const k='constructor'; ''[k][k]` و`(()=>{}).constructor` و`Object.getPrototypeOf(async function(){}).constructor` | 1 `R13/ESCAPE` | ✅ |
| `process['bind'+'ing']` / `const p = process` / `const o = { process }` / `with (process) {…}` / `Object.getOwnPropertyDescriptor(process,'binding')` / `process.mainModule` / `(0, eval)('this')` | 1 `R13/ESCAPE` | ✅ |
| `process.argv['constructor']` / `process.argv[0].constructor` | 1 `R13/ESCAPE` | ✅ |
| `import('node:net')` / `import.meta.resolve('node:net')` | 1 | ✅ |
| `process.stdout['_handle']` (‏فهرسةٌ حرفيّةٌ لقيمةٍ مأذونة) | **0** | ملاحظة N-1 — ضمنَ الحدِّ (٤) «ما لا تبلغُه القوائمُ من قيمةٍ مستورَدةٍ مأذونة»؛ مِقبضُ TTY/Pipe لا مِقبسٌ جديد، و`constructor` عليه مرفوض |
| `const k='getBuiltinModule'; process.argv[k]` | **0** | لا أثر: `argv` مصفوفةُ نصوص، والفهرسةُ المحسوبةُ عليها مأذونةٌ صراحةً (`DRILL_COMPUTED_INDEX_ALLOW`) |
| `globalThis.process.binding('tcp_wrap')` / `new Function(…)` في الإغلاق | **0** | ⚠️ F-4 — معلَنٌ في الحدِّ (٤) في رأسِ الحاجزِ وفي الصفّ |

## مطابقةُ المعيار

- `R13-M1`…`M28` و`B1` موجودةٌ وتنجح على الرأس، والطفراتُ الإحدى عشرةَ تُسقِطُ اختباراتِها المسمّاة (‏12/12 في ملفِّ الطفرات) — **مستوفى**.
- الأحمرُ الملتزَمُ لـF-1/F-2 يُعادُ إنتاجُه حرفاً بالاختبارِ الملتزَمِ على حاجزِ `9059d3af` — فالاختباراتُ الجديدةُ تفشلُ لسببِها الحقيقيّ (‏F-3 من المراجعةِ السابقةِ محلولٌ لهذا الدليل).
- كلُّ مسابيرِ ❌ الستّةِ من مراجعةِ `9059d3af` صارت تُخرِجُ الحاجزَ 1 بالرمزِ الصحيح.
- الدمجُ تمّ (‏`085cdb82`)، وCI على شجرةِ الدمجِ أخضر؛ وعلى الرأسِ الحاليِّ `eff6b8b1` CI أخضرُ أيضاً (‏`49040783246`)؛ و#708 لا يمسُّ الحاجزَ لكنّه يعدّلُ ملفّاً محروساً (‏`scripts/lib/incident-drill-facts.mjs`، +14 سطراً: `try/finally` و`log.close()`) — وكلُّ القياساتِ أعلاه على `eff6b8b1` نفسِه، والحاجزُ يمرُّ عليه بخروجِ 0.

## الحدودُ المعلَنةُ الباقية

- **F-4 (‏NON-BLOCKING، معلَن):** داخلَ وحداتِ الإغلاقِ لا يُفحَصُ الكائنُ العامُّ ولا `Function`/`Reflect`/`constructor` ولا الفهرسةُ المحسوبة؛ مقيسٌ هنا: `globalThis.process.binding(…)` و`new Function(…)` في `notifier.mjs` يمرّان بخروجِ 0. مذكورٌ بمثالَيه في الحدِّ (٤) في رأسِ الحاجزِ وفي الصفّ — فالإعلانُ صادق.
- **F-5 (‏NON-BLOCKING، معلَن):** المصدرُ `.mts` يغلبُ الأثرَ المبنيَّ `.mjs`، والمنفَّذُ هو المبنيّ؛ مُعلَنٌ في الحدِّ (٥) («يُفترَضُ الأثرُ مطابقاً له، `tsc` في CI»).
- وسائرُ الحدودِ (١)–(٣): الكائناتُ المحقونة، وداخلُ `ajv`/`yaml`، و`NODE_OPTIONS`/preload — معلَنةٌ وسابقتُها `EGRESS-R8`.
- **N-1 (‏ملاحظة):** فهرسةٌ حرفيّةٌ على قيمةٍ مأذونة (‏`process.stdout['_handle']`) تمرّ؛ مشمولةٌ بالحدِّ (٤) ولا طريقَ شبكيَّ مقيسٌ منها.

## الحكم

**مستوفى** — معيارُ صفِّ `DRILL-O2` مستوفى بالكاملِ على `eff6b8b1`: الاختباراتُ والطفراتُ تنجحُ وتسقطُ لسببِها، والمسابيرُ المفتوحةُ أُغلِقت، والحدودُ الباقيةُ (‏F-4/F-5) معلَنةٌ بصدقٍ في الحاجزِ والصفّ. يبقى تعليمُ الإغلاقِ نفسُه **خطوةً مسجَّلةً منفصلة** كما ينصُّ الصفّ، ويُستشهَدُ فيها بـCI على `eff6b8b1` (‏`49040783246` success) لأنَّ #708 يعدّلُ ملفّاً محروساً.

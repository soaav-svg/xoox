# WL-744 — البلوغُ المصنَّف: من أيِّ صنفٍ من المداخلِ تُبلَغُ كلُّ وحدةٍ في `src/`

> **ما هذا:** قياسٌ لا تركيب. لا وحدةَ رُبطت بالإنتاج، ولا تغيّرَ `config/unmounted-libraries.yaml` (‏معيارُ `LIVE-81`)، ولا
> أُغلِقَ دين. «مبلوغٌ من مدخلِ الإنتاج» يعني أنّ الوحدةَ في إغلاقِ الاستيرادِ من `scripts/production-entry.mjs` أو
> `scripts/worker.mjs` أو `scripts/fence-sovereign-reaper.mjs` — **لا** أنّها مُركَّبةٌ تعمل: `production-entry.mjs` يرفضُ
> الإقلاعَ مغلقاً عمداً، و`RISK-0054 = NO-GO`.

## الإعادة

```sh
node scripts/classify-runtime-reach.mjs            # كلُّ وحدةٍ وصنفُها ومَن يبلغها، والمجالات، والأخطاء
node scripts/classify-runtime-reach.mjs --domains  # المجالات وحدَها
node --test tests/tooling/classify-runtime-reach.test.mjs
```

القياسُ على `main@e6aac23a` (‏الفرعُ `wl-744-runtime-reach-classes`): 267 وحدةً في 48 مجالاً، `errors=[]`، `unresolvedDynamic=[]`.

## الطريقة وحدودُها

1. **المداخل:** كلُّ `scripts/*.mjs` في المستوى الأعلى مدخلٌ بصنفٍ مكتوبٍ في `config/runtime-entry-classes.yaml`
   (‏إنتاج 3، `spawned` 2، أداةُ مشغِّل 20، تمرين 9، مولِّد 11، تهيئة/تحقّق 7، أداةُ CI 12، تطوير 3، والحواجز بنمط `guard-*`).
   نصٌّ بلا صنفٍ ⇒ خروجٌ بـ1 — فلا صنفَ يُخمَّن (‏أسقطَت الأداةُ نفسَها أوّلَ تشغيلٍ لأنّها لم تُصنَّف بعد).
2. **الحوافّ:** الاستيرادُ الساكنُ و`import()` النصّيُّ النسبيّ، **بعدَ حذفِ التعليقات**، وبلا `import type`.
3. **حوافُّ معلنةٌ بدليل** (‏ما لا يراه الاستيراد): لكلٍّ منها نصٌّ يجبُ أن يوجدَ حرفاً في ملفِّ المصدر، وإلا خرجت الأداةُ بـ1:
   - `src/execution/worker.mjs` ⇒ `scripts/isolated-task-runner.mjs` (‏عمليّةٌ ابنة)
   - `src/execution/limits.mjs` ⇒ `scripts/task-runner.mjs` (‏`fork(TASK_RUNNER_PATH)`)
   - `src/execution/handlers.mjs` ⇒ `handlers/test-{success,failure,hang,memory-hog}.mjs` (‏`await import(modulePath)` من `HANDLER_REGISTRY`)
   - `src/fence/db-fence.mjs` ⇒ `scripts/fence-sovereign-reaper.mjs` (‏مسارٌ في وحدةِ النظام)
4. **حقنُ التبعيّات:** لا يُرى إلا إن استوردَ المُركِّبُ الوحدةَ نصّاً. و`import(متغيّر)` غيرُ المعلنِ يُطبَعُ في `unresolvedDynamic`
   (‏فارغٌ اليوم: الموضعُ الوحيدُ في `src/` هو `handlers.mjs`، وقد أُعلِنت حوافُّه).
5. **حكمُ الوحدة:** أعلى صنفٍ يبلغها بالأسبقيّة: إنتاج › مشغِّل › تمرين › تهيئة › مولِّد › CI › تطوير؛ فإن لم يبلغها إلا حاجزٌ ⇒ `guard-only`؛
   وإلا برميلُ تصديرٍ (‏كلُّ عباراتِه `export … from`) ⇒ `export-barrel`؛ وإلا ⇒ `unmounted`.
6. **حكمُ المجال (‏مصحَّحٌ بعدَ مراجعةِ #16، 2026-12-23):** `topClass` أعلى صنفٍ يبلغُ أيَّ وحدةٍ فيه؛ و`class` هو `topClass`
   **إن بلغَ كلَّ وحداتِه غيرِ البراميل**، وإلّا `partial-<topClass>`، مع `coverage` (‏العددُ والمقامُ والكسر). البرميلُ خارجَ
   المقام، ومجالٌ بلا بلوغٍ ⇒ `unmounted`، ومجالٌ كلُّه براميل ⇒ `export-barrel`. **كانَ** الحكمُ أعلى صنفٍ لأيِّ وحدة، فظهرَ
   `constitution` (‏1 من 3) و`persistence` (‏6 من 14) «إنتاجاً» — تضخّمٌ أصلحَه `CR-10` وتقتلُ عودتَه الطفرةُ `CRM-12`.
7. **مستوياتُ الدليلِ الأربعةُ منفصلة** (‏حقلُ `levels` في كلِّ مجال): البلوغُ البنيويّ `measured-static-import-graph`؛ والتركيبُ
   الفعليّ `not-measured`؛ والتشغيلُ المثبت `not-measured`؛ والإنتاجُ المثبت `not-proven`. **هذه الأداةُ تملأُ الأوّلَ وحدَه**؛
   فلا يُقالُ «يعملُ في الإنتاج» عن وحدةٍ أو مجالٍ بالبلوغِ البنيويّ (‏`CR-11`).

## تصحيحانِ مقيسانِ لقياسِ `WL-666` (‏`scripts/measure-runtime-reach.mjs`)

| الوحدة | `WL-666` | `WL-744` | السبب |
| --- | --- | --- | --- |
| `src/registry/loader.mjs` | مبلوغةٌ من `scripts/generate-registries.mjs` | `unmounted` | المرجعُ الوحيدُ `@typedef {import('../src/registry/loader.mjs')…}` في تعليق JSDoc (‏الأسطر 21–25) |
| `src/policy/model.mts` | مبلوغةٌ من الإنتاج | `unmounted` | تُذكَرُ في أنواعِ JSDoc وحدَها |

**لم يُعدَّل `measure-runtime-reach.mjs`:** تصحيحُه يُسقِطُ `tests/tooling/unmounted-libraries.test.mjs` (‏`registry` يصيرُ صفراً بلا تصنيف)،
وإضافةُ صفٍّ إلى `config/unmounted-libraries.yaml` قرارُ تصنيفٍ لا يتّخذه المنفِّذ. مكتوبٌ سؤالاً للمراجع/المالك.

## ملخّص

**بالوحدات** (‏267، بلا تغيير): production-runtime 159 · drill-exercise 33 · operator-tool 18 · unmounted 17 · bootstrap-validation 13 ·
export-barrel 13 · guard-only 8 · generator 5 · dev-tool 1.

**بالمجالات بعدَ تصحيحِ التجميع** (‏48؛ كانَ «production-runtime 34» بأعلى صنفٍ لأيِّ وحدة):

| صنفُ المجال | المجالات |
| --- | --- |
| `production-runtime` | 25 |
| `partial-production-runtime` | 9 |
| `drill-exercise` | 5 |
| `unmounted` | 3 |
| `partial-guard-only` | 2 |
| `operator-tool` | 1 |
| `partial-bootstrap-validation` | 1 |
| `partial-operator-tool` | 1 |
| `generator` | 1 |
| **المجموع** | **48** |

`production-runtime` هنا = **كلُّ** وحداتِ المجالِ غيرِ البراميلِ في إغلاقِ استيرادِ مدخلٍ إنتاجيّ — بلوغٌ بنيويٌّ لا تركيبٌ ولا تشغيل.
و`partial-production-runtime` (‏9: `api` `constitution` `execution` `fence` `institutions` `models` `persistence` `policy` `time`) فيه
وحدةٌ واحدةٌ على الأقلِّ لا يبلغُها الإنتاج. والكسرُ لكلِّ مجالٍ في ناتجِ `--domains` (‏`coverage`) وفي عمودِ «الصنف» أدناه.

**الربطُ لكلِّ وحدة** (‏المحور ج من تكليفِ الدفعةِ الخامسة) في `docs/audits/WL-744-module-linkage.md` — مولَّدٌ بـ`scripts/link-modules.mjs`
ويُسقِطُه `LM-5` إن قدُم. الفئاتُ التسع:

| الفئة | الوحدات | معناها هنا |
| --- | --- | --- |
| Production runtime proven | **0** | لا دليلَ تشغيلٍ إنتاجيٍّ في المستودع؛ فارغةٌ بالتعريف (‏`RISK-0054 = NO-GO`) |
| Production integration (unproven) | 50 | مبلوغةٌ من مدخلٍ إنتاجيّ، ويبلغُها اختبارٌ يبلغُ ذلك المدخلَ نفسَه بالاستيراد — تكاملٌ ساكنٌ لا تشغيل |
| Structural reachability only | 109 | مبلوغةٌ من مدخلٍ إنتاجيٍّ بلا اختبارِ تكاملٍ يُرى ساكناً |
| Operator tooling | 19 | أداةُ مشغِّلٍ أو CI أو تطوير |
| Test harness/drills | 33 | تمرين |
| Bootstrap/config | 13 | تهيئة/تحقّق |
| Generator | 5 | مولِّد |
| Guard-only | 8 | لا يبلغُها إلا حاجز |
| Unreachable/unclassified | 30 | غيرُ مبلوغة (‏17) أو برميل (‏13) |

**حدّ:** اختبارٌ يُطلِقُ المدخلَ الإنتاجيَّ عمليّةً ابنةً (‏مثلَ اختباراتِ `production-entry`) لا يُرى تكاملاً؛ فـ«بلا تكامل» قد يكونُ نقصَ رؤيةٍ لا نقصَ اختبار.

## حقائقُ تُوثَّق ولا تُصلَحُ هنا

1. **سجلُّ المُعالِجاتِ في مسارِ الإنتاجِ لا يحوي إلا مُعالِجاتِ اختبار:** `HANDLER_REGISTRY` (‏`src/execution/handlers.mjs:43–48`)
   أربعةُ أفعالٍ كلُّها `اختبار.*`، ويبلغُها `scripts/worker.mjs` عبرَ العمليّةِ الابنة. فلا فعلَ إنتاجيّاً يُنفَّذ.
2. **وحداتٌ غيرُ مبلوغةٍ داخلَ مجالاتِ إنتاج** (‏لا يراها `LIVE-81` لأنّه يعدُّ المجالَ لا الوحدة):
   `policy/governance.mjs`، `policy/versioning.mjs`، `policy/model.mts`، `constitution/amendment-path.mjs`، `institutions/budget-gate.mjs`.
3. **وحداتٌ داخلَ مجالاتِ إنتاجٍ لا يبلغُها إلا غيرُ الإنتاج:** `execution/reaper.mjs` (‏مشغِّل)، `fence/effects.mjs` (‏تمرين)،
   `models/rollback.mjs` و`time/witness.mjs` (‏مشغِّل)، `api/pop-client.mjs` (‏تطوير)، `policy/simulator.mjs` (‏تمرين)،
   وثمانٍ من `persistence` (‏مشغِّل/تهيئة).
4. **`egress` و`inference` لا يبلغُهما إلا الحواجز** (‏`guard-inference` وغيره)، و`https-transport.mjs` و`inference-gate.mjs` و
   `budget-store.mjs` لا يبلغُها شيء — والأربعةُ مصنَّفةٌ في `LIVE-81` بمانعٍ مكتوبٍ يملكُه المالك.

## الجدولُ الكامل (‏48 مجالاً)

الأعمدة: الصنفُ المحكوم · عددُ الوحدات · توزيعُها · أصنافُ المداخلِ التي تبلغُ أيَّ وحدة · ملفُّ السياسة · الحاجز · ملفّاتُ الاختبار في `tests/<المجال>/` · `LIVE-81`.

| المجال | الصنف | الوحدات | التوزيع | يبلغه | السياسة | الحاجز | الاختبارات | LIVE-81 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `api` | جزئيّ: إنتاج 5/6 | 6 | إنتاج 5، تطوير 1 | dev-tool، generator، guard، operator-tool، production-runtime | `config/api.yaml` | `guard-api` | 3 | — |
| `audit-viewer` | **إنتاج** 2/2 | 2 | إنتاج 2 | dev-tool، guard، operator-tool، production-runtime | — | `guard-audit-viewer` | 1 | — |
| `authn` | **إنتاج** 3/3 | 3 | إنتاج 3 | dev-tool، guard، operator-tool، production-runtime | — | — | 2 | — |
| `chaos` | **تمرين** 6/6 | 6 | تمرين 6 | drill-exercise، guard | `config/chaos.yaml` | `guard-chaos` | 2 | — |
| `console` | **إنتاج** 3/3 | 3 | إنتاج 3 | dev-tool، generator، guard، operator-tool، production-runtime | — | `guard-console` | 3 | — |
| `constitution` | جزئيّ: إنتاج 1/2 | 3 | غير مبلوغ 1، إنتاج 1، برميل تصدير 1 | dev-tool، generator، guard، operator-tool، production-runtime | `config/constitution.yaml` | `guard-constitution` | 3 | — |
| `core` | **إنتاج** 2/2 | 3 | إنتاج 2، برميل تصدير 1 | dev-tool، operator-tool، production-runtime | — | — | 7 | — |
| `cost-capacity` | **إنتاج** 5/5 | 5 | إنتاج 5 | dev-tool، guard، operator-tool، production-runtime | `config/cost-capacity.yaml` | `guard-cost-capacity` | 2 | — |
| `crisis` | **إنتاج** 2/2 | 2 | إنتاج 2 | dev-tool، guard، operator-tool، production-runtime | — | `guard-crisis` | 1 | — |
| `data` | **إنتاج** 11/11 | 12 | إنتاج 11، برميل تصدير 1 | bootstrap-validation، dev-tool، drill-exercise، guard، operator-tool، production-runtime | — | — | 9 | — |
| `deployment` | **أداة مشغّل** 6/6 | 6 | أداة مشغّل 6 | guard، operator-tool | `config/deployment.yaml` | `guard-deployment` | 2 | — |
| `door` | **إنتاج** 1/1 | 1 | إنتاج 1 | production-runtime | — | — | 3 | — |
| `egress` | جزئيّ: حاجز فقط 2/3 | 4 | حاجز فقط 2، غير مبلوغ 1، برميل تصدير 1 | guard | — | — | 14 | مصنَّف (LIVE-81) |
| `emergency` | **تمرين** 5/5 | 5 | تمرين 5 | drill-exercise، guard | — | `guard-emergency` | 1 | — |
| `environment` | جزئيّ: تهيئة/تحقّق 8/9 | 9 | تهيئة/تحقّق 8، حاجز فقط 1 | bootstrap-validation، guard | `config/environment.yaml` | `guard-environment` | 5 | — |
| `events` | **إنتاج** 3/3 | 3 | إنتاج 3 | dev-tool، guard، operator-tool، production-runtime | `config/events.yaml` | `guard-events` | 1 | — |
| `execution` | جزئيّ: إنتاج 15/16 | 16 | إنتاج 15، أداة مشغّل 1 | drill-exercise، operator-tool، production-runtime | — | — | 15 | — |
| `federation` | **إنتاج** 3/3 | 3 | إنتاج 3 | dev-tool، guard، operator-tool، production-runtime | — | `guard-federation` | 2 | — |
| `fence` | جزئيّ: إنتاج 2/3 | 3 | إنتاج 2، تمرين 1 | drill-exercise، production-runtime | — | — | 18 | — |
| `governance` | **إنتاج** 2/2 | 3 | برميل تصدير 1، إنتاج 2 | dev-tool، drill-exercise، guard، operator-tool، production-runtime | — | — | 2 | — |
| `identity` | **إنتاج** 7/7 | 7 | إنتاج 7 | dev-tool، drill-exercise، guard، operator-tool، production-runtime | — | — | 5 | — |
| `incident-response` | **تمرين** 7/7 | 7 | تمرين 7 | drill-exercise، guard | `config/incident-response.yaml` | `guard-incident-response` | 9 | — |
| `inference` | جزئيّ: حاجز فقط 5/7 | 8 | حاجز فقط 5، غير مبلوغ 2، برميل تصدير 1 | guard | — | `guard-inference` | 8 | مصنَّف (LIVE-81) |
| `institutions` | جزئيّ: إنتاج 5/6 | 6 | غير مبلوغ 1، إنتاج 5 | dev-tool، guard، operator-tool، production-runtime | `config/institutions.yaml` | `guard-institutions` | 3 | — |
| `judiciary` | **إنتاج** 5/5 | 5 | إنتاج 5 | dev-tool، guard، operator-tool، production-runtime | `config/judiciary.yaml` | `guard-judiciary` | 2 | — |
| `knowledge` | **إنتاج** 1/1 | 2 | إنتاج 1، برميل تصدير 1 | dev-tool، operator-tool، production-runtime | `config/knowledge.yaml` | `guard-knowledge` | 1 | — |
| `legislation` | **إنتاج** 4/4 | 4 | إنتاج 4 | dev-tool، guard، operator-tool، production-runtime | `config/legislation.yaml` | `guard-legislation` | 2 | — |
| `lib` | **إنتاج** 1/1 | 1 | إنتاج 1 | dev-tool، drill-exercise، guard، operator-tool، production-runtime | — | — | 0 | — |
| `models` | جزئيّ: إنتاج 3/4 | 5 | إنتاج 3، برميل تصدير 1، أداة مشغّل 1 | dev-tool، operator-tool، production-runtime | — | — | 4 | — |
| `notifications` | **غير مبلوغ** | 6 | غير مبلوغ 5، برميل تصدير 1 | — | — | — | 11 | مصنَّف (LIVE-81) |
| `observability` | **إنتاج** 3/3 | 3 | إنتاج 3 | dev-tool، guard، operator-tool، production-runtime | — | — | 1 | — |
| `operations` | **إنتاج** 2/2 | 2 | إنتاج 2 | dev-tool، drill-exercise، guard، operator-tool، production-runtime | — | `guard-operations` | 2 | — |
| `owner-identity` | **غير مبلوغ** | 4 | غير مبلوغ 3، برميل تصدير 1 | — | — | — | 1 | مصنَّف (LIVE-81) |
| `persistence` | جزئيّ: إنتاج 6/14 | 14 | تهيئة/تحقّق 5، إنتاج 6، أداة مشغّل 3 | bootstrap-validation، dev-tool، drill-exercise، guard، operator-tool، production-runtime | — | — | 25 | — |
| `policy` | جزئيّ: إنتاج 6/10 | 10 | إنتاج 6، غير مبلوغ 3، تمرين 1 | dev-tool، drill-exercise، guard، operator-tool، production-runtime | — | — | 11 | — |
| `production` | **إنتاج** 2/2 | 2 | إنتاج 2 | production-runtime | — | — | 15 | — |
| `readiness` | جزئيّ: أداة مشغّل 6/7 | 8 | أداة مشغّل 6، برميل تصدير 1، مولِّد 1 | generator، guard، operator-tool | — | `guard-readiness` | 4 | — |
| `recovery` | **تمرين** 7/7 | 7 | تمرين 7 | drill-exercise، guard | `config/recovery.yaml` | `guard-recovery` | 2 | — |
| `regions` | **تمرين** 6/6 | 6 | تمرين 6 | drill-exercise، guard | `config/regions.yaml` | `guard-regions` | 2 | — |
| `registry` | **غير مبلوغ** | 1 | غير مبلوغ 1 | — | — | — | 1 | — |
| `reports` | **إنتاج** 2/2 | 2 | إنتاج 2 | dev-tool، guard، operator-tool، production-runtime | — | `guard-reports` | 1 | — |
| `root-of-trust` | **إنتاج** 28/28 | 28 | إنتاج 28 | bootstrap-validation، dev-tool، drill-exercise، generator، guard، operator-tool، production-runtime | — | — | 43 | — |
| `royal-decision` | **مولِّد** 4/4 | 5 | مولِّد 4، برميل تصدير 1 | generator، guard | `config/royal-decision.yaml` | `guard-royal-decision` | 0 | — |
| `scheduling` | **إنتاج** 5/5 | 5 | إنتاج 5 | dev-tool، guard، operator-tool، production-runtime | — | `guard-scheduling` | 2 | — |
| `service-levels` | **إنتاج** 3/3 | 3 | إنتاج 3 | dev-tool، drill-exercise، guard، operator-tool، production-runtime | `config/service-levels.yaml` | `guard-service-levels` | 2 | — |
| `telemetry` | **إنتاج** 4/4 | 4 | إنتاج 4 | dev-tool، drill-exercise، guard، operator-tool، production-runtime | `config/telemetry.yaml` | `guard-telemetry` | 2 | — |
| `time` | جزئيّ: إنتاج 5/6 | 7 | إنتاج 5، برميل تصدير 1، أداة مشغّل 1 | operator-tool، production-runtime | `config/time.yaml` | `guard-time` | 3 | — |
| `transport` | **إنتاج** 7/7 | 7 | إنتاج 7 | dev-tool، generator، guard، operator-tool، production-runtime | — | `guard-transport` | 3 | — |

## سلسلةُ الربطِ للمجالاتِ ذاتِ الأولويّة

السلسلة: المتطلّب → الدين → المصدر → مدخلُ الإنتاج → السياسة → الاختبار → دليلُ CI → المراجعةُ المستقلّة.
«دليلُ CI» هنا = تشغيلةُ `pull_request` على رأسِ هذا الفرع (‏لم تكتمل وقتَ الكتابة)؛ و«المراجعة» = لا شيءَ مسجَّلٌ على هذا الفرع.
والديونُ بحالتِها في `docs/roadmap/UNIFIED_DEBT_REGISTER.md` (‏مولَّدٌ، قراءةٌ فقط).

| المجال | المتطلّب | الدين (‏الحالة) | المصدر | مدخلُ الإنتاج | المداخلُ الفعليّة | السياسة/الحاجز | الاختبار | المراجعة |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `egress` | `M6.05` | `LIVE-81` (‏BLOCKED_OWNER)، `EGRESS-R8` (‏IN_PROGRESS) | `src/egress/` (‏4) | لا | `guard-inference.mjs` وحدَه | حاجزُ الاستدلال؛ لا `config/egress.yaml` | `tests/egress/` 14 ملفّاً | لا |
| `inference` | `M6.07` | `LIVE-81` (‏BLOCKED_OWNER) | `src/inference/` (‏8) | لا | `guard-inference.mjs` وحدَه | `config/inference.yaml`، `guard-inference` | `tests/inference/` | لا |
| `notifications` | `M10.03` | `LIVE-81` (‏BLOCKED_OWNER)، `LIVE-80` (‏BLOCKED_OWNER) | `src/notifications/` (‏6) | لا | لا شيء | لا حاجزَ خاصّ | `tests/notifications/` | لا |
| `owner-identity` | `M10.03` | `LIVE-81` (‏BLOCKED_OWNER) | `src/owner-identity/` (‏4) | لا | لا شيء | لا حاجزَ خاصّ | `tests/owner-identity/` | لا |
| `incident-response` | تمرينُ 78 | `LIVE-78` (‏BLOCKED_COUNCIL) وفرعاه | `src/incident-response/` (‏7) | لا | `incident-drill.mjs`، `guard-incident-response.mjs` | `config/incident-response.yaml`، `guard-incident-response` | `tests/incident-response/` 9 | لا |

**المجالاتُ التسعةُ التي لا يبلغُها إلا غيرُ الإنتاج** (‏المداخلُ الفعليّةُ مقيسةٌ لكلِّ نصٍّ وحدَه):

| المجال | الصنف | المداخلُ الفعليّة |
| --- | --- | --- |
| `chaos` | تمرين | `chaos-drill.mjs` (+ `guard-chaos`) |
| `emergency` | تمرين | `emergency-drill.mjs` (+ `guard-emergency`) |
| `incident-response` | تمرين | `incident-drill.mjs` (+ `guard-incident-response`) |
| `recovery` | تمرين | `chaos-drill.mjs`، `recovery-drill.mjs` (+ `guard-recovery`) |
| `regions` | تمرين | `chaos-drill.mjs`، `recovery-drill.mjs`، `region-drill.mjs` (+ حاجزان) |
| `deployment` | أداةُ مشغِّل | `deploy.mjs` (+ `guard-deployment`) |
| `readiness` | أداةُ مشغِّل | `scheduler.mjs`، `readiness-report.mjs`، `royal-decision-packet.mjs` (+ حاجزان) |
| `environment` | تهيئة/تحقّق | `bootstrap.mjs`، `verify-environment.mjs` (+ `guard-environment`) |
| `royal-decision` | مولِّد | `royal-decision-packet.mjs` (+ `guard-royal-decision`) |

**حدودُ هذا الجدول:** ربطُ المتطلّبِ والدينِ بالمجالِ مأخوذٌ من `config/unmounted-libraries.yaml` وسجلِّ الديون، لا من أداةٍ تربطُهما آليّاً؛
وللمجالاتِ المبلوغةِ من الإنتاجِ صارَ الربطُ لكلِّ وحدةٍ آليّاً في `docs/audits/WL-744-module-linkage.md` (‏متطلّباتٌ من نصِّ الوحدة، وديونٌ من §4 بذكرِ المسار). وكونُ المجالِ «تمريناً» ليس حكماً بأنّه يجبُ أن يبقى كذلك —
ولا يُنقَلُ إلى مسارِ الإنتاجِ لمجرّدِ تغييرِ صنفِه (‏تكليفُ المالك، 2026-12-22).

## بعدَ مراجعةِ `xuuux-voox` على `2f19336e` (‏COMMENT) — 2026-12-23

| الملاحظة | المعالجة | الدليل |
| --- | --- | --- |
| طفرةٌ ناجية: تعطيلُ `.mjs`⇒`.mts` (‏السطر 87 يومَها) | `CR-9`: استيرادُ `./m.mjs` ومصدرُه `m.mts` وحدَه، والإغلاقُ يمرُّ عبرَه | `CRM-10` تُقتَل |
| طفرةٌ ناجية: صنفُ المجالِ الأدنى بدلَ الأعلى | `CR-10`: تجميعُ صنفِ المجالِ مقيسٌ بشجرةٍ مصنوعة (‏كامل، جزئيّ، مشغِّل، بلا بلوغ، براميل) | `CRM-11` تُقتَل |
| الطفراتُ التسعُ يدويّةٌ خارجَ المستودع | `tests/tooling/classify-runtime-reach-mutations.test.mjs`: `CRM-0` (‏النسخةُ السليمةُ تنجح) و`CRM-1`..`CRM-13` | 13/13 مقتولة؛ الطفرةُ التي لا تنطبقُ تُسقِطُ الاختبار |
| (‏1، متوسطة) تضخّمُ صنفِ المجال | `class` كاملٌ أو `partial-*`، و`topClass` و`coverage` و`partial` | `CR-10`، `CR-11`، `CRM-12` (‏السلوكُ القديمُ طفرةٌ مقتولة) |
| (‏2، منخفضة) المستوياتُ الثلاثةُ غيرُ مرمّزة | حقلُ `levels` في كلِّ مجال، وفي `link-modules.mjs` لكلِّ وحدة | `CR-11`، `LM-4` |
| (‏3، منخفضة) `stripComments` بـregex | **لم يتغيّر**؛ وعقدُه مقيسٌ بـ`CR-7`، والاتّفاقُ مع AST في المراجعةِ صفرُ فروق | `CR-12` يُسقِطُ أيَّ فرقٍ جديدٍ مع الأداةِ القديمة |
| (‏4) الأداةُ القديمةُ تعدُّ JSDoc | **لم تُعدَّل** (‏ق-10)؛ الاختلافُ محصورٌ بـ`CR-12` في ثلاثةِ فروقٍ معلنةِ السبب، ورقعةٌ مقترحةٌ أدناه **غيرُ مفعَّلة** | `CR-12` |

### رقعةُ ق-10 المقترحة لـ`scripts/measure-runtime-reach.mjs` — **مقترحةٌ لا مطبَّقة**

لا تُطبَّقُ إلا بقرارِ المالك؛ تطبيقُها يُغيِّرُ ناتجَ معيارِ `LIVE-81`:

```diff
--- a/scripts/measure-runtime-reach.mjs
+++ b/scripts/measure-runtime-reach.mjs
@@ -14,6 +14,8 @@
 
 import YAML from 'yaml';
 
+import { stripComments } from './classify-runtime-reach.mjs';
+
 const IMPORT_RE =
   /(?:import|export)\s[^'"]*?from\s*['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)|^\s*import\s*['"]([^'"]+)['"]/gmu;
 
@@ -40,7 +42,7 @@
 function walk(file) {
   if (seen.has(file)) return;
   seen.add(file);
-  const text = fs.readFileSync(file, 'utf8');
+  const text = stripComments(fs.readFileSync(file, 'utf8'));
   for (const match of text.matchAll(IMPORT_RE)) {
     const next = resolveSpec(file, match[1] ?? match[2] ?? match[3] ?? '');
     if (next !== null) walk(next);
```

**قبل وبعد** (‏مقيسٌ على هذا الفرع بالمداخلِ نفسِها التي يقرؤها `tests/tooling/unmounted-libraries.test.mjs`، بنسخةٍ مؤقّتةٍ حُذِفَت بعدَ القياس):

| | `policy` | `registry` | حكمُ `--classified` | الخروج |
| --- | --- | --- | --- | --- |
| قبل (‏الأداةُ الحاليّة) | 8/10 | 1/1 | `unclassifiedZero=[]` | 0 |
| بعد (‏الرقعة) | 7/10 | 0/1 | `unclassifiedZero=["registry"]` | 1 |

**أصغرُ تغييرٍ يحتاجُ موافقةَ المالك:** الرقعةُ أعلاه **و**صفٌّ واحدٌ لـ`registry` في `config/unmounted-libraries.yaml` (‏`step` و`reason` و`mountRequires`
بمانعٍ مسمّى) — وإلّا يسقطُ `unmounted-libraries.test.mjs`. وإضافةُ صفٍّ إلى معيارِ `LIVE-81` محجوزةٌ للمالك (‏ق-10)، فلم يُنفَّذْ شيءٌ منهما.
و`policy` ‏7/10 لا يُغيِّرُ الحكم (‏المجالُ يبقى مبلوغاً). **لا تُصنَّفُ `registry` إنتاجاً بلا دليل.**

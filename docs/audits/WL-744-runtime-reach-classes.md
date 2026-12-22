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
6. **حكمُ المجال:** أعلى صنفٍ في وحداتِه؛ ومجالٌ فيه برميلٌ ووحداتٌ غيرُ مبلوغةٍ ⇒ `unmounted` (‏البرميلُ لا يُركِّبُ ما يُعيدُ تصديره).

## تصحيحانِ مقيسانِ لقياسِ `WL-666` (‏`scripts/measure-runtime-reach.mjs`)

| الوحدة | `WL-666` | `WL-744` | السبب |
| --- | --- | --- | --- |
| `src/registry/loader.mjs` | مبلوغةٌ من `scripts/generate-registries.mjs` | `unmounted` | المرجعُ الوحيدُ `@typedef {import('../src/registry/loader.mjs')…}` في تعليق JSDoc (‏الأسطر 21–25) |
| `src/policy/model.mts` | مبلوغةٌ من الإنتاج | `unmounted` | تُذكَرُ في أنواعِ JSDoc وحدَها |

**لم يُعدَّل `measure-runtime-reach.mjs`:** تصحيحُه يُسقِطُ `tests/tooling/unmounted-libraries.test.mjs` (‏`registry` يصيرُ صفراً بلا تصنيف)،
وإضافةُ صفٍّ إلى `config/unmounted-libraries.yaml` قرارُ تصنيفٍ لا يتّخذه المنفِّذ. مكتوبٌ سؤالاً للمراجع/المالك.

## ملخّص

| الصنف | المجالات | الوحدات |
| --- | --- | --- |
| production-runtime | 34 | 159 |
| operator-tool | 2 | 18 |
| drill-exercise | 5 | 33 |
| bootstrap-validation | 1 | 13 |
| generator | 1 | 5 |
| dev-tool | 0 | 1 |
| guard-only | 2 | 8 |
| export-barrel | 0 | 13 |
| unmounted | 3 | 17 |
| **المجموع** | **48** | **267** |

المجالاتُ الأربعةَ عشرَ التي لا يبلغُها الإنتاجُ تطابقُ عددَ `WL-743` (‏14 من 48)، والآن بصنفٍ لكلٍّ منها: تسعةٌ يبلغُها مشغِّلٌ أو تمرينٌ أو
تهيئةٌ أو مولِّدٌ وحدَه، واثنانِ حاجزٌ فقط، وثلاثةٌ غيرُ مبلوغة.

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
| `api` | **إنتاج** | 6 | إنتاج 5، تطوير 1 | dev-tool، generator، guard، operator-tool، production-runtime | `config/api.yaml` | `guard-api` | 3 | — |
| `audit-viewer` | **إنتاج** | 2 | إنتاج 2 | dev-tool، guard، operator-tool، production-runtime | — | `guard-audit-viewer` | 1 | — |
| `authn` | **إنتاج** | 3 | إنتاج 3 | dev-tool، guard، operator-tool، production-runtime | — | — | 2 | — |
| `chaos` | **تمرين** | 6 | تمرين 6 | drill-exercise، guard | `config/chaos.yaml` | `guard-chaos` | 2 | — |
| `console` | **إنتاج** | 3 | إنتاج 3 | dev-tool، generator، guard، operator-tool، production-runtime | — | `guard-console` | 3 | — |
| `constitution` | **إنتاج** | 3 | غير مبلوغ 1، إنتاج 1، برميل تصدير 1 | dev-tool، generator، guard، operator-tool، production-runtime | `config/constitution.yaml` | `guard-constitution` | 3 | — |
| `core` | **إنتاج** | 3 | إنتاج 2، برميل تصدير 1 | dev-tool، operator-tool، production-runtime | — | — | 7 | — |
| `cost-capacity` | **إنتاج** | 5 | إنتاج 5 | dev-tool، guard، operator-tool، production-runtime | `config/cost-capacity.yaml` | `guard-cost-capacity` | 2 | — |
| `crisis` | **إنتاج** | 2 | إنتاج 2 | dev-tool، guard، operator-tool، production-runtime | — | `guard-crisis` | 1 | — |
| `data` | **إنتاج** | 12 | إنتاج 11، برميل تصدير 1 | bootstrap-validation، dev-tool، drill-exercise، guard، operator-tool، production-runtime | — | — | 9 | — |
| `deployment` | **أداة مشغّل** | 6 | أداة مشغّل 6 | guard، operator-tool | `config/deployment.yaml` | `guard-deployment` | 2 | — |
| `door` | **إنتاج** | 1 | إنتاج 1 | production-runtime | — | — | 3 | — |
| `egress` | **حاجز فقط** | 4 | حاجز فقط 2، غير مبلوغ 1، برميل تصدير 1 | guard | — | — | 14 | مصنَّف (LIVE-81) |
| `emergency` | **تمرين** | 5 | تمرين 5 | drill-exercise، guard | — | `guard-emergency` | 1 | — |
| `environment` | **تهيئة/تحقّق** | 9 | تهيئة/تحقّق 8، حاجز فقط 1 | bootstrap-validation، guard | `config/environment.yaml` | `guard-environment` | 5 | — |
| `events` | **إنتاج** | 3 | إنتاج 3 | dev-tool، guard، operator-tool، production-runtime | `config/events.yaml` | `guard-events` | 1 | — |
| `execution` | **إنتاج** | 16 | إنتاج 15، أداة مشغّل 1 | drill-exercise، operator-tool، production-runtime | — | — | 15 | — |
| `federation` | **إنتاج** | 3 | إنتاج 3 | dev-tool، guard، operator-tool، production-runtime | — | `guard-federation` | 2 | — |
| `fence` | **إنتاج** | 3 | إنتاج 2، تمرين 1 | drill-exercise، production-runtime | — | — | 18 | — |
| `governance` | **إنتاج** | 3 | برميل تصدير 1، إنتاج 2 | dev-tool، drill-exercise، guard، operator-tool، production-runtime | — | — | 2 | — |
| `identity` | **إنتاج** | 7 | إنتاج 7 | dev-tool، drill-exercise، guard، operator-tool، production-runtime | — | — | 5 | — |
| `incident-response` | **تمرين** | 7 | تمرين 7 | drill-exercise، guard | `config/incident-response.yaml` | `guard-incident-response` | 9 | — |
| `inference` | **حاجز فقط** | 8 | حاجز فقط 5، غير مبلوغ 2، برميل تصدير 1 | guard | — | `guard-inference` | 8 | مصنَّف (LIVE-81) |
| `institutions` | **إنتاج** | 6 | غير مبلوغ 1، إنتاج 5 | dev-tool، guard، operator-tool، production-runtime | `config/institutions.yaml` | `guard-institutions` | 3 | — |
| `judiciary` | **إنتاج** | 5 | إنتاج 5 | dev-tool، guard، operator-tool، production-runtime | `config/judiciary.yaml` | `guard-judiciary` | 2 | — |
| `knowledge` | **إنتاج** | 2 | إنتاج 1، برميل تصدير 1 | dev-tool، operator-tool، production-runtime | `config/knowledge.yaml` | `guard-knowledge` | 1 | — |
| `legislation` | **إنتاج** | 4 | إنتاج 4 | dev-tool، guard، operator-tool، production-runtime | `config/legislation.yaml` | `guard-legislation` | 2 | — |
| `lib` | **إنتاج** | 1 | إنتاج 1 | dev-tool، drill-exercise، guard، operator-tool، production-runtime | — | — | 0 | — |
| `models` | **إنتاج** | 5 | إنتاج 3، برميل تصدير 1، أداة مشغّل 1 | dev-tool، operator-tool، production-runtime | — | — | 4 | — |
| `notifications` | **غير مبلوغ** | 6 | غير مبلوغ 5، برميل تصدير 1 | — | — | — | 11 | مصنَّف (LIVE-81) |
| `observability` | **إنتاج** | 3 | إنتاج 3 | dev-tool، guard، operator-tool، production-runtime | — | — | 1 | — |
| `operations` | **إنتاج** | 2 | إنتاج 2 | dev-tool، drill-exercise، guard، operator-tool، production-runtime | — | `guard-operations` | 2 | — |
| `owner-identity` | **غير مبلوغ** | 4 | غير مبلوغ 3، برميل تصدير 1 | — | — | — | 1 | مصنَّف (LIVE-81) |
| `persistence` | **إنتاج** | 14 | تهيئة/تحقّق 5، إنتاج 6، أداة مشغّل 3 | bootstrap-validation، dev-tool، drill-exercise، guard، operator-tool، production-runtime | — | — | 25 | — |
| `policy` | **إنتاج** | 10 | إنتاج 6، غير مبلوغ 3، تمرين 1 | dev-tool، drill-exercise، guard، operator-tool، production-runtime | — | — | 11 | — |
| `production` | **إنتاج** | 2 | إنتاج 2 | production-runtime | — | — | 15 | — |
| `readiness` | **أداة مشغّل** | 8 | أداة مشغّل 6، برميل تصدير 1، مولِّد 1 | generator، guard، operator-tool | — | `guard-readiness` | 4 | — |
| `recovery` | **تمرين** | 7 | تمرين 7 | drill-exercise، guard | `config/recovery.yaml` | `guard-recovery` | 2 | — |
| `regions` | **تمرين** | 6 | تمرين 6 | drill-exercise، guard | `config/regions.yaml` | `guard-regions` | 2 | — |
| `registry` | **غير مبلوغ** | 1 | غير مبلوغ 1 | — | — | — | 1 | — |
| `reports` | **إنتاج** | 2 | إنتاج 2 | dev-tool، guard، operator-tool، production-runtime | — | `guard-reports` | 1 | — |
| `root-of-trust` | **إنتاج** | 28 | إنتاج 28 | bootstrap-validation، dev-tool، drill-exercise، generator، guard، operator-tool، production-runtime | — | — | 43 | — |
| `royal-decision` | **مولِّد** | 5 | مولِّد 4، برميل تصدير 1 | generator، guard | `config/royal-decision.yaml` | `guard-royal-decision` | 0 | — |
| `scheduling` | **إنتاج** | 5 | إنتاج 5 | dev-tool، guard، operator-tool، production-runtime | — | `guard-scheduling` | 2 | — |
| `service-levels` | **إنتاج** | 3 | إنتاج 3 | dev-tool، drill-exercise، guard، operator-tool، production-runtime | `config/service-levels.yaml` | `guard-service-levels` | 2 | — |
| `telemetry` | **إنتاج** | 4 | إنتاج 4 | dev-tool، drill-exercise، guard، operator-tool، production-runtime | `config/telemetry.yaml` | `guard-telemetry` | 2 | — |
| `time` | **إنتاج** | 7 | إنتاج 5، برميل تصدير 1، أداة مشغّل 1 | operator-tool، production-runtime | `config/time.yaml` | `guard-time` | 3 | — |
| `transport` | **إنتاج** | 7 | إنتاج 7 | dev-tool، generator، guard، operator-tool، production-runtime | — | `guard-transport` | 3 | — |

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
وللمجالاتِ الأربعةِ والثلاثين المبلوغةِ من الإنتاجِ لم يُكتَبْ هذا الربطُ بعد. وكونُ المجالِ «تمريناً» ليس حكماً بأنّه يجبُ أن يبقى كذلك —
ولا يُنقَلُ إلى مسارِ الإنتاجِ لمجرّدِ تغييرِ صنفِه (‏تكليفُ المالك، 2026-12-22).

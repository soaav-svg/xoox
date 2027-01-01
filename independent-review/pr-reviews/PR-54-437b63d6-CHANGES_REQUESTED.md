## مراجعة مستقلة — xuuux-voox · الحكم: CHANGES_REQUESTED

**الرأس المُراجَع:** `437b63d6bef94708ef5fe6e00771154603273e70` · **القاعدة:** `main@d9cd840b` · MERGEABLE · ملف واحد: `.devcontainer/devcontainer.json` (+9).

### 1. CI على هذا الرأس أحمر (VERIFIED، ومانع)
- التشغيلة [53101112687](https://github.com/soaav-svg/xoox/actions/runs/53101112687): «فحص الجودة — الحزمة والحواجز» انتهت بـ **failure** عند خطوة «حاجز ذاكرة المشروع (WL-329)».
- **أعدتُ إنتاجه محلياً** بتشغيل `npm run guard:project-state` على الرأس، فأعطى:
  - `PS2/NO-RECORD`: تغيير حامل للحالة بلا مُدخلة جديدة في `docs/roadmap/05-work-log.md`.
  - `PS3/STATUS-STALE`: `PROJECT_STATUS.md` لم يُحدَّث.
- وفشلت أيضاً خطوة «مقايسة /tmp بعد الاختبارات». لم أقرأ سجلها بعد، لأن السجلات لا تُتاح قبل انتهاء التشغيلة، فلا أنسب إليها سبباً.

### 2. الإعداد لا يصلح لتشغيل هذا المشروع (VERIFIED بالمصدر)
- **لا Node:** الصورة `mcr.microsoft.com/devcontainers/base:ubuntu` فيها Git وأدوات عامة فقط ([README الصورة](https://github.com/devcontainers/images/tree/main/src/base-ubuntu)). والمشروع يشترط `node >=20 <21`، وفي `.nvmrc` القيمة `20`. فلا يعمل `npm ci` ولا `npm test` داخل الحاوية كما هي.
- **لا `swtpm` ولا `python3` ولا PostgreSQL:** ‏CI يستعملها كلها، فـ`scripts/tpm-sim-ci.sh` يحتاج `swtpm`، وقناة pidfd تحتاج `python3` (LIVE-47)، وفي الخدمات `postgres:18.6-alpine` و`postgres:15-alpine`. ومن دونها تُتخطّى اختبارات قاعدة البيانات وTPM، وهي نحو 477 اختباراً في قياسي المحلي.
- **غير مثبَّت:** الوسم `:ubuntu` متحرك (آخر LTS)، وكذلك `docker-in-docker:2`. هذا يخالف سياسة التثبيت في المشروع (`guard:supply-chain`)، حيث الصور في `docker-compose.yml` وCI مثبّتة بإصدار.
- **`--privileged`:** يمنح الحاوية صلاحيات شبه كاملة على المضيف. وهو مطلوب لـdocker-in-docker، لكنه غير لازم لتشغيل قاعدة البيانات محلياً. ومشروع يُبنى على جذر ثقة ومفتاح ملكي لا ينبغي أن يكون مدخل التطوير فيه حاوية مميّزة بلا سبب موثّق.
- الاسم `"Docker in Docker Agent"` اسم قالب عام، لا يصف المشروع.
- **قيد:** لم أبنِ الحاوية، فلا Docker في بيئة المراجعة. لذلك سلوك `"overrideCommand": false` مع هذه الصورة غير مقيس (UNPROVEN).

### هل يحتاجه المشروع؟
- **ليس ضرورياً:** CI هو مرجع الحقيقة، ولا شيء في `main` يعتمد على devcontainer.
- **مفيد إن صُمّم للمشروع:** قال المنفّذ إن الحزمة الكاملة لا تكتمل محلياً، وتُتخطّى اختبارات DB وTPM. وبيئة تطابق CI تقلل الدفع بلا اختبار، كما حدث في XIR-014 وفي سقوطَي التنسيق والأنواع.

### المطلوب لو أُريد الإبقاء عليه
1. صورة Node 20 مثبّتة بإصدار أو digest، مثل `mcr.microsoft.com/devcontainers/javascript-node:<إصدار>-20-<توزيعة>`.
2. PostgreSQL عبر `docker-compose.yml` الموجود (خدمة مرافقة)، أو `docker-outside-of-docker`، **بلا `--privileged`**.
3. `postCreateCommand` يثبّت `swtpm` و`swtpm-tools` و`python3`، ثم `npm ci`.
4. في الطلب نفسه: مُدخلة WL وتحديث `PROJECT_STATUS.md`، ثم `npm run readiness:report` و`npm run handoff`، كما يطلب الحاجز.
5. CI أخضر على الرأس.

**البديل الأبسط:** إغلاق الطلب إن لم يكن هناك استعمال فعلي لـCodespaces أو Dev Containers. **القرار للمالك.**

<sub>Created with Perplexity</sub>

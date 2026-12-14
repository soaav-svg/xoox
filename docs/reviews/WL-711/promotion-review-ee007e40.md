# مراجعةُ الترقية (المرحلة B) — `wl-532-533-integration` ⇐ `main`

## المراجِع

`promotion_reviewer` (وكيلُ مراجعةٍ فرعيّ، Perplexity Computer).

## النموذج

Claude Opus 5.5 (مزوِّدُ المنفِّذِ نفسُه).

## الدور

مراجِعٌ تقنيٌّ مستقلٌّ غيرُ المنفِّذ. المراجِعُ من مزوِّدِ نموذجِ المنفِّذِ نفسِه، فهذه المراجعةُ **لا تستوفي معيارَ استقلالِ المجلسِ في المادة 11**، ولا تُغني عن `M11.04`–`M11.06`.

## النطاق

تدقيقُ ترقيةِ فرعِ التكاملِ إلى `main` بالبنودِ 1–9 من التكليف، على شجرةِ رأسِ الطلبِ `#719`. عندَ دمجِ `#719` تساوي شجرةُ التكاملِ هذه الشجرة، لأنّ رأسَ التكاملِ `2e288c12` سلفٌ لها. نُفِّذَ العملُ في worktree مستقلٍّ (`/home/user/workspace/revmain`، ثمّ `revmain2` للرأسِ النهائيّ). لم يُكتَبْ شيءٌ على GitHub، ولم يُدفَعْ شيء، ولم يُعدَّلْ أيُّ فرع، ولم تُلمَسْ شجرةُ `/home/user/workspace/xuux`.

البيئة: Node `v20.20.2`، و`npm ci` بخروجٍ `0`. **لا PostgreSQL ولا swtpm ولا SoftHSM ولا pwsh محلّيّاً**، فالاختباراتُ المشروطةُ بها (`DATABASE_URL` و`XUUX_TPM_SIM` و`XUUX_HSM_TEST`) لم تُقَسْ هنا، وقياسُها على CI وحدَه.

ملاحظةٌ جانبيّة: سكربتُ `prepare` في `npm ci` يضبطُ `core.hooksPath = scripts/hooks` في `.git/config` المشترك. كانت القيمةُ نفسُها قائمةً قبلَ التشغيل، فلم يتغيّرْ شيء.

## الرأس المراجَع والقاعدة

- **الرأسُ المراجَعُ بالكامل:** `ee007e40041f7977686139ee220f948c0fc30f70`، وعنوانُه «WL-710: record the merge train (#717, #716) …».
- **الرأسُ النهائيُّ لـ`#719`:** `71cb8bc14efa328585c0ff6de3a67201b8c13d92`. هو كوميتٌ واحدٌ فوقَ `ee007e40`، وثائقيٌّ صرف، وفحصُه في §«الفرقُ ee007e40..71cb8bc1».
- **القاعدة:** `origin/main` = `a5af34f5ccab1ee53a234401280c8b36bf60f1ff`.
- **رأسُ التكاملِ الحاليّ:** `2e288c122dd7f0a5a9449d840f3c6497809e74e9`، وهو سلفٌ لـ`ee007e40`.

## النتيجة

**موافقةٌ بملاحظات على الترقية، بشروطٍ مسبقةٍ حاجبة** (انظر «ملاحظات حاجبة»). لم أجدْ في الشيفرة أو الاختبارات أو CI أو الأسرار عيباً يحجبُ الترقية. لكنّ الترقيةَ **لا تجوزُ قبلَ** نجاحِ CI على الرأسِ النهائيّ، ودمجِ `#719`، وقرارِ المالكِ الصريحِ بالترقية. هذا القرارُ مشروطٌ نصّاً في `docs/CURRENT_STATE.md` §11: «لا تُدمَجُ في `main` إلا بقرارِ المالك».

## الأدلة

### 1 — التاريخ

```
git rev-list --count origin/main..ee007e40   ⇒ 658
git rev-list --count ee007e40..origin/main   ⇒ 0
git merge-base --is-ancestor origin/main ee007e40 ⇒ 0 (anc-ok)
git merge-base --is-ancestor origin/wl-532-533-integration ee007e40 ⇒ 0
git diff --shortstat origin/main ee007e40 ⇒ 675 files changed, 298393 insertions(+), 4019 deletions(-)
git log --merges origin/main..ee007e40 | wc -l ⇒ 239
```

- `main` سلفٌ للرأس، ولا كوميتَ على `main` خارجَ الرأس. فالدمجُ **تقديمٌ سريعٌ ممكنٌ بلا تعارض**.
- **لا أثرَ لدفعٍ قسريّ:** `a5af34f5` في سلسلةِ الأسلاف.
- حمايةُ `main` مقروءةٌ بالـAPI (قراءةٌ لا كتابة):
  - `allow_force_pushes: false` و`allow_deletions: false`.
  - `enforce_admins: true`.
  - الفحصُ المطلوبُ `contexts: ["فحص الجودة الكامل"]` (`app_id` 15368).
  - مراجعةٌ موافِقةٌ واحدة، وحلُّ المحادثاتِ إلزاميّ.

### 2 — الأسرار

- `npm run scan:secrets` ⇒ rc=0: «✅ فحص الأسرار: لا مادة سرية مكتشفة».
- `npm run scan:keys` ⇒ rc=0: «✅ لا مادة مفتاح خاص في أي مسار مفحوص».
- فحصُ الأسطرِ المضافةِ في `git diff origin/main ee007e40` (298,375 سطراً):

| النمط | العدد | التصنيف |
| --- | --- | --- |
| `BEGIN … PRIVATE KEY` | 0 | — |
| `ghp_` / `github_pat_` / `xox?-` / `sk-…{20,}` | 0 | — |
| `AKIA…` | 9 | كلُّها `AKIAIOSFODNN7EXAMPLE`، وهو مثالُ AWS التوثيقيّ العامّ. وردَ في `tests/egress/live84-sync-throw-redaction.test.mjs` بعلامةِ `// secret-scan:allow`، وفي `docs/reviews/WL-699/probes/d01-diagnostic.mjs.txt` بالعلامةِ نفسِها، وفي تعليقِ `src/egress/egress-gate.mjs` ووثائقِ المراجعة. **أداةُ اختبارٍ لا سرّ.** |
| `password = '…'` | 1 | `tests/fence/db-fence.test.mjs`: `url.password = 'exported-by-worker'`. قيمةُ اختبار. |
| مفاتيح/رموز | 4 | `sk-probe-0123456789abcdef` و`sk-LIVE89-SECRET-4eC39HqLyjWD` (`secret-scan:allow`) و`TEST-ONLY-NOT-A-BOT-TOKEN`، ومتجهُ RFC 8032 العامّ في `db-fence.test.mjs` (`secret-scan:allow`). **كلُّها أدواتُ اختبار.** |
| عناوين IPv4 | 361 | `127.0.0.1` (330) و`127.0.0.2` (12) و`0.0.0.0`، و`10.0.0.5` داخلَ رسالةِ خطأٍ مُختلَقةٍ في `tests/egress/live90-outward-boundaries.test.mjs`. أمّا `1.3.101.110` و`1.3.101.112` فهما **OIDات** Ed25519 و X25519 لا عناوين. **لا عنوانَ حقيقيّ.** |

- النطاقات: `github.com` و`registry.npmjs.org` و`*.invalid` و`*.example` و`rfc-editor.org` و`postgresql.org` و`xuux.local`. **لا مضيفَ إنتاجيٌّ حقيقيّ.**
- أسماءُ الحسابات: `github.com/soaav-svg/xuux` يردُ 18 مرّةً، كلُّها في الوثائق (`PROJECT_STATUS.md` و`CURRENT_STATE.md` و`docs/decisions/WL-682-owner-sovereign-directive.md`) وصفاً لحسابِ المنفِّذ. ليس سرّاً (انظر الملاحظةَ غيرَ الحاجبةِ 7).
- ملاحظةٌ على CI: يحتوي `ci.yml` على `postgresql://state:state@127.0.0.1:5415/postgres` لخدمةٍ مؤقّتةٍ داخلَ العدّاء. هي بياناتُ اعتمادٍ لاختبارٍ محلّيّ، على النمطِ القائمِ في `main`.

### 3 — الاختباراتُ لم تُضعَف

**عددُ ملفّاتِ الاختبار** (نمطُ `test:suite`): `main` = 296، والرأس = 348، أي +52 صافياً (91 مضافاً و25 محذوفاً و56 معدَّلاً).

| المقياس | `main` | الرأس |
| --- | --- | --- |
| استدعاءاتُ `assert…(` في `tests/` | 10,624 | 15,284 |
| `test(`/`it(` في بدايةِ السطر | 2,934 | 3,820 |

**الملفّاتُ الـ25 المحذوفة.** كلُّها حذفٌ بدمجٍ حرفيٍّ في ملفٍّ مجاور، وكانَ الدافعُ سقفَ G1 السابق (3220). الكوميتات: `40e65e97` و`d3b637d4` و`96b7eeca` و`4a36659b` و`70a53187` و`0c7983c4` و`b350d366` و`ba3d7527` و`6dbdc5cc` و`94163962` و`31294e76` و`595ef356`.

تحقّقتُ آليّاً بهذه الطريقة: لكلِّ ملفٍّ محذوفٍ استخرجتُ عناوينَ `test(...)` من نسختِه في `main`، وبحثتُ عن كلِّ عنوانٍ حرفيّاً في `tests/` على الرأس. النتيجة:

- **`missing=0` لكلِّ الملفّات** (من 1 إلى 16 اختباراً للملفّ).
- ملفّا `scheduler-cli` و`time-attest-cli` عناوينُهما بعلاماتِ اقتباسٍ مائلة، فتحقّقتُ منهما يدويّاً: اختباراتُهما السبعةُ موجودةٌ في `tests/tooling/guard-scheduling.test.mjs` و`tests/tooling/guard-time.test.mjs`.
- `scripts/install-hooks.sh` حُذِفَ وحلَّ محلَّه `scripts/install-hooks.mjs` (سكربتُ `prepare`).

**`.only` / `.todo` / `skip: true` / `test.skip(`:** صفرٌ مضافٌ في الرأس. الظهورُ الوحيدُ للنصّ داخلَ تعبيرٍ نمطيٍّ يحرسُ غيابَه في `tests/tooling/ci-gates.test.mjs:552`.

**التخطّياتُ المضافة** (175 سطراً، كلُّها مشروطةٌ بالبيئة):

| الشرط | العدد | المصدر |
| --- | --- | --- |
| `skip: skipWithoutDatabase` | 147 | `tests/helpers/pg.mjs:23`، ويُتخطّى عندَ غيابِ `DATABASE_URL` وحدَه |
| `t.skip(ROOT_SKIP)` | 9 | `tests/execution/worker-isolation.test.mjs:625-635`: شرطُه sudo -n و setpriv و nobody، أو `XUUX_TEST_NO_ROOT_WORKER=1` المعلَنُ قراراً للمالك |
| `t.skip(freezeSkip)` | 5 | `tests/fence/lease-reap-window.test.mjs:587`: خادمٌ خارجَ متناولِ SIGSTOP، بنصّ «NOT RUN» |
| `skip: delegated.ok ? …` | 1 | `tests/fence/effects.test.mjs:80`: `XUUX_CGROUP_PARENT` |
| `skip: !sim` | 1+ | `tests/sim/*`: swtpm أو `XUUX_TPM_SIM` |
| `skip: !inCi` | 1 | `tests/persistence/min-server-wl662.test.mjs:23`: يعملُ في CI وحدَه، **فلا تخطٍّ صامتٌ هناك** |
| `Linux فقط` و`لا python3` و`systemd-analyze` و`missing` (PyNaCl) | بقيّتُها | شروطُ منصّة. وصارَ PyNaCl **مطلوباً** في CI (`XUUX_ED_SODIUM: required`)، فغيابُه سقوطٌ لا تخطٍّ |

- `npm run guard:skip-baseline` ⇒ rc=0، ويقيسُ ما عليه على شجرةِ `main` كما هو معلَن.

**التأكيداتُ المحذوفةُ من الملفّاتِ المعدَّلة.** حُذِفَ 21 سطرَ تأكيد مقابلَ 1,825 مضافاً. صنّفتُها كلَّها:

- `tests/root-of-trust/halt-switch.test.mjs`: كانت تأكيداتِ **توصيفٍ لعيبٍ مفتوح** («LIVE-67 مفتوح»…«LIVE-70 مفتوح»). استُبدلَت باختباراتٍ موجبةٍ بعدَ الإصلاح (`WL-663/LIVE-67…69`). الصفوفُ `LIVE-67/69/70` مُغلَقةٌ 🟢 في السجلّ، و`LIVE-68` ما زالَ مفتوحاً.
- `wl-326-commit-barrier.test.mjs`: حُذِفَ توصيفُ «`assertOperational` يمرُّ في 10» بعدَ إصلاحِه، وأُضيفَ 518 سطراً.
- `backup-restore.test.mjs`: تأكيدُ `BACKUP_HASH_MISMATCH` **نُقِلَ ولم يُحذَف**، فهو في السطرَين المضافَين 397 و692.
- `ci-gates.test.mjs` و`ops-1-adversarial.test.mjs` و`scope-drift-check.test.mjs`: أُعيدَ تصويبُها إلى بنيةِ CI الجديدة (`quality-gate`، و`push` على `main` + التكامل)، مع تأكيدٍ جديدٍ بأنّ وظيفةً واحدةً فقط تحملُ اسمَ «فحص الجودة الكامل».

### 4 — الملفّاتُ المحميّةُ والبنودُ السياديّة

- `src/policy/enforcement-point.mjs`: `git diff --stat origin/main ee007e40` **فارغ**، أي أنّ الملفّ لم يتغيّر. البصمة `sha256 = 5c5f047b11cb61cc6e635de665cd1aece78015b3abcda59a22130a6dabf244a3`. لم أجدْ سجلَّ بصماتٍ مستقلّاً لهذا الملفّ تحديداً (`rg 5c5f047b` في المستودعِ كلِّه: لا ظهور). الإحالةُ في `WL-710` («`#706` بصمةُ `enforcement-point.mjs` قرارُ المالك») تؤكّدُ أنّ تعديلَه **خارجَ** هذا الفرع.
- حارسُ النطاقِ المحميّ `tests/sim/tpm-ceremony-guard.test.mjs`: محميّاتُه `src/root-of-trust/` و`src/production/` و`version.json` و`scripts/tpm-sim-ci.sh` وإغلاقُ تبعياتِ الإقلاع، ويقارنُها بكوميتِ التجميد. شغّلتُه مع `tests/operations`: **68 اختباراً، 64 نجاح، 0 فشل، 4 تخطٍّ** («pwsh unavailable»)، وrc=0. هذه المجلّداتُ تغيّرت (`halt-switch.mts` +500 و`production-runtime.mts` +165 و`commit-barrier.mts` +70 و`entrypoint.mjs` +5)، والحارسُ قبلَها.
- `config/royal-decision.yaml:24-28`: `decision: null` و`signature: null` و`signedBy: null` و`issuedAt: null` و`recordedEventId: null`. الملفّ **بلا أيِّ تغيير** عن `main`، و`guard:royal-decision` ⇒ rc=0.
- **`RISK-0054 = NO-GO`:**
  - `scripts/production-entry.mjs:80`: `const SUPPORTED_FRESHNESS_BACKENDS = new Set([]);`.
  - `docs/decisions/RISK-0054-freshness-source-decision.md:117`: «الحكم: `NO-GO` باقٍ».
  - `docs/EXECUTION_MATRIX.md:37`: `NO-GO`.
- **`M0.06` لم يُسجَّلْ نيابةً عن المالك:** `docs/roadmap/03-roadmap-to-100.md:73` بقيَ «⛔» وسطرُه بلا تغيير، والسطر 91 «**محجوب**»، و`config/readiness-deferrals.yaml:34-50` يصفُه «قرارٌ محجوزٌ للمالك».
- **إعداداتُ الإنتاجِ والنشرِ والهجرة:**
  - `operations/systemd/xuux-production.service` **قالبٌ لا يُنشَرُ آليّاً**، كما يقولُ `operations/systemd/README.md`: «لا يُنشَر آليّاً… خطواتُ المالك (لا تُنفَّذ نيابةً عنه)». لا workflow ولا سكربتَ يستدعي `systemctl` أو ينسخُ الوحدة: `rg operations/systemd|systemctl` في `.github` و`scripts` يعطي تعليقاتٍ ودالّةً نقيّةً في `scripts/worker.mjs:790` لا تكتبُ ملفّاً.
  - الوحدةُ تقلعُ مغلقةً لأنّ backends الحداثةِ فارغة.
  - الهجراتُ `0024`–`0038` (أزواجُ up/down) **لا تُنفَّذُ آليّاً إلّا على PostgreSQL المؤقّتِ في CI** (`npm run migrate -- up/down`). لا workflow يستهدفُ قاعدةً حقيقيّة.
  - `npm run deploy` موجودٌ أصلاً ولا يستدعيه أيُّ workflow.

### 5 — العقودُ والربط (كلُّ خطواتِ `validate` سوى `npm test`)

شغّلتُ كلَّ خطوةٍ في سلسلةِ `validate` (`package.json`) وحدَها على `ee007e40`:

| الخطوة | rc | الخطوة | rc |
| --- | --- | --- | --- |
| lint (`eslint .`) | 0 | guard:monitoring | 0 |
| format:check (`prettier --check .`) | 0 | guard:api | 0 |
| typecheck (`tsc --noEmit`) | 0 | guard:api-contract | 0 |
| build (`tsc -p tsconfig.build.json`) | 0 | guard:transport | 0 |
| scan:secrets | 0 | guard:inference | 0 |
| scan:keys | 0 | guard:console | 0 |
| validate:seed | 0 | guard:king-auth | 0 |
| check:registries | 0 | guard:operations | 0 |
| guard:templates | 0 | guard:crisis | 0 |
| guard:authorization | 0 | guard:audit-viewer | 0 |
| guard:encryption | 0 | guard:telemetry | 0 |
| guard:lineage | 0 | guard:service-levels | 0 |
| guard:memory | 0 | guard:incident-response | 0 |
| guard:retention | 0 | guard:cost-capacity | 0 |
| guard:events | 0 | guard:environment | 0 |
| guard:knowledge | 0 | guard:deployment | 0 |
| guard:constitution | 0 | guard:regions | 0 |
| guard:legislation | 0 | guard:recovery | 0 |
| guard:judiciary | 0 | guard:chaos | 0 |
| guard:institutions | 0 | guard:emergency | 0 |
| guard:mandates | 0 | guard:skip-baseline | 0 |
| guard:federation | 0 | guard:readiness | 0 |
| guard:sovereignty | 0 | guard:scheduling | 0 |
| guard:reports | 0 | guard:royal-decision | 0 |
| guard:state-scene | 0 | guard:time | 0 |
| gen:sbom | 0 | audit:check | 0 |
| guard:supply-chain | 0 | guard:version | 0 |
| guard:status-freshness | 0 | guard:work-log-ids | 0 |
| guard:progress | 0 | guard:filecount | 0 |
| guard:doc-counts | 0 | guard:test-tmp-hygiene | 0 |
| guard:project-state | 0 | fetch:reviewed-commits | 0 |

خارجَ `validate`:

- `fence:audit` ⇒ 2: «`--url أو DATABASE_URL مطلوب`».
- `verify:env` ⇒ 2: «`.state` غائب — unfit». هذا متوقّعٌ في worktree بلا `bootstrap`.

**كلاهما بيئيٌّ وليسا من الفحصِ المطلوب.**

تفاصيلُ مهمّة:

- `guard:doc-counts`: «51 حاجزاً، و348 ملفَ اختبارٍ، و1 بنودٍ مفتوحة — كلُّها مطابقة».
- `guard:filecount`: 3691 ملفّاً من حدٍّ 100000. الحدُّ رُفِعَ في `a4057e85` (WL-620) بقرارِ المالكِ المقتبسِ في `scripts/guard-filecount.mjs`.
- `audit:check`: لا حرجَ ولا عالٍ. ثغرةٌ واحدةٌ **منخفضة** في `minimatch` («Proto Key Bypasses Cache-Key Weighting»).
- `guard:project-state`: «145 دمجاً متحقَّقاً سلفاً للرأس — ستّتُها ناجحة».
- `git status --porcelain` بعدَ الكلّ **فارغ**، فلا مولِّدَ غيّرَ ملفّاً متعقَّباً (منها `gen:sbom`).

### 6 — تشغيلٌ جزئيٌّ للاختبارات

```
node --test --test-concurrency=1 --test-timeout=300000 tests/readiness tests/tooling tests/egress tests/policy
# tests 864 · suites 2 · pass 857 · fail 0 · cancelled 0 · skipped 7 · todo 0 · duration_ms 795960   (rc=0)
```

- التخطّياتُ السبعةُ كلُّها: «DATABASE_URL غير معلَنة».
- وأيضاً: `tests/sim/tpm-ceremony-guard.test.mjs` + `tests/operations` ⇒ 68، منها 64 نجاح و0 فشل و4 تخطٍّ (pwsh).
- **لم يُشغَّلْ:** `npm test` الكامل، ولا اختباراتُ PostgreSQL و swtpm و SoftHSM. هذه يقيسُها CI وحدَه.

### 7 — دقّةُ الوثائقِ والسجلّات

- **المولَّداتُ أُعيدَ توليدُها في الـworktree وقورنَت بايتاً ببايت** بـ`git status --porcelain`:
  - `npm run readiness:report` (`docs/READINESS_REPORT.md`) ⇒ rc=0، **بلا فرق**.
  - `npm run handoff:report` (`docs/HANDOFF.md`) ⇒ rc=0، **بلا فرق**.
  - `scripts/render-constitution-docs.mjs` ⇒ rc=0، **بلا فرق**.
  - تكرّرَ ذلك على `71cb8bc1` ⇒ **بلا فرق**.
- `node scripts/gen-unified-register.mjs --check` ⇒ rc=0: «`UNIFIED_DEBT_REGISTER.md` يطابقُ مصدرَه»، على الرأسَين.
- **§8 في `docs/roadmap/06-debt-register.md`:** سطرُ العدد (السطر 442) يقول D=49 و C=16 و B=9 و A=5 و E=2 و F=0، ومجموعُها 81. عدُّ عمودِ «الصنف» في الصفوفِ الفعليّةِ أعطى **D 49 · C 16 · B 9 · A 5 · E 2 = 81**، فهو **مطابق**، كما يطابقُ «81 صفّاً» في السطر 438.
- **عبارات متقادمة** (غيرُ حاجبة، وتُصحَّحُ في دفعةِ الترقية):
  - `docs/CURRENT_STATE.md` §7 (`:316`) مؤرَّخٌ «2026-11-10، `WL-529`»، ويقولُ «لا طلباتَ مفتوحةً» وآخرُ المدمجِ `#541`، وكلاهما متجاوَز. مُدخلةُ `WL-710` نفسُها تقرُّ بذلك («يُحدَّثُ في دفعةِ الترقية»).
  - `docs/CURRENT_STATE.md` §11 (`:350-369`): «الرأسُ المقيس `872c5426` (2026-11-19)» و«الهجرات 0024–0035»، والواقعُ يصلُ إلى `0038`. ويقولُ «G1 ‏`3220` من حدٍّ `3220` (**ثابتٌ لا يُرفَع**)»، وهذا **يناقضُ** الحدَّ الفعليَّ 100000 (`WL-620`، `a4057e85`، 2026-11-27).
  - بعدَ الترقيةِ يصيرُ §1–§10 (وصفُ `main@a5af34f5`) و§11 (وصفُ «ما ليس في `main` بعدُ») معاً غيرَ دقيقَين، ويلزمُ دمجُهما وإعادةُ قياسِهما.
  - `version.json` و`package.json` = `0.65.0` في `main` وفي الرأسِ رغمَ 658 كوميتاً. `guard:version` ⇒ 0، فهذا متّسقٌ مع قاعدةِ الحارس، لكنّه يستحقُّ قراراً عندَ الترقية.

### 8 — إعدادُ CI (`.github/workflows`)

التغييرُ في `ci.yml` وحدَه (+229/−36). بقيّةُ الـworkflows بلا تغيير.

- **الفحصُ المطلوبُ «فحص الجودة الكامل» محفوظٌ ومُشدَّد.** صارَ اسمَ وظيفةِ الحكم `quality-gate`:
  - `needs: [validate, tpm-sim]` مع `if: always()`.
  - `scripts/ci-needs-verdict.mjs:55` يرى أيَّ نتيجةٍ غيرِ `success` حرفيّاً سقوطاً، ومنها `skipped` و`cancelled`.
  - يطابقُ `EXPECTED_JOBS` بـ`needs` تطابقاً تامّاً.
  - وظيفةُ `validate` أُعيدَت تسميتُها «فحص الجودة — الحزمة والحواجز».
  - يحرسُ ذلك `tests/tooling/ci-gates.test.mjs` و`ops-1-adversarial.test.mjs`: وظيفةٌ واحدةٌ فقط تحملُ الاسم.
  - **الأثر:** عندما ترسبُ `tpm-sim` يرسبُ الفحصُ المطلوب، وهذا أقوى من السابق.
- خطوةُ محاكي TPM ورفعُ TAP **نُقِلَتا حرفيّاً** إلى وظيفةٍ متوازية `tpm-sim`، بلا `if:` على الوظيفة، والسكربتُ محميٌّ ببصمتِه.
- `continue-on-error`: **لا إضافة**. ظهورُه في `publish-skip-baseline.yml` و`measure-skip-baseline.yml` و`auto-measure-skip-baseline.yml` تعليقاتٌ تنفي استعمالَه، وهذه الملفّاتُ لم تتغيّر.
- `concurrency`: في `ci.yml` بقيَ `cancel-in-progress: true` كما في `main`، بلا تغيير. وسياساتُ `publish-` و`measure-` و`auto-measure-` و`delete-merged-branch` بلا تغيير.
- **التوسيعات:**
  - `push.branches: [main, wl-532-533-integration]`، أي اسمٌ صريحٌ لا نمط (WL-585). يمكنُ حذفُ فرعِ التكاملِ من القائمةِ بعدَ الترقية.
  - `timeout-minutes` من 45 إلى 60 لـ`validate`، مع تعليلٍ مقيس (WL-635). لم يُضعِفْ هذا فحصاً.
  - خدمةُ `postgres_legacy:15` لاختبارِ رفضِ الخادمِ القديم.
  - خطواتُ down/up للهجراتِ مع فحوصِ md5.
  - `PyNaCl` مطلوبة.
  - مقايسةُ `/tmp` صارت `scripts/ci-tmp-inventory.mjs` بلقطتَين: خروجٌ `1` و`2` عندَ البقاء، وبلا استثناءِ اسم.
- **الخلاصة:** لا إضعافَ للفحوصِ المطلوبة.

### 9 — ما سيحويه `main` بعدَ الترقية (من المستودعِ لا من اختراع)

- **سياجُ القاعدة (`src/fence/`، الهجرات `0024`–`0038`، `WL-532`…`WL-634`):**
  - أدوارٌ وامتيازاتٌ مسيَّجة.
  - حاصدُ إيجاراتٍ سياديّ (`scripts/fence-sovereign-reaper.mjs`).
  - كشفُ انجرافِ ACL والعضويّاتِ السياديّة.
  - RLS لكلِّ صفٍّ بلا تخطٍّ صامت.
  - حارسُ النهاية `xf_guard_end`.
  - مختبرٌ (`scripts/fence-lab.mjs`) ومُشرِفٌ `FenceSupervisor`.
- **عزلُ العمّال** (`WL-533`، ADR 0009): bootstrap قبلَ تحميلِ التطبيق، ومُطلِقٌ ببيئةِ سماح، وعزلٌ إلزاميٌّ يفشلُ مغلقاً، ووحدةُ systemd نقيّة.
- **جذرُ الثقة:** سلسلةُ الإيقافِ الملكيِّ (`halt-switch.mts`، LIVE-67/69/70)، وحاجزُ الالتزام، و`production-runtime`، وباب إنتاجيّ (`src/door`، LIVE-79)، وتحقّقُ Ed25519 الصارمُ بمرجعِ libsodium.
- **الخروجُ والاستدلال:** `src/egress` (كتابةٌ مسبقة، ونقلٌ مختوم R8، وإغلاقُ R5/R9، وتنقيحُ الرميِ المتزامنِ وغيرِ المتزامن LIVE-84/89، وحدودٌ خارجيّة LIVE-90)، ومحوّلاتُ الاستدلال عبرَ البوابة.
- **الإشعارات:** تركيبُ Telegram على البوابةِ والناقلِ والسجلّ (LIVE-81، عقودُ ربط).
- **الاستمرار:** نسخٌ واستعادةٌ ببصمةِ محتوى (LIVE-78)، ورفضُ خادمٍ أقدمَ من 16، وسجلُّ وكلاءَ دائم.
- **العمليّات:** تمرينُ حوادث (`scripts/incident-drill.mjs`)، وقالبُ systemd إنتاجيّ، وأدواتُ قياسِ الوصول.
- **CI:** وظيفةُ TPM متوازيةٌ وبوابةُ حكمٍ جامعة.
- **الحوكمةُ والتوثيق:** مصفوفةُ التنفيذ `docs/EXECUTION_MATRIX.md`، وقراراتُ المالك م1–م10، وأكثرُ من 300 وثيقةِ مراجعةٍ وأدلّة (`docs/external-review/` 254 و`docs/reviews/` 50+)، وسجلُّ ديونٍ موحَّد.

## الفرقُ `ee007e40..71cb8bc1` (الرأسُ النهائيّ)

```
git rev-list --count ee007e40..71cb8bc1 ⇒ 1 ; ee007e40 سلفٌ لـ71cb8bc1
71cb8bc1 WL-710: restore WL-529 'last verified' header lines in CURRENT_STATE (independent review ح-1), mark released IDs in the map, deposit WL-710 review
 docs/CURRENT_STATE.md                              |   6 +-
 docs/audit/work-log-id-map.md                      |   3 +
 docs/reviews/WL-710/independent-review-ee007e40.md | 109 +++++
 docs/roadmap/05-work-log.md                        |  11 ++-
 4 files changed, 121 insertions(+), 8 deletions(-)
```

- **المحتوى:**
  - `CURRENT_STATE.md` السطور 5–7: «آخرُ تحقُّقٍ» من `main@3b879274` (WL-508) صارَ `main@a5af34f5` (WL-529، CI `42739757658`). أُعيدَ سطرُ WL-529 الذي فُقِدَ في حلِّ التعارض، و`3b879274` أُضيفَ إلى اللقطاتِ التاريخيّة.
  - `work-log-id-map.md`: صفوفُ `WL-706` و`WL-707` و`WL-709` صارت «مُحرَّرة».
  - مُدخلةُ `WL-710`: بندٌ جديدٌ عن المراجعةِ المستقلّة، وإعادةُ ترقيم.
  - تقريرُ مراجعةٍ جديد.
- **لا شيفرةَ ولا اختبارَ ولا إعداد.**
- **الفحوصُ على `71cb8bc1`** (worktree `revmain2`): format:check و scan:secrets و guard:project-state و guard:doc-counts و guard:work-log-ids و guard:status-freshness و guard:progress و guard:readiness و check:registries و guard:skip-baseline و guard:filecount، **كلُّها rc=0**. و`gen-unified-register --check` = 0. وإعادةُ توليدِ READINESS و HANDOFF بلا فرق.
- يبقى §7 و§11 متقادمَين كما في البند 7.

## ملاحظات حاجبة

هذه شروطٌ مسبقةٌ للترقية، وليست عيوباً في المحتوى:

1. **CI على الرأسِ النهائيّ لم يكتمل.**
   - تشغيلةُ `#719` على `ee007e40` (`49228371595`، حدث pull_request) ما زالت `in_progress`: `tpm-sim` = success، و«فحص الجودة — الحزمة والحواجز» جارية، و`quality-gate` لم يصدرْ بعد.
   - تشغيلةُ push على التكامل `2e288c12` (`49225428938`) ما زالت `in_progress` بالحالةِ نفسِها.
   - **لا تشغيلةَ على `71cb8bc1` بعد** (`gh run list --commit 71cb8bc1` ⇒ `[]`).
   - لا ترقيةَ قبلَ «فحص الجودة الكامل» = success على رأسِ التكاملِ الذي سيُرقّى بعدَ دمجِ `#719`، فاختباراتُ PostgreSQL و swtpm و SoftHSM لم تُقَسْ محلّيّاً.
2. **`#719` غيرُ مدموج** (`state: OPEN`، `reviewDecision` فارغ). يجبُ دمجُه في التكاملِ أوّلاً، والتأكّدُ أنّ رأسَ التكاملِ يساوي `71cb8bc1` أو شجرتَه.
3. **قرارُ المالكِ الصريحُ بالترقية** مطلوبٌ بنصّ `docs/CURRENT_STATE.md` §11 («لا تُدمَجُ في `main` إلا بقرارِ المالك»). وطلبُ الترقيةِ إلى `main` يحتاجُ مراجعةً موافِقةً واحدةً بحكمِ الحماية.

## غير حاجبة

1. `docs/CURRENT_STATE.md` §7 (2026-11-10) و§11 (رأس `872c5426`، والهجرات حتى `0035`، و«G1 3220 ثابتٌ لا يُرفَع» المناقضُ لحدٍّ 100000): تُحدَّثُ وتُدمَجُ في دفعةِ الترقية، لأنّ §1–§10 تصفُ `main@a5af34f5`.
2. `push.branches` في `ci.yml` يحوي `wl-532-533-integration`، ويُنظَرُ في حذفِه بعدَ الترقية.
3. `version.json` و`package.json` بقيا `0.65.0` رغمَ 658 كوميتاً، ويستحقّانِ قراراً عندَ الترقية.
4. ثغرةٌ **منخفضة** في `minimatch` بلا إعذار. الحارسُ لا يرسبُ إلّا للحرجِ والعالي.
5. 25 ملفَّ اختبارٍ دُمِجَت حرفيّاً في ملفّاتٍ مجاورةٍ بسببِ سقفِ G1 القديم، وقد تحقّقتُ منها. السقفُ صارَ 100000، فلا داعيَ لاستمرارِ هذا النمط.
6. `fence:audit` و`verify:env` rc=2 بيئيّاً، وليسا من `validate`.
7. وصفُ الحسابِ المنفِّذِ `soaav-svg` في الوثائق ليس سرّاً، لكنّه هويّةُ حسابٍ في مستودعٍ عامّ. القرارُ للمالك.
8. `LIVE-68` ما زالَ مفتوحاً رغمَ إضافةِ اختبارٍ موجبٍ له (`WL-663/LIVE-68`). إغلاقُه بقرارِه وفي سجلِّه.

## المخاطر المتبقّية (كما في المستودع)

- **`RISK-0054 = NO-GO`:** `SUPPORTED_FRESHNESS_BACKENDS` فارغة (`scripts/production-entry.mjs:80`)، فالإقلاعُ الإنتاجيُّ يرفضُ مغلقاً. `R3-A-01`/`EXT-6` تنتظرُ مرساةَ TPM NV على عتادٍ وموافقاتِ ADR 0007.
- **HSM عتاديّ و Roughtime:** المقيسُ SoftHSM وعيّناتٌ فقط (§9 من `CURRENT_STATE`).
- **المراجعةُ المستقلّةُ `M11.04`–`M11.06`:** 49 صفّاً من صنف D في §8 تنتظرُ مجلساً، ونتائجُ §4.3 المفتوحةُ 19.
- **`LIVE-24`:** فصلُ مفتاحِ الأمرِ الملكيِّ عن مفتاحِ العُقدة، وهو قرارُ المالك.
- **`M0.06`:** تسجيلُه للمالك (`EXT-1`/`DOC-19`).
- **`M11.09` و`G11`:** قرارُ الإطلاقِ للمالكِ وحدَه. القرارُ الملكيّ فارغ (`signedBy: null`).
- **حدُّ السياج:** كشفٌ عندَ بوّابتَي الاستئنافِ والإكمالِ وحدَهما، ولا يمنعُ superuser من إنشاءِ عضويّةٍ مخالفة (§11).
- **`LIVE-39` و`LIVE-75` مفتوحان.** وفي `egress` و`inference` و`notifications` و`owner-identity`: **0 من 20** ملفّاً موصولٌ في مسارِ الإنتاج (`WL-701`).
- **الديونُ المفتوحةُ الإجماليّة:** 81 صفّاً في §8 (A 5 · B 9 · C 16 · D 49 · E 2).
- **حدودُ هذه المراجعة:** لم يُشغَّلْ `npm test` الكامل، ولا اختباراتُ PostgreSQL و swtpm و SoftHSM و pwsh محلّيّاً. والمراجِعُ من مزوِّدِ نموذجِ المنفِّذ، فلا يستوفي استقلالَ المادة 11.

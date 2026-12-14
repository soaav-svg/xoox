# مراجعةٌ مستقلّةٌ — `WL-711` على `baa751a1` (‏الأساس `ea291b36`)

- **المراجِع:** وكيلٌ مراجِعٌ مستقلٌّ عن المنفِّذ (‏Perplexity Computer، من مزوِّدِ نموذجِ المنفِّذِ نفسِه، فلا يستوفي استقلالَ المادة 11).
- **النطاق:** `git diff ea291b36 baa751a1` — 8 ملفّاتٍ وثائقيّة (‏+463/−28)، كوميتٌ واحد `baa751a1`. لا شفرةَ ولا هجرةَ ولا ملفَّ محميّ.
- **التاريخ:** 2026-12-14. شجرةُ عملٍ منفصلةٌ `/home/user/workspace/rev711` (‏أُزيلت بعدَ المراجعة)؛ الشجرةُ الرئيسةُ لم تُمسّ. لم يُشغَّلْ `npm test`.

## الحكم

**طلب تغييرات** — بحاجبٍ واحدٍ صغيرٍ في الصياغة (‏ح-1)، والباقي صحيحٌ مقيسٌ حيّاً. بعدَ تصحيحِ ح-1 تصيرُ «موافقة بملاحظات».

## ما تحقّقتُ منه (‏مطابق)

### 1 — وثيقةُ القرار `docs/decisions/WL-711-owner-promotion-decision.md`
- تقيّدُ قرارَ المالكِ بمقتطفاتٍ وتصرِّحُ «لا تتّخذُ قراراً نيابةً عنه»، ولا تُغلِقُ دَيناً.
- §4 يحجزُ للمالكِ صراحةً: `M0.06`، والأسرارَ الحقيقيّة (‏لا تُطلَبُ في GitHub ولا المحادثة)، و`RISK-0054` (‏يبقى `NO-GO`)، والبصماتِ المحميّةَ ومنها `src/policy/enforcement-point.mjs` (‏`#706`)، والنشرَ/الترحيلَ/البنيةَ الإنتاجيّة. ويكرّرُ §11 في `CURRENT_STATE` أنّ القرارَ لا يرفعُ هذه.
- §3 يُبقي شروطَ القرار (‏كوميتاتُ دمج، مراجعةٌ مستقلّةٌ للفرقِ كاملاً، CI أخضر، تحقّقٌ بعدَ الدمج، «الدمجُ ليس الاكتمال»).
- الإحالاتُ صحيحة: `WL-682` §3 (‏م9) و§4 (‏`M0.06`) و§5 موجودةٌ بعناوينِها في `docs/decisions/WL-682-owner-sovereign-directive.md`؛ ووصفُ `#545` يقولُ «لا يُدمَجُ إلا بقرارِ المالك»؛ وتعليقُ `WL-624` على `#545` في 2026-11-27T17:22:15Z موجود.

### 2 — §7 مقابلَ GitHub الحيّ
| الادّعاء | المقيس | الحكم |
| --- | --- | --- |
| عامّ · `delete_branch_on_merge: true` · `allow_auto_merge: false` · الطرقُ الثلاثُ مسموحة | `public`، `true`، `false`، merge/squash/rebase = `true` | مطابق |
| حمايةُ `main`: «فحص الجودة الكامل» `strict:false`، مراجعةٌ واحدة، `dismiss_stale_reviews:false`، `enforce_admins`، حلُّ المحادثات، لا قسريَّ ولا حذف، `required_linear_history:false` | كما هو حرفيّاً | مطابق |
| Rulesets صفر | `0` | مطابق |
| حمايةُ التكامل: الفحصُ نفسُه `strict:false`، صفرُ مراجعات، `enforce_admins`، لا قسريَّ ولا حذف | كما هو (‏و`required_conversation_resolution: false` غيرُ مذكور) | مطابق |
| البيئة `publish-skip-baseline` بـ`branch_policy` وحدَها | `branch_policy` وحدَها، `custom_branch_policies: true` | مطابق |
| 32 فرعاً بعيداً | `git ls-remote --heads origin` ⇒ 32 | مطابق |
| داخلَ التكامل (‏11 فرعاً) | `git rev-list --count ea291b36..<head>` = 0 لكلٍّ منها | مطابق |
| خارجَه (‏21 فرعاً بأسبابِها) | العددُ > 0 لكلٍّ؛ 9+2+6+4 = 21 | مطابق |
| الفروعُ المحذوفةُ آليّاً رؤوسُها `37dd4b58`/`6dc756b8`/`71cb8bc1` أسلافٌ للتكامل | `merge-base --is-ancestor` = نعم للثلاثة | مطابق |
| `#716`/`#717` مدموجان (‏`86c315d1`/`1c213e20`)، `#718` في `2e288c12`، `#719` ⇐ `ea291b36` | `gh pr view` ⇒ MERGED بهذه الكوميتات | مطابق |
| الطلباتُ المفتوحة: `#706`، `#628`، `#542`–`#546` | `gh pr list` ⇒ 7 طلباتٍ هي هذه | مطابق |
| «يعدُّها GitHub مدموجةً عندَ ترقيتِه» للمكدّس `#542`–`#546` | انظر ح-1 | **غيرُ دقيق** |

### 3 — §11
- `ea291b36` = دمجُ `#719`، أبواه `2e288c12` و`71cb8bc1`، 2026-12-14T11:00:54+03. `git diff 71cb8bc1 ea291b36` فارغ، والشجرتان `b27ab1d1…` متطابقتان، و`2e288c12` سلفٌ لـ`71cb8bc1`. **مطابق.**
- التشغيلة `49232346756`: `conclusion: success`، `headSha = 71cb8bc14efa…`، أربعُ وظائفَ كلُّها success. من السجلّ: `tests 4444` · `pass 4245` · `fail 0` · `cancelled 0` · `skipped 199`؛ ومحاكي TPM `393/391/0/2`؛ وG1 «عدد الملفات: 3692 · الحد المسموح: 100000». **مطابق.**
- `scripts/guard-filecount.mjs:52` ⇒ `const LIMIT = 100000;` بلا `process.env`؛ ومُدخلةُ `WL-620` (‏السطر 2088) «قرارُ المالك: G1 ‏100,000»؛ و`WL-617` (‏السطر 1599) سجّلَ التعارضَ 3220/100000. **مطابق.**
- `git rev-list --count origin/main..ea291b36` = 660، والعكسُ 0؛ و`origin/main` = `a5af34f5`؛ و`origin/wl-532-533-integration` = `ea291b36`. **مطابق.**

### 4 — الملفّاتُ المتأثرة
`git diff --name-only ea291b36 baa751a1` يعطي الثمانيةَ نفسَها الواردةَ في مُدخلةِ `WL-711` بلا زيادةٍ ولا نقص. **مطابق.**

### 5 — الديونُ والأسرار
- `docs/roadmap/06-debt-register.md` و`UNIFIED_DEBT_REGISTER` خارجَ الفرق؛ لا دَينَ فُتِحَ ولا أُغلِق. حذفُ «`LIVE-76` مُغلَق» من §11 لا يغيّرُ حالَه (‏مغلقٌ في السجلّ، السطر 312).
- لا سرَّ في الأسطرِ المضافة: الإصاباتُ الوحيدةُ لأنماطِ `AKIA`/`password` داخلَ تقريرِ مراجعةِ الترقيةِ نفسِه، وهي وصفٌ لأدواتِ اختبار (‏مثالُ مفتاحِ AWS التوثيقيُّ المنشور، `AKIA…EXAMPLE` — حُجِبَ نصُّه الحرفيُّ عندَ الإيداعِ لأنّ حاجزَ `scan:secrets` في خطّافِ الدفعِ يرفضُه، وهو تعديلُ المنفِّذِ الوحيدُ في هذا التقرير) لا قيم.
- `HANDOFF.md` مولَّد: `guard:project-state` ⇒ 0؛ و`guard:status-freshness` ⇒ 0؛ و`guard:doc-counts` ⇒ 0. حذفُ صفِّ `WL-701` من الجدولِ نافذةٌ متدحرجةٌ (‏8 صفوفٍ قبلُ وبعد)، لا فقد.

## ملاحظات حاجبة

**ح-1 — §7 «طلباتُ الدمجِ المفتوحة»: ادّعاءُ أنَّ GitHub سيعدُّ المكدّسَ `#542`–`#546` مدموجاً عندَ الترقيةِ غيرُ صحيحٍ لثلاثةٍ منها.**
GitHub يعلّمُ الطلبَ مدموجاً حينَ يصيرُ رأسُه في **فرعِ قاعدتِه**. المقيس:

| الطلب | القاعدة | الرأسُ في التكامل | يُعلَّمُ بترقيةِ `main`؟ |
| --- | --- | --- | --- |
| `#542` | `main` | نعم | نعم |
| `#545` | `main` | نعم | نعم |
| `#543` | `wl-529-current-state-refresh` | نعم | **لا** (‏قاعدتُه لا تتغيّر) |
| `#544` | `wl-530-live-72-verify-corrupt-line` | نعم | **لا** |
| `#546` | `wl-532-database-fence-implementation` | نعم | **لا** |

والجملةُ في جدولٍ عنوانُه «المقيس»، وهي تنبّؤٌ لا قياس، وتؤثّرُ في خطّةِ إغلاقِ المكدّسِ في المرحلة C. **التصحيح:** «`#542`/`#545` (‏قاعدتُهما `main`) يعلّمُهما GitHub مدموجَين عندَ الترقية؛ و`#543`/`#544`/`#546` قواعدُها فروعُ المكدّس فيلزمُ إغلاقُها يدويّاً بتعليقٍ يسمّي كوميتَ الترقية (‏أو إعادةُ استهدافِها) — رؤوسُها كلُّها داخلَ التكامل». ويُصحَّحُ وصفُ المُدخلةِ إن تبنّى الصياغةَ نفسَها.

## ملاحظات غير حاجبة

1. **وصفُ مراجعةِ `WL-710` الثانية:** المُدخلةُ تقولُ «موافقة»، والتقريرُ `docs/reviews/WL-710/re-review-71cb8bc1.md:19` يقولُ «**موافقة بملاحظات** (‏الملاحظةُ الوحيدةُ غيرُ حاجبة)». يُستحسَنُ مطابقتُه.
2. **وصفُ مراجعةِ الترقية:** «بلا حاجبٍ في الشفرة» صحيح، لكنَّ التقريرَ يسمّي ثلاثةَ «شروطٍ مسبقةٍ حاجبة» (‏CI على الرأسِ النهائيّ، دمجُ `#719`، قرارُ المالك). اثنانِ مستوفيانِ الآن (‏`#719` مدموج، والقرارُ مقيَّد)، والأوّلُ مستوفًى لـ`71cb8bc1`/`ea291b36` لكنّه يتكرّرُ على الرأسِ الذي سيُرقّى فعلاً بعدَ `WL-711`. يُستحسَنُ ذكرُ ذلك صراحةً في §11 أو المُدخلة. وقائمةُ «غيرِ الحاجبةِ المؤجَّلة» في المُدخلةِ تُسقِطُ البنودَ 5–7 من التقرير (‏25 ملفَّ اختبارٍ مدموجةٍ بسببِ السقفِ القديم، و`fence:audit`/`verify:env` rc=2 بيئيّاً، وظهورُ هويّةِ `soaav-svg` في مستودعٍ عامٍّ — قرارُها للمالك)؛ يُستحسَنُ «انظر التقرير» بدلَ قائمةٍ جزئيّة.
3. **حرفيّةُ المقتطفات غيرُ قابلةٍ للتحقّقِ من المستودع:** «النصُّ الكاملُ عندَ المالك». سابقةُ `WL-682` أودعت ملحقَ مقتطفات (‏`WL-682-annex-owner-text-excerpts.md`). لا خللَ ظاهر، لكنَّ مراجعاً لاحقاً لا يستطيعُ مطابقةَ النصّ.
4. **§2 «ما يرفعُه القرار» وتعليقُ `WL-624`:** تعليقُ `WL-624` على `#545` («لا يُدمَجُ في `main`») جاءَ في سياقِ تقييمِ `RISK-0054` (‏ق1–ق5)، لا تكراراً لقيدِ «إلا بقرارِ المالك» وحدَه. وقولُ المالكِ «لا تستخدم القيود السابقة المتعلقة بعدم ترقية main» يغطّيه، و§4 يُبقي `RISK-0054 = NO-GO`؛ لكن يُستحسَنُ سطرٌ يقولُ إنَّ الترقيةَ لا تمسُّ ق1–ق5 ولا `SUPPORTED_FRESHNESS_BACKENDS`، وإنَّ جملةَ `RISK-0054-freshness-source-decision.md:127` («`#545` نحوَ `main` لا يُدمَج») تُقرأُ ملاحظةً مؤرَّخة.
5. **أصلُ الضوابطِ في §7:** حُذِفَ «نُفِّذَ في `WL-302` بأمرِ المالكِ الصريح (‏`EXT-1`)» لحمايةِ `main`، و«أُزيلَت `required_reviewers` في `WL-526` بتفويضِ المالك» للبيئة، وصارا «بلا تغيّرٍ عن `WL-529`». التاريخُ محفوظٌ في السجلّ (‏`WL-526` السطر 3761) وفي Git، فلا فقد، لكنَّ إبقاءَ الإحالتَين بكلمتَين أنفعُ للقارئ. وكذلك سقطَ `require_code_owner_reviews: false` (‏ما زالَ `false` حيّاً).
6. **ما سقطَ من §11 القديم** (‏الرأسُ `872c5426` وCI `44422740762`، وتفاصيلُ 0035 وخيارات ADMIN/INHERIT/SET، و`#588`/`#589`، وإغلاقُ `LIVE-76`): كلُّه في مُدخلاتِ `WL-570`/`571`/`572`/`573` وفي سجلِّ الديون؛ لا فقدَ تاريخيّ. اقتراحٌ اختياريّ: سطرٌ «اللقطةُ السابقة: `872c5426` (‏`WL-573`)» للتتبّع.
7. **حمايةُ التكامل:** يُستحسَنُ ذكرُ `required_conversation_resolution: false` (‏فرقٌ عن `main`).
8. **تنسيق:** لا سطرَ فارغاً بينَ نهايةِ مُدخلةِ `WL-711` وعنوانِ `WL-710` (‏السطر 15→16) — متّسقٌ مع المُدخلاتِ السابقة (‏709/707)، فلا يلزم.

## الأوامرُ المنفَّذة

```bash
git -C /home/user/workspace/xuux worktree add /home/user/workspace/rev711 baa751a1
cd /home/user/workspace/rev711
git diff --stat ea291b36 baa751a1; git log --oneline ea291b36..baa751a1
git diff ea291b36 baa751a1 -- docs/decisions docs/CURRENT_STATE.md docs/roadmap/05-work-log.md PROJECT_STATUS.md docs/HANDOFF.md docs/READINESS_REPORT.md
git diff --name-only ea291b36 baa751a1 | sort
gh api repos/ovvvog/xuux --jq '{visibility,delete_branch_on_merge,allow_auto_merge,allow_merge_commit,allow_squash_merge,allow_rebase_merge}'
gh api repos/ovvvog/xuux/branches/main/protection
gh api repos/ovvvog/xuux/branches/wl-532-533-integration/protection
gh api repos/ovvvog/xuux/rulesets --jq length
gh api repos/ovvvog/xuux/environments
git ls-remote --heads origin
gh pr list -R ovvvog/xuux --state open --json number,headRefName,baseRefName
git fetch -q origin
# لكلِّ فرعٍ بعيد: git rev-list --count ea291b36..<sha>
git log -1 --format='%H %P %s %cI' ea291b36
git diff --quiet 71cb8bc1 ea291b36; git rev-parse ea291b36^{tree} 71cb8bc1^{tree}
git merge-base --is-ancestor 2e288c12 71cb8bc1
for c in 37dd4b58 6dc756b8 71cb8bc1 86c315d1 1c213e20 2e288c12; do git merge-base --is-ancestor $c ea291b36; done
git rev-list --count origin/main..ea291b36; git rev-list --count ea291b36..origin/main
for p in 716 717 718 719 524; do gh pr view $p -R ovvvog/xuux --json number,state,mergeCommit,headRefName; done
gh run view 49232346756 -R ovvvog/xuux --json headSha,conclusion,status,jobs
gh run view -R ovvvog/xuux --job <id> --log   # وظيفتا «الحزمة والحواجز» و«محاكي TPM»؛ grep '# tests|pass|fail|cancelled|skipped' و«عدد الملفات/الحد المسموح»
grep -n 'LIMIT\|process.env' scripts/guard-filecount.mjs
gh api repos/ovvvog/xuux/issues/545/comments; gh pr view 545 -R ovvvog/xuux --json body
for p in 542 543 544 545 546; do gh pr view $p -R ovvvog/xuux --json number,baseRefName,headRefOid; done
# + git merge-base --is-ancestor <head> origin/<base> و <head> ea291b36
git diff ea291b36 baa751a1 | grep '^+' | grep -iE 'ghp_|github_pat_|sk-|AKIA|BEGIN .*PRIVATE|password|token|secret'
npm run -s guard:project-state; npm run -s guard:status-freshness; npm run -s guard:doc-counts   # كلُّها rc=0
git -C /home/user/workspace/xuux worktree remove --force /home/user/workspace/rev711
```

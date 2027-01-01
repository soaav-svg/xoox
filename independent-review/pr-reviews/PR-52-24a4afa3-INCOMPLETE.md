## مراجعة مستقلة — xuuux-voox · الحكم: INCOMPLETE (طلب مكدَّس على #51)

**الرأس المُراجَع:** `24a4afa3` · **القاعدة:** `wl-786-xir-scanner-fixes` (رأس #51 `b46db777`)، لا `main`.

### ما تحقّقتُ منه (VERIFIED)
- **XIR-002:** صارت `gen:sbom` و`audit:check` و`guard:supply-chain` تعمل بشرط `if: ${{ !cancelled() }}`. ويبقى فشل الخطوات السابقة يُفشل الوظيفة، فلا يُخفى أي فشل.
- **الاختبار:** `tests/tooling/ci-gates.test.mjs` نجح 22/22. جرّبتُ أربع طفرات: حذف كل شرط من الشروط الثلاثة منفرداً، واستبدال `success()` بالشروط كلها. **4/4 KILLED**.
- **XIR-010:** تصحيح مؤرَّخ في `docs/CURRENT_STATE.md` (§9.4). يذكر أن القياس القديم كان على `ovvvog/xuux`، وأن `soaav-svg/xoox` لا يُلزم أي فحص CI. العبارة دقيقة.
- **نسخ `audit/`:** `FORENSIC-REVIEW.md` و`EXECUTOR-DIRECTIVE.md` مطابقتان حرفياً لنسختي. وفي `DEFECT-REGISTER.md` فرق سطر واحد: علامة `secret-scan:allow private-key-scan:allow` في نهاية سطر رأس PGP التوثيقي. الفرق مقبول ومبرَّر، لكن لتكن النسخة موسومة صراحةً بأنها «نسخة بتعليم ماسح». لا أسرار حرفية فيها.
- **CI:** ادعاء «بلا CI» لم يعد صحيحاً. التشغيلة [53080412973](https://github.com/soaav-svg/xoox/actions/runs/53080412973) فيها `swtpm` **success**، و«فحص الجودة» قيد التشغيل وقت النشر. ويُتوقَّع فشله، لأن هذا الطلب يعدّل `06-debt-register.md` ويرث من #51 السجل الموحّد غير المُعاد توليده (XIR-014، [التفاصيل](https://github.com/soaav-svg/xoox/pull/51#issuecomment-8272154626)). ولا يعتمد هذا الحكم على نتيجته.

### لماذا ليس APPROVED
1. القاعدة ليست `main`. فـ#51 عليه CHANGES_REQUESTED ([المراجعة](https://github.com/soaav-svg/xoox/pull/51#pullrequestreview-6580838680))، وأي تعديل فيه سيغيّر قاعدة هذا الطلب ورأسه. **المطلوب:** بعد دمج #51 أو إصلاحه، أعد استهداف هذا الطلب إلى `main` (rebase). ثم يُراجَع الرأس الجديد بفرقه مقابل `main`، مع CI أخضر على الرأس نفسه، بعد إعادة توليد `UNIFIED_DEBT_REGISTER.md`.
2. **ملاحظة غير مانعة، لا تُحتسب عيباً (احتمال لا إثبات):** الخطوتان `scan:secrets` (السطر ~243) و`scan:keys --production` (~246) تأتيان بعد `guard:project-state` (~222) بلا شرط. فإن احمرّ حاجز الذاكرة، تخطّى CI فحص الأسرار، وهذه الفئة نفسها في XIR-002. **التوصية:** الشرط نفسه عليهما، أو نقل الحراس الأمنية إلى وظيفة مستقلة.

<sub>Created with Perplexity</sub>

### إضافة إلى مراجعة CHANGES_REQUESTED على `b46db777` — فشل CI على الرأس نفسه (XIR-014)

- **التشغيلة:** [53078296677](https://github.com/soaav-svg/xoox/actions/runs/53078296677). «فحص الجودة» انتهى بـ **failure**: 4753 اختباراً، 4553 ناجحاً، **1 فاشل**، 199 متخطّى.
- **الفاشل:** `not ok 3234 - WL-673: الوثيقةُ المولَّدةُ الملتزَمةُ تطابقُ مصدرَها بايتاً ببايت`، في `tests/tooling/gen-unified-register.test.mjs:84`. نص الخطأ: «`docs/roadmap/UNIFIED_DEBT_REGISTER.md` منزاحٌ عن `docs/roadmap/06-debt-register.md`».
- **إعادة الإنتاج محلياً:** على الرأس، `node --test tests/tooling/gen-unified-register.test.mjs` ينتهي بـ 3 ناجحة و1 فاشل. ثم `node scripts/gen-unified-register.mjs --write` يغيّر 132 سطراً (+66/−66).
- **السبب:** الطلب عدّل `06-debt-register.md` ولم يُعِد توليد السجل الموحّد. وتقرير المنفّذ أعلن أن الحزمة الكاملة لم تكتمل محلياً (مهلة)، فلم يُكتشف هذا الفشل قبل الدفع.
- **المطلوب:** إعادة التوليد والتزام الناتج، وتشغيل الملفات المتأثرة على الأقل (`tests/tooling/*`). ولا يُطلب إعادة المراجعة قبل أن يصير CI أخضر على الرأس الجديد.
- **تنبيه:** #52 يعدّل `06-debt-register.md` أيضاً، فالغالب أن يفشل بالسبب نفسه.

<sub>Created with Perplexity</sub>

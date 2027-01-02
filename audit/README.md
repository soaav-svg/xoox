# `audit/` — لقطةٌ مؤرَّخةٌ، لا مصدرٌ موازٍ

> **[‏`WL-790`، 2027-01-01، بطلبِ المراجعِ في XIR-3:]** **مصدرُ الحقيقةِ لتقاريرِ المراجعِ المستقلِّ** (‏xuuux-voox) هو فرعُ
> [`independent-review`](https://github.com/soaav-svg/xoox/tree/independent-review/independent-review) في هذا المستودع،
> بقرارِ المالك. ما في `audit/` **لقطةٌ** لا تُحدَّثُ مع الدورات، وتُقرَأُ بتاريخِها.

| الملفّ هنا | أصلُه | حالةُ اللقطة |
|---|---|---|
| `EXECUTOR-DIRECTIVE.md` | توجيهُ المالك (‏مرفقُ 2027-01-01) | مطابقٌ لـ`independent-review@7279bb78` ولرأسِه `f8169e1b` |
| `FORENSIC-REVIEW.md` | المراجعةُ الجنائيّة | مطابقٌ لـ`7279bb78` و`f8169e1b` |
| `DEFECT-REGISTER.md` | سجلُّ العيوب، الدورة XIR-2 (‏مرفقُ المالك) | يطابقُ `7279bb78` إلا السطرَ 114 (‏أضافَ المراجعُ علامةَ allow بعدَ النسخ)؛ وتغيّرَ في الفرعِ بعدَها |
| `INDEPENDENT-REVIEW-TO-EXECUTOR.md` | تقريرُ المراجعِ إلى المنفِّذ، XIR-2 | مطابقٌ لـ`7279bb78`؛ وفي `f8169e1b` نسخةُ XIR-3 |
| `INDEPENDENT-REVIEW-TO-OWNER.md` | تقريرُ المراجعِ إلى المالك، XIR-2 | مطابقٌ لـ`7279bb78`؛ وفي `f8169e1b` نسخةٌ أحدث |
| `EXECUTOR-STATE.md` · `EXECUTOR-REPORT-TO-OWNER.md` | المنفِّذ | يُحدَّثانِ كلَّ دورة (‏هما مصدرُهما) |

- البصماتُ مثبَّتةٌ في `config/pinned-evidence.json`؛ فاللقطةُ لا تُعدَّلُ لترضيَ ماسحاً، ولا تُحدَّثُ بصمتُها إلا بمُدخلةِ
  `WL` تقولُ لماذا.
- لقراءةِ أحدثِ حكمٍ: `git show origin/independent-review:independent-review/<الملف>`.

# طفرات WL-791 — متابعةُ XIR-012 بعدَ مراجعةِ XIR-3

التشغيل: `bash docs/reviews/WL-791/mutate.sh` (‏نسخةٌ مؤقّتةٌ معزولة؛ لا تمسُّ الشجرة).
الاختبارات: `scan-xir-regressions` و`pinned-evidence` و`scan-secrets` و`scan-private-keys`.

| الطفرة | الملف | ما تفعله | النتيجة |
|---|---|---|---|
| M30-structural-pem-only | `scripts/scan-secrets.mjs` | تعيدُ الكواشفَ البنيويّةَ إلى رأسِ المفتاحِ وحدَه | مقتولة (10 راسبة) |
| M31-MB-short-is-genuine | `scripts/lib/scan-evidence.mjs` | الملفُّ الأقصرُ من موضعِ التوقيعِ «حقيقيّ» (‏MB عندَ المراجع) | مقتولة (3) |
| M32-MC-pin-by-basename | `scripts/lib/scan-evidence.mjs` | الاستثناءُ المثبَّتُ يطابقُ الاسمَ الأخيرَ لا المسار (‏MC) | مقتولة (2) |
| M33-drop-aws-key-id | `scripts/scan-secrets.mjs` | إسقاطُ `AWS_ACCESS_KEY_ID` من البنيويّة | مقتولة (2) |
| M34-drop-jwt | `scripts/scan-secrets.mjs` | إسقاطُ `JWT` من البنيويّة | مقتولة (2) |
| M28b-structural-none | `scripts/scan-secrets.mjs` | لا كاشفَ بنيويّ (‏بديلُ `M28` من `WL-789`) | مقتولة (11) |

المجموع 6/6. و`M28` من `docs/reviews/WL-789/mutate.sh` لا تنطبقُ نصّاً بعدَ تغيُّرِ سطرِ المجموعة فاستُبدلت بـ`M28b`، وطفراتُه التسعُ الأخرى مقتولةٌ على هذه الشجرة. و`M31`/`M32` عدُّ الراسبِ يشملُ اختباراتٍ قائمةً من `WL-789`.

# طفرات WL-789 — XIR-011 وXIR-012

التشغيل: `bash docs/reviews/WL-789/mutate.sh` (نسخةٌ مؤقّتةٌ معزولة؛ لا تمسُّ الشجرة).
الاختبارات: `scan-xir-regressions` و`pinned-evidence` و`scan-secrets` و`scan-private-keys`.

| الطفرة | الملف | ما تفعله | النتيجة |
|---|---|---|---|
| M21-secrets-trust-ext | `scripts/scan-secrets.mjs` | تعيد تخطّي الوسائط بالامتداد | مقتولة (5 راسبة) |
| M22-keys-trust-ext | `scripts/scan-private-keys.mjs` | تعيد تخطّي الفحص النصّي بالامتداد | مقتولة (4) |
| M23-magic-always-true | `scripts/lib/scan-evidence.mjs` | كلُّ امتدادٍ معروفٍ «حقيقيّ» بلا فحص توقيع | مقتولة (2) |
| M24-pin-no-sha-check | `scripts/lib/scan-evidence.mjs` | الاستثناء يسري بلا مطابقة البصمة | مقتولة (2) |
| M25-pin-allow-whole-file | `scripts/lib/scan-evidence.mjs` | الاستثناء يُسقط كلَّ مخالفات الملف | مقتولة (2) |
| M26-pinned-report-1-byte | التقرير المثبَّت | تعديل حرفٍ واحد | مقتولة (2) |
| M27-secrets-no-pinned | `scripts/scan-secrets.mjs` | إسقاط تطبيق الاستثناء المثبَّت | مقتولة (2) |
| M28-secrets-structural-none | `scripts/scan-secrets.mjs` | لا كاشف بنيويّ على الوسائط الحقيقيّة | مقتولة (2) |
| M29-keys-structural-none | `scripts/scan-private-keys.mjs` | مثلها في ماسح المفاتيح | مقتولة (2) |
| M16b-nul-skip-secrets | `scripts/scan-secrets.mjs` | تخطّي ما فيه NUL (بديل M16 من WL-786) | مقتولة (2) |

المجموع 10/10. و`docs/reviews/WL-786/mutate.sh` على الشجرة الجديدة: 19 مقتولة، و`M16` لا تنطبق نصّاً بعد تغيّر السطر فاستُبدلت بـ`M16b`.

# WL-786 — طفرات إصلاح الماسحين (XIR-003..008)

- الرأس الأساس: `main@d9cd840b`. كل طفرة تُطبَّق على **نسخة مؤقتة** في `/tmp/xir-mut-*` لا على الشجرة (سابقة `TEST-INPLACE-MUTATION`).
- المشغِّل: `bash docs/reviews/WL-786/mutate.sh` (الطفرة M13 طُبّقت بمحرّر Python لتعذّر التعبير في perl، بالمنهج نفسه).
- الاختبارات المشغَّلة على كل طفرة: `scan-xir-regressions` و`scan-secrets` و`scan-private-keys`.

| الطفرة | النتيجة |
| --- | --- |
| `M01-skip-by-name` | KILLED (# fail 3) |
| `M02-secrets-skipfile-basename` | KILLED (# fail 2) |
| `M03-keys-skipfile-basename` | KILLED (# fail 2) |
| `M04-size-2MiB` | KILLED (# fail 3) |
| `M05-drop-unscanned-secrets` | KILLED (# fail 2) |
| `M06-drop-unscanned-keys` | KILLED (# fail 3) |
| `M07-readdir-silent` | KILLED (# fail 2) |
| `M08-root-file-empty` | KILLED (# fail 2) |
| `M09-der-null` | KILLED (# fail 3) |
| `M10-no-der-ext` | KILLED (# fail 2) |
| `M11-secrets-wordb` | KILLED (# fail 3) |
| `M12-keys-wordb` | KILLED (# fail 4) |
| `M14-pgp-secrets` | KILLED (# fail 2) |
| `M15-pgp-keys` | KILLED (# fail 2) |
| `M16-nul-skip-secrets` | KILLED (# fail 2) |
| `M17-nul-skip-keys` | KILLED (# fail 4) |
| `M18-symlink-ignored` | KILLED (# fail 2) |
| `M19-runtime-skip` | KILLED (# fail 2) |
| `M20-lookahead-drop` | KILLED (# fail 1) |
| `M13-keys-case` | KILLED (# fail 4) |

**الحصيلة: 20/20 مقتولة، ولا ناجية.**

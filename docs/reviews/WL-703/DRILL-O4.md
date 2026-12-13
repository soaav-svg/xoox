# مراجعةُ إغلاقٍ مستقلّة — `DRILL-O4` (‏PR #708 المدموج)

- **المراجِع:** وكيلٌ مستقلٌّ (‏Perplexity Computer) بدورِ مراجعٍ تقنيٍّ لا منفِّذ. مراجعةٌ آليّة، لا موافقةٌ بشريّة.
- **الشجرةُ المراجَعة:** `origin/wl-532-533-integration` على `eff6b8b17d48648904d80b0660e6a59f7dac5e30` (‏دمجُ #708).
- **البيئة:** `/home/user/workspace/review`، ‏Node `v20.20.2`، `npm ci` ثمّ `npm run build` (‏خروج 0). الطفرةُ والمسبارُ على نسخةٍ مؤقّتة `/tmp/rvo4` (‏`git archive HEAD`).
- **المعيارُ (‏صفُّ `DRILL-O4`):** «`O4-1`…`O4-5` في `tests/incident-response/incident-drill-log-close.test.mjs` (‏لا قفلَ بعدَ 0 و78 و79 وبعدَ رميٍ يفلت) تنجح، وطفرتانِ (‏`incident-drill-log-close-mutations.test.mjs`) يرسبُ على كلٍّ منهما اختبارُها المسمّى؛ ويُعلَّمُ مُغلَقاً بعدَ الدمجِ وCI على الشجرةِ المدموجةِ ومراجعةٍ مستقلّة».

## الأوامرُ والنتائج

| # | الأمر | النتيجة |
| --- | --- | --- |
| 1 | `npm run build && node --test --test-concurrency=1 tests/incident-response/incident-drill-log-close.test.mjs tests/incident-response/incident-drill-log-close-mutations.test.mjs` | **9/9** ناجحة، 0 تخطٍّ: `O4-1`…`O4-6` (‏6؛ `O4-6` زائدٌ على المعيار: العقدُ لا يُضعَف) + `O4-MM0` وطفرتان (‏3) |
| 2 | طفرتي المستقلّة: `sed -i 's/^    log\.close();$/    \/\/ mutated: log.close();/' scripts/lib/incident-drill-facts.mjs` (‏سطر 432، تطابقٌ واحد) ثمّ `node --test --test-concurrency=1 tests/incident-response/incident-drill-log-close.test.mjs` | خروج 1: **4 راسبة** (‏`O4-1`، `O4-2`، `O4-3`، `O4-4`) و2 ناجحتان (‏`O4-6` و`O4-5` الحدّ) — يطابقُ «4 اختباراتٍ حمراءُ قبلَ الإصلاح» في الصفّ |
| 3 | CI | `push` على `eff6b8b1`: run `49040783246` **success** (‏`gh run view 49040783246 -R ovvvog/xuux --json status,conclusion`) |

## تقييمُ `PersistentEventLog.close()` (‏`src/root-of-trust/persistent-log.mts` سطر 980)

```ts
close(): void {
  if (this.#fd !== null) { closeSync(this.#fd); this.#fd = null; }
  this.#releaseLock();
  this.#closed = true;
}
```

قستُه بمسبار (‏`docs/reviews/WL-703/closeprobe.mjs.txt`: يستبدلُ `fs.closeSync` برميةِ `EIO` مرّةً واحدةً عبرَ `syncBuiltinESMExports`، على الأثرِ المبنيّ):

```
close() threw: EIO
lock exists after failed close: true
append after failed close: accepted
second writer same process: refused LOG_ALREADY_LOCKED
second close(): ok lock exists: false
drill-shape propagated: EIO            ← خطأُ الجسمِ الأصليُّ INCIDENT_DRILL_X ضاع
success verdict replaced by: EIO       ← حكمٌ ناجحٌ استُبدِلَ برمية
```

الأمر: `cd /tmp/rvo4 && node closeprobe.mjs "$(realpath src/root-of-trust/persistent-log.mjs)"`.

- **(أ) القفلُ لا يُحرَّر** إن رمى `closeSync`، ولا يُعلَّمُ الكائنُ مغلقاً — فيقبلُ `append` بعدَ «إغلاقٍ» فاشل، خلافَ تعليقِ الدالّة («بعده لا إلحاق»). ويبقى `events.log.lock` يتيماً في مجلَّدِ التشغيل.
- **(ب) حجبُ الخطأ الأصليّ:** `finally { log.close(); }` في `runIncidentDrill` يجعلُ رميةَ `close` تحلُّ محلَّ خطأِ الجسمِ (‏رمزٍ مسمّى ⇒ `INCIDENT_DRILL_INTERNAL`) أو محلَّ حكمٍ ناجح.
- **الخطورة: منخفضة / NON-BLOCKING لإغلاقِ `DRILL-O4`.** (١) `closeSync` على واصفٍ يملكُه الكائنُ لا يرمي عملياً إلا بـ`EIO`/`EBADF` (‏عطلُ قرصٍ أو عبثٌ بالواصف)؛ (٢) الاتّجاهُ **مُغلَقٌ آمناً**: رميةٌ غيرُ مسمّاةٍ تصيرُ `INCIDENT_DRILL_INTERNAL` و`incident:failed` (‏`scripts/incident-drill.mjs` ‏`refusalFor`)، فلا حكمَ نجاحٍ كاذب؛ (٣) كلُّ تشغيلٍ في مجلَّدٍ جديد، والقفلُ اليتيمُ يُنتزَعُ بعدَ موتِ العمليّة. الكلفةُ تشخيصيّة: يضيعُ الرمزُ الأصليُّ ويتحوّلُ رفضُ «شرطٍ ناقص» إلى «فشل».
- **قيدُ الإصلاح:** `src/root-of-trust/persistent-log.mts` ملفٌّ محميٌّ في `tests/sim/tpm-ceremony-guard.test.mjs` (‏استثناءُ `WL-488` مربوطٌ ببصمةٍ معتمدة) — فإصلاحُ (أ) يحتاجُ قرارَ مالكٍ مسمّى. أمّا (ب) فيُصلَحُ في `scripts/lib/incident-drill-facts.mjs` بلا مساسٍ بمحميّ: `try { log.close() } catch (closeError) { if (!bodyFailed) throw closeError; /* أبقِ الأصليَّ، وأرفقْ closeError سبباً */ }`.
- **التوصية:** تسجيلُ دَينٍ جديدٍ منخفضٍ (‏مثلاً `DRILL-O4/CLOSE-THROW`) بشطرَين: (ب) مفوَّضٌ للمنفِّذ، و(أ) `close()` بـ`try/finally` (‏`#closed = true` أوّلاً ثمّ تحريرُ القفلِ في `finally`) بقرارِ المالك. لا يحجبُ إغلاقَ `DRILL-O4` لأنَّ معيارَه (‏لا قفلَ بعدَ 0/78/79/رمي) عن المسارِ الطبيعيِّ وهو مقيس.

## الحكم

**مستوفى** — معيارُ صفِّ `DRILL-O4` مستوفى على `eff6b8b1`: `O4-1`…`O4-5` تنجح، والطفرتانِ تُسقِطانِ اختبارَيهما، وطفرتي المستقلّةُ (‏حذفُ `log.close()`) تُسقِطُ الأربعةَ المتوقَّعة. وCI على `eff6b8b1` أخضر (‏`49040783246`)؛ والإغلاقُ خطوةٌ مسجَّلةٌ منفصلة. ملاحظةُ `close()` (‏منخفضة، مُغلَقةٌ آمناً) تُسجَّلُ دَيناً جديداً ولا تشرطُ الإغلاق.

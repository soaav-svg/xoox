# تقرير التأسيس — الدورة XIR-1 (2027-01-01)

بدأتُ من الصفر، ولم أعتمد أحكام المنفّذ ولا مراجعات الحساب السابقة إلا بعد تحقق مستقل.

## 1. الأساس

- `soaav-svg/xoox` عام، وهو نسخة عمل من `ovvvog/xuux`. الحزمة `digital-state-root-of-trust` v0.65.0 على Node 20.
- رأس `main` المفحوص: `d9cd840b7d493372b76227da19ef2a85dec9b4f8` (دمج #49).
- حجم الكود: نحو 85 ألف سطر في `src` موزعة على 48 مجلداً تقريباً، و364 ملف اختبار.
- البناء: `npm ci --ignore-scripts && npm run build` نجح (exit 0).
- الحماية: مجموعة القواعد 30242509 تفرض اعتماداً واحداً، وإسقاط الاعتماد القديم عند الدفع، واعتماد آخر دفعة. `required_status_checks` **فارغة**، أي أن CI لا يمنع الدمج. ولا حماية فرع كلاسيكية.
- RISK-0054 = NO-GO (ثابت، لم ألمسه).

## 2. خريطة المكونات وحدود الثقة

```
[عميل HTTP] ──TLS──▶ transport/server (router, static, rate-limiter)
                          │  حدّ ثقة 1: مدخلات غير موثوقة
                          ▼
                    api/ (جلسات، PoP، تفويض)
                          │  حدّ ثقة 2: هوية الفاعل
                          ▼
              root-of-trust/crown.mts  ◀── مفتاح الملك (KeyProvider، KING_KEY_DIR)
               (بوابة التاج: أوامر، شهادات، إيقاف، مراسٍ)   حدّ ثقة 3: السيادة
                          │
          ┌───────────────┼────────────────┐
     policy/fence     execution/inference   persistence/data (سجل، ledger)
                                              حدّ ثقة 4: القرص
[CI: ci.yml validate] ── scan:secrets / scan:keys / audit:check / supply-chain
     حدّ ثقة 5: ما يدخل main
```

## 3. جرد الادعاءات (عيّنة هذه الدورة)

| الادعاء | المصدر | الحكم |
|---|---|---|
| scan-secrets «يمنع دفع أي مفتاح أو توكن أو كلمة سر» | رأس الملف | **REFUTED** (XIR-003/004/005/007/008) |
| scan-private-keys «يفشل عند مادة مفتاح خاص في أي مسار، ومنه قرص الخدمة» (M2.03) | رأس الملف | **REFUTED** (XIR-003/005/006/007) |
| OPS-1: احمرار `main` «نافذة زمن لا ثقب حكم» | سجل الدين، الصف 417 | **PARTIALLY VERIFIED**: النافذة حقيقية، لكنها تُسقط حراساً أمنية (XIR-002) |
| static.mjs يمنع الخروج من الجذر ويمنع TOCTOU | رأس الملف | VERIFIED بالقراءة، ولم تُبنَ بيئة هجوم سباق فعلية |
| PR #46 «يحرس حدود المحدِّد بطفرات» | وصف الطلب | **PARTIALLY VERIFIED**: 8 طفرات قُتلت، وM10 ناجية |
| PR #46 «الحاجز يبقى أحمر» | وصف الطلب | PARTIALLY VERIFIED: أحمر على main، وأخضر على CI الطلب |
| عدد الاختبارات 364 في ROOT_OF_TRUST.md | المستند | VERIFIED |
| الحماية تفرض اعتماداً وتُسقط القديم | CURRENT_STATE | VERIFIED عبر API |
| CI شرط للدمج | ضمني | **REFUTED**: `required_status_checks: []` (قرار للمالك، لا عيب كود) |

## 4. جرد الطلبات المفتوحة (24 طلباً)

جميع مراجعاتي الأخيرة تخص الرأس الحالي لكل طلب (تحقق آلي في `pr-status.txt`).

| PR | الرأس | CI على الرأس | موقفي الأخير | ملاحظة |
|---|---|---|---|---|
| [#50](https://github.com/soaav-svg/xoox/pull/50) | 6f9c7669 | failure:3 | COMMENTED (وCHANGES_REQUESTED سابقاً) | مسودة |
| [#48](https://github.com/soaav-svg/xoox/pull/48) | 0ab84f75 | success | COMMENTED | مسودة، متعارض |
| [#46](https://github.com/soaav-svg/xoox/pull/46) | e06d8dbf | success | **CHANGES_REQUESTED (هذه الدورة)** | متعارض، XIR-009 |
| [#44](https://github.com/soaav-svg/xoox/pull/44) | a2fb6662 | failure:4 | COMMENTED | |
| [#43](https://github.com/soaav-svg/xoox/pull/43) | 91fc52b3 | failure | COMMENTED | متعارض |
| [#42](https://github.com/soaav-svg/xoox/pull/42) | 3407262c | success | APPROVED قديم (2026-12-30) | **متعارض، الاعتماد لم يُعَد التحقق منه** |
| [#41](https://github.com/soaav-svg/xoox/pull/41) | 49b4c721 | failure | COMMENTED | |
| [#40](https://github.com/soaav-svg/xoox/pull/40) | 71ee262e | success | APPROVED قديم | **متعارض، لم يُعَد التحقق** |
| [#39](https://github.com/soaav-svg/xoox/pull/39) | 643631e3 | success | APPROVED قديم | **متعارض، لم يُعَد التحقق** |
| [#38](https://github.com/soaav-svg/xoox/pull/38) | d2c8a133 | success | APPROVED قديم | **متعارض، لم يُعَد التحقق** |
| [#37](https://github.com/soaav-svg/xoox/pull/37) | 98cc1a58 | failure:3 | COMMENTED | |
| [#36](https://github.com/soaav-svg/xoox/pull/36) | 7c1c5687 | failure | COMMENTED | |
| #25، #23، #20 | — | #25 failure، الباقي success | COMMENTED | قواعدها فروع wl-* |
| #17، #14، #12، #9، #4 | — | success | COMMENTED | |
| #16، #15، #10، #3 | — | #10 failure | CHANGES_REQUESTED أو COMMENTED | |

**حالة المراجعة لهذه الدورة:** فُحص #46 كاملاً (REVIEWED). والبقية **INCOMPLETE** هذه الدورة: رؤوسها لم تتغير منذ آخر مراجعة، ولم أُعِد فحصها عدائياً بعد.

## 5. خطة التدقيق العدائي (بالأولوية)

1. **الحراس:** الماسحان (تم)، ثم guard:supply-chain وaudit:check بطفرات على مدخلاتها، ثم حواجز doc-counts وfilecount (هل تخضرّ على رقم كاذب؟).
2. **بوابة التاج:** محاولات قبول متبادل بين أنواع التوقيع (أمر، شهادة، إيقاف)، وإعادة التشغيل، وانتهاء الصلاحية.
3. **النقل:** XVA-001 (ترميز `%` المكسور يعيد 500)، وPoP nonce، وتجاوز المحدِّد بتغيير الفاعل، وTLS.
4. **التخزين:** السجل الدائم، وفشل القرص، والكتابة الجزئية، وسلامة الـ ledger بعد الانقطاع.
5. **إعادة التحقق** من XVA-001..009 وXVR-001..006 قبل احتسابها.
6. **الطلبات ذات الاعتماد القديم** (#38 و#39 و#40 و#42): إعادة فحص مستقلة.

## 6. مناطق لم تُدقَّق بعد (صراحة)

TLS وإعداد الشهادات، والسجل الدائم، وpolicy وfence وinference (أكثر من 20 ألف سطر)، وpersistence مع قاعدة بيانات حقيقية (اختبارات DATABASE_URL متخطّاة محلياً)، وTPM المحاكى، ومسار النشر. **لا أعرف** سلامتها، وغياب الفشل فيها ليس إثباتاً.

## 7. القيود التي التزمتُ بها

لا دمج، ولا نشر، ولا تعديل لقواعد الحماية أو الإعدادات، ولا دفع إلى المستودع. كل الاختبارات العدائية جرت في مجلدات مؤقتة ببيانات اصطناعية، وحُذفت بعدها. لم تُنشر أي رموز أو مفاتيح حرفية.

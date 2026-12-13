# وحدةُ systemd الإنتاجيّة (‏WL-703)

قالبٌ يُراجعه المالكُ ويثبّته بنفسه على عقدته. **لا يُنشَر آليّاً، ولا يحمل سرّاً، ولا يحمل قيمةً تشغيليّة.**

| الملفّ | الدور |
| --- | --- |
| `xuux-production.service` | الوحدة: حسابٌ مخصَّصٌ `xuux` ليس root (‏م6)، وأسرارٌ من `LoadCredentialEncrypted=` (‏م3)، وتقويةُ systemd. |
| `xuux-production.env.example` | مثالُ `/etc/xuux/production.env`: إعدادٌ غيرُ سرّيٍّ **قيمُه فارغة عمداً**. |
| `tests/operations/systemd-production-unit.test.mjs` | حارسٌ ثابت: كلُّ متغيّرٍ تقرؤه الشيفرة فعلاً، ولكلِّ `factorRef` اعتمادٌ مشفَّر، والـPIN لا يمرّ بالبيئة، ولكلِّ قاعدةٍ طفرةٌ تُرفَض. |

## خطواتُ المالك (‏لا تُنفَّذ نيابةً عنه)

1. إنشاءُ الحسابِ الثابت: `useradd --system --uid <UID ثابتٌ غيرُ صفريّ> --home-dir /var/lib/xuux --shell /usr/sbin/nologin xuux`.
2. نشرُ الشيفرةِ في `/opt/xuux` (‏ملكيّةُ root وقراءةٌ فقط للخدمة).
3. توليدُ كلِّ سرٍّ **على العقدة** ثمّ تشفيرُه، مثلاً:
   `systemd-creds encrypt --with-key=tpm2 --name=xuux-pkcs11-pin - /etc/credstore.encrypted/xuux-pkcs11-pin`
   وكذلك لكلِّ `factorRef` في `config/king-authentication.yaml` (‏اليوم: `KING_FACTOR_CONSOLE_PRIMARY`).
4. نسخُ `xuux-production.env.example` إلى `/etc/xuux/production.env` (‏`0640 root:xuux`) وملؤه بقيمِ التوكن والعقدة.
5. `systemctl daemon-reload && systemctl enable --now xuux-production.service`، ثمّ `systemd-analyze security xuux-production.service`.

## حدودٌ معلَنة

- الإقلاعُ اليوم **يُرفَض مغلقاً** حتماً: لا backend حداثةٍ مدعوم (‏`SUPPORTED_FRESHNESS_BACKENDS` فارغة) حتى يُؤهَّل موائمٌ على عتادٍ حقيقيٍّ يجتاز C1–C10 (‏ش1). هذا مقصود لا عطل.
- `MemoryDenyWriteExecute=` غيرُ مفعَّل لأنّ JIT في V8 يحتاج صفحاتٍ قابلةً للكتابةِ والتنفيذ.
- `PrivateDevices=` غيرُ مفعَّل لأنّ توكن PKCS#11 عبر USB قد يحتاج الوصولَ إلى `/dev`؛ يضيّقه المالكُ بـ`DeviceAllow=` حسب توكنه.
- الوحدةُ تخصُّ نقطةَ الدخولِ الإنتاجيّة وحدَها؛ وحداتُ المشرفِ والعمّالِ بـ UID لكلِّ عامل (‏م6 كاملاً) خارجَ هذه الحزمة ومرتبطةٌ بـ ADR 0009 وبيئةِ الاختبار D-ENV-1.
- لا يُثبِت هذا القالبُ تأهيلَ عقدةٍ ولا توكن؛ RISK-0054 يبقى NO-GO.

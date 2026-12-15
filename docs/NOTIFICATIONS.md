# طبقةُ الإشعارات

## نظرةٌ عامّةٌ

طبقةُ قنواتِ إشعارٍ قابلةٌ للتوسعة. تُوفّرُ واجهةً موحَّدةً لكلِّ قناةٍ (Telegram،
بريد، WhatsApp، Instagram، X/Twitter، SMS) مع حالاتٍ موحَّدةٍ وسجلِّ تدقيقٍ دائم.

## الوحداتُ

### `src/notifications/dispatcher.mjs`

- `NotificationDispatcher` — يحقنُ القنواتِ ويُوزِّعُ الإرسال. **السجلُّ إلزاميٌّ عندَ البناء** (‏`WL-714`، `LIVE-91`): `deps.audit` ذو `appendSealed` منتظَر (‏`sealedAudit(...)` في الإنتاج)، وإلّا `NOTIFICATION_DISPATCHER_AUDIT_REQUIRED`؛ والساعةُ غيرُ العدديّةِ `NOTIFICATION_DISPATCHER_CLOCK_INVALID`.
  - `dispatch(message, destination)` — يُرسِلُ رسالةً عبر القناةِ المحدّدة.
  - `assertNotLoopback(destination)` — يرفضُ وجهاتِ loopback.
  - `isLoopbackDestination(destination)` — يتحقّقُ من وجهاتِ loopback.
  - `maskDestination(destination)` — يُخفي الوجهةَ في السجل.
  - `createNotificationResult(opts)` — يُنشئُ نتيجةً موحَّدة.
  - قبلَ القناةِ يُختَمُ `notification.attempted` منتظَراً — فشلُه ⇒ `NOTIFICATION_DISPATCHER_AUDIT_FAILED` بـ`afterSend: false` ولا نداءَ للقناة.
  - `#recordOutcome(...)` — بعدَها يُختَمُ `notification.dispatched` بالمعرِّفِ نفسِه (‏`notificationId`) منتظَراً — فشلُه ⇒ الرمزُ نفسُه بـ`afterSend: true` («ربّما خرجت الرسالة»)، ولا يحملُ نصَّ خطأِ السجلِّ الخامّ.

### `src/notifications/incident-sender.mjs`

- `createIncidentDispatchSender({ dispatcher, routes, clock })` (‏`WL-718`، ط-٤، ع-٩) — مُوائمُ `Notifier` في `src/incident-response/notifier.mjs` إلى `NotificationDispatcher`: يُعيدُ `sender` بواجهةِ `send(url, method, payload)` التي يحقنُها `Notifier`.
  - **المساراتُ محقونةٌ بلا افتراض:** كلُّ صفٍّ `{ channelId, ownerId, channel, destination }` — `channelId` قناةُ التنبيهِ في `config/incident-response.yaml` (‏مثلُ `channel:audit-desk`)، و`channel` اسمُ قناةٍ مسجَّلةٍ في المُرسِل. صفٌّ ناقصٌ أو مكرَّرٌ أو إلى قناةٍ غيرِ مسجَّلة ⇒ `NOTIFICATION_INCIDENT_ROUTE_INVALID`؛ والمُرسِلُ الغائبُ `NOTIFICATION_INCIDENT_DISPATCHER_REQUIRED`، والساعةُ غيرُ العدديّةِ `NOTIFICATION_INCIDENT_CLOCK_INVALID`.
  - **الغيابُ رفض (‏ع-١٢):** تنبيهٌ على قناةٍ بلا مسار ⇒ `NOTIFICATION_INCIDENT_ROUTE_MISSING` قبلَ أيِّ نداءٍ للمُرسِلِ أو قيد — لا رسالةَ إلى «أوّلِ مالك».
  - **القبولُ ليس التسليم:** `delivered: true` لـ`state === 'delivered'` وحدَه؛ و`status` صفرٌ دائماً (‏رمزُ HTTP لا يُقاسُ في هذا المسار)، ويُعادُ `state` و`notificationAudit`. و`sentAtMs` من الساعةِ المحقونة.
  - **حدٌّ معلَن:** `url`/`method` نقطةِ التسليمِ في الوثيقةِ لا يُستعمَلانِ للنقل — النقلُ للقناةِ عبرَ بوابةِ الخروج. ومكتبةٌ غيرُ مركَّبةٍ في مسارٍ يُشغَّل (‏`config/unmounted-libraries.yaml`)؛ والمالكُ والوجهاتُ مدخلاتُ مالك (‏م6/م8) لا تُختلَق.

### `src/notifications/channels/telegram-bot.mjs`

- `TelegramBotChannel(deps)` — قناةُ Telegram Bot باستخدام `fetch`.
  - يقرأُ `TELEGRAM_BOT_TOKEN` من البيئةِ عبر `deps.getToken()`.
  - يُرسِلُ رسالةً إلى `chat_id` محدّد.
  - العنوانُ من البيئةِ لا من الشفرة.

### `src/notifications/channels/email.mjs`

- `EmailChannel(deps)` — قناةُ بريدٍ باستخدام `node:tls` و`node:net`.
  - يقرأُ إعدادَ SMTP من البيئةِ عبر `deps.getSmtpConfig()`.
  - يدعمُ STARTTLS وAUTH LOGIN وردودَ SMTP متعددةَ الأسطر.
  - لا يعتمدُ على `nodemailer` — مُنفَّذٌ من الصفر.

## الحالاتُ الموحَّدة

| الحالةُ | المعنى |
|---------|--------|
| `accepted` | القُبلت الرسالةُ للإرسال |
| `sent` | أُرسِلَت الرسالةُ وقُبِلَت من المزوّد |
| `delivered` | تأكَّدَ وصولُ الرسالة |
| `failed` | فشلَ الإرسالُ |
| `unsupported` | القناةُ غيرُ مدعومة |
| `not_configured` | القناةُ غيرُ مُعدّة |

## منعُ Loopback

`NotificationDispatcher` يرفضُ صراحةً أيَّ وجهةٍ تبدأُ بـ:
- `localhost`
- `127.0.0.1`
- `0.0.0.0`
- `[::1]`

والاختبارُ الخارجيُّ يرفضُ `mock` و`loopback` من الاعتبارِ نجاحاً للإغلاق.

## القنواتُ المستقبلية

الواجهةُ مُجهَّزةٌ للقنواتِ التالية (غيرُ منفَّذةٍ بعدُ):
- WhatsApp
- Instagram
- X/Twitter
- SMS

## الاختبارُ الخارجيُّ

`tests/notifications/external-delivery.test.mjs`:
- **Telegram Bot**: إرسالٌ حقيقيٌّ ناجحٌ (message_id من المزوّد).
- **البريد**: مُتخطّىٌ (يحتاج بياناتِ اعتمادِ SMTP صحيحة).

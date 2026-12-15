// مُوائمُ مُبلِّغِ الحوادثِ إلى المُرسِل — ط-٤ (‏ع-٩ في `docs/decisions/WL-701-live-81-composition-contracts.md`).
//
// **العقدان:** `Notifier` في `src/incident-response/notifier.mjs` يُنادي مُرسِلاً محقوناً بعقدِ
// `send(url, method, payload) ⇒ { status, delivered }`، ونقطةُ تسليمِه `{ id, url, method }` من
// `config/incident-response.yaml`. و`NotificationDispatcher` يأخذُ رسالةً لمالكٍ على قناةٍ مسمّاةٍ ووجهةً
// خامّةً ويُقيِّدُ قبلَها وبعدَها. فبينهما فجوتان: (١) من يُبلَّغُ وعلى أيِّ قناةٍ وإلى أيِّ وجهة — ليست في
// نقطةِ التسليم؛ (٢) ما معنى `delivered` و`status` حينَ لا يمرُّ الإرسالُ بـHTTP واحدٍ يعرفُه المُبلِّغ.
//
// **(١) المسارُ مُعلَنٌ لا مُستنتَج:** جدولُ `routes` يربطُ معرِّفَ قناةِ التنبيهِ (‏`payload.channel`، مثل
// `channel:audit-desk`) بـ`{ ownerId, channel, destination }`. والجدولُ **محقونٌ**: معرِّفُ المالكِ ووجهتُه
// مدخلاتُ مالكٍ (‏م6/م8) لا يختلقُها المُوائم، ولا قيمةَ افتراضيّة. وقناةُ تنبيهٍ بلا مسارٍ **رفضٌ مسمّى قبلَ أيِّ
// نداءٍ للمُرسِل** (‏ع-١٢) — `NOTIFICATION_INCIDENT_ROUTE_MISSING` — لا رسالةٌ إلى «أوّلِ مالك».
// و`url`/`method` لا يُستعمَلان للنقل: النقلُ قناةُ المُرسِلِ عبرَ بوابةِ الخروج، وعنوانُ نقطةِ التسليمِ في الوثيقةِ
// (‏`http://localhost:9800/...` اليوم) لا يصيرُ وجهةً. **حدٌّ معلَن.**
//
// **(٢) القبولُ ليس التسليم:** `delivered: true` حينَ `state === 'delivered'` وحدَه (‏الحدُّ الثاني في
// `dispatcher.mjs`) — `sent`/`accepted` قبولُ مزوِّدٍ لا وصول، فيُعادُ `delivered: false`. و`status` رمزُ HTTP في
// عقدِ المُبلِّغ، والمُرسِلُ لا يُعيدُه، فيُعادُ `0` — «لم يُقَسْ رمزٌ في هذا المسار» — لا رقمٌ يُختلَق. ويُعادُ معه
// `state` و`notificationAudit` للقارئِ المباشر، وإن كانَ `Notifier` اليومَ لا يحفظُ إلا `delivered`/`status`.
//
// **والساعةُ محقونة:** `sentAtMs` في الرسالةِ من `clock` المُمرَّر (‏كـ`G-IR-INJECTED-CLOCK`)، لا من
// `payload.raisedAtMs` (‏زمنُ الرفعِ ليس زمنَ المحاولة) ولا من `Date.now`.
//
// **وأخطاءُ المُرسِلِ لا تُبتلَع هنا:** `NOTIFICATION_DISPATCHER_AUDIT_FAILED` (‏بـ`afterSend`) يُرمى كما هو، و`Notifier`
// يحوِّلُه `delivered: false` بنصِّه. **حدٌّ معلَن:** `detail.afterSend` لا يبلغُ سجلَّ الحوادث.

import { NOTIFICATION_ERRORS, NotificationError } from './errors.mjs';

/**
 * @typedef {object} IncidentRoute
 * @property {string} channelId — معرِّفُ قناةِ التنبيهِ في `config/incident-response.yaml` (‏`channel:...`)
 * @property {string} ownerId — من يُبلَّغ (‏مدخلُ مالك)
 * @property {string} channel — اسمُ قناةِ المُرسِلِ المسجَّلة (‏`telegram_bot`، `email`، ...)
 * @property {string} destination — الوجهةُ الخامّة (‏مدخلُ مالك؛ تُخفى في السجلّ)
 */

/**
 * @typedef {object} DispatcherLike
 * @property {(message: import('./dispatcher.mjs').NotificationMessage, destination: string) => Promise<import('./dispatcher.mjs').NotificationResult>} dispatch
 * @property {(name: string) => boolean} hasChannel
 */

/**
 * @typedef {object} IncidentPayloadLike
 * @property {string} channel
 * @property {string} alert
 * @property {string} incident
 * @property {string} severity
 * @property {string} message
 */

/** @param {unknown} v */
const nonEmpty = (v) => typeof v === 'string' && v.trim() !== '';

/**
 * يبني مُرسِلاً بعقدِ `Notifier` فوقَ `NotificationDispatcher`.
 *
 * @param {{ dispatcher: DispatcherLike, routes: readonly IncidentRoute[], clock: () => number }} deps
 * @returns {{ send: (url: string, method: string, payload: IncidentPayloadLike) => Promise<{ status: number, delivered: boolean, state: string, notificationAudit: string | null }> }}
 * @throws {NotificationError} `INCIDENT_DISPATCHER_REQUIRED` · `INCIDENT_CLOCK_INVALID` · `INCIDENT_ROUTE_INVALID`
 */
export function createIncidentDispatchSender(deps) {
  const dispatcher = deps?.dispatcher;
  if (
    dispatcher === null ||
    typeof dispatcher !== 'object' ||
    typeof dispatcher.dispatch !== 'function' ||
    typeof dispatcher.hasChannel !== 'function'
  ) {
    throw new NotificationError(
      NOTIFICATION_ERRORS.INCIDENT_DISPATCHER_REQUIRED,
      'مُوائمُ الحوادثِ لا يُبنى بلا مُرسِلٍ ذي dispatch وhasChannel — لا إرسالَ بلا قيد',
      {},
    );
  }
  const clock = deps.clock;
  if (typeof clock !== 'function' || !Number.isFinite(clock())) {
    throw new NotificationError(
      NOTIFICATION_ERRORS.INCIDENT_CLOCK_INVALID,
      'ساعةُ المُوائمِ ليست دالّةً تُعيدُ عدداً — والزمنُ محقونٌ لا Date.now',
      {},
    );
  }
  if (!Array.isArray(deps.routes)) {
    throw new NotificationError(
      NOTIFICATION_ERRORS.INCIDENT_ROUTE_INVALID,
      'جدولُ المساراتِ غائب — المسارُ مُعلَنٌ لا مُستنتَج',
      {},
    );
  }
  /** @type {Map<string, IncidentRoute>} */
  const routes = new Map();
  for (const [index, route] of deps.routes.entries()) {
    const fields = ['channelId', 'ownerId', 'channel', 'destination'];
    const missing = fields.filter((f) => !nonEmpty(/** @type {any} */ (route)?.[f]));
    if (missing.length > 0) {
      throw new NotificationError(
        NOTIFICATION_ERRORS.INCIDENT_ROUTE_INVALID,
        `المسارُ ${index} بلا ${missing.join('، ')} — الغيابُ رفضٌ لا قيمةٌ افتراضيّة`,
        { index, missing },
      );
    }
    if (routes.has(route.channelId)) {
      throw new NotificationError(
        NOTIFICATION_ERRORS.INCIDENT_ROUTE_INVALID,
        `قناةُ التنبيهِ «${route.channelId}» لها مساران — لا يُختارُ أحدُهما`,
        { index, channelId: route.channelId },
      );
    }
    if (!dispatcher.hasChannel(route.channel)) {
      throw new NotificationError(
        NOTIFICATION_ERRORS.INCIDENT_ROUTE_INVALID,
        `المسارُ «${route.channelId}» إلى قناةٍ غيرِ مسجَّلةٍ في المُرسِل «${route.channel}»`,
        { index, channelId: route.channelId, channel: route.channel },
      );
    }
    routes.set(route.channelId, Object.freeze({ ...route }));
  }

  return Object.freeze({
    /**
     * @param {string} _url — لا يُستعمَلُ للنقل (‏حدٌّ معلَن)
     * @param {string} _method — لا يُستعمَلُ للنقل
     * @param {IncidentPayloadLike} payload
     */
    async send(_url, _method, payload) {
      const route = routes.get(payload?.channel);
      if (route === undefined) {
        throw new NotificationError(
          NOTIFICATION_ERRORS.INCIDENT_ROUTE_MISSING,
          `${NOTIFICATION_ERRORS.INCIDENT_ROUTE_MISSING}: لا مسارَ لقناةِ التنبيهِ «${String(payload?.channel)}» — لم يُنادَ المُرسِل`,
          { channelId: payload?.channel ?? null },
        );
      }
      const result = await dispatcher.dispatch(
        {
          ownerId: route.ownerId,
          channel: route.channel,
          subject: `تنبيهٌ «${payload.alert}» بمستوى «${payload.severity}»`,
          body: payload.message,
          sentAtMs: clock(),
        },
        route.destination,
      );
      return Object.freeze({
        status: 0,
        delivered: result.state === 'delivered',
        state: result.state,
        notificationAudit: result.auditRef,
      });
    },
  });
}

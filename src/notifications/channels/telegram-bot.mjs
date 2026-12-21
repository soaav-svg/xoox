// موصلُ Telegram Bot — قناةُ إشعارٍ حقيقيّةٌ تُرسِلُ عبرَ Telegram Bot API.
//
// **حدٌّ معلَنٌ — لا سرَّ في الكود:** الـ Bot Token يُقرأُ من متغيّرٍ بيئيٍّ
// (TELEGRAM_BOT_TOKEN) ولا يُكتبُ في الكودِ ولا في السجلِّ ولا في الوثيقة.
// والـ Chat ID يُمرَّرُ كوجهةٍ ويُخفى في السجلِّ.
//
// **حدٌّ معلَنٌ — القبولُ ليس التسليم:** Telegram Bot API يُعيدُ `message_id`
// حين يقبلُ الرسالة، وهذا دليلُ قبولٍ لا دليلُ قراءة. فالحالةُ `sent` لا
// `delivered` — فالتسليمُ الفعليُّ يحتاجُ تحديثَ حالةٍ من Telegram لا يُتاحُ
// عبرَ الـ Bot API القياسي.
//
// **R5-B-04 (تقرير: R5-B-02):** الإرسالُ الخارجيُّ يمرُّ عبرَ بوابةِ الخروجِ.
// القناةُ لا تنادي `fetch` مباشرةً ما دامت البوابةُ موصولةً. إن رُفِضَ الخروجُ،
// تُعاد نتيجةُ فشلٍ بلا نقل.

import { createNotificationResult } from '../dispatcher.mjs';
import { EgressError } from '../../egress/egress-gate.mjs';
import {
  NAMED_TEXT_WITHHELD,
  formatTransportAttempt,
  listedEgressCode,
  transportAttemptOf,
} from '../../egress/attempt-facts.mjs';

/**
 * صيغةُ معرِّفِ محادثةِ Telegram — مطابقةٌ لـ`TELEGRAM_CHAT_RE` في `src/owner-identity/owner-identity.mjs`
 * (‏يقيسُ التطابقَ `tests/notifications/live81-owner-inputs-fail-closed.test.mjs`).
 */
const TELEGRAM_CHAT_ID_RE = /^-?\d+$/;

/**
 * موصلُ Telegram Bot — يُرسِلُ رسالةً عبرَ Telegram Bot API.
 *
 * @param {{
 *   getToken: () => string | undefined,
 *   egressGate?: { send: (request: { actor: { id: string }, destination: string, payload: string, classification: string, context: Record<string, unknown>, envelope?: { headers?: Record<string, string> } }) => Promise<{ bytes: number, destination: string, policyId: string | null, result: unknown }> } | null,
 *   actor?: { id: string },
 * }} deps
 */
export function TelegramBotChannel(deps) {
  return Object.freeze({
    name: 'telegram_bot',

    /**
     * يُرسِلُ رسالةً إلى Telegram Bot API ويُعيدُ نتيجةً موحَّدة.
     * @param {import('../dispatcher.mjs').NotificationMessage} message
     * @param {string} destination — Chat ID
     * @returns {Promise<import('../dispatcher.mjs').NotificationResult>}
     */
    async send(message, destination) {
      // ‏`LIVE-92` (‏`WL-701`): معرِّفُ المحادثةِ مدخلُ مالكٍ (‏م6)، وغيابُه أو فسادُه رفضٌ صريحٌ قبلَ قراءةِ
      // الرمزِ وقبلَ البوابة — لا خروجَ بوجهةٍ فارغة. والصيغةُ صيغةُ `owner-identity` نفسُها (‏`TELEGRAM_CHAT_RE`).
      if (typeof destination !== 'string' || !TELEGRAM_CHAT_ID_RE.test(destination)) {
        return createNotificationResult({
          channel: 'telegram_bot',
          ownerId: message.ownerId,
          maskedDestination: maskChatId(typeof destination === 'string' ? destination : ''),
          state: 'not_configured',
          attemptedAtMs: message.sentAtMs,
          failureReason:
            'TELEGRAM_CHAT_ID_INVALID: معرِّفُ المحادثةِ غائبٌ أو ليس بصيغةِ أرقام — مرفوضٌ قبلَ البوابة (LIVE-92)',
        });
      }
      const token = deps.getToken();
      if (!token) {
        return createNotificationResult({
          channel: 'telegram_bot',
          ownerId: message.ownerId,
          maskedDestination: maskChatId(destination),
          state: 'not_configured',
          attemptedAtMs: message.sentAtMs,
          failureReason: 'TELEGRAM_BOT_TOKEN غيرُ متوفّر',
        });
      }

      const text = `${message.subject}\n\n${message.body}`;
      const payload = JSON.stringify({
        chat_id: destination,
        text,
        parse_mode: 'HTML',
      });

      // R5-B-04 (تقرير: R5-B-02): القناةُ تمرُّ عبرَ بوابةِ الخروجِ لا تنادي
      // `fetch` مباشرةً. البوابةُ تفحصُ الجهةَ والحمولةَ والتصنيفَ قبلَ النقل.
      const egressGate = deps.egressGate;
      const actor = deps.actor ?? { id: 'system:notifications' };

      if (egressGate) {
        try {
          const egressResult = await egressGate.send({
            actor,
            destination: 'telegram-api',
            payload,
            classification: 'internal',
            context: { channel: 'telegram_bot', chatId: destination },
            // ‏`WL-701` (‏مراجعةُ `#705`، C-4): الجسمُ JSON، وBot API لا يقبلُ إلا أربعَ طرقٍ لتمريرِ المعاملات
            // (‏منها `application/json`)؛ والناقلُ لا يضعُ `Content-Type` من نفسِه. فالترويسةُ في الظرف (‏ليست من
            // `EGRESS_HTTPS_FORBIDDEN_HEADERS`، وتُقاسُ مع الحمولة) ويؤكّدُها `TG-1` على السلك.
            envelope: { headers: { 'content-type': 'application/json' } },
          });
          const data = readBotApiResult(egressResult.result);
          if (data !== null) {
            if (!data.ok) {
              return createNotificationResult({
                channel: 'telegram_bot',
                ownerId: message.ownerId,
                maskedDestination: maskChatId(destination),
                state: 'failed',
                attemptedAtMs: message.sentAtMs,
                providerResult: sanitizeTelegramResult(data),
                // `LIVE-90` (‏`WL-724`، مراجعةٌ مستقلّة O-1): `description` نصُّ Telegram بلا سقفٍ كان يُنسَخُ كما هو إلى
                // `failureReason` ومنه إلى `notification.dispatched`. الآن مُقيَّدُ الطولِ بلا محارفِ تحكّم.
                failureReason: boundedTelegramText(data.description) ?? 'EGRESS_TRANSPORT_FAILED',
              });
            }
            const rawMessageId = data.result?.message_id;
            const messageId =
              rawMessageId !== null && rawMessageId !== undefined ? String(rawMessageId) : null;
            return createNotificationResult({
              channel: 'telegram_bot',
              ownerId: message.ownerId,
              maskedDestination: maskChatId(destination),
              state: 'sent',
              attemptedAtMs: message.sentAtMs,
              providerMessageId: messageId,
              providerResult: 'ok',
              egressBytes: egressResult.bytes,
            });
          }
          // النتيجةُ ليست JSON متوقَّعاً
          return createNotificationResult({
            channel: 'telegram_bot',
            ownerId: message.ownerId,
            maskedDestination: maskChatId(destination),
            state: 'failed',
            attemptedAtMs: message.sentAtMs,
            failureReason: 'EGRESS_TRANSPORT_FAILED: نتيجة غير متوقعة',
          });
        } catch (error) {
          return createNotificationResult({
            channel: 'telegram_bot',
            ownerId: message.ownerId,
            maskedDestination: maskChatId(destination),
            state: 'failed',
            attemptedAtMs: message.sentAtMs,
            // `LIVE-90` (‏`WL-699`): نتيجةُ القناةِ تُقيَّدُ وتُعادُ، فلا يُنسَخُ إليها إلا نصُّ الخطأِ **المسمّى** (‏بالعلامة،
            // بقراءةٍ لا تنادي `getter` ولا فخَّ وكيل). وما سواه — رميٌ خامٌّ من داخلِ البوابةِ أو من تحليلِ الردّ — نصُّه محجوب.
            failureReason: telegramFailureReason(error),
          });
        }
      }

      // R5-B-04: بلا بوابةِ خروجٍ لا يخرجُ بايتٌ. الإرسالُ الخارجيُّ بلا
      // بوابةٍ مسارٌ ممنوعٌ لا مسارٌ احتياطيٌّ.
      return createNotificationResult({
        channel: 'telegram_bot',
        ownerId: message.ownerId,
        maskedDestination: maskChatId(destination),
        state: 'failed',
        attemptedAtMs: message.sentAtMs,
        failureReason:
          'EGRESS_GATE_REQUIRED: لا يمكنُ الإرسالُ الخارجيُّ بلا بوابةِ خروجٍ موصولةٍ (R5-B-04)',
      });
    },
  });
}

/**
 * يُخفي Chat ID في السجلِّ.
 * @param {string} chatId
 * @returns {string}
 */
function maskChatId(chatId) {
  if (chatId.length <= 4) return '*'.repeat(chatId.length);
  return `${chatId.slice(0, 2)}***${chatId.slice(-2)}`;
}

/**
 * يُنظِّف نتيجةَ Telegram من أيِّ معلوماتٍ حسّاسة.
 * @param {unknown} data
 * @returns {string}
 */
function sanitizeTelegramResult(data) {
  if (typeof data === 'object' && data !== null) {
    const d = /** @type {Record<string, unknown>} */ (data);
    // ‏`WL-724` (‏O-1، المسارُ البديل): `providerResult` كان ينسخُ `description` (‏أو `error_code` أيّاً كان نوعُه) بلا سقف.
    const code =
      typeof d.error_code === 'number' && Number.isInteger(d.error_code) ? d.error_code : 'unknown';
    return boundedTelegramText(d.description) ?? `error_code: ${code}`;
  }
  return 'unknown';
}

/**
 * أقصى ما يُنسَخُ من نصِّ Telegram (‏`description`) إلى نتيجةِ القناة (‏`WL-724`، O-1). أوصافُ Bot API قصيرةٌ
 * («Bad Request: chat not found»)، وما فوقَ السقفِ يُقطَعُ بعلامةٍ ظاهرة لا يُنسَخُ كاملاً.
 */
export const TELEGRAM_MAX_DESCRIPTION_CHARS = 120;
const TELEGRAM_TRUNCATION_MARK = '…⟨مقتطَع⟩';

/**
 * نصٌّ من ردِّ Telegram إلى نتيجةِ القناة: نصٌّ فقط (‏لا `String(كائن)`)، بلا محارفِ تحكّمٍ ولا تنسيقٍ خفيٍّ (‏سطرٌ جديدٌ
 * يُزوِّرُ سطراً في سجلّ، ومحرفُ اتّجاهٍ يقلبُ ما يُقرأ)، والمسافاتُ مطويّة، وبسقفٍ بالمحارفِ لا بالوحداتِ فلا يُشطَرُ زوجٌ بديل.
 * @param {unknown} value
 * @returns {string | null}
 */
export function boundedTelegramText(value) {
  if (typeof value !== 'string') return null;
  const clean = value
    .replace(/[\p{Cc}\p{Cf}\u2028\u2029]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
  if (clean === '') return null;
  const chars = Array.from(clean);
  return chars.length <= TELEGRAM_MAX_DESCRIPTION_CHARS
    ? clean
    : `${chars.slice(0, TELEGRAM_MAX_DESCRIPTION_CHARS).join('')}${TELEGRAM_TRUNCATION_MARK}`;
}

/**
 * يقرأُ ردَّ Bot API من نتيجةِ البوابة (‏`LIVE-81`، `WL-701`/TG-1). الناقلُ الوحيدُ في `src/`
 * (‏`createHttpsEgressTransport`) يُرجِعُ `{ status, text, overflow }`، لا كائنَ JSON محلولاً؛ فقراءةُ
 * `'ok' in result` وحدَها كانت تقيِّدُ كلَّ إرسالٍ ناجحٍ `failed` «نتيجة غير متوقعة» وسجلُّ الخروجِ يقولُ
 * `egress.sent`. والنجاحُ بالشكلِ الثاني **`ok: true` وحالةٌ 2xx معاً**؛ وردٌّ فاضَ عن سقفِه أو لا يُحلَّلُ
 * لا يُقرأُ نجاحاً. والكائنُ المحلولُ (‏ناقلٌ يُرجِعُه كذلك) يبقى مقبولاً كما كان.
 * @param {unknown} result
 * @returns {{ ok: boolean, description?: string, error_code?: unknown, result?: { message_id?: unknown } } | null}
 */
function readBotApiResult(result) {
  if (result === null || typeof result !== 'object') return null;
  if ('ok' in result) return /** @type {any} */ (result);
  const reply = /** @type {{ status?: unknown, text?: unknown, overflow?: unknown }} */ (result);
  if (
    typeof reply.status !== 'number' ||
    typeof reply.text !== 'string' ||
    reply.overflow === true
  ) {
    return null;
  }
  /** @type {unknown} */
  let parsed;
  try {
    parsed = JSON.parse(reply.text);
  } catch {
    return null;
  }
  if (parsed === null || typeof parsed !== 'object' || !('ok' in parsed)) return null;
  const data = /** @type {any} */ (parsed);
  return { ...data, ok: data.ok === true && reply.status >= 200 && reply.status < 300 };
}

/**
 * سببُ الفشلِ من خطأِ البوابة — يجمعُ عقدَين:
 * - `LIVE-90` (‏`WL-699`): نتيجةُ القناةِ تُقيَّدُ وتُعادُ، فلا يُنسَخُ إليها إلا نصُّ الخطأِ **المسمّى** بـ`EgressError.namedText`
 *   (‏بالعلامةِ الخاصّة ومن وصفِ الخاصّيّةِ الذاتيّة، فلا يُنادى `getter` ولا فخُّ وكيل)؛ وما سواه نصُّه محجوب.
 * - `LIVE-86` (‏`WL-701`/TG-3): **رفضُ البوابةِ قبلَ النقلِ وفشلُ النقلِ بعدَ قيدِ المحاولةِ أمرانِ مختلفان.** الثاني
 *   (‏`EGRESS_TRANSPORT_FAILED`، `afterAttempt: true`) ربّما بلغَ المزوِّد، وسجلُّ الخروجِ يقولُ ذلك (‏`EGRESS-R5`)؛ فوسمُه
 *   `EGRESS_REFUSED` يقولُ «لم يخرج» عكسَ السجلّ. ويُذكَرُ معرِّفُ المحاولةِ ليُربَطَ قيدُ الإشعارِ بقيدِ الخروج.
 *   و`detail` يُقرأُ وصفاً ذاتيّاً كذلك (‏لا مُحصِّل).
 * @param {unknown} error
 * @returns {string}
 */
function telegramFailureReason(error) {
  const named = EgressError.namedText(error);
  if (named === null) return 'EGRESS_REFUSED: خطأٌ غيرُ مسمّى (‏نصُّه محجوبٌ، LIVE-90)';
  // ط-٢ (‏`WL-715`): حقائقُ المحاولةِ من `src/egress/attempt-facts.mjs` المشترَكِ مع البريدِ والاستدلال.
  const attempt = transportAttemptOf(error);
  if (attempt !== null) {
    return `EGRESS_TRANSPORT_FAILED ${formatTransportAttempt(attempt)}: ${NAMED_TEXT_WITHHELD}`;
  }
  // `WL-732` (‏بقيّةُ `LIVE-90` ③): الرمزُ من القائمةِ المغلقةِ والنصُّ محجوب — كانا يُنسَخانِ حرفاً.
  return `EGRESS_REFUSED (${listedEgressCode(named.code)}): ${NAMED_TEXT_WITHHELD}`;
}

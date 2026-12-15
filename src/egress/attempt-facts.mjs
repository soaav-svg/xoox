// حقائقُ المحاولةِ من خطأِ بوابةِ الخروجِ المسمّى (‏`WL-715`، ط-٢ / ع-٣ في `docs/decisions/WL-701-live-81-composition-contracts.md`).
//
// البوابةُ تكتبُ `egress.attempted` بمعرِّفٍ قبلَ النقل، فإن فشلَ النقلُ رمت `EGRESS_TRANSPORT_FAILED` وفي `detail`
// ‏`afterAttempt: true` و`attemptId` — أي «ربّما وصلَ الطلبُ إلى الجهة». ومن يلفُّ هذا الخطأَ (‏قناةُ إشعار، مُوائمُ
// استدلال) يجبُ أن يحملَ العلامةَ والمعرِّفَ ليُربَطَ قيدُه بقيدِ الخروجِ ولا يقولَ «لم يخرج» عكسَ السجلّ.
//
// القراءةُ **من وصفِ الخاصّيّةِ الذاتيّةِ وحدَه** (‏`LIVE-90`، `WL-699`): لا يُنادى مُحصِّلٌ ولا فخُّ وكيل، وما ليس
// خطأً مسمّىً برمزِ فشلِ النقلِ لا حقائقَ له.

import { EGRESS_ERRORS, EgressError } from './egress-gate.mjs';

/**
 * @typedef {{ afterAttempt: boolean, attemptId: string | null }} TransportAttempt
 */

/**
 * حقائقُ المحاولةِ لخطأِ فشلِ النقلِ المسمّى، و`null` لما سواه (‏رفضٌ قبلَ النقل، أو خطأٌ غيرُ مسمّى).
 * @param {unknown} error
 * @returns {TransportAttempt | null}
 */
export function transportAttemptOf(error) {
  const named = EgressError.namedText(error);
  if (named === null || named.code !== EGRESS_ERRORS.TRANSPORT_FAILED) return null;
  const detail = ownValue(error, 'detail');
  const attemptId = ownValue(detail, 'attemptId');
  return {
    afterAttempt: ownValue(detail, 'afterAttempt') === true,
    attemptId: typeof attemptId === 'string' && attemptId !== '' ? attemptId : null,
  };
}

/**
 * وسمٌ نصّيٌّ ثابتُ الشكلِ لحقائقِ المحاولة: `(afterAttempt=…, attemptId=…؛ ربّما وصلت الرسالة)`.
 * @param {TransportAttempt} attempt
 * @param {string} [maybeArrived] عبارةُ «ربّما وصل» بحسبِ ما خرج
 * @returns {string}
 */
export function formatTransportAttempt(attempt, maybeArrived = 'ربّما وصلت الرسالة') {
  const id = attempt.attemptId === null ? '' : `, attemptId=${attempt.attemptId}`;
  return `(afterAttempt=${String(attempt.afterAttempt)}${id}${attempt.afterAttempt ? `؛ ${maybeArrived}` : ''})`;
}

/**
 * قيمةُ خاصّيّةٍ ذاتيّةٍ بياناتٍ — لا مُحصِّلَ يُنادى ولا فخَّ يُسقِط (‏`LIVE-90`).
 * @param {unknown} target
 * @param {string} key
 * @returns {unknown}
 */
function ownValue(target, key) {
  if (target === null || typeof target !== 'object') return undefined;
  try {
    const d = Reflect.getOwnPropertyDescriptor(target, key);
    return d !== undefined && 'value' in d ? d.value : undefined;
  } catch {
    return undefined;
  }
}

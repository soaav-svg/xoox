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
 * رموزُ البوابةِ التي تعني «المحاولةُ قُيِّدَت والنقلُ ربّما وقع» (‏`WL-730`، مراجعةُ `#2` الحاجبة): فشلُ النقلِ نفسِه،
 * وفشلُ قيدِ الخاتمةِ بعدَ نقلٍ **تمَّ** (‏`EGRESS_OUTCOME_LOG_FAILED`). قائمةٌ مغلقةٌ لا نمط؛ وما سواها رفضٌ قبلَ النقل.
 *
 * مراجعةُ `#2` الرابعة: المجموعةُ **داخليّةٌ غيرُ مصدَّرة** (‏`Object.freeze` لا يمنعُ `Set#add`، ومجموعةٌ مصدَّرةٌ
 * كانت تُوسَّعُ فيُقرأُ رفضٌ قبلَ النقلِ «ربّما وصل»). المصدَّرُ مصفوفةٌ مجمَّدةٌ للقراءة، ودالّةُ فحصٍ بـ`has` مأسور.
 */
const AFTER_ATTEMPT = new Set([EGRESS_ERRORS.TRANSPORT_FAILED, EGRESS_ERRORS.OUTCOME_LOG_FAILED]);
/** `Set.prototype.has` و`Reflect.apply` مأسورانِ عندَ التحميل (‏مراجعةُ `#2` الخامسة). */
const setHas = Set.prototype.has;
const apply = Reflect.apply;
/**
 * شكلُ `attemptId` المقبولُ وحدَه (‏مراجعةُ `#6` الحاجبة): البوابةُ تولِّدُه بـ`randomUUID()`، فما ليس UUID بأحرفٍ
 * صغيرةٍ — سرٌّ أو سطرٌ جديدٌ أو نصٌّ حرٌّ — لا يُنسخُ إلى سببِ الفشلِ ولا إلى سجلِّ التدقيق، ويُقرأُ `null`.
 *
 * **XR-05 (‏مراجعةُ `#2` على `1c09f9a8`):** `RegExp.prototype.test` المأسورُ يستدعي `exec` **الديناميكيّةَ** من
 * `RegExp.prototype` وقتَ النداء، فتسميمُها بعدَ التحميلِ كانَ يُمرِّرُ أيَّ نصّ. الفحصُ الآنَ بلا أيِّ intrinsic
 * يُقرأُ وقتَ النداء: `typeof` وطولُ النصِّ الأوّليِّ وفهرستُه (‏خاصّيّاتٌ ذاتيّةٌ للنصِّ الأوّليّ لا تُسمَّم) ومقارنةُ
 * محارفَ بعواملِ اللغة.
 */
const UUID_LENGTH = 36;
/** نسخةٌ للقراءة: مصفوفةٌ مجمَّدة. */
export const AFTER_ATTEMPT_CODES = Object.freeze([...AFTER_ATTEMPT]);

/**
 * هل الرمزُ من رموزِ «بعدَ المحاولة»؟
 * @param {unknown} code
 * @returns {boolean}
 */
export function isAfterAttemptCode(code) {
  return typeof code === 'string' && apply(setHas, AFTER_ATTEMPT, [code]) === true;
}

/**
 * هل القيمةُ معرِّفُ محاولةٍ بشكلِ UUID؟ نصٌّ أوّليٌّ فقط.
 * @param {unknown} value
 * @returns {value is string}
 */
export function isAttemptIdShape(value) {
  if (typeof value !== 'string' || value.length !== UUID_LENGTH) return false;
  for (let i = 0; i < UUID_LENGTH; i++) {
    const c = /** @type {string} */ (value[i]);
    if (i === 8 || i === 13 || i === 18 || i === 23) {
      if (c !== '-') return false;
    } else if (!((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f'))) {
      return false;
    }
  }
  return true;
}

/**
 * رموزُ البوابةِ المُدرَجةُ (‏`WL-732`، بقيّةُ `LIVE-90` ③ بعدَ مراجعةِ `#1`): الاسمُ يُثبِتُ مَن بنى الخطأَ لا مصدرَ رمزِه —
 * مُنشئُ `EgressError` مُصدَّر. فالرمزُ يُنسَخُ إن كانَ من `EGRESS_ERRORS` وإلّا `EGRESS_UNLISTED_NAMED_CODE`.
 * @type {ReadonlySet<string>}
 */
const LISTED_EGRESS_CODES = Object.freeze(new Set(Object.values(EGRESS_ERRORS)));

/** الرمزُ البديلُ لرمزٍ مسمّى غيرِ مُدرَج. */
export const UNLISTED_NAMED_CODE = 'EGRESS_UNLISTED_NAMED_CODE';

/** نصُّ الخطأِ المسمّى لا يُنسَخُ إلى نتيجةِ قناة (‏`WL-732`): ثابتٌ بدلَه. */
export const NAMED_TEXT_WITHHELD = 'نصُّ الخطأِ محجوبٌ (‏LIVE-90)';

/**
 * رمزٌ مسمّى آمنُ النسخ: من القائمةِ المغلقةِ حرفاً، وما سواه `EGRESS_UNLISTED_NAMED_CODE`.
 * @param {string} code
 * @returns {string}
 */
export function listedEgressCode(code) {
  // مراجعةُ `#6` الخامسة: `has` و`Reflect.apply` مأسوران — ترقيعُ `Set.prototype.has` لا يجعلُ رمزاً حرّاً «مُدرَجاً».
  return typeof code === 'string' && apply(setHas, LISTED_EGRESS_CODES, [code]) === true
    ? code
    : UNLISTED_NAMED_CODE;
}

/**
 * حقائقُ المحاولةِ لخطأٍ مسمّى برمزٍ من `AFTER_ATTEMPT_CODES`، و`null` لما سواه (‏رفضٌ قبلَ النقل، أو خطأٌ غيرُ مسمّى).
 * @param {unknown} error
 * @returns {TransportAttempt | null}
 */
export function transportAttemptOf(error) {
  const named = EgressError.namedText(error);
  if (named === null || !isAfterAttemptCode(named.code)) return null;
  const detail = ownValue(error, 'detail');
  const attemptId = ownValue(detail, 'attemptId');
  return {
    afterAttempt: ownValue(detail, 'afterAttempt') === true,
    attemptId: isAttemptIdShape(attemptId) ? attemptId : null,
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

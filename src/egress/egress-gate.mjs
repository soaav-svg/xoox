/**
 * بوابة الخروج الخارجي — M6.05
 *
 * العيب الذي تعالجه: القدرة `network:egress` كانت **معلَنة** في كتالوج القدرات
 * وفي كتالوج الأفعال (`external-egress` في `config/policies.yaml`) بلا مسارٍ
 * واحدٍ ينفّذها. ومعنى ذلك أن أي وحدة تستدعي `fetch` مباشرة تُخرج بيانات خارج
 * حدود الدولة بلا قرار ولا سجل ولا حدّ معدّل — أي أن الإعلان كان توثيقاً لا حاجزاً.
 *
 * فالبوابة **المسار الوحيد** للخروج: لا تملك الوحدات ناقلاً خاصاً، بل تُمرَّر
 * حِزمتها هنا فتُقاس ثم تُقيَّم ثم تُسجَّل ثم تُنقل. والترتيب مقصود:
 *
 *   1. **الجهة** تُطابَق بسجلٍ معلَن أولاً: جهةٌ مجهولة تُرفض قبل أن يُقرأ محتوى
 *      الحِزمة، فلا يصير الرفض نفسه قناةً تُسرّب حجم البيانات إلى الخارج.
 *   2. **الحجم** يُقاس قبل التفويض: حِزمةٌ فوق الحدّ تُرفض بلا استهلاك حصّة.
 *   3. **حدّ المعدّل** يُحسب على الفاعل في نافذة زمنية: بغيره يصير الخروج
 *      المأذون قناةَ استنزافٍ بطلباتٍ صغيرة متتابعة، كلٌّ منها مأذون.
 *   4. **التفويض** عبر نقطة التفويض وحدها (`external-egress` فعلٌ حسّاس)، فتسري
 *      عليه سياسة منع المصنَّف الحسّاس وسياسة الجهات المعتمدة وحصّة البايتات.
 *   5. **التذكرة تُستهلَك في لحظة النقل** (`verify`) لا قبله بدقائق: إذنٌ مُصدَر
 *      ثم محفوظ لاستخدامٍ لاحق رخصةٌ دائمة، والمطلوب إذنٌ لحظي لمرّة واحدة.
 *   6. **السجل يُكتب في الحالتين**: الرفض يُسجَّل كما يُسجَّل النقل، وإلا صار سجل
 *      الخروج سجلَ النجاح فقط فلا يُرى الاعتداء.
 *
 * حدود معلنة:
 *   - البوابة لا تُشفّر الحمولة ولا تفحص محتواها. **والتصنيفُ لا يُؤخَذُ من المُنادي
 *     وحدَه** (‏`R5-B-05`، `WL-275`): ادّعاؤه يرفعُ ولا يُخفِّضُ. فإن وُصِلَ مُصنِّفٌ
 *     (`classifier`) قُرئَ التصنيفُ المسجَّلُ للمورد وغلبَ الادّعاءَ الأدنى، وموردٌ بلا
 *     تسجيلٍ يُرفَضُ؛ وبلا مُصنِّفٍ لا يَنزلُ الادّعاءُ دونَ `internal`، والمُصنِّفُ
 *     **إلزاميٌّ في الإنتاجِ** عندَ البناءِ. وتصنيفٌ لا يعرفُه السلّمُ يُرفَضُ.
 *   - عدّاد المعدّل في الذاكرة: يُصفَّر بإعادة التشغيل، فهو حدٌّ لعمليةٍ واحدة لا
 *     حدٌّ موزَّع. الحصّة الدائمة مسؤولية دفتر الحصص في نقطة التفويض.
 *   - البوابة لا تمنع وحدةً تستدعي `fetch` بنفسها؛ منعُ ذلك عزلٌ حقيقي (M6.04)
 *     وهو منفَّذٌ في WL-024. الحاجز هنا تنظيميٌّ في الشيفرة لا حاجز نواة.
 */

import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { loadClassificationLattice } from '../data/classification.mjs';
import { isProductionRuntime } from '../root-of-trust/production-boot.mjs';
import { reportAwaitingSeal } from '../governance/quarantine.mjs';

const DEFAULT_WINDOW_MS = 60_000;
const DEFAULT_CALLS_PER_WINDOW = 30;
const DEFAULT_MAX_PAYLOAD_BYTES = 1_048_576;

/** فعل الخروج كما هو معلَن في كتالوج الأفعال؛ يُفوَّض ويُتحقَّق من تذكرته هنا. */
export const EGRESS_ACTION = 'external-egress';

export const EGRESS_ERRORS = Object.freeze({
  DEPENDENCY_MISSING: 'EGRESS_DEPENDENCY_MISSING',
  DESTINATION_UNKNOWN: 'EGRESS_DESTINATION_UNKNOWN',
  PAYLOAD_TOO_LARGE: 'EGRESS_PAYLOAD_TOO_LARGE',
  RATE_LIMIT_EXCEEDED: 'EGRESS_RATE_LIMIT_EXCEEDED',
  NOT_AUTHORIZED: 'EGRESS_NOT_AUTHORIZED',
  TICKET_INVALID: 'EGRESS_TICKET_INVALID',
  TRANSPORT_FAILED: 'EGRESS_TRANSPORT_FAILED',
  CLASSIFICATION_UNKNOWN: 'EGRESS_CLASSIFICATION_UNKNOWN',
  CLASSIFICATION_UNRECORDED: 'EGRESS_CLASSIFICATION_UNRECORDED',
  CLASSIFIER_REQUIRED_IN_PRODUCTION: 'EGRESS_CLASSIFIER_REQUIRED_IN_PRODUCTION',
  CLASSIFICATION_SEALED: 'EGRESS_CLASSIFICATION_SEALED',
  REQUEST_INVALID: 'EGRESS_REQUEST_INVALID',
  TRANSPORT_ALREADY_BOUND: 'EGRESS_TRANSPORT_ALREADY_BOUND',
  // ‏`LIVE-90` ④ (‏`WL-730`): رميٌ من داخلِ البوابةِ نفسِها يُسمّى برمزٍ ثابتٍ ونصٍّ ثابت، ولا يخرجُ خامّاً.
  CLASSIFIER_FAILED: 'EGRESS_CLASSIFIER_FAILED',
  AUTHORIZATION_FAILED: 'EGRESS_AUTHORIZATION_FAILED',
  ATTEMPT_LOG_FAILED: 'EGRESS_ATTEMPT_LOG_FAILED',
  OUTCOME_LOG_FAILED: 'EGRESS_OUTCOME_LOG_FAILED',
  // ‏`LIVE-93` (‏`WL-734`): عنوانُ جهةٍ يحملُ شكلَ رمزِ Bot API يُرفَضُ قبلَ أيِّ قيدِ خروج.
  DESTINATION_SECRET_IN_URI: 'EGRESS_DESTINATION_SECRET_IN_URI',
});

/**
 * رموزُ ناقلِ `https` التي تعني **رفضاً قاطعاً قبلَ أيِّ بايت** (‏`I-2`): علامةُ سرٍّ خارجَ المسارِ أو
 * مزوِّدٌ غائبٌ أو قيمةٌ غيرُ صالحة. تُصنَّفُ رفضاً قبلَ السلكِ لا فشلَ نقلٍ محتملَ الوصول.
 */
const PRE_ATTEMPT_TRANSPORT_CODES = Object.freeze(
  new Set(['EGRESS_HTTPS_SECRET_UNAVAILABLE', 'EGRESS_HTTPS_SECRET_MISPLACED']),
);

const MAX_DECODE_ROUNDS = 8;
const BOT_TOKEN_IN_URI = /(?:^|[^A-Za-z0-9]|%(?:2f|5c))bot\d+(?::|%3a)/iu;

/**
 * ‏`LIVE-93`/`WL-734`: عنوانُ جهةٍ يحملُ شكلَ رمزِ Bot API (`/bot<أرقام>:<بقيّة>`) يُرفَضُ
 * **قبلَ أيِّ قيدِ خروجٍ**، لأنّ البوابةَ تكتبُ `uri` حرفيّاً في `egress.attempted`/`egress.sent`.
 * ولأنّ المسجَّلَ هو `uri` كلُّه لا `pathname` المُطبَّعَ وحدَه، يُفحَصُ الخامُّ كلُّه أيضاً:
 * عنوانٌ مثل `/bot<أرقام>:<سرّ>/../sendMessage` يُطبَّعُ مسارُه إلى `/sendMessage`، و`\` قد
 * تفصلُ مساراً يفهمُه `URL`، والاستعلامُ والجزءُ والمستخدمُ تُسجَّلُ كما هي. ويُفحَصُ معَ ذلك
 * `pathname` مفكوكَ الترميزِ مرّتَينِ وكلُّ مقطعٍ من مقاطعِه (لئلّا يُخفي `%3A` أو `%ZZ` مجاورٌ
 * الرمزَ)، وبلا حساسيةٍ لحالةِ `bot`. مضايقةُ مضيفٍ اسمُه `bot<أرقام>` مع منفذٍ مرفوضةٌ أيضاً:
 * الرفضُ الاحتياطيُّ المقصودُ أهونُ من تسجيلِ سرٍّ.
 * @param {string} uri
 * @returns {boolean}
 */
/**
 * فكُّ ترميزٍ **متسامحٌ** (`I-2` من مراجعة الدورة الثالثة، ثغرة `#9`): يفكُّ كلَّ `%XX` صالحٍ ويُبقي كلَّ
 * ترميزٍ غيرِ صالحٍ (`%ZZ`، `%` منفردة، `%FF` وحدَها) حرفيّاً كما هو، بدلَ إسقاطِ المقطعِ كلِّه.
 *
 * **العيبُ المقيس:** كانَ الفكُّ `decodeURIComponent` على المقطعِ كاملَه، فرميُ `URIError` لأجْلِ `%ZZ`
 * مجاورٍ يُسقِطُ فحصَ المقطعِ فلا يُرى السرُّ المُرمَّزُ فيه — أي أنّ ترميزاً معطوباً **يُخفي** مرشّحاً
 * مشبوهاً، وهو عكسُ الفشلِ المُغلَق. والفكُّ هنا لا يرمي أبداً: مقاطعُ `%XX` المتّصلةُ تُفكُّ كوحدةٍ
 * (لتبقى المحارفُ متعدّدةُ البايتِ صحيحة)، وما يفشلُ فكُّه يُقرَأُ بايتاً بايتاً بترميز UTF-8 متسامحٍ
 * (محارفُ الاستبدالِ لا تُخفي ما بعدَها). وفشلُ الاستقرارِ بعدَ `MAX_DECODE_ROUNDS` يبقى رفضاً احتياطياً.
 * @param {string} text
 * @returns {string}
 */
function decodeLeniently(text) {
  /** @type {string} */
  let out = '';
  let index = 0;
  while (index < text.length) {
    if (text[index] !== '%') {
      out += text[index];
      index += 1;
      continue;
    }
    /** @type {string[]} */
    const bytes = [];
    let cursor = index;
    while (
      cursor + 3 <= text.length &&
      text[cursor] === '%' &&
      /^[0-9A-Fa-f]{2}$/u.test(text.slice(cursor + 1, cursor + 3))
    ) {
      bytes.push(text.slice(cursor + 1, cursor + 3));
      cursor += 3;
    }
    if (bytes.length === 0) {
      // `%` منفردةٌ أو `%` قبلَ غيرِ hex: تبقى حرفيّةً فلا تُخفي ما بعدَها.
      out += '%';
      index += 1;
      continue;
    }
    const escaped = bytes.map((byte) => `%${byte}`).join('');
    try {
      out += decodeURIComponent(escaped);
    } catch {
      // بايتاتٌ لا تُشكِّلُ UTF-8 صالحاً: تُقرَأُ باستبدالٍ بدلَ إسقاطِ المقطع.
      out += Buffer.from(bytes.join(''), 'hex').toString('utf8');
    }
    index = cursor;
  }
  return out;
}

/**
 * ‏`LIVE-93`/`WL-734`: هل يحملُ العنوانُ شكلَ رمزِ Bot API (بعدَ فكِّ الترميزِ المتسامح)؟
 * @param {string} uri
 * @returns {boolean}
 */
function uriCarriesBotToken(uri) {
  /** @type {string | null} */
  let pathname = null;
  try {
    pathname = new URL(uri).pathname;
  } catch {
    // عنوانٌ لا يُحلُّه `URL` (مخطَّطٌ ناقصٌ أو فراغٌ) يُفحَصُ خامّاً **مفكوكَ الترميزِ أيضاً**:
    // الفكُّ أدناه لا يعتمدُ على `URL`، فتمريرُ الخامِّ وحدَه كان يُخفي سرّاً مُرمَّزاً (`%3A`) في
    // عنوانٍ غيرِ صالح (ثغرةُ `#9`، `I-2`). ولا مسارَ مُطبَّعاً هنا، فالمقطعُ يُؤخَذُ من الخام.
  }
  /** @type {string[]} */
  const candidates = pathname === null ? [uri] : [uri, pathname];
  /** ترميزٌ لم يستقرَّ بعدَ `MAX_DECODE_ROUNDS` جولةً: ما يخفيه غيرُ مرئيٍّ، فيُرفَضُ احتياطاً. */
  let unstable = false;
  /** @param {string} text */
  const addDecoded = (text) => {
    let current = text;
    for (let round = 0; round < MAX_DECODE_ROUNDS; round += 1) {
      const decoded = decodeLeniently(current);
      if (decoded === current) return;
      candidates.push(decoded);
      current = decoded;
    }
    unstable = true;
  };
  addDecoded(uri);
  if (pathname !== null) {
    addDecoded(pathname);
    for (const segment of pathname.split('/')) addDecoded(segment);
  }
  // ‏`F-04`: ترميزٌ متكرّرٌ (أربعٌ، ستٌّ، تسعُ مرّاتٍ) لا يُخفى بالاقتصارِ على جولتَين، وعدمُ
  // الاستقرارِ بعدَ ثمانٍ يُرفَضُ بدلَ تمريرِ نصٍّ لم يُفحَص.
  if (unstable) return true;
  return candidates.some((candidate) => BOT_TOKEN_IN_URI.test(candidate));
}

/**
 * مصدرُ التصنيفِ المسجَّلِ للمورد (‏`R5-B-05`). يُعيدُ التصنيفَ كما سُجِّلَ أو `null`
 * إن لم يُسجَّلِ المورد.
 * @typedef {{ classificationOf: (resourceId: string) => string | null | Promise<string | null> }} EgressClassifier
 */

/** أدنى ما يُقبَلُ من ادّعاءٍ بلا مصدرٍ يؤكِّدُه: المُنادي لا يُعلِنُ ما يملكُه عامّاً. */
const UNCONFIRMED_FLOOR = 'internal';

/** خطأ مُسمّى: البوابات والأتمتة تقرأ الرمز، والنص العربي للقارئ البشري. */
/**
 * `LIVE-84` (‏`WL-699`، مراجعةُ `9d6a9f2a` R-1): أصنافُ الأخطاءِ المدمجةُ **قائمةٌ مغلقة**؛ يُعرَفُ الصنفُ بهويّةِ
 * نموذجٍ في سلسلةِ الكائنِ لا بقراءةِ `constructor.name` منه (‏اسمٌ ذاتيٌّ في جسمِ JSON مرميٍّ أو صنفٌ اسمُه هو
 * السرّ). وما سواها `Other`. والأدواتُ ملتقَطةٌ عندَ التحميل.
 * @type {ReadonlyArray<[object, string]>}
 */
const BUILTIN_ERROR_CLASSES = Object.freeze(
  /** @type {Array<[object, string]>} */ ([
    [TypeError.prototype, 'TypeError'],
    [RangeError.prototype, 'RangeError'],
    [SyntaxError.prototype, 'SyntaxError'],
    [ReferenceError.prototype, 'ReferenceError'],
    [EvalError.prototype, 'EvalError'],
    [URIError.prototype, 'URIError'],
    [AggregateError.prototype, 'AggregateError'],
    ...(typeof globalThis.DOMException === 'function'
      ? /** @type {Array<[object, string]>} */ ([
          [globalThis.DOMException.prototype, 'DOMException'],
        ])
      : []),
    [Error.prototype, 'Error'],
  ]),
);
const getPrototypeOf = Reflect.getPrototypeOf;
const getOwnPropertyDescriptor = Reflect.getOwnPropertyDescriptor;

/**
 * `LIVE-84` (‏R-2): رموزُ أخطاءِ Node التي يُتوقَّعُ أن يرميَها عميلُ `https` — **قائمةٌ صريحةٌ مغلقة** لا نمط؛ وما
 * سواها `OTHER` (‏فلا يعبرُ `ERR_AKIAIOSFODNN7EXAMPLE`).
 */
const KNOWN_TRANSPORT_CODES = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ECONNABORTED',
  'ETIMEDOUT',
  'EPIPE',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EADDRNOTAVAIL',
  'ABORT_ERR',
  'CERT_HAS_EXPIRED',
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'ERR_TLS_CERT_ALTNAME_INVALID',
  'ERR_TLS_HANDSHAKE_TIMEOUT',
  'ERR_SSL_WRONG_VERSION_NUMBER',
  'ERR_SOCKET_CONNECTION_TIMEOUT',
  'ERR_INVALID_ARG_TYPE',
  'ERR_INVALID_ARG_VALUE',
  'ERR_INVALID_URL',
  'ERR_INVALID_HTTP_TOKEN',
  'ERR_INVALID_CHAR',
  'ERR_HTTP_INVALID_HEADER_VALUE',
  'ERR_HTTP_HEADERS_SENT',
  'ERR_UNESCAPED_CHARACTERS',
  'ERR_STREAM_DESTROYED',
  'ERR_STREAM_WRITE_AFTER_END',
]);

/**
 * مفتاحُ بصمةِ النصِّ لكلِّ عمليّة (‏N-2): `HMAC` لا `sha256` عارية، فلا تُعكَسُ البصمةُ خارجَ العمليّةِ بالتجريب
 * لنصٍّ قليلِ الإنتروبيا (‏مسبارُ `d02`: رقمٌ من أربعِ خاناتٍ استُرجِعَ من `sha256` في 14 ms). المفتاحُ لا يغادرُ
 * الوحدة. **حدٌّ معلَن:** البصمةُ تُطابِقُ تكرارَ النصِّ نفسِه داخلَ العمليّةِ وحدَها لا عبرَ العمليّات.
 */
const DIAGNOSTIC_KEY = randomBytes(32);

/**
 * `LIVE-89` (‏`WL-707`): رموزُ رفضِ `EnforcementPoint.verify` — **قائمةٌ صريحةٌ مغلقة**؛ نصُّ رفضِ `TICKET_INVALID`
 * يحملُ الرمزَ إن كانَ منها، وما سواه نصٌّ ثابت. فلا ينسخُ الرفضُ نصَّ خطأٍ حرّاً من نقطةِ التفويض (‏هشاشةٌ لا تسرّبٌ
 * مقيسٌ اليوم، والقائمةُ تُغلِقُها). والنصُّ يُقرأُ من وصفِ الخاصّيّةِ الذاتيّة، فلا يُنادى مُحصِّل.
 */
const KNOWN_VERIFY_CODES = new Set([
  'AUTHORIZATION_DECISION_MISSING',
  'AUTHORIZATION_DECISION_MALFORMED',
  'AUTHORIZATION_DECISION_FORGED',
  'AUTHORIZATION_DECISION_REUSED',
  'AUTHORIZATION_DECISION_EXPIRED',
  'AUTHORIZATION_DECISION_MISMATCH',
  'ROYAL_COMMAND_MISMATCH',
]);

/**
 * @param {unknown} error
 * @returns {string}
 */
export function verifyRefusalCode(error) {
  try {
    if ((error !== null && typeof error === 'object') || typeof error === 'function') {
      const desc = getOwnPropertyDescriptor(/** @type {object} */ (error), 'message');
      if (
        desc &&
        'value' in desc &&
        typeof desc.value === 'string' &&
        KNOWN_VERIFY_CODES.has(desc.value)
      ) {
        return desc.value;
      }
    }
  } catch {
    // قراءةٌ محروسة: وكيلٌ يرمي فخُّه يُعامَلُ كغيرِ المعروف.
  }
  return 'UNRECOGNIZED';
}

/**
 * `LIVE-84` (‏`WL-699`): تشخيصٌ آمنٌ لخطأِ ناقلٍ **غيرِ مسمّى** (‏ليس `EgressError`) — يُقيَّدُ في سجلِّ الرفضِ
 * وحدَه ولا يُعادُ إلى المُنادي. لا يحملُ النصَّ الخامّ ولا قيمةً يختارُها الرامي: الصنفُ من قائمةٍ مغلقةٍ بهويّةِ
 * النموذج (‏وإلّا `Other`، أو `typeof` لغيرِ الكائن)، والرمزُ من قائمةٍ صريحةٍ مغلقة (‏وإلّا `OTHER`)، والنصُّ
 * بصمةُ `HMAC` بمفتاحٍ للعمليّة. **وهي كلّيّة:** كلُّ قراءةٍ انعكاسيّةٍ محروسة (‏وكيلٌ يرمي فخُّه، `getter` يرمي)،
 * فلا ترمي أبداً ولا تُسقِطُ الرفض.
 * @param {unknown} error
 * @returns {{ errorClass: string, errorCode: string | null, messageHmac: string }}
 */
export function transportFailureDiagnostic(error) {
  /** @type {string} */
  let errorClass = typeof error;
  /** @type {string | null} */
  let errorCode = null;
  /** @type {string} */
  let text;
  const isObject = (error !== null && typeof error === 'object') || typeof error === 'function';
  try {
    if (isObject) {
      errorClass = 'Other';
      let proto = getPrototypeOf(/** @type {object} */ (error));
      for (let depth = 0; proto !== null && depth < 16; depth++) {
        const hit = BUILTIN_ERROR_CLASSES.find(([p]) => p === proto);
        if (hit) {
          errorClass = hit[1];
          break;
        }
        proto = getPrototypeOf(proto);
      }
    }
  } catch {
    errorClass = 'unreadable';
  }
  try {
    if (isObject) {
      // خاصّيّةٌ ذاتيّةٌ بقيمةٍ لا مُحصِّل: لا يُنادى `getter` يختارُه الرامي.
      const desc = getOwnPropertyDescriptor(/** @type {object} */ (error), 'code');
      if (desc && 'value' in desc && desc.value !== undefined) {
        errorCode =
          typeof desc.value === 'string' && KNOWN_TRANSPORT_CODES.has(desc.value)
            ? desc.value
            : 'OTHER';
      }
    }
  } catch {
    errorCode = 'OTHER';
  }
  try {
    if (isObject) {
      const desc = getOwnPropertyDescriptor(/** @type {object} */ (error), 'message');
      text = desc && 'value' in desc && typeof desc.value === 'string' ? desc.value : '';
    } else {
      text = typeof error === 'symbol' ? String(error.description ?? '') : String(error);
    }
  } catch {
    text = '';
  }
  /** @type {string} */
  let messageHmac;
  try {
    messageHmac = createHmac('sha256', DIAGNOSTIC_KEY)
      .update(text, 'utf8')
      .digest('hex')
      .slice(0, 16);
  } catch {
    messageHmac = '';
  }
  return { errorClass, errorCode, messageHmac };
}

/**
 * مراجعةُ `#2` الثالثة (‏`LIVE-90`): رموزُ رفضِ `EnforcementPoint.authorize` — **قائمةٌ صريحةٌ مغلقة** منقولةٌ من
 * `src/policy/enforcement-point.mjs` و`src/policy/engine.mjs`. فحصُ الشكلِ وحدَه كانَ يقبلُ نصّاً بشكلِ رمزٍ يحملُ
 * سرّاً (‏`TOKEN_ABC123…`)؛ والقائمةُ لا تقبلُ إلّا رمزاً معروفاً، وما سواه `DECISION_CODE_UNLISTED`. ورمزٌ جديدٌ في
 * نقطةِ التفويضِ يظهرُ هنا محجوباً حتّى يُضافَ صراحةً (‏إغلاقٌ عندَ الشكّ، والاختبارُ W730-16 يقارنُ القائمتين).
 *
 * مراجعةُ `#2` الرابعة: المجموعةُ **داخليّةٌ غيرُ مصدَّرة**. `Object.freeze(new Set(…))` لا يمنعُ `add`، فمجموعةٌ
 * مصدَّرةٌ كانت تُوسَّعُ من أيِّ وحدةٍ تستوردُها. والمصدَّرُ نسخةٌ مصفوفةٌ مجمَّدةٌ للقراءةِ وحدَها، والفحصُ بـ`has`
 * مأسورٍ عندَ التحميل، فلا يُغيِّرُه تعديلُ `Set.prototype.has` بعدَه (‏`W730-19`).
 */
const DECISION_CODES = new Set(
  /** @type {readonly string[]} */ ([
    'STATE_HALTED',
    'IDENTITY_GATE_REQUIRED',
    'IDENTITY_UNVERIFIED',
    'ACTOR_QUARANTINED',
    'LEGISLATION_CONFLICT_UNRESOLVED',
    'SOVEREIGN_COMMAND_VERIFIER_REQUIRED',
    'SOVEREIGN_COMMAND_UNVERIFIED',
    'SOVEREIGN_COMMAND_DIGEST_MALFORMED',
    'SOVEREIGN_COMMAND_REQUIRED',
    'SOVEREIGN_COMMAND_VERIFICATION_REQUIRED',
    'POLICY_UNKNOWN_ACTION',
    'POLICY_UNKNOWN_ROLE',
    'POLICY_DENY',
    'POLICY_NO_MATCH',
    'QUOTA_EXCEEDED',
    'QUOTA_MEASURE_UNDECLARED',
    'QUOTA_AMOUNT_UNMEASURED',
  ]),
);
/** `Set.prototype.has` و`Reflect.apply` مأسوران عندَ التحميل (‏مراجعةُ `#2` الخامسة: ترقيعُ `Reflect.apply` لاحقاً لا يُغيِّرُ الفحص). */
const setHas = Set.prototype.has;
const apply = Reflect.apply;
/** نسخةٌ للقراءة: مصفوفةٌ مجمَّدةٌ لا تُغيِّرُ المجموعةَ الداخليّة. */
export const KNOWN_DECISION_CODES = Object.freeze([...DECISION_CODES]);

/**
 * هل الرمزُ من القائمةِ المغلقة؟ نصٌّ أوّليٌّ فقط، ولا مُحصِّلَ يُنادى.
 * @param {unknown} code
 * @returns {code is string}
 */
export function isKnownDecisionCode(code) {
  return typeof code === 'string' && apply(setHas, DECISION_CODES, [code]) === true;
}
/** رمزُ القرارِ حينَ لا يكونُ من القائمةِ المغلقة. */
export const DECISION_CODE_UNLISTED = 'DECISION_CODE_UNLISTED';
/**
 * نصُّ السببِ الثابتُ في رسالةِ الرفضِ وقيدِه. سببُ نقطةِ التفويضِ نصٌّ حرٌّ (‏`QUOTA_EXCEEDED` يُضمِّنُه نصَّ خطأِ
 * مخزنِ الحصّة) فلا يُنسَخُ هنا بأيِّ شكلٍ ولا بعدَ تنقية؛ ويبقى في قيدِ `policy.decision` الذي تكتبُه نقطةُ التفويضِ
 * نفسُها (‏خارجَ هذه البوابة).
 */
export const DECISION_REASON_WITHHELD = 'سببُ نقطةِ التفويضِ محجوبٌ عن نصِّ الرفض (‏LIVE-90)';

/**
 * رمزُ قرارٍ آمنٌ للنصّ: `typeof` لا يُنادي فخّاً، والفحصُ على نصٍّ أوّليٍّ لا يُنادي `toString`.
 * @param {unknown} code
 * @returns {string}
 */
function decisionCodeText(code) {
  return isKnownDecisionCode(code) ? code : DECISION_CODE_UNLISTED;
}

export class EgressError extends Error {
  /**
   * علامةٌ خاصّة (‏`LIVE-84`، مراجعةُ `9d6a9f2a` B-1/N-1): «مسمّى» = بناه هذا المُنشئ. `#named in e` لا ينادي فخاخَ
   * وكيل (‏`Proxy`) ولا تُزوِّرُه `Object.create(EgressError.prototype)`، بخلافِ `instanceof`.
   */
  #named = true;

  /**
   * @param {unknown} candidate
   * @returns {candidate is EgressError}
   */
  static isNamed(candidate) {
    try {
      return typeof candidate === 'object' && candidate !== null && #named in candidate;
    } catch {
      return false;
    }
  }

  /**
   * `LIVE-90` (‏`WL-699`): القراءةُ الآمنةُ لخطأٍ عندَ حدٍّ متّجهٍ إلى الخارج (‏نتيجةُ قناةِ إشعار، خطأُ مُوائمِ استدلال).
   * المسمّى (‏بالعلامةِ لا بالشكل) يُقرأُ رمزُه ونصُّه من **وصفِ الخاصّيّةِ الذاتيّة** — لا يُنادى `getter` ولا فخُّ
   * وكيل؛ وما سواه `null`: نصُّه خامٌّ قد يحملُ سرّاً أو تفصيلاً داخليّاً (‏مسارَ ملفّ، نصَّ قاعدة)، فلا يُنسَخ.
   * ونصُّ المسمّى من ناقلِ `https` لا يحملُ نصّاً خامّاً في المسارِ غيرِ المتزامنِ منذُ `WL-707` (‏`LIVE-89`).
   * @param {unknown} candidate
   * @returns {{ code: string, text: string } | null}
   */
  static namedText(candidate) {
    if (!EgressError.isNamed(candidate)) return null;
    try {
      const own = (/** @type {string} */ key) => {
        const d = getOwnPropertyDescriptor(/** @type {object} */ (candidate), key);
        return d !== undefined && 'value' in d && typeof d.value === 'string' ? d.value : null;
      };
      const code = own('code');
      const text = own('message');
      return code === null || text === null ? null : { code, text };
    } catch {
      return null;
    }
  }

  /**
   * @param {string} code
   * @param {string} message
   * @param {Record<string, unknown>} [detail]
   */
  constructor(code, message, detail = {}) {
    super(message);
    this.name = 'EgressError';
    /** @type {string} */
    this.code = code;
    /** @type {Record<string, unknown>} */
    this.detail = detail;
  }
}

/**
 * @typedef {object} EgressDestination
 * @property {string} id معرّف الجهة كما تقرؤه السياسة في `context.destination`.
 * @property {string} uri العنوان المعلَن للجهة.
 * @property {string} purpose الغرض المعلَن؛ يُسجَّل مع كل نقل.
 * @property {string} [caFile] **مسارُ** جهةِ الإصدارِ الموثوقةِ لهذه الجهة (‏`WL-686`/S-5): جذرُ الثقةِ
 *   مربوطٌ بالجهةِ المسجَّلةِ لا يختارُه المُنادي.
 */

/**
 * @typedef {object} EgressRequest
 * @property {import('../policy/model.mjs').PolicyActor} actor
 * @property {string} destination
 * @property {string | Uint8Array} payload
 * @property {string} [classification] تصنيف البيانات: `public` أو `internal` أو `sensitive` أو `secret`.
 * @property {string} [resourceId] معرّف المورد المُخرَج؛ يُبنى منه مفتاح المورد.
 * @property {Record<string, unknown>} [context] سياق إضافي يُدمج في طلب التفويض.
 * @property {{ headers?: Record<string, string> } & Record<string, unknown>} [envelope] ظرفُ النقل
 *   (‏`WL-686`): ما يلزمُ الناقلَ وليس بياناتٍ — يُمرَّرُ إلى الناقلِ كما هو ولا يُكتَبُ في السجلّ.
 *   **وترويساتُه تُقاسُ مع الحمولة** لأنّها تخرجُ معها: ظرفٌ لا يُقاسُ قناةُ إخراجٍ بلا حدّ.
 */

/** حقولُ الظرفِ المعروفةُ وحدَها (‏`WL-686`/R-3)؛ وغيرُها رفضٌ لا تمريرٌ صامت. */
const ENVELOPE_FIELDS = new Set(['headers', 'expectedUri', 'caFile', 'signal', 'maxResponseBytes']);

/**
 * قيمةُ خاصّيّةٍ ذاتيّةٍ **بياناتٍ لا مُحصِّلاً** (‏R-3): المُحصِّلُ يُعيدُ قيمةً عندَ القياسِ وأخرى عندَ النقل.
 * @param {object} obj
 * @param {PropertyKey} key
 * @returns {{ ok: true, value: unknown } | { ok: false }}
 */
function ownDataValue(obj, key) {
  const d = Object.getOwnPropertyDescriptor(obj, key);
  if (d === undefined || !('value' in d)) return { ok: false };
  return { ok: true, value: d.value };
}

/**
 * لقطةٌ واحدةٌ للحمولةِ والظرف (‏`WL-686`/R-3، زمنُ الفحصِ وزمنُ الاستعمال): ما يُقاسُ ويُخصَمُ ويُسجَّلُ هو
 * **نفسُه** ما يُنقَل. الحمولةُ نصٌّ أو `Uint8Array` يُنسَخُ إلى `Buffer`؛ وغيرُهما (‏كائنٌ بـ`toString` متقلِّب) رفض.
 * والظرفُ نسخةٌ بلا نموذجٍ مجمَّدةٌ من خاصّيّاتٍ ذاتيّةٍ بياناتٍ لا مُحصِّلات، وترويساتُه نصوصٌ ذاتيّة.
 * @param {unknown} payload
 * @param {unknown} envelope
 * @returns {{ ok: true, payload: string | Buffer, envelope: Record<string, unknown> | undefined } | { ok: false, reason: string }}
 */
function snapshotOutgoing(payload, envelope) {
  /** @type {string | Buffer} */
  let body;
  if (typeof payload === 'string') body = payload;
  else if (payload instanceof Uint8Array) body = Buffer.from(payload);
  else
    return {
      ok: false,
      reason: 'الحمولةُ ليست نصّاً ولا Uint8Array؛ ما يُقاسُ يجبُ أن يكونَ ما يُنقَل.',
    };
  if (envelope === undefined) return { ok: true, payload: body, envelope: undefined };
  if (typeof envelope !== 'object' || envelope === null || Array.isArray(envelope)) {
    return { ok: false, reason: 'الظرفُ ليس كائناً.' };
  }
  /** @type {Record<string, unknown>} */
  const copy = Object.create(null);
  for (const key of Reflect.ownKeys(envelope)) {
    if (typeof key !== 'string' || !ENVELOPE_FIELDS.has(key)) {
      return { ok: false, reason: `حقلٌ غيرُ معروفٍ في الظرف: ${String(key)}` };
    }
    const read = ownDataValue(envelope, key);
    if (!read.ok) return { ok: false, reason: `حقلُ الظرفِ ${key} مُحصِّلٌ لا قيمة.` };
    if (read.value === undefined) continue;
    if (key === 'headers') {
      const headers = read.value;
      if (typeof headers !== 'object' || headers === null || Array.isArray(headers)) {
        return { ok: false, reason: 'ترويساتُ الظرفِ ليست كائناً.' };
      }
      /** @type {Record<string, string>} */
      const h = Object.create(null);
      for (const name of Reflect.ownKeys(headers)) {
        const v = typeof name === 'string' ? ownDataValue(headers, name) : { ok: false };
        if (!v.ok || typeof (/** @type {{ value: unknown }} */ (v).value) !== 'string') {
          return { ok: false, reason: `ترويسةٌ ليست نصّاً ذاتيّاً: ${String(name)}` };
        }
        h[/** @type {string} */ (name)] = /** @type {string} */ (
          /** @type {{ value: unknown }} */ (v).value
        );
      }
      copy.headers = Object.freeze(h);
    } else if (key === 'signal') {
      if (!(read.value instanceof globalThis.AbortSignal))
        return { ok: false, reason: 'إشارةُ الظرفِ ليست AbortSignal.' };
      copy.signal = read.value;
    } else if (key === 'maxResponseBytes') {
      if (typeof read.value !== 'number') return { ok: false, reason: 'حدُّ الردِّ ليس عدداً.' };
      copy.maxResponseBytes = read.value;
    } else {
      if (typeof read.value !== 'string')
        return { ok: false, reason: `حقلُ الظرفِ ${key} ليس نصّاً.` };
      copy[key] = read.value;
    }
  }
  return { ok: true, payload: body, envelope: Object.freeze(copy) };
}

// ── `EGRESS-R8` (‏`WL-692`): ناقلٌ مختومٌ لا يعملُ إلا من داخلِ `EgressGate.send` ──────────────
//
// **العيبُ:** `createHttpsEgressTransport` كانَ يُرجِعُ دالّةً تفتحُ مِقبساً، فمن ملكَها خرجَ بلا
// تفويضٍ ولا حصّةٍ ولا قيدِ محاولةٍ ولا حدِّ معدَّل؛ والحاجزُ `I14` ساكنٌ لا يمنعُ ذلك وقتَ التشغيل.
// **العلاجُ:** المصنعُ يُرجِعُ **مقبضاً مختوماً** لا يُنادى (‏كائنٌ مجمَّدٌ بلا سلوك)، والدالّةُ الحقيقيّةُ
// في **حقلٍ خاصٍّ** (‏`#impl`) لمقبضٍ من صنفٍ غيرِ مصدَّر؛ لا يقرؤه إلا بانيِ `EgressGate` عبرَ دالّتَين
// تُعرَّفانِ داخلَ الصنفِ نفسِه، فيحفظُها في حقلِه الخاصِّ (‏`#transport`) ولا ينادِيها إلا في `send` بعدَ
// التفويضِ وقيدِ المحاولة. والمقبضُ **يُربَطُ مرّةً واحدة**: بوابةٌ ثانيةٌ تُبنى به تُرفَضُ عندَ البناء
// (‏`EGRESS_TRANSPORT_ALREADY_BOUND`).
//
// **لماذا حقولٌ خاصّةٌ لا `WeakMap`** (‏مراجعةُ `WL-692`، M-1): `WeakMap.prototype.set`/`get` نموذجانِ عامّانِ
// يُبدَّلانِ قبلَ تحميلِ الوحدةِ أو بعدَه، فيلتقطُ المبدِّلُ الدالّةَ أو مدخلَها القابلَ للتعديل (‏فيُعيدُ
// `bound` إلى `false`). والحقلُ الخاصُّ وفحصُ `#impl in c` لا يمرّانِ بنموذجٍ عامٍّ يُبدَّل.
//
// **حدٌّ معلَن (‏لا يُخفى):** الختمُ يضمنُ أنّ مِقبسَ هذا الناقلِ لا يُفتَحُ إلا عبرَ `EgressGate.send`.
// ولا يضمنُ أنّ البوابةَ نفسَها صادقة: البوابةُ تثقُ بنقطةِ التفويضِ وبالسجلِّ المحقونَين، ومن استوردَ
// المصنعَ والبوابةَ بنى بوابةً بنقطةِ تفويضٍ مزيَّفةٍ فخرجَ (‏مسبارُ المراجعةِ p04). فصدقُ نقطةِ التفويضِ
// وحصرُ إصدارِ المقبضِ في جذرِ التركيبِ باقي `EGRESS-R8` المسجَّل ومعهما `LIVE-81` (‏لا `LIVE-83`: صفُّه
// ضابطُ الإيقافِ في `src/fence/effects.mjs`، حُسِمَ في `WL-704`)؛ ومَن يستوردُ
// `node:https` نفسَه فخارجَ هذه القدرة ويحرسُه الفحصُ الساكن (‏`I13`/`I14`/`R13`).

/** نموذجُ المقبضِ: بلا سلوكٍ ولا نداءٍ، ووسمُه للقارئِ وحدَه. */
const SEALED_TRANSPORT_PROTOTYPE = Object.freeze(
  Object.create(null, {
    [Symbol.toStringTag]: { value: 'SealedEgressTransport' },
  }),
);

/** @typedef {(record: { destination: EgressDestination, bytes: number, payload: string | Uint8Array, envelope?: Record<string, unknown> }) => Promise<unknown>} EgressTransportFn */

/** @type {(candidate: unknown) => boolean} */
let isSealedHandle;
/** @type {(candidate: unknown) => boolean} */
let isBoundHandle;
/** @type {(handle: object) => EgressTransportFn} */
let bindHandle;

/** صنفُ المقبضِ — غيرُ مصدَّر، ونموذجُ نسخِه يُستبدَلُ بنموذجٍ بلا سلوكٍ فلا يُبلَغُ بانيه. */
class SealedTransportHandle {
  /** @type {EgressTransportFn} */
  #impl;
  #bound = false;

  /**
   * @param {EgressTransportFn} impl
   * @param {string} label
   */
  constructor(impl, label) {
    this.#impl = impl;
    Object.defineProperty(this, 'label', { value: label, enumerable: true });
    Object.setPrototypeOf(this, SEALED_TRANSPORT_PROTOTYPE);
    Object.freeze(this);
  }

  static {
    isSealedHandle = (c) => typeof c === 'object' && c !== null && #impl in c;
    isBoundHandle = (c) => isSealedHandle(c) && /** @type {SealedTransportHandle} */ (c).#bound;
    bindHandle = (h) => {
      const handle = /** @type {SealedTransportHandle} */ (h);
      if (handle.#bound) {
        throw new EgressError(
          EGRESS_ERRORS.TRANSPORT_ALREADY_BOUND,
          'الناقلُ المختومُ مربوطٌ ببوابةٍ أخرى: المقبضُ يُربَطُ مرّةً واحدة، فلا يلتقطُ بانٍ ثانٍ ناقلَ جذرِ التركيب (‏`EGRESS-R8`).',
        );
      }
      handle.#bound = true;
      return handle.#impl;
    };
  }
}

/**
 * يختمُ دالّةَ نقلٍ في مقبضٍ لا يُنادى إلا من داخلِ `EgressGate`. الدالّةُ لا تُرَدُّ ولا تُقرأُ بعدَ
 * الختم؛ ومَن يختمُ دالّةً يملكُها لا يكسبُ بذلك قدرةً لم تكن له.
 * @param {EgressTransportFn} impl
 * @param {string} [label] وسمٌ للقارئِ في الأخطاء
 * @returns {Readonly<{ label: string }>}
 */
export function sealEgressTransport(impl, label = 'transport') {
  if (typeof impl !== 'function') {
    throw new EgressError(
      EGRESS_ERRORS.DEPENDENCY_MISSING,
      'لا يُختَمُ ناقلٌ ليس دالّة: المقبضُ المختومُ بلا ناقلٍ بوابةٌ لا تنقلُ أو تنقلُ ما لا يُعرَف.',
    );
  }
  return /** @type {Readonly<{ label: string }>} */ (
    /** @type {unknown} */ (new SealedTransportHandle(impl, String(label)))
  );
}

/**
 * هل المُرشَّحُ مقبضٌ مختومٌ صادرٌ عن `sealEgressTransport`؟ الشكلُ لا يكفي: الفحصُ علامةُ حقلٍ خاصٍّ
 * (‏`#impl in c`)، فلا يُزوِّرُه نسخٌ ولا وكيلٌ (‏Proxy) ولا `Object.create` ولا تبديلُ نموذجٍ عامّ.
 * @param {unknown} candidate
 * @returns {boolean}
 */
export function isSealedEgressTransport(candidate) {
  return isSealedHandle(candidate);
}

export class EgressGate {
  /** علامةٌ خاصّةٌ لا تُزوَّر (‏`WL-686`/S-1): `Object.create(EgressGate.prototype)` لا يحملُها. */
  #genuine = true;

  /** @type {Map<string, EgressDestination>} سجلُّ الجهاتِ — خاصٌّ لا يُعادُ توجيهُه بعدَ البناء. */
  #destinations = new Map();

  // R-1 (‏`WL-686`، إعادةُ المراجعةِ الأمنيّة): **كلُّ** اعتماديّةٍ وحالةٍ خاصّة. `Object.freeze(this)` سطحيٌّ؛
  // فحقلٌ عامٌّ يحملُ كائناً (‏نقطةَ التفويضِ أو السجلَّ أو خريطةَ المحاولات) كانَ يُبدَّلُ ما بداخلِه بعدَ البناء
  // فيخرجُ من بوابةٍ حقيقيّةٍ بلا تفويضٍ ولا حصّةٍ ولا أثر. والحقلُ الخاصُّ لا يبلغُه من يحملُ البوابة.
  /** @type {EgressClassifier | null} */ #classifier;
  /** @type {import('../data/classification.mjs').ClassificationLattice} */ #lattice;
  /** @type {import('../policy/enforcement-point.mjs').EnforcementPoint} */ #enforcementPoint;
  /** @type {{ append: (type: string, actor: string, payload: object) => unknown }} */ #log;
  /** @type {{ append: (type: string, actor: string, payload: object) => unknown }} سجلُّ قيدِ المحاولة: `appendSealed` إن وُجِد وإلا `append` (‏`WL-691`/B1) */ #attemptLog;
  /** @type {(record: { destination: EgressDestination, bytes: number, payload: string | Uint8Array, envelope?: Record<string, unknown> }) => Promise<unknown>} */ #transport;
  /** @type {import('../governance/quarantine.mjs').QuarantineReporter | null} */ #quarantine;
  /** @type {number} */ #callsPerWindow;
  /** @type {number} */ #windowMs;
  /** @type {number} */ #maxPayloadBytes;
  /** @type {() => Date} */ #now;
  /** @type {Map<string, number[]>} أوقاتُ المحاولاتِ لكلِّ فاعلٍ داخلَ النافذة */
  #attempts = new Map();

  /**
   * هل هذا الكائنُ بوابةٌ بنتْها هذه الوحدةُ فعلاً؟ (‏`WL-686`/S-1). `instanceof` يقرأُ سلسلةَ النموذجِ
   * وحدَها فيَعبُرُه كائنٌ مُحاكٍ؛ والعلامةُ الخاصّةُ لا يحملُها إلا ما مرَّ بالمُنشئ.
   * @param {unknown} candidate
   * @returns {candidate is EgressGate}
   */
  static isGenuine(candidate) {
    return typeof candidate === 'object' && candidate !== null && #genuine in candidate;
  }

  /**
   * @param {{ enforcementPoint?: import('../policy/enforcement-point.mjs').EnforcementPoint, log?: { append: (type: string, actor: string, payload: object) => unknown }, transport?: ((record: { destination: EgressDestination, bytes: number, payload: string | Uint8Array, envelope?: Record<string, unknown> }) => Promise<unknown>) | Readonly<{ label: string }>, destinations?: readonly EgressDestination[], quarantine?: import('../governance/quarantine.mjs').QuarantineReporter | null, classifier?: EgressClassifier | null, lattice?: import('../data/classification.mjs').ClassificationLattice, env?: NodeJS.ProcessEnv, callsPerWindow?: number, windowMs?: number, maxPayloadBytes?: number, now?: () => Date }} [deps]
   */
  constructor({
    enforcementPoint,
    log,
    transport,
    destinations = [],
    quarantine = null,
    classifier = null,
    lattice,
    env = process.env,
    callsPerWindow = DEFAULT_CALLS_PER_WINDOW,
    windowMs = DEFAULT_WINDOW_MS,
    maxPayloadBytes = DEFAULT_MAX_PAYLOAD_BYTES,
    now,
  } = {}) {
    const sealed = isSealedHandle(transport);
    if (!enforcementPoint || !log || (typeof transport !== 'function' && !sealed)) {
      throw new EgressError(
        EGRESS_ERRORS.DEPENDENCY_MISSING,
        'بوابة الخروج تحتاج نقطة تفويض وسجلاً وناقلاً: بوابةٌ بلا أحدها تسمح بالخروج بلا قرار أو بلا أثر.',
      );
    }
    if (sealed && isBoundHandle(transport)) {
      throw new EgressError(
        EGRESS_ERRORS.TRANSPORT_ALREADY_BOUND,
        'الناقلُ المختومُ مربوطٌ ببوابةٍ أخرى: المقبضُ يُربَطُ مرّةً واحدة، فلا يلتقطُ بانٍ ثانٍ ناقلَ جذرِ التركيب (‏`EGRESS-R8`).',
      );
    }
    // R5-B-05: بلا مُصنِّفٍ يَصيرُ التصنيفُ قولَ المُنادي، فلا يُبنى ذلك في الإنتاج.
    // والإنتاجُ من البيئةِ المحقونةِ ومن العمليّةِ معاً — الحقنُ لا يُطفِئُ حدّاً.
    if (
      classifier === null &&
      (isProductionRuntime(env) || (env !== process.env && isProductionRuntime(process.env)))
    ) {
      throw new EgressError(
        EGRESS_ERRORS.CLASSIFIER_REQUIRED_IN_PRODUCTION,
        'بوابة الخروج في الإنتاج تحتاج مُصنِّفاً يقرأ التصنيف المسجَّل للمورد؛ بغيره يُخرَجُ الحسّاسُ بإعلانه عامّاً.',
      );
    }
    this.#classifier = classifier;
    this.#lattice = lattice ?? loadClassificationLattice();
    this.#enforcementPoint = enforcementPoint;
    // B1 (‏إعادةُ مراجعةِ WL-691 على `1c29bb40`): مصرِفُ الختمِ (‏`createSealedEventSink`) يُرجِعُ `append` بعدَ
    // الإدراجِ في طابورِه لا بعدَ الختم، فقيدُ المحاولةِ عبرَه لا يسبقُ النقلَ دواماً، وفشلُ ختمِه لا يظهرُ إلا
    // عندَ `drain`. فسجلٌّ له `drain` بلا `appendSealed` يُرفَضُ عندَ البناء؛ وسجلٌّ له `appendSealed` يُختَمُ
    // قيدُ محاولتِه به ويُنتظَر. **حدٌّ معلَن (‏N-2):** الكشفُ بشكلِ السجلّ؛ محوِّلٌ مؤجَّلٌ بلا `drain` ولا `appendSealed`
    // لا يُكشَف — ولا يوجدُ في `src/` اليوم، ويُراجَعُ عندَ تركيبِ `LIVE-81`.
    const sealedLog = /** @type {{ drain?: unknown, appendSealed?: unknown }} */ (log);
    if (typeof sealedLog.drain === 'function' && typeof sealedLog.appendSealed !== 'function') {
      throw new EgressError(
        EGRESS_ERRORS.DEPENDENCY_MISSING,
        'سجلُّ بوابةِ الخروجِ مصرِفٌ مؤجَّلُ الختم (‏`drain` بلا `appendSealed`): قيدُ المحاولةِ عبرَه لا يدومُ قبلَ النقل. مرِّرْ `sealedAudit(log)` (‏يُختَمُ به قيدُ المحاولةِ ويُنتظَر، والخاتمتانِ مرتَّبتانِ بعدَه) أو سجلّاً متزامناً؛ والسجلُّ المختومُ الخامُ يرفضُ `append` المتزامنَ عندَ الخاتمةِ بعدَ النقل.',
      );
    }
    this.#log = log;
    const appendSealed = sealedLog.appendSealed;
    this.#attemptLog =
      typeof appendSealed === 'function'
        ? {
            append: (
              /** @type {string} */ type,
              /** @type {string} */ actor,
              /** @type {object} */ payload,
            ) =>
              /** @type {(type: string, actor: string, payload: object) => unknown} */ (
                appendSealed
              ).call(log, type, actor, payload),
          }
        : log;
    this.#quarantine = quarantine;
    this.#callsPerWindow = callsPerWindow;
    this.#windowMs = windowMs;
    this.#maxPayloadBytes = maxPayloadBytes;
    this.#now = now ?? (() => new Date());
    for (const destination of destinations) {
      // ‏`LIVE-93`/`WL-734`: لا تُسجَّلُ جهةٌ مسارُها يحملُ شكلَ رمزِ Bot API — البوابةُ تكتبُ العنوانَ
      // في قيدِ المحاولةِ والإرسال، فالتسجيلُ نفسُه يجعلُ السجلَّ حاملاً للسرّ. والرفضُ **قبل** `bindHandle`
      // فلا تستهلكُ بوابةٌ مرفوضةٌ مقبضاً مختوماً (‏`EGRESS-R8`). والرسالةُ بالمعرِّفِ وحدَه، لا بالعنوان.
      if (uriCarriesBotToken(destination.uri)) {
        throw new EgressError(
          EGRESS_ERRORS.DESTINATION_SECRET_IN_URI,
          `الجهة «${destination.id}» تحمل رمز بوت في مسار عنوانها؛ ولا تُسجَّل جهةٌ يُكتَب عنوانها في سجل الخروج.`,
        );
      }
      // نسخةٌ مجمَّدةٌ لا مرجعُ المُنادي: تعديلُ القائمةِ بعدَ البناءِ لا يُعيدُ توجيهَ جهةٍ مأذونة.
      // R-6: نسخةٌ بلا نموذج — حقلٌ غائبٌ (‏`caFile`) لا يُقرأُ من `Object.prototype` ملوَّثاً.
      this.#destinations.set(
        destination.id,
        Object.freeze(Object.assign(Object.create(null), destination)),
      );
    }
    // `EGRESS-R8`: الربطُ آخرَ البناء، فبوابةٌ رُفِضَ بناؤها قبلَه لا تستهلكُ المقبض.
    this.#transport = sealed
      ? bindHandle(/** @type {object} */ (transport))
      : /** @type {EgressTransportFn} */ (transport);
    // S-1 (‏`WL-686`): لا ناقلَ ولا نقطةَ تفويضٍ ولا سجلَّ يُستبدَلُ بعدَ البناء، ولا `send` خاصٌّ يُلصَقُ بالنسخة.
    Object.freeze(this);
  }

  /**
   * عنوانُ جهةٍ مسجَّلةٍ للقراءةِ وحدَها (‏`WL-686`/L2): يُتيحُ للمُنادي أن يرفضَ مخالفةَ العنوانِ
   * **قبلَ** التفويضِ (‏فلا تُخصَمُ حصّةٌ ولا تُستهلَكُ تذكرةٌ لخروجٍ لن يقع). والجهةُ غيرُ المسجَّلةِ
   * `undefined` — ورفضُها يبقى للبوابةِ نفسِها في `send` بسجلِّه.
   * @param {string} id
   * @returns {string | undefined}
   */
  destinationUri(id) {
    return this.#destinations.get(id)?.uri;
  }

  /**
   * جذرُ الثقةِ المربوطُ بجهةٍ مسجَّلةٍ للقراءةِ وحدَها (‏`WL-686`/S-5): يُتيحُ للمُنادي أن يرفضَ ظرفاً يُعلِنُ
   * جهةَ إصدارٍ غيرَ المربوطةِ **قبلَ** التفويض، كما يفعلُ بالعنوان. والناقلُ يرفضُه كذلك دفاعاً ثانياً.
   * @param {string} id
   * @returns {string | undefined}
   */
  destinationCaFile(id) {
    return this.#destinations.get(id)?.caFile;
  }

  /**
   * يقيس الحمولة بالبايت لا بالمحارف: المحرف العربي بايتان أو ثلاثة، وقياسه
   * محرفاً يجعل الحدّ المعلَن أكبر من الحقيقة.
   * @param {string | Uint8Array} payload
   * @returns {number}
   */
  static sizeOf(payload) {
    if (payload instanceof Uint8Array) return payload.byteLength;
    return Buffer.byteLength(String(payload ?? ''), 'utf8');
  }

  /**
   * حجمُ ترويساتِ الظرفِ بالبايت (‏`WL-686`): الاسمُ والقيمةُ معاً، لأنّ كليهما يخرج.
   * @param {EgressRequest['envelope']} envelope
   * @returns {number}
   */
  static envelopeSizeOf(envelope) {
    const headers = envelope?.headers;
    if (headers === undefined || headers === null) return 0;
    let total = 0;
    for (const [key, value] of Object.entries(headers)) {
      total += Buffer.byteLength(key, 'utf8') + Buffer.byteLength(String(value ?? ''), 'utf8');
    }
    return total;
  }

  /**
   * يسجّل محاولة ويعيد عددها في النافذة الجارية.
   * @param {string} actorId
   * @returns {number}
   */
  #countAttempt(actorId) {
    const nowMs = this.#now().getTime();
    const cutoff = nowMs - this.#windowMs;
    const previous = (this.#attempts.get(actorId) ?? []).filter((at) => at > cutoff);
    previous.push(nowMs);
    this.#attempts.set(actorId, previous);
    return previous.length;
  }

  /**
   * يرفض ويسجّل ويُبلّغ الحجر. الرفض حدثٌ في السجل لا استثناءٌ صامت.
   * @param {string} code
   * @param {string} message
   * @param {{ actorId: string, destination: string, bytes: number, classification: string, attemptId?: string, afterAttempt?: boolean }} facts
   * `LIVE-27` / `R10-F-04` (‏`WL-309`): الإشارةُ تُنتظَرُ حتّى يُختَمَ قيدُها (‏`reportAwaitingSeal`)
   * قبلَ رفعِ الرفض، فلا يُرَدُّ الإبلاغُ على الحاجبِ الإنتاجيِّ ولا يحلُّ محلَّ الرفضِ الأصليّ.
   * يُعيدُ الخطأَ المُسمّى ولا يرميه، والمُنادي يرميه (‏`throw await this.#refuse(…)`)، كي يبقى
   * الرفضُ `throw` ظاهراً في موضعِه ويُضيِّقُ النوعَ بعدَه.
   * @param {Record<string, unknown>} [ledgerOnly] حقائقُ للسجلِّ وحدَه لا تُعادُ إلى المُنادي (‏`LIVE-84`)
   * @returns {Promise<EgressError>}
   */
  async #refuse(code, message, facts, ledgerOnly = {}) {
    // ‏`LIVE-90` ④ (‏`WL-730`): سجلٌّ أو حاجبٌ يرمي عندَ قيدِ الرفضِ لا يُبدِّلُ الرفضَ المسمّى برميٍ خامّ. يبقى الرمزُ
    // والنصُّ كما هما، ويُعلَنُ للمُنادي أنّ القيدَ لم يُكتَب (‏`refusalRecorded: false`) أو أنّ الإبلاغَ لم يُختَم
    // (‏`quarantineReported: false`) — على نمطِ `refusalRecorded` في بوابةِ الاستدلال (‏`WL-724`). لا نصَّ خامّاً.
    /** @type {Record<string, unknown>} */
    const outcome = { ...facts };
    // مراجعةُ `#2` الخامسة: القيدُ **يُنتظَر** كقيدِ المحاولة — سجلٌّ يُعيدُ وعداً مرفوضاً يُقرأُ فشلاً
    // (‏`refusalRecorded: false`) ولا يبقى رفضاً غيرَ معالَجٍ بنصِّه الخامّ.
    try {
      await this.#log.append('egress.refused', facts.actorId, {
        code,
        reason: message,
        ...facts,
        ...ledgerOnly,
      });
    } catch {
      outcome.refusalRecorded = false;
    }
    if (this.#quarantine !== null) {
      try {
        await reportAwaitingSeal(this.#quarantine, {
          kind: 'egress-refused',
          subject: facts.actorId,
          detail: { code, destination: facts.destination, bytes: facts.bytes },
        });
      } catch {
        outcome.quarantineReported = false;
      }
    }
    return new EgressError(code, message, outcome);
  }

  /**
   * R5-B-05: التصنيفُ الفعليُّ **أعلى الاثنين** — ادّعاءُ المُنادي والمسجَّلُ للمورد —
   * لا ادّعاءُ المُنادي وحدَه. فالادّعاءُ يرفعُ ولا يُخفِّضُ: `sensitive` مسجَّلٌ
   * يُعلَنُ `public` يبقى `sensitive`. وبلا مُصنِّفٍ لا ينزلُ الادّعاءُ دونَ
   * `internal`. ويُعادُ النصُّ **بهجائِه** (‏`secret` يبقى `secret`) لأنّ السياسةَ
   * تُطابِقُ الهجاءَ؛ والرتبةُ من السلّمِ بمترادفاتِه.
   * @param {string} claimed
   * @param {string} resourceId
   * @param {{ actorId: string, destination: string, bytes: number, classification: string }} facts
   * @returns {Promise<string>}
   */
  async #effectiveClassification(claimed, resourceId, facts) {
    const claimedRank = this.#lattice.rank(claimed);
    if (claimedRank < 0) {
      throw await this.#refuse(
        EGRESS_ERRORS.CLASSIFICATION_UNKNOWN,
        `التصنيف «${claimed}» غير معروف في سلّم التصنيف؛ مجهولٌ لا يُقرأ عامّاً.`,
        facts,
      );
    }
    /** @type {string} */
    let baseline = UNCONFIRMED_FLOOR;
    if (this.#classifier !== null) {
      // ‏`LIVE-90` ④ (‏`WL-730`): رميُ المصنِّفِ (‏قاعدةٌ قد تحملُ رسالتُها كلمةَ مرور) لا يخرجُ خامّاً؛ رفضٌ مسمّى بنصٍّ
      // ثابت، وتشخيصٌ آمنٌ للسجلِّ وحدَه. وقراءةُ الرتبةِ داخلَ الحراسةِ: قيمةٌ مسجَّلةٌ غريبةٌ ترمي عندَ قراءتِها مثلُه.
      /** @type {unknown} */
      let recorded;
      /** @type {number} */
      let recordedRank = -1;
      /** @type {unknown} */
      let classifierError = null;
      let classifierThrew = false;
      try {
        recorded = await this.#classifier.classificationOf(resourceId);
        if (typeof recorded === 'string') recordedRank = this.#lattice.rank(recorded);
      } catch (error) {
        classifierThrew = true;
        classifierError = error;
      }
      if (classifierThrew) {
        throw await this.#refuse(
          EGRESS_ERRORS.CLASSIFIER_FAILED,
          `تعذّرت قراءةُ التصنيفِ المسجَّلِ للمورد «${resourceId}»: خطأُ مصنِّفٍ غيرُ مسمّى (‏نصُّه محجوبٌ، LIVE-90)؛ لا يُخرَجُ ما لا يُعرَفُ تصنيفُه.`,
          facts,
          { diagnostic: transportFailureDiagnostic(classifierError) },
        );
      }
      if (recorded === null || recorded === undefined) {
        throw await this.#refuse(
          EGRESS_ERRORS.CLASSIFICATION_UNRECORDED,
          `المورد «${resourceId}» بلا تصنيفٍ مسجَّل؛ لا يُخرَجُ ما لا يُعرَف تصنيفُه بقول المُنادي.`,
          facts,
        );
      }
      if (recordedRank < 0) {
        // ‏`WL-730`: القيمةُ المسجَّلةُ تُنسَخُ نصّاً إن كانت نصّاً وحدَه؛ غيرُ النصِّ لا يُحوَّلُ (‏`String()` ينادي
        // `toString` ذاتيّاً قد يرمي أو يحملُ سرّاً).
        const shown = typeof recorded === 'string' ? recorded : `(‏${typeof recorded})`;
        throw await this.#refuse(
          EGRESS_ERRORS.CLASSIFICATION_UNKNOWN,
          `التصنيف المسجَّل «${shown}» للمورد «${resourceId}» غير معروف في سلّم التصنيف.`,
          facts,
        );
      }
      baseline = /** @type {string} */ (recorded);
    }
    return claimedRank >= this.#lattice.rank(baseline) ? claimed : baseline;
  }

  /**
   * المسار الوحيد للخروج الخارجي.
   * @param {EgressRequest} request
   * @returns {Promise<{ bytes: number, destination: string, policyId: string | null, result: unknown }>}
   */
  async send(request) {
    // R-3: كلُّ حقلٍ من الطلبِ يُقرأُ **مرّةً واحدة**، والحمولةُ والظرفُ لقطةٌ يُقاسُ منها ويُنقَلُ هي.
    const {
      actor: requestActor,
      destination: destinationId,
      classification: requestClassification,
      resourceId: requestResourceId,
      context: requestContext,
      payload: rawPayload,
      envelope: rawEnvelope,
    } = request;
    const actor = /** @type {{ id?: unknown }} */ (requestActor ?? {});
    const actorId = typeof actor.id === 'string' ? actor.id : 'unknown';
    const claimed = requestClassification ?? UNCONFIRMED_FLOOR;
    const snapshot = snapshotOutgoing(rawPayload, rawEnvelope);
    if (!snapshot.ok) {
      throw await this.#refuse(EGRESS_ERRORS.REQUEST_INVALID, snapshot.reason, {
        actorId,
        destination: String(destinationId),
        bytes: 0,
        classification: String(claimed),
      });
    }
    const { payload, envelope } = snapshot;
    const bytes = EgressGate.sizeOf(payload) + EgressGate.envelopeSizeOf(envelope);
    const facts = { actorId, destination: destinationId, bytes, classification: claimed };

    const destination = this.#destinations.get(destinationId);
    if (destination === undefined) {
      throw await this.#refuse(
        EGRESS_ERRORS.DESTINATION_UNKNOWN,
        `الجهة «${destinationId}» غير معلَنة في سجل الجهات؛ الخروج إلى جهة غير معلَنة ممنوع ولو كان الفاعل مأذوناً بالخروج.`,
        facts,
      );
    }
    // ‏`LIVE-93`/`WL-734`: دفاعٌ ثانٍ عندَ الإرسال، **قبل** الحجمِ وحدِّ المعدَّلِ والتفويضِ وقيدِ
    // المحاولة. (‏`REQUEST_INVALID` يسبقُه لأنه يفحصُ شكلَ الطلبِ نفسَه؛ فالضمانُ: لا محاولةَ محسوبةٌ
    // ولا تذكرةُ تفويضٍ تُستهلَكُ ولا `egress.attempted`/`egress.sent`؛ والرفضُ نفسُه يُقيَّدُ
    // `egress.refused` بالمعرِّفِ وحدَه بلا عنوان.) والرسالةُ بالمعرِّفِ وحدَه.
    if (uriCarriesBotToken(destination.uri)) {
      throw await this.#refuse(
        EGRESS_ERRORS.DESTINATION_SECRET_IN_URI,
        `الجهة «${destination.id}» تحمل رمز بوت في مسار عنوانها؛ والخروج إليها ممنوع قبل أي قيد أو تفويض.`,
        facts,
      );
    }
    if (bytes > this.#maxPayloadBytes) {
      throw await this.#refuse(
        EGRESS_ERRORS.PAYLOAD_TOO_LARGE,
        `الحمولة ${bytes} بايت وحدّ الحِزمة ${this.#maxPayloadBytes}؛ حِزمةٌ فوق الحدّ تُرفض قبل التفويض فلا تُخصم حصّة على مرفوض.`,
        facts,
      );
    }
    const attempts = this.#countAttempt(actorId);
    if (attempts > this.#callsPerWindow) {
      throw await this.#refuse(
        EGRESS_ERRORS.RATE_LIMIT_EXCEEDED,
        `تجاوز الفاعل ${actorId} حدّ المعدّل: ${attempts} محاولة في ${this.#windowMs} مللي ثانية والحدّ ${this.#callsPerWindow}.`,
        facts,
      );
    }

    const resourceId = requestResourceId ?? destination.id;
    const classification = await this.#effectiveClassification(claimed, resourceId, facts);
    facts.classification = classification;
    const policyRequest = {
      actor: requestActor,
      action: EGRESS_ACTION,
      resource: { type: 'data', id: resourceId, classification },
      context: { ...(requestContext ?? {}), destination: destination.id, bytes },
    };
    // قناةُ القياسِ منفصلةٌ عن السياقِ (‏`R6-A-02`): `bytes` هنا هو الحجمُ الذي
    // قاسته البوابةُ من الحمولةِ نفسِها، فيُخصمُ من `egress-bytes` بالبايتِ كما
    // أُعلنَ الحدُّ. وإبقاؤه في السياقِ للسياساتِ لا يجعلُه مصدرَ الخصمِ: سياقٌ
    // يملكُه المُنادي لا يُخصمُ منه.
    // ‏`LIVE-90` ④ (‏`WL-730`): رميُ `authorize` (‏مراقبٌ أو سجلٌّ أو مخزنُ حصّةٍ داخلَها) لا يخرجُ خامّاً، وقرارٌ
    // لا يُقرأُ شكلُه مثلُه. تُقرأُ حقولُ القرارِ **مرّةً واحدة** داخلَ الحراسة، والإذنُ `allowed === true` وحدَه.
    /** @type {{ allowed: boolean, code: string | null, reason: string | null, policyId: string | null }} */
    let decision;
    /** @type {string | null | undefined} */
    let token;
    /** @type {unknown} */
    let authorizeError = null;
    let authorizeThrew = false;
    try {
      const authorized = await this.#enforcementPoint.authorize(policyRequest, {
        measured: { bytes },
      });
      const raw = authorized.decision;
      token = authorized.token;
      // مراجعةُ `#2` (‏حاجبةٌ، ثمّ الثالثة): الرمزُ يُحوَّلُ **هنا داخلَ الحراسة**، فكائنٌ بـ`toString`/`Symbol.toPrimitive`
      // عدائيٍّ لا يُنادى أصلاً. الرمزُ من قائمةٍ مغلقةٍ وإلّا `DECISION_CODE_UNLISTED`؛ والسببُ **لا يُقرأُ** أصلاً (‏نصٌّ ثابت).
      // و`policyId` نصٌّ أوّليٌّ أو `null` (‏حدٌّ معلَن: لا يُطابَقُ بسياساتِ الحزمة).
      // مراجعةُ `#2` الخامسة (‏حاجبة): كلُّ حقلٍ يُقرأُ **مرّةً واحدةً** في متغيّرٍ محلّي؛ فمُحصِّلٌ يُعيدُ نصّاً للفحصِ
      // ثمّ كائناً للنسخِ لا يُدخِلُ الكائنَ السجلَّ ولا قيمةَ الإرجاع.
      const allowed = raw.allowed;
      const code = raw.code;
      const policyId = raw.policyId;
      decision = {
        allowed: allowed === true,
        code: decisionCodeText(code),
        reason: DECISION_REASON_WITHHELD,
        policyId: typeof policyId === 'string' ? policyId : null,
      };
    } catch (error) {
      authorizeThrew = true;
      authorizeError = error;
      decision = { allowed: false, code: null, reason: null, policyId: null };
    }
    if (authorizeThrew) {
      throw await this.#refuse(
        EGRESS_ERRORS.AUTHORIZATION_FAILED,
        'تعذّرَ التفويض: خطأٌ غيرُ مسمّى من نقطةِ التفويض (‏نصُّه محجوبٌ، LIVE-90)؛ لا خروجَ بلا قرار.',
        facts,
        { diagnostic: transportFailureDiagnostic(authorizeError) },
      );
    }
    if (!decision.allowed) {
      throw await this.#refuse(
        EGRESS_ERRORS.NOT_AUTHORIZED,
        `التفويض رفض الخروج برمز ${decision.code}: ${decision.reason}`,
        facts,
      );
    }

    // R5-B-05: المرتبةُ المختومةُ (‏`sovereign`) لا تخرجُ ولو أذِنَت السياسة. فسياسةُ
    // `pol:deny-egress-of-sensitive` تُطابِقُ الهجاءَ `sensitive`/`secret` لا الاسمَ
    // القانونيَّ `sovereign`، فتصنيفٌ مسجَّلٌ باسمِه القانونيِّ كانَ يَعبُرُها. والفحصُ
    // بعدَ القرارِ لا قبلَه ليبقى رفضُ السياسةِ هو المرئيَّ حيثُ تَرفُض.
    if (this.#lattice.isSealed(classification)) {
      throw await this.#refuse(
        EGRESS_ERRORS.CLASSIFICATION_SEALED,
        `التصنيف «${classification}» مرتبةٌ مختومة؛ لا تخرج خارج الحدود بأي إذنٍ تشغيلي.`,
        facts,
      );
    }

    // التذكرة تُستهلَك هنا، بعد القرار وقبل النقل بسطرٍ واحد.
    try {
      this.#enforcementPoint.verify(token ?? undefined, {
        actorId,
        action: EGRESS_ACTION,
        resourceKey: `data:${resourceId}`,
      });
    } catch (error) {
      throw await this.#refuse(
        EGRESS_ERRORS.TICKET_INVALID,
        `تذكرة القرار غير مقبولة: ${verifyRefusalCode(error)}`,
        facts,
      );
    }

    // ‏`EGRESS-R9`/`EGRESS-R5` (‏`WL-691`): قيدُ محاولةٍ يُكتَبُ **قبلَ** النقل. فإن رمى السجلُّ هنا لا يخرجُ
    // بايتٌ (‏مغلقٌ عندَ الفشل)، وكلُّ بايتٍ خرجَ له قيدٌ يسبقُه ولو فشلَ ما بعدَه. ومعرِّفُ المحاولةِ يربطُ
    // القيدَ بخاتمتِه: `egress.sent` أو `egress.refused` بـ`afterAttempt: true` (‏ربّما وصلَ الطلبُ إلى الجهة).
    // M1/B1 (‏مراجعة WL-691): يُنتظَرُ القيد. يحمي السجلَّ الذي يرمي متزامناً، والذي يُرجِعُ وعداً لا يُحسَمُ إلا
    // بعدَ الدوام (‏`appendSealed` المختوم)؛ ووعدٌ مرفوضٌ يوقفُ النقل. ومصرِفُ الختمِ المؤجَّلُ مرفوضٌ عندَ البناء.
    const attemptId = randomUUID();
    // ‏`LIVE-90` ④ (‏`WL-730`): فشلُ قيدِ المحاولةِ (‏رميٌ متزامنٌ أو وعدٌ مرفوض) يوقفُ النقلَ كما كان، ويُرفَعُ مسمّىً
    // بنصٍّ ثابتٍ لا خامّاً. ولا يُكتَبُ له `egress.refused`: السجلُّ الذي فشلَ للتوِّ هو موضعُه، فالإعلانُ في الخطأِ
    // نفسِه (‏`refusalRecorded: false`)، ولا بايتَ خرج (‏لا `afterAttempt`).
    let attemptLogFailed = false;
    try {
      await this.#attemptLog.append('egress.attempted', actorId, {
        attemptId,
        destination: destination.id,
        uri: destination.uri,
        purpose: destination.purpose,
        bytes,
        classification,
        policyId: decision.policyId,
      });
    } catch {
      attemptLogFailed = true;
    }
    if (attemptLogFailed) {
      throw new EgressError(
        EGRESS_ERRORS.ATTEMPT_LOG_FAILED,
        `تعذّرَ قيدُ المحاولةِ إلى ${destination.id} قبلَ النقل (‏نصُّ الخطأِ محجوبٌ، LIVE-90)؛ لم يُنادَ الناقلُ ولم يخرجْ بايت.`,
        { ...facts, attemptId, refusalRecorded: false },
      );
    }

    let result;
    try {
      result = await this.#transport({
        destination,
        bytes,
        payload,
        ...(envelope === undefined ? {} : { envelope }),
      });
    } catch (error) {
      // `LIVE-84` (‏`WL-699`): نصُّ الخطأِ يُنسَخُ للسببِ **المسمّى** وحدَه — `EgressError` يبنيه الناقلُ
      // ويحجبُ فيه قيمَ الترويسات. وما سواه (‏`requestFn` يرمي متزامناً، ناقلٌ خامٌّ يرمي) نصُّه خامٌّ قد
      // يحملُ سرّاً أو عنواناً، فلا يبلغُ نصَّ الرفضِ ولا قيدَه ولا سببَه؛ ويُقيَّدُ عنه تشخيصٌ آمنٌ للسجلِّ وحدَه.
      // B-1 (‏مراجعةُ `9d6a9f2a`): الكتلةُ **كلّيّة** — لا قراءةَ انعكاسيّةً بلا حراسة (‏`instanceof` ينادي فخَّ
      // `getPrototypeOf` لوكيلٍ يرمي فيخرجُ خطأٌ خامٌّ ويبقى `egress.attempted` بلا قيدِ رفض). «المسمّى» بالعلامةِ
      // الخاصّة، ونصُّه يُقرأُ محروساً، وقيدُ الرفضِ يُكتَبُ دائماً.
      // C-1 (‏مراجعةُ `#707`): نصُّ المسمّى يُقرأُ بـ`EgressError.namedText` — من **وصفِ الخاصّيّةِ الذاتيّة**، فلا
      // يُنادى `get message()` لصنفٍ فرعيٍّ ولا مُحصِّلٌ ذاتيّ. والمسمّى الذي لا يُقرأُ نصُّه وصفاً ذاتيّاً يُعامَلُ
      // معاملةَ غيرِ المسمّى: نصٌّ ثابت، وتشخيصٌ للسجلِّ وحدَه، ولا `cause`.
      const safe = EgressError.namedText(error);
      const named = safe !== null;
      const namedText = named ? safe.text : null;
      // ‏`I-2` (‏مراجعةُ الدورةِ الثالثة): رفضُ الناقلِ **قبلَ فتحِ مِقبس** ليس فشلَ نقلٍ «ربّما وصل».
      // رموزُ السرِّ المسمّاةُ تُصنَّفُ رفضاً قاطعاً قبلَ السلكِ (`afterAttempt: false`) ويُحفَظُ رمزُها،
      // فلا يُبلَّغُ المشغّلُ باحتمالِ وصولٍ لم يقع، ولا يُعادُ الطلبُ على أساسِ «ربّما وصل».
      if (named && PRE_ATTEMPT_TRANSPORT_CODES.has(safe.code)) {
        const preWire = await this.#refuse(
          safe.code,
          `رُفِضَ النقلُ إلى ${destination.id} قبلَ السلك: ${namedText ?? 'نصُّ الخطأِ محجوبٌ'}`,
          { ...facts, attemptId, afterAttempt: false },
        );
        preWire.cause = error;
        throw preWire;
      }
      const refusal = await this.#refuse(
        EGRESS_ERRORS.TRANSPORT_FAILED,
        namedText !== null
          ? `فشل النقل إلى ${destination.id}: ${namedText}`
          : `فشل النقل إلى ${destination.id}: خطأُ ناقلٍ غيرُ مسمّى (‏نصُّه محجوبٌ، LIVE-84)`,
        { ...facts, attemptId, afterAttempt: true },
        named ? {} : { diagnostic: transportFailureDiagnostic(error) },
      );
      if (named) refusal.cause = error;
      throw refusal;
    }

    // ‏`LIVE-90` ④ (‏`WL-730`): النقلُ تمَّ، وفشلُ قيدِ خاتمتِه لا يُرفَعُ خامّاً كأنّ شيئاً لم يخرج: خطأٌ مسمّى بـ
    // `afterAttempt: true` ومعرِّفِ المحاولة (‏ربّما وصل — وهو وصلَ في الحقيقة)، وقيدُ `egress.attempted` قائمٌ قبلَه.
    let outcomeLogFailed = false;
    // مراجعةُ `#2` الخامسة: قيدُ الخاتمةِ **يُنتظَر** — وعدٌ مرفوضٌ يُرفَعُ `EGRESS_OUTCOME_LOG_FAILED` لا نجاحاً بلا قيد.
    try {
      await this.#log.append('egress.sent', actorId, {
        attemptId,
        destination: destination.id,
        uri: destination.uri,
        purpose: destination.purpose,
        bytes,
        classification,
        policyId: decision.policyId,
        attemptsInWindow: attempts,
      });
    } catch {
      outcomeLogFailed = true;
    }
    if (outcomeLogFailed) {
      throw new EgressError(
        EGRESS_ERRORS.OUTCOME_LOG_FAILED,
        `خرجَ النقلُ إلى ${destination.id} وتعذّرَ قيدُ خاتمتِه (‏نصُّ الخطأِ محجوبٌ، LIVE-90)؛ قيدُ المحاولةِ ${attemptId} قائم.`,
        { ...facts, attemptId, afterAttempt: true, refusalRecorded: false },
      );
    }
    return { bytes, destination: destination.id, policyId: decision.policyId, result };
  }
}

// S-1 (‏`WL-686`): لا يُستبدَلُ `send` ولا `isGenuine` على النموذجِ أو الصنفِ بعدَ التحميل.
Object.freeze(EgressGate.prototype);
Object.freeze(EgressGate);

/**
 * ينشئ بوابة الخروج.
 * @param {ConstructorParameters<typeof EgressGate>[0]} deps
 * @returns {EgressGate}
 */
export function createEgressGate(deps) {
  return new EgressGate(deps);
}

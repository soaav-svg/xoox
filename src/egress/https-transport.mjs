/**
 * ناقلُ `https` لبوابةِ الخروج — `WL-686` (‏`WL-673/T1`، الفجوة ف4، `M6.05`/G6).
 *
 * **العيبُ الذي يُغلقه هذا الملفّ:** مُوائمُ الاستدلالِ `src/inference/adapters/https.mjs`
 * كان يستوردُ `node:https` ويفتحُ المِقبسَ بنفسِه، فكان أوّلُ خروجٍ إنتاجيٍّ مُحتمَلٍ
 * للدولةِ **لا يمرُّ ببوابةِ الخروجِ** التي يشترطُها G6 («كلُّ خروجٍ خارجيٍّ مُصرَّحٌ
 * ومسجَّل»). فصارَ النقلُ هنا: **ناقلٌ تُبنى به بوابةُ الخروجِ** (‏`transport` في
 * `EgressGate`)، ولا يُنادى إلا من داخلِ `EgressGate.send` بعدَ مطابقةِ الجهةِ وقياسِ
 * الحجمِ وحدِّ المعدَّلِ والتفويضِ واستهلاكِ التذكرة.
 *
 * **أربعةُ حدودٍ لا تُخفَّف:**
 *   1. **العنوانُ من سجلِّ الجهاتِ لا من المُنادي.** الهدفُ هو `destination.uri` المسجَّلُ
 *      في البوابة؛ وإن أعلنَ المُنادي عنواناً متوقَّعاً (‏`envelope.expectedUri`) فخالفَه
 *      رُفِضَ النقلُ قبلَ فتحِ مِقبس (‏`EGRESS_HTTPS_DESTINATION_MISMATCH`) — فلا يُفوَّضُ
 *      الخروجُ إلى جهةٍ ثمّ يُنقَلُ إلى غيرِها.
 *   2. **لا نقلَ بلا تعميةٍ مُتحقَّقٍ منها.** عنوانٌ غيرُ `https:` يُرفَض
 *      (‏`EGRESS_HTTPS_INSECURE`)، وخياراتُ العميلِ من `secureClientOptions` وحدَها — ولا
 *      تُقبَلُ خياراتُ تعميةٍ من المُنادي إلا **مسارَ** شهادةِ جهةِ إصدار.
 *   3. **لا جسمَ بلا سقف.** يُقطَعُ الردُّ عندَ السقفِ ويُعادُ `overflow: true` (‏الطلبُ
 *      خرجَ فعلاً، فيُسجَّلُ خروجُه، والمُنادي يرفضُ الردّ).
 *   4. **لا سلطةَ في الناقل.** لا تفويضَ ولا سجلَّ ولا تصنيف: ذاك للبوابة. والناقلُ لا
 *      يقرأُ مفتاحاً؛ الترويساتُ تأتيه في الظرفِ (‏`envelope.headers`)، وتقيسُها البوابةُ
 *      مع الحمولةِ لأنّها تخرجُ معها.
 *
 * **حدٌّ مُعلَن:** هذا الناقلُ لا يُركَّبُ في مسارٍ يُشغَّلُ في هذه الدفعة، ولا جهةَ مسجَّلةً
 * له في الإعداد: الجهاتُ المأذونةُ وقرارُ المزوِّدِ ومفتاحُه مدخلاتُ المالكِ (‏م1/م2/م7
 * في `docs/decisions/WL-673-live-81-vision-and-inputs.md`).
 */

import { request as httpsRequest } from 'node:https';
import { isIP } from 'node:net';
import process from 'node:process';
import { checkServerIdentity } from 'node:tls';

import { secureClientOptions } from '../transport/tls.mjs';

import { isHaltFencedTransport, runHaltFenced } from '../fence/effects.mjs';
import {
  EGRESS_ERRORS,
  EgressError,
  sealEgressTransport,
  transportFailureDiagnostic,
} from './egress-gate.mjs';

/** سقفُ الردِّ الصلبُ للناقل؛ والمُنادي يُخفِّضُه ولا يرفعُه. */
export const EGRESS_HTTPS_MAX_RESPONSE_BYTES = 1_048_576;

/** مُهلةُ الناقلِ الافتراضيّةُ (‏`WL-686`/S-4): نداءٌ بلا إشارةٍ من المُنادي لا يعلقُ أبداً. */
export const EGRESS_HTTPS_DEFAULT_TIMEOUT_MS = 30_000;

export const EGRESS_HTTPS_ERRORS = Object.freeze({
  INSECURE: 'EGRESS_HTTPS_INSECURE',
  DESTINATION_MISMATCH: 'EGRESS_HTTPS_DESTINATION_MISMATCH',
  ENVELOPE_INVALID: 'EGRESS_HTTPS_ENVELOPE_INVALID',
  HEADER_FORBIDDEN: 'EGRESS_HTTPS_HEADER_FORBIDDEN',
  TRUST_MISMATCH: 'EGRESS_HTTPS_TRUST_MISMATCH',
  TIMEOUT: 'EGRESS_HTTPS_TIMEOUT',
  REQUEST_FAILED: 'EGRESS_HTTPS_REQUEST_FAILED',
  SECRET_UNAVAILABLE: 'EGRESS_HTTPS_SECRET_UNAVAILABLE',
  SECRET_MISPLACED: 'EGRESS_HTTPS_SECRET_MISPLACED',
});

/**
 * علامةُ سرٍّ في **مسار** عنوانِ جهةٍ مسجَّلة (‏`LIVE-93`/`WL-734`): البوابةُ تكتبُ `uri` كما سُجِّلَ
 * في `egress.attempted`/`egress.sent`، فلا يجوزُ أن يحملَ العنوانُ السرَّ نفسَه. العلامةُ تُحلُّ في
 * الناقلِ عندَ الإرسالِ وحدَه، من مزوِّدٍ يُحقَنُ من جذرِ التركيب (لا من القناة).
 *
 * **الحدُّ المعلَن:** العلامةُ لا تُقبَلُ خارجَ `pathname`؛ وظهورُها في المضيفِ أو المنفذِ أو الاستعلامِ
 * أو بياناتِ المستخدمِ رفضٌ مسمّى، لأنّ «الحلَّ في المسارِ وحدَه» بلا هذا الفحصِ ليس ضماناً.
 */
export const EGRESS_HTTPS_SECRET_PREFIX = '__XUUX-SECRET_';

const SECRET_MARKER = /__XUUX-SECRET_([A-Z][A-Z0-9_]{0,127})__/gu;
const SECRET_NAME = /^[A-Z][A-Z0-9_]{0,127}$/u;
const SECRET_VALUE = /^[A-Za-z0-9:_-]{1,512}$/u;

/**
 * مزوِّدُ قيمةِ سرٍّ بالاسمِ، يُحقَنُ في الناقلِ من **جذرِ التركيب** لا من مستهلِكٍ غيرِ مخوَّل.
 * رميُه أو وعدُه المرفوضُ أو قيمةٌ غيرُ نصّيّةٍ أو فارغةٌ أو خارجَ `SECRET_VALUE` ⇒
 * `EGRESS_HTTPS_SECRET_UNAVAILABLE`، **ولا يُنسَخُ نصُّ خطئِه** لأنه قد يحملُ السرَّ.
 * @typedef {{ read: (name: string) => string | null | undefined | Promise<string | null | undefined> }} EgressSecretResolver
 */

/**
 * @param {string} text
 * @returns {Array<{ marker: string, name: string }>}
 */
function secretMarkersIn(text) {
  /** @type {Array<{ marker: string, name: string }>} */
  const markers = [];
  for (const match of text.matchAll(SECRET_MARKER)) {
    markers.push({ marker: match[0], name: match[1] ?? '' });
  }
  return markers;
}

/**
 * صيغُ الفاصلِ `:` التي يمكنُ أن يظهرَ بها في نصٍّ يُعادُ إلينا (‏`F-04`): خامٌ، ونسبيٌّ بحالتَي
 * الحروفِ، ونسبيٌّ مزدوجٌ (`%253A` من ترميزٍ مرّتَين)، وتهريبُ JSON (`\u003A`) وJavaScript
 * (`\x3A`)، ومرجعُ HTML رقميٌّ عشريٌّ بلا حشوٍ وبحشوٍ (`&#58;`/`&#058;`/`&#0058;`) وستَّ
 * عشريٌّ (`&#x3a;`/`&#x3A;`) ومرجعُه المسمّى (`&colon;`). القائمةُ مغلقةٌ ومحدودةٌ لأنّ محارفَ
 * `SECRET_VALUE` هي `[A-Za-z0-9:_-]`، والفاصلُ وحدَه هو ما يُرمَّز.
 */
const BS = String.fromCharCode(92);
const COLON_FORMS = Object.freeze([
  ':',
  '%3A',
  '%3a',
  '%253A',
  '%253a',
  `${BS}u003A`,
  `${BS}u003a`,
  `${BS}x3A`,
  `${BS}x3a`,
  '&#58;',
  '&#058;',
  '&#0058;',
  '&#x3a;',
  '&#x3A;',
  '&#X3a;',
  '&#X3A;',
  '&colon;',
  '&COLON;',
]);

/**
 * أدنى طولٍ لمكوِّنِ سرٍّ يُحجَبُ **مستقلاً** (‏`F-04`، مُعدَّلٌ 2026-12-21 لثغرةِ `#9`).
 *
 * **أصلُ الحدِّ:** كانَ 12 تقليلَ تنقيحٍ زائدٍ لا قرارَ تصميمٍ موثَّقاً، وقيسَ أنّه يُبقي مكوّناتٍ
 * سرّيّةً حقيقيّةً قصيرةً (‏`svcuser1` بطولِ 8، `Pa55word_x1` بطولِ 11) ظاهرةً في نصِّ خطأٍ يُعادُ
 * إلى المُنادي. فخُفِّضَ إلى 4: أيُّ مكوِّنٍ من أربعةِ محارفَ فأكثرَ يُحجَبُ وحدَه في كلِّ موضع.
 *
 * **لماذا لا صفر؟** مكوّنٌ بطولِ 1–3 محارفَ يظهرُ في نصٍّ عادِيٍّ بالمصادفةِ (‏`a`، `the`)، وحجبُه
 * في كلِّ موضعٍ يُفسِدُ المخرجاتِ بلا حمايةٍ حقيقيّة. فالمكوّناتُ 1–3 تُحجَبُ **سياقياً** فقط: مع
 * فاصلٍ قبله أو بعده (`part:`/`:part` وكلُّ صيغِ الفاصلِ)، وهو الشكلُ الذي يظهرُ به السرُّ في
 * عنوانٍ أو نصِّ خطأ. **الخطرُ المتبقِّي** (موثَّقٌ لا مخفيّ): صدى مكوّنٍ بطولِ 1–3 **وحدَه** بعدَ
 * حذفِ الفاصلِ لا يُحجَب؛ ولا يُمكن حجبُه بلا إفسادِ نصٍّ عامّ.
 */
const MIN_INDEPENDENT_SECRET_PART = 4;
/** مكوّنٌ أقصرُ من هذا يُحجَبُ سياقياً مع الفاصلِ فقط (انظر أعلاه). */
const CONTEXTUAL_SECRET_PART_LIMIT = MIN_INDEPENDENT_SECRET_PART;

/**
 * يحجبُ قيمةَ السرِّ من نصٍّ يُعادُ إلى المُنادي (ردُّ الخادمِ قد يردُّ صدى المسار). يُحجَبُ الشكلُ
 * الخامُ وكلُّ شكلٍ مُرمَّزٍ للفاصلِ (`COLON_FORMS`)، و**كلُّ مكوِّنٍ حسّاسٍ مستقلاً**: فقد يظهرُ ما
 * بعدَ `:` وحدَه بعدَ نصٍّ عاديّ أو بعدَ فاصلٍ مُرمَّزٍ لا يُطابقُ السرَّ كاملاً (‏`F-04`).
 * @param {string} text
 * @param {readonly string[]} secrets
 * @returns {string}
 */
export function redactSecretValues(text, secrets) {
  let out = text;
  for (const secret of secrets) {
    if (secret === '') continue;
    // الأطولُ أوّلاً: حجبُ الشكلِ الكاملِ قبلَ مكوِّنِه يمنعُ بقاءَ ذيلٍ غيرِ محجوب.
    const forms = [...secretEncodings(secret)].sort((a, b) => b.length - a.length);
    for (const form of forms) {
      if (form !== '') out = out.split(form).join('[محجوب]');
    }
  }
  return out;
}

/**
 * كلُّ شكلٍ يمكنُ أن يظهرَ به السرُّ في نصٍّ يُعادُ إلينا (‏`F-04`).
 *
 * **العيبُ المقيس:** الحجبُ كانَ يعرفُ الخامَ و`encodeURIComponent` وحدَهما؛ فنصٌّ
 * يُرمِّزُ `:` بحروفٍ صغيرة (`%3a`) أو مرّتَين (`%253A`) أو يُهرِّبُه JSON (`\u003a`)
 * أو JavaScript (`\x3a`) أو HTML (`&#58;`/`&#058;`/`&#x3a;`/`&colon;`) يُعيدُ
 * السرَّ كاملاً، أو يُعيدُ ما بعدَ `:` وحدَه فلا يُطابقُ شيئاً. فالقائمةُ تشملُ كلَّ
 * صيغِ الفاصلِ أعلاه، **وكلَّ مكوِّنٍ حسّاسٍ مستقلاً**.
 * @param {string} secret
 * @returns {Set<string>}
 */
function secretEncodings(secret) {
  /** @type {Set<string>} */
  const forms = new Set([secret]);
  const encoded = encodeURIComponent(secret);
  forms.add(encoded);
  forms.add(encoded.replace(/%[0-9A-F]{2}/gu, (hex) => hex.toLowerCase()));
  // ترميزٌ مزدوجٌ: وسيطٌ يُرمِّزُ ما رمَّزَه غيرُه يُنتجُ `%253A` ونحوَه.
  const twice = encodeURIComponent(encoded);
  forms.add(twice);
  forms.add(twice.replace(/%[0-9A-F]{2}/gu, (hex) => hex.toLowerCase()));
  // كلُّ صيغةِ فاصلٍ: السرُّ نفسُه بفاصلٍ مُرمَّزٍ بشكلٍ آخرَ.
  for (const colon of COLON_FORMS) {
    if (colon === ':') continue;
    forms.add(secret.split(':').join(colon));
  }
  // ‏JSON: كلُّ محرفٍ غيرِ آمنٍ مُهرَّبٌ، والمُهرَّبُ قد يكونُ بحروفٍ كبيرةٍ أو صغيرة.
  /** @param {boolean} upper */
  const jsonEscape = (upper) =>
    secret.replace(/[^A-Za-z0-9_-]/gu, (ch) => {
      const code = /** @type {number} */ (ch.codePointAt(0));
      const hex = code.toString(16).padStart(4, '0');
      return `${BS}u${upper ? hex.toUpperCase() : hex}`;
    });
  forms.add(jsonEscape(false));
  forms.add(jsonEscape(true));
  // وكلُّ مكوِّنٍ حسّاسٍ مستقلاً: يظهرُ وحدَه إذا حُذِفَ الفاصلُ أو رُمِّزَ بما لا يُطابِق.
  // القصيرُ (1–3) يُحجَبُ سياقياً مع كلِّ صيغةِ فاصلٍ قبله أو بعده، لا في كلِّ موضع (انظر الحدَّ أعلاه).
  for (const part of secret.split(':')) {
    if (part === '') continue;
    if (part.length >= MIN_INDEPENDENT_SECRET_PART) {
      forms.add(part);
      forms.add(encodeURIComponent(part));
      continue;
    }
    if (part.length >= CONTEXTUAL_SECRET_PART_LIMIT) continue;
    for (const colon of COLON_FORMS) {
      forms.add(`${part}${colon}`);
      forms.add(`${colon}${part}`);
    }
  }
  forms.delete('');
  return forms;
}

/**
 * ترويساتٌ لا يضعُها المُنادي (‏`WL-686`/S-3): `host` يُغيِّرُ هويّةَ TLS والمضيفَ المطلوبَ عن الجهةِ
 * المسجَّلة (‏واجهةٌ مشترَكةٌ تُبلِغُ مستأجِراً آخر)، والبقيّةُ تُفسِدُ تأطيرَ الطلبِ أو تفتحُ نفقاً.
 * والمقارنةُ بالحرفِ الصغير.
 */
export const EGRESS_HTTPS_FORBIDDEN_HEADERS = Object.freeze([
  'host',
  'content-length',
  'transfer-encoding',
  'connection',
  'upgrade',
  'te',
  'trailer',
  'keep-alive',
  'expect',
]);

/**
 * ظرفُ النقلِ: ما يلزمُ الناقلَ وليس بياناتٍ للدولة. يُمرَّرُ عبرَ `EgressRequest.envelope`.
 * @typedef {object} HttpsEgressEnvelope
 * @property {Record<string, string>} [headers] ترويساتٌ تخرجُ مع الحمولة (‏تقيسُها البوابة)
 * @property {string} [expectedUri] العنوانُ الذي يتوقّعُه المُنادي؛ يُطابَقُ بالمسجَّل
 * @property {string} [caFile] يُقبَلُ **مطابقاً** لـ`caFile` الجهةِ المسجَّلةِ وحدَه (‏S-5)؛ وجذرُ الثقةِ منها
 * @property {AbortSignal} [signal] إشارةُ الإجهاض (‏المُهلة)
 * @property {number} [maxResponseBytes] سقفٌ أدنى من سقفِ الناقلِ إن أُريد
 */

/**
 * يحجبُ قيمَ الترويساتِ من نصٍّ يخرجُ إلى السجلِّ أو المُنادي (‏`WL-686`/S-6): الناقلُ وحدَه يعرفُ
 * القيمَ، فهو الضامنُ ألّا يحملَها خطأٌ إلى `egress.refused`.
 * @param {string} text
 * @param {Record<string, string>} headers
 * @returns {string}
 */
function redactHeaderValues(text, headers) {
  let out = text;
  for (const value of Object.values(headers)) {
    if (typeof value !== 'string' || value.length < 4) continue;
    out = out.split(value).join('[محجوب]');
    // والقيمةُ بلا بادئةِ المخطَّطِ (‏`Bearer <مفتاح>`) تُحجَبُ كذلك.
    const bare = value.replace(/^[A-Za-z]+\s+/u, '');
    if (bare !== value && bare.length >= 4) out = out.split(bare).join('[محجوب]');
  }
  return out;
}

/**
 * @param {string} code
 * @param {string} message
 * @param {Record<string, unknown>} [detail]
 * @returns {never}
 */
function refuse(code, message, detail = {}) {
  // الرمزُ في صدرِ الرسالةِ أيضاً: البوابةُ تلفُّ خطأَ الناقلِ في `EGRESS_TRANSPORT_FAILED`
  // برسالتِه، فيبقى السببُ المُسمّى مقروءاً في سجلِّ الرفضِ وعندَ المُنادي.
  throw new EgressError(code, `${code}: ${message}`, detail);
}

/**
 * يُنشئُ ناقلَ `https` لبوابةِ الخروج **مختوماً** (‏`EGRESS-R8`، `WL-692`): يُرجِعُ مقبضاً لا يُنادى،
 * يُمرَّرُ إلى `createEgressGate({ transport })` فيُربَطُ بها مرّةً واحدة، ولا يفتحُ مِقبساً إلا من داخلِ
 * `EgressGate.send` بعدَ التفويضِ وقيدِ المحاولة. ودالّةُ النقلِ أدناه لا تُرَدُّ ولا تُصدَّرُ ولا تُعلَّقُ
 * على المقبض. والحاجزُ `scripts/guard-inference.mjs` (‏`I13`/`I14`) يبقى طبقةً ساكنةً فوقَ هذا.
 *
 * ‏`LIVE-83` (‏`WL-704`): `fence` ضابطُ إيقافٍ (‏`HaltFencedTransport`) يلفُّ دالّةَ النقلِ **قبلَ** ختمِها: يقرأُ
 * الحارسَ قبلَ كلِّ نقل، ويدمجُ إشارتَه في `envelope.signal` الذي تمرّرُه هذه الدالّةُ إلى `requestFn`، فإغلاقُه
 * يُجهِضُ الطلبَ الجاريَ ويرفضُ الجديد. والدالّةُ لا تخرجُ إلى الضابط؛ وما ليس ضابطاً صادراً عن صنفِه يُرفَضُ عندَ البناء.
 *
 * ‏`LIVE-93` (‏`WL-734`): `secretResolver` يحلُّ علامةَ `__XUUX-SECRET_<اسم>__` من المسارِ عندَ الإرسالِ وحدَه،
 * فلا يدخلُ السرُّ `uri` المسجَّلَ؛ وغيابُ المزوِّدِ أو قيمةٌ غيرُ صالحةٍ يُرفَضانِ برمزٍ مسمّى قبلَ السلك.
 *
 * @param {{ requestFn?: typeof httpsRequest, env?: NodeJS.ProcessEnv, maxResponseBytes?: number, timeoutMs?: number, fence?: import('../fence/effects.mjs').HaltFencedTransport, secretResolver?: EgressSecretResolver | null }} [options]
 * @returns {Readonly<{ label: string }>}
 */
export function createHttpsEgressTransport(options = {}) {
  const fence = options.fence;
  if (fence !== undefined && !isHaltFencedTransport(fence)) {
    throw new EgressError(
      EGRESS_ERRORS.DEPENDENCY_MISSING,
      'ضابطُ الإيقافِ ليس `HaltFencedTransport` صادراً عن صنفِه (‏LIVE-83): ضابطٌ مزيَّفٌ لا يُجهِضُ ولا يُعطى ما يُغلِّفُه.',
    );
  }
  const requestFn = options.requestFn ?? httpsRequest;
  const env = options.env ?? process.env;
  const secretResolver = options.secretResolver ?? null;
  if (
    secretResolver !== null &&
    (typeof secretResolver !== 'object' || typeof secretResolver.read !== 'function')
  ) {
    refuse(
      EGRESS_HTTPS_ERRORS.SECRET_UNAVAILABLE,
      'مزوِّدُ السرِّ لا يملكُ `read`؛ وناقلٌ لا يستطيعُ حلَّ علامةِ سرٍّ لا يجوزُ أن يُرسِلَها حرفيّةً.',
    );
  }
  const hardCap = Math.min(
    options.maxResponseBytes ?? EGRESS_HTTPS_MAX_RESPONSE_BYTES,
    EGRESS_HTTPS_MAX_RESPONSE_BYTES,
  );
  const timeoutMs = options.timeoutMs ?? EGRESS_HTTPS_DEFAULT_TIMEOUT_MS;
  if (!Number.isInteger(timeoutMs) || timeoutMs <= 0) {
    refuse(
      EGRESS_HTTPS_ERRORS.ENVELOPE_INVALID,
      `مُهلةُ الناقلِ «${String(timeoutMs)}» ليست عدداً صحيحاً موجباً؛ ونقلٌ بلا مُهلةٍ نقلٌ قد يعلقُ أبداً.`,
    );
  }

  /**
   * @param {{ destination: import('./egress-gate.mjs').EgressDestination, bytes: number, payload: string | Uint8Array, envelope?: HttpsEgressEnvelope }} record
   * @returns {Promise<{ status: number, text: string, overflow: boolean }>}
   */
  const httpsEgressTransport = async function httpsEgressTransport({
    destination,
    payload,
    envelope = {},
  }) {
    /** @type {URL} */
    let target;
    try {
      target = new URL(destination.uri);
    } catch {
      refuse(
        EGRESS_HTTPS_ERRORS.INSECURE,
        `عنوانُ الجهةِ المسجَّلةِ «${destination.id}» لا يُحلَّل؛ ولا يُنقَلُ إلى نصٍّ لا يُعرَفُ مضيفُه.`,
        { destination: destination.id },
      );
    }
    if (target.protocol !== 'https:') {
      refuse(
        EGRESS_HTTPS_ERRORS.INSECURE,
        `الجهةُ «${destination.id}» مسجَّلةٌ بـ«${target.protocol}» لا «https:»؛ وخروجٌ بلا تعميةٍ خروجٌ مقروءٌ على الطريق.`,
        { destination: destination.id, protocol: target.protocol },
      );
    }
    if (target.username !== '' || target.password !== '') {
      refuse(
        EGRESS_HTTPS_ERRORS.INSECURE,
        `عنوانُ الجهةِ «${destination.id}» يحمِلُ اسماً أو كلمةَ مرورٍ في نفسِه؛ والعنوانُ يُكتَبُ في سجلِّ الخروج.`,
        { destination: destination.id },
      );
    }
    if (envelope.expectedUri !== undefined) {
      /** @type {string} */
      let expected;
      try {
        expected = new URL(envelope.expectedUri).href;
      } catch {
        expected = String(envelope.expectedUri);
      }
      if (expected !== target.href) {
        refuse(
          EGRESS_HTTPS_ERRORS.DESTINATION_MISMATCH,
          `المُنادي يتوقّعُ عنواناً غيرَ المسجَّلِ للجهةِ «${destination.id}»؛ ولا يُفوَّضُ خروجٌ إلى جهةٍ ثمّ يُنقَلُ إلى غيرِها.`,
          { destination: destination.id },
        );
      }
    }
    const headers = envelope.headers ?? {};
    for (const [key, value] of Object.entries(headers)) {
      if (typeof value !== 'string' || /[\r\n]/u.test(value) || /[\r\n:]/u.test(key)) {
        refuse(
          EGRESS_HTTPS_ERRORS.ENVELOPE_INVALID,
          `الترويسةُ «${key}» في ظرفِ النقلِ ليست نصّاً سليماً؛ ولا تُحقَنُ أسطرٌ في طلبٍ خارج.`,
          { destination: destination.id, header: key },
        );
      }
      const name = key.toLowerCase();
      if (EGRESS_HTTPS_FORBIDDEN_HEADERS.includes(name) || name.startsWith('proxy-')) {
        refuse(
          EGRESS_HTTPS_ERRORS.HEADER_FORBIDDEN,
          `الترويسةُ «${key}» لا يضعُها المُنادي: المضيفُ وهويّةُ TLS وتأطيرُ الطلبِ من الجهةِ المسجَّلةِ «${destination.id}» وحدَها.`,
          { destination: destination.id, header: key },
        );
      }
    }
    // S-5: جذرُ الثقةِ من الجهةِ المسجَّلة؛ ومُنادٍ يُعلِنُ غيرَه يُرفَضُ لا يُطاع.
    if (envelope.caFile !== undefined && envelope.caFile !== destination.caFile) {
      refuse(
        EGRESS_HTTPS_ERRORS.TRUST_MISMATCH,
        `جهةُ الإصدارِ التي يُعلِنُها المُنادي ليست المربوطةَ بالجهةِ «${destination.id}»؛ ولا يختارُ المُنادي مَن يُصدَّق.`,
        { destination: destination.id },
      );
    }
    // ‏`LIVE-93`/`WL-734`: حلُّ علامةِ السرِّ **بعد** مطابقةِ `expectedUri` على العنوانِ المسجَّلِ (‏فلا
    // يملكُ المُنادي تمريرَ عنوانٍ محلولٍ ولا يستطيعُ تأكيدَ تخمينٍ من رمزِ الرفض)، وبعدَ قيودِ الظرفِ،
    // وقبلَ بناءِ أيِّ كائنِ عنوانٍ جديدٍ: الاستبدالُ في سلسلةِ المسارِ وحدَها. والعلامةُ خارجَ `pathname`
    // رفضٌ مسمّى، لا حلٌّ صامتٌ ولا خروجٌ بعنوانٍ ناقص.
    // علامةٌ مُرمَّزةٌ لا يراها النمطُ الحرفيُّ؛ فتُرفَضُ بدلَ أن تُرسَلَ حرفيّاً فيفكَّها الخادمُ
    // إلى نصِّ العلامةِ (‏مراجعةُ التنفيذ N1/R4). والمقارنةُ بعددِ البادئاتِ لا بوجودِها،
    // فلا تُرفَضُ علامةٌ حرفيّةٌ صالحةٌ معها ترميزٌ لا يخصُّ العلامة.
    {
      const literalPrefixes = target.pathname.split(EGRESS_HTTPS_SECRET_PREFIX).length - 1;
      let probe = target.pathname;
      for (let round = 0; round < 2; round += 1) {
        /** @type {string} */
        let decoded;
        try {
          decoded = decodeURIComponent(probe);
        } catch {
          break;
        }
        // زيادةُ عددِ البادئةِ بعدَ الفكِّ تعني علامةً مُرمَّزةً لم يرَها النمطُ الحرفيُّ؛
        // وعلامةٌ حرفيّةٌ صالحةٌ معها ترميزٌ آخرُ لا تزيدُ العددَ فلا تُرفَضُ ظلماً (R4).
        if (decoded.split(EGRESS_HTTPS_SECRET_PREFIX).length - 1 > literalPrefixes) {
          refuse(
            EGRESS_HTTPS_ERRORS.SECRET_MISPLACED,
            `علامةُ سرٍّ في عنوانِ الجهةِ «${destination.id}» مُرمَّزةٌ في المسارِ؛ ولا تُرسَلُ علامةٌ يفكُّها الخادمُ إلى نصِّها.`,
            { destination: destination.id },
          );
        }
        if (decoded === probe) break;
        probe = decoded;
      }
    }
    const rawMarkers = secretMarkersIn(destination.uri);
    /** @type {string[]} */
    const secretValues = [];
    let pathname = target.pathname;
    if (rawMarkers.length > 0 || destination.uri.includes(EGRESS_HTTPS_SECRET_PREFIX)) {
      const pathMarkers = secretMarkersIn(target.pathname);
      const prefixOccurrences = destination.uri.split(EGRESS_HTTPS_SECRET_PREFIX).length - 1;
      if (
        rawMarkers.length === 0 ||
        prefixOccurrences !== rawMarkers.length ||
        pathMarkers.length !== rawMarkers.length ||
        rawMarkers.some(({ name }) => !SECRET_NAME.test(name))
      ) {
        refuse(
          EGRESS_HTTPS_ERRORS.SECRET_MISPLACED,
          `علامةُ سرٍّ في عنوانِ الجهةِ «${destination.id}» خارجَ المسارِ أو بصيغةٍ غيرِ صالحة؛ ولا تُحلُّ علامةٌ إلا في مسارٍ ولا يُرسَلُ عنوانٌ ناقص.`,
          { destination: destination.id },
        );
      }
      /** @type {Map<string, string>} */
      const values = new Map();
      for (const { name } of rawMarkers) {
        if (values.has(name)) continue;
        if (secretResolver === null) {
          refuse(
            EGRESS_HTTPS_ERRORS.SECRET_UNAVAILABLE,
            `الجهةُ «${destination.id}» تحملُ علامةَ سرٍّ ولا مزوِّدَ سرٍّ في الناقل؛ ولا يُرسَلُ العنوانُ بعلامةٍ حرفيّة.`,
            { destination: destination.id },
          );
        }
        /** @type {unknown} */
        let value;
        try {
          value = await secretResolver.read(name);
        } catch {
          refuse(
            EGRESS_HTTPS_ERRORS.SECRET_UNAVAILABLE,
            `تعذَّرَ حلُّ سرِّ الجهةِ «${destination.id}»؛ ونصُّ خطأِ المزوِّدِ لا يُنسَخُ لأنه قد يحملُ السرّ.`,
            { destination: destination.id },
          );
        }
        if (typeof value !== 'string' || !SECRET_VALUE.test(value)) {
          refuse(
            EGRESS_HTTPS_ERRORS.SECRET_UNAVAILABLE,
            `قيمةُ سرِّ الجهةِ «${destination.id}» غائبةٌ أو غيرُ صالحةٍ للعنوان؛ ولا يُرسَلُ عنوانٌ بقيمةٍ غيرِ متحقَّقة.`,
            { destination: destination.id },
          );
        }
        values.set(name, value);
        // القيمةُ المحلولةُ تُحجَبُ من أيِّ نصِّ ردٍّ يُعادُ إلى المُنادي (‏م-١: صدى المسارِ في صفحةِ خطأ).
        secretValues.push(value);
      }
      for (const { marker, name } of rawMarkers) {
        const value = values.get(name);
        // استبدالٌ حرفيٌّ بلا دلالةِ `$` في `String.replace`.
        if (value !== undefined) pathname = pathname.split(marker).join(value);
      }
    }
    const cap = Math.min(envelope.maxResponseBytes ?? hardCap, hardCap);
    const body = payload instanceof Uint8Array ? payload : Buffer.from(String(payload), 'utf8');
    // التعميةُ من موضعِها الواحدِ في الدولة؛ ومن المُنادي **مسارُ** جهةِ الإصدارِ وحدَه.
    const tls = secureClientOptions({
      ...(destination.caFile === undefined ? {} : { caFile: destination.caFile }),
      env,
    });
    // S-3: هويّةُ TLS من مضيفِ الجهةِ المسجَّلةِ صراحةً لا من ترويسة. و`servername` لا يكونُ عنوانَ IP
    // (‏RFC 6066)، والتحقّقُ من الشهادةِ مربوطٌ بالمضيفِ المسجَّلِ في الحالين.
    const hostname = target.hostname.replace(/^\[|\]$/gu, '');
    /** @param {string} _host @param {import('node:tls').PeerCertificate} cert */
    const verifyIdentity = (_host, cert) => checkServerIdentity(hostname, cert);

    return new Promise((resolve, reject) => {
      /** @type {ReturnType<typeof setTimeout> | undefined} */
      let timer;
      /** @param {(value: any) => void} settle */
      const once = (settle) => (/** @type {any} */ value) => {
        if (timer !== undefined) clearTimeout(timer);
        timer = undefined;
        settle(value);
      };
      const done = once(resolve);
      const fail = once((/** @type {unknown} */ error) => {
        if (EgressError.isNamed(error)) {
          reject(error);
          return;
        }
        // `LIVE-89` (‏`WL-707`): خطأُ `https` غيرُ المتزامن (‏حدثُ `error` من الطلبِ أو الردّ) نصُّه خامٌّ يختارُه
        // العميلُ أو الوكيلُ أو الخادم — قد يحملُ سرّاً ليس قيمةَ ترويسة (‏`proxy auth <مفتاح>`). فلا يُنسَخُ نصُّه:
        // الرسالةُ رمزُ الناقلِ ورمزُ Node من قائمةٍ صريحةٍ مغلقة (‏وإلّا `OTHER`)، والتفصيلُ تشخيصٌ آمنٌ (‏صنفٌ
        // ورمزٌ وبصمةُ `HMAC` للعمليّة) يُطابِقُ التكرارَ ولا يحملُ النصّ. وحجبُ الترويساتِ باقٍ دفاعاً ثانياً.
        const diagnostic = transportFailureDiagnostic(error);
        const code = EGRESS_HTTPS_ERRORS.REQUEST_FAILED;
        reject(
          new EgressError(
            code,
            redactHeaderValues(
              `${code}: فشلَ طلبُ https (${diagnostic.errorCode ?? 'بلا رمز'}) — نصُّ الخطأِ [محجوب]`,
              headers,
            ),
            // N-1 (‏مراجعةُ `#716`): للمُنادي رمزُ Node من القائمةِ المغلقةِ وحدَه — لا الصنفُ ولا بصمةُ `HMAC` (‏مطابقةُ نصَّين).
            { destination: destination.id, errorCode: diagnostic.errorCode },
          ),
        );
      });
      const call = requestFn(
        {
          ...tls,
          method: 'POST',
          hostname: target.hostname,
          ...(isIP(hostname) === 0 ? { servername: hostname } : {}),
          checkServerIdentity: verifyIdentity,
          ...(target.port === '' ? {} : { port: Number(target.port) }),
          path: `${pathname}${target.search}`,
          headers: { ...headers, host: target.host, 'content-length': String(body.byteLength) },
          ...(envelope.signal === undefined ? {} : { signal: envelope.signal }),
        },
        (response) => {
          /** @type {Buffer[]} */
          const chunks = [];
          let size = 0;
          let overflow = false;
          response.on('data', (/** @type {Buffer} */ chunk) => {
            if (overflow) return;
            size += chunk.byteLength;
            if (size > cap) {
              overflow = true;
              response.destroy();
              call.destroy();
              done({ status: response.statusCode ?? 0, text: '', overflow: true });
              return;
            }
            chunks.push(chunk);
          });
          response.on('end', () => {
            if (overflow) return;
            done({
              status: response.statusCode ?? 0,
              // ‏م-١: ردُّ الخادمِ قد يردُّ صدى المسارِ (صفحةُ خطأٍ من وسيطٍ أو خادم). فالقيمةُ المحلولةُ
              // تُحجَبُ قبلَ أن تبلغَ القناةَ ومنها `failureReason`/`providerResult` وسجلَّ `notification.*`.
              text: redactSecretValues(Buffer.concat(chunks).toString('utf8'), secretValues),
              overflow: false,
            });
          });
          response.on('error', (/** @type {Error} */ error) => {
            if (!overflow) fail(error);
          });
        },
      );
      call.on('error', (/** @type {Error} */ error) => fail(error));
      // S-4: مُهلةٌ كلّيّةٌ للنداءِ كلِّه (‏اتّصالاً وتعميةً وجسماً) مستقلّةٌ عن إشارةِ المُنادي.
      timer = setTimeout(() => {
        call.destroy(
          new EgressError(
            EGRESS_HTTPS_ERRORS.TIMEOUT,
            `${EGRESS_HTTPS_ERRORS.TIMEOUT}: النقلُ إلى «${destination.id}» تجاوزَ ${timeoutMs} مللي ثانية.`,
            { destination: destination.id, timeoutMs },
          ),
        );
      }, timeoutMs);
      timer.unref?.();
      call.end(body);
    });
  };
  const impl =
    fence === undefined
      ? httpsEgressTransport
      : (/** @type {Parameters<typeof httpsEgressTransport>[0]} */ record) =>
          runHaltFenced(
            fence,
            /** @type {import('../fence/effects.mjs').FencedTransportFn} */ (
              /** @type {unknown} */ (httpsEgressTransport)
            ),
            record,
          );
  return sealEgressTransport(
    /** @type {Parameters<typeof sealEgressTransport>[0]} */ (/** @type {unknown} */ (impl)),
    fence === undefined ? 'https' : 'https+halt-fence',
  );
}

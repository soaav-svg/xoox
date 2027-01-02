// أدوات مشتركة بين الماسحين: (١) قرار «ملف وسائط حقيقي» بالمحتوى لا بالامتداد
// (XIR-012)، و(٢) استثناء الأدلة المثبَّتة بايتاً ببايت بمسارها وبصمتها في
// الإعدادات لا بتعليقٍ داخل الدليل (XIR-011).
//
// الغرض:      ألّا يختبئ مفتاح خلف امتداد `.png`، وألّا يُعدَّل دليلٌ مثبَّتٌ ليرضى الماسح.
// المدخلات:   بايتات الملف وامتداده؛ و`config/pinned-evidence.json`.
// المخرجات:   دوال نقيّة؛ لا كتابة.
// الاختبار:   node --test tests/tooling/scan-xir-regressions.test.mjs tests/tooling/pinned-evidence.test.mjs
// الصلاحيات:  قراءة فقط.

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * @param {string} s
 * @returns {number[]}
 */
const ascii = (s) => [...s].map((c) => c.charCodeAt(0));

/**
 * تواقيع البداية (magic bytes) لامتدادات الوسائط. `null` بايتٌ حرّ.
 * كل امتداد يقبل توقيعاً واحداً على الأقل؛ وما لا يطابق توقيعَ امتداده يُفحص نصاً
 * كاملاً كأيّ ملف (XIR-012).
 * @type {Readonly<Record<string, ReadonlyArray<{ at: number, bytes: ReadonlyArray<number | null> }>>>}
 */
export const MEDIA_MAGIC = Object.freeze({
  '.png': [{ at: 0, bytes: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] }],
  '.jpg': [{ at: 0, bytes: [0xff, 0xd8, 0xff] }],
  '.jpeg': [{ at: 0, bytes: [0xff, 0xd8, 0xff] }],
  '.gif': [
    { at: 0, bytes: ascii('GIF87a') },
    { at: 0, bytes: ascii('GIF89a') },
  ],
  '.webp': [{ at: 8, bytes: ascii('WEBP') }],
  '.ico': [{ at: 0, bytes: [0x00, 0x00, 0x01, 0x00] }],
  '.pdf': [{ at: 0, bytes: ascii('%PDF-') }],
  '.zip': [
    { at: 0, bytes: [0x50, 0x4b, 0x03, 0x04] },
    { at: 0, bytes: [0x50, 0x4b, 0x05, 0x06] },
  ],
  '.gz': [{ at: 0, bytes: [0x1f, 0x8b] }],
  '.tar': [{ at: 257, bytes: ascii('ustar') }],
  '.woff': [{ at: 0, bytes: ascii('wOFF') }],
  '.woff2': [{ at: 0, bytes: ascii('wOF2') }],
  '.ttf': [
    { at: 0, bytes: [0x00, 0x01, 0x00, 0x00] },
    { at: 0, bytes: ascii('true') },
    { at: 0, bytes: ascii('OTTO') },
  ],
  '.eot': [{ at: 34, bytes: [0x4c, 0x50] }],
  '.mp4': [{ at: 4, bytes: ascii('ftyp') }],
  '.mp3': [
    { at: 0, bytes: ascii('ID3') },
    { at: 0, bytes: [0xff, 0xfb] },
    { at: 0, bytes: [0xff, 0xf3] },
    { at: 0, bytes: [0xff, 0xf2] },
  ],
  '.wasm': [{ at: 0, bytes: [0x00, 0x61, 0x73, 0x6d] }],
  '.node': [
    { at: 0, bytes: [0x7f, 0x45, 0x4c, 0x46] },
    { at: 0, bytes: ascii('MZ') },
    { at: 0, bytes: [0xcf, 0xfa, 0xed, 0xfe] },
  ],
});

/**
 * هل الملف وسائطُ حقيقيةٌ بمحتواه؟ الامتداد وحده لا يكفي: `.png` بلا توقيع PNG
 * ملفٌّ نصّيٌّ مموَّه ويُفحص كاملاً.
 *
 * **قيدٌ معلَن:** المحتوى المضغوط (`.gz` و`.zip` و`.woff2`) لا يُفكّ؛ مفتاحٌ داخل
 * أرشيفٍ حقيقيٍّ مضغوطٍ لا يُرى نصّاً. ما يُرى هو رأسُ PEM غيرُ مضغوطٍ في أيّ موضع.
 * @param {string} ext - الامتداد بحروف صغيرة مع النقطة
 * @param {Buffer} buffer - بايتات الملف
 * @returns {boolean}
 */
export function isGenuineMedia(ext, buffer) {
  const sigs = MEDIA_MAGIC[ext];
  if (!sigs) return false;
  return sigs.some(({ at, bytes }) => {
    if (buffer.length < at + bytes.length) return false;
    return bytes.every((b, i) => b === null || buffer[at + i] === b);
  });
}

/** مسار إعدادات الأدلة المثبَّتة نسبةً إلى جذر المستودع. */
export const PINNED_EVIDENCE_CONFIG = 'config/pinned-evidence.json';

/**
 * أدلة مثبَّتة بايتاً ببايت.
 * @typedef {{ path: string, sha256: string, bytes: number, pinnedBy: string,
 *   scanAllow?: Array<{ scanner: 'secrets' | 'keys', line: number, id: string, reason: string }> }} PinnedEvidence
 */

/**
 * يقرأ الإعدادات من جذرٍ معيّن. غيابها يعني «لا استثناء» لا خطأ، حتى تعمل
 * الماسحات على جذورٍ مؤقتة في الاختبارات ومسارات التشغيل.
 * @param {string} root - جذر المستودع
 * @returns {PinnedEvidence[]}
 */
export function loadPinnedEvidence(root) {
  let raw;
  try {
    raw = readFileSync(join(root, PINNED_EVIDENCE_CONFIG), 'utf8');
  } catch {
    return [];
  }
  const parsed = JSON.parse(raw);
  return Array.isArray(parsed.files) ? parsed.files : [];
}

/**
 * @param {Buffer} buffer
 * @returns {string} SHA-256 ستّ عشريّاً
 */
export function sha256Hex(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

/**
 * يُسقط من مخالفات ملفٍّ ما أذنت به الإعدادات **فقط** إن طابقت بصمةُ الملفِّ
 * البصمةَ المثبَّتة. أيّ تعديلٍ على الدليل يُبطل الاستثناء فتظهر المخالفة، ويسقط
 * معها اختبار التثبيت. والاستثناء بالسطر والمعرّف معاً، لا بالملف كلّه.
 * @template {{ line: number, id: string }} F
 * @param {F[]} findings - مخالفات الملف
 * @param {string} rel - مساره النسبي بصيغة `/`
 * @param {Buffer} buffer - بايتاته
 * @param {PinnedEvidence[]} pinned - الإعدادات
 * @param {'secrets' | 'keys'} scanner - اسم الماسح
 * @returns {F[]}
 */
export function applyPinnedAllowances(findings, rel, buffer, pinned, scanner) {
  if (findings.length === 0) return findings;
  const entry = pinned.find((p) => p.path === rel);
  if (!entry || !entry.scanAllow || entry.scanAllow.length === 0) return findings;
  if (sha256Hex(buffer) !== entry.sha256) return findings;
  const allowed = entry.scanAllow.filter((a) => a.scanner === scanner);
  return findings.filter((f) => !allowed.some((a) => a.line === f.line && a.id === f.id));
}

// ── XIR-023: النصُّ بترميزِ UTF-16 ──
//
// الماسحانِ كانا يقرآنِ البايتاتِ بـUTF-8 وحدَه، فسرٌّ أو مفتاحٌ مكتوبٌ بـUTF-16 (‏PowerShell
// و«المفكّرة» على Windows تكتبانِه افتراضاً) يصيرُ محارفَ بينَها NUL فلا يطابقُه كاشف. فيُكشَفُ
// الترميزُ بعلامةِ BOM أو بنمطِ NUL المتناوب، ويُفَكُّ إلى نصٍّ تُشغَّلُ عليه الكواشفُ **إلى جانبِ**
// الخامّ لا بدلاً منه (‏فلا يضيعُ ما كانَ يُكتشَفُ قبلاً، ومنه إصلاحُ XIR-005 لملفّاتِ NUL). وما
// كُشِفَ ترميزُه ولم يُفَكّ (‏طولٌ فرديٌّ أو نصفُ زوجٍ بديلٍ يتيم) فشلٌ مغلقٌ `UNSCANNED`.

/** نسبةُ NUL في إحدى الخانتين (‏الزوجيّة أو الفرديّة) التي يُعَدُّ بعدَها الملفُّ UTF-16 بلا BOM. */
export const UTF16_NUL_RATIO = 0.3;

/**
 * يكشفُ ترميزَ UTF-16: BOM أوّلاً (‏`FF FE` صغيرُ الطرف، `FE FF` كبيرُه)، ثمّ نمطُ NUL **المتناوب**:
 * أكثرُ من `UTF16_NUL_RATIO` من بايتاتِ خانةٍ واحدةٍ NUL، وهي **أكثرُ من ضعفِ** نسبةِ الخانةِ الأخرى —
 * فـASCII بـUTF-16LE صفرُه في الخانةِ الفرديّة، وبـBE في الزوجيّة. والثنائيُّ المملوءُ أصفاراً في
 * الخانتين معاً (‏ELF، حالةُ TPM) ليس متناوباً فلا يُعَدُّ نصّاً، ويُغطّيه الفكُّ المتساهلُ في `textsForScan`.
 * @param {Buffer} buffer - بايتاتُ الملف
 * @returns {{ encoding: 'utf-16le' | 'utf-16be', bom: boolean } | null}
 */
export function detectUtf16(buffer) {
  if (buffer.length >= 2) {
    if (buffer[0] === 0xff && buffer[1] === 0xfe) return { encoding: 'utf-16le', bom: true };
    if (buffer[0] === 0xfe && buffer[1] === 0xff) return { encoding: 'utf-16be', bom: true };
  }
  if (buffer.length < 4) return null;
  let evenNul = 0;
  let oddNul = 0;
  for (let i = 0; i < buffer.length; i++) {
    if (buffer[i] !== 0) continue;
    if (i % 2 === 0) evenNul += 1;
    else oddNul += 1;
  }
  const evenRatio = evenNul / Math.ceil(buffer.length / 2);
  const oddRatio = oddNul / Math.floor(buffer.length / 2);
  if (oddRatio > UTF16_NUL_RATIO && oddRatio > 2 * evenRatio) {
    return { encoding: 'utf-16le', bom: false };
  }
  if (evenRatio > UTF16_NUL_RATIO && evenRatio > 2 * oddRatio) {
    return { encoding: 'utf-16be', bom: false };
  }
  return null;
}

/**
 * يفكُّ UTF-16 إلى نصٍّ بفكٍّ صارمٍ (‏`fatal`)، أو يُعيدُ سببَ التعذّر.
 * @param {Buffer} buffer - بايتاتُ الملف
 * @returns {{ encoding: string, text: string } | { encoding: string, error: string } | null}
 *   `null` إن لم يكن الملفُّ UTF-16
 */
export function decodeUtf16ForScan(buffer) {
  const detected = detectUtf16(buffer);
  if (detected === null) return null;
  const { encoding, bom } = detected;
  const body = bom ? buffer.subarray(2) : buffer;
  if (body.length % 2 !== 0) {
    return { encoding, error: `طولٌ فرديٌّ (${body.length} بايت) لا يُفَكُّ بـ${encoding}` };
  }
  // ‏`TextDecoder` يعرفُ `utf-16le` وحدَه في كلِّ بناءاتِ Node؛ فالكبيرُ الطرفِ يُقلَبُ زوجاً زوجاً.
  const le = encoding === 'utf-16be' ? Buffer.from(body).swap16() : body;
  try {
    const text = new TextDecoder('utf-16le', { fatal: true, ignoreBOM: true }).decode(le);
    return { encoding, text };
  } catch {
    return { encoding, error: `تسلسلٌ غيرُ صالحٍ بـ${encoding} (‏نصفُ زوجٍ بديلٍ يتيم)` };
  }
}

/**
 * فكٌّ متساهلٌ بالطرفين (‏بلا `fatal`، والبايتُ الفرديُّ الأخيرُ مُسقَط) لكلِّ ملفٍّ فيه NUL لم يُكشَفْ
 * UTF-16 صريحاً: سرٌّ بـUTF-16 محشوٌّ بأصفارٍ تُفسِدُ نمطَ التناوبِ لا يختفي بذلك.
 * @param {Buffer} buffer
 * @returns {string[]}
 */
function lenientUtf16(buffer) {
  const even = buffer.subarray(0, buffer.length - (buffer.length % 2));
  const decoder = new TextDecoder('utf-16le', { ignoreBOM: true });
  return [decoder.decode(even), decoder.decode(Buffer.from(even).swap16())];
}

/**
 * النصوصُ التي تُشغَّلُ عليها الكواشف: الخامُّ بـUTF-8 دائماً؛ والمفكوكُ صارماً إن كُشِفَ UTF-16
 * (‏وتعذُّرُه `unscanned`)؛ وإلا فالمفكوكُ متساهلاً بالطرفين إن كانَ في الملفِّ NUL.
 * والوسائطُ الحقيقيّةُ بتوقيعِها (‏XIR-012) بالمتساهلِ وحدَه، وتبقى على الكواشفِ البنيويّة.
 * @param {Buffer} buffer - بايتاتُ الملف
 * @param {{ media?: boolean }} [options]
 * @returns {{ texts: string[], unscanned?: string }}
 */
export function textsForScan(buffer, options = {}) {
  const texts = [buffer.toString('utf8')];
  // الوسائطُ الحقيقيّةُ بايتاتُها ليست نصّاً: لا فكَّ صارماً ولا `unscanned`، والمتساهلُ وحدَه
  // — فرأسُ PEM بـUTF-16 مدسوسٌ في PNG حقيقيٍّ تلتقطُه الكواشفُ البنيويّة.
  if (options.media === true) return { texts: [...texts, ...lenientUtf16(buffer)] };
  const decoded = decodeUtf16ForScan(buffer);
  if (decoded !== null) {
    if ('error' in decoded) return { texts, unscanned: decoded.error };
    texts.push(decoded.text);
    return { texts };
  }
  if (buffer.includes(0)) texts.push(...lenientUtf16(buffer));
  return { texts };
}

/**
 * يُسقِطُ تكرارَ المطابقةِ نفسِها من الخامِّ والمفكوك (‏المعرّفُ والسطرُ والمقتطف).
 * @template {{ id: string, line: number, excerpt: string }} T
 * @param {T[]} findings
 * @returns {T[]}
 */
export function dedupeFindings(findings) {
  const seen = new Set();
  return findings.filter((f) => {
    const key = `${f.id}\u0000${f.line}\u0000${f.excerpt}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

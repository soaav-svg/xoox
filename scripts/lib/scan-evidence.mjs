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

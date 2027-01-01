#!/usr/bin/env node
// فحص الأسرار — المسار M0.08
//
// الغرض:      يمنع دفع أي مفتاح أو توكن أو كلمة سر إلى المستودع (المادة 7 من القاعدة الحاكمة).
// المدخلات:   ملفات المستودع (الوسائط تُعرف بتوقيعها لا بامتدادها؛ والمستثنى بمساره النسبي).
// المخرجات:   0 إذا لم يُعثر على شيء، و1 مع تقرير عند العثور على مادة سرية
//             أو على ما لم يُفحص (الفشل مغلق: XIR-005).
// التشغيل:    node scripts/scan-secrets.mjs [--path <مسار>]
// الاختبار:   node --test tests/tooling/scan-secrets.test.mjs
// الصلاحيات:  قراءة فقط. لا يمرّ ببوابة التاج.
// المالك:     مسؤول بنية البناء.

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, extname, basename, sep } from 'node:path';
import { applyPinnedAllowances, isGenuineMedia, loadPinnedEvidence } from './lib/scan-evidence.mjs';

/** أنماط المواد السرية. كل نمط له معرّف وسبب حتى يكون التقرير مفهومًا. */
export const PATTERNS = [
  {
    id: 'GITHUB_PAT_CLASSIC',
    reason: 'توكن GitHub شخصي (النمط القديم)',
    re: /ghp_[A-Za-z0-9]{36}/,
  },
  {
    id: 'GITHUB_PAT_FINE_GRAINED',
    reason: 'توكن GitHub دقيق الصلاحيات',
    re: /github_pat_[A-Za-z0-9_]{60,}/,
  },
  {
    id: 'GITHUB_OTHER_TOKEN',
    reason: 'توكن GitHub (تطبيق أو تحديث أو خادم)',
    re: /gh[ousr]_[A-Za-z0-9]{36}/,
  },
  {
    id: 'PRIVATE_KEY_BLOCK',
    reason: 'كتلة مفتاح خاص — سقوط جذر الثقة',
    // XIR-008: يشمل كتلة PGP (`PRIVATE KEY BLOCK`) وأي بادئة متعددة الكلمات.
    re: /-----BEGIN(?: [A-Z0-9]+)* PRIVATE KEY(?: BLOCK)?-----/,
  },
  {
    id: 'AWS_ACCESS_KEY_ID',
    reason: 'معرّف مفتاح وصول AWS',
    re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/,
  },
  {
    id: 'AWS_SECRET_ACCESS_KEY',
    reason: 'مفتاح AWS السري',
    re: /aws_secret_access_key\s*[=:]\s*['"]?[A-Za-z0-9/+=]{40}/i,
  },
  {
    id: 'SLACK_TOKEN',
    reason: 'توكن Slack',
    re: /xox[abprs]-[A-Za-z0-9-]{10,}/,
  },
  {
    id: 'OPENAI_KEY',
    reason: 'مفتاح واجهة OpenAI',
    re: /\bsk-(?:proj-)?[A-Za-z0-9_-]{32,}\b/,
  },
  {
    id: 'GOOGLE_API_KEY',
    reason: 'مفتاح واجهة Google',
    re: /\bAIza[0-9A-Za-z_-]{35}\b/,
  },
  {
    id: 'JWT',
    reason: 'رمز JWT مكتمل',
    re: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/,
  },
  {
    id: 'GENERIC_SECRET_ASSIGNMENT',
    reason: 'إسناد سر بقيمة حرفية طويلة',
    // XIR-007: الحدّ قبل الكلمة ليس `\b` لأن `_` حرف كلمة فلا حدّ في `DB_PASSWORD`.
    // الحدّ الآن: لا حرف أو رقم قبل الكلمة ولا بعدها، فتُلتقط `DB_PASSWORD`
    // و`OPENAI_API_KEY` و`KING_PRIVATE_KEY`، ولا تُلتقط `passwordHash`.
    re: /(?<![A-Za-z0-9])(?:secret|password|passwd|api[_-]?key|access[_-]?token|auth[_-]?token|private[_-]?key|signing[_-]?key|key[_-]?seed)(?![A-Za-z0-9])\s*[=:]\s*['"][^'"\s]{20,}['"]/i,
  },
  {
    id: 'CONNECTION_STRING_WITH_PASSWORD',
    reason: 'سلسلة اتصال تحتوي كلمة سر',
    re: /\b(?:postgres|postgresql|mysql|mongodb(?:\+srv)?|redis|amqp):\/\/[^:@\s/]+:[^@\s/]{6,}@/i,
  },
];

/**
 * مجلدات تُتخطّى **في جذر المستودع فقط** (مسار نسبي من الجذر، لا اسم في أي عمق).
 * XIR-003: المطابقة بالاسم في أي عمق كانت تُسقط `keys/tmp/` و`state/build/`
 * وأمثالهما، وهي مواضع مادة المفاتيح على قرص الخدمة نفسها.
 */
export const REPO_SKIP_DIRS = Object.freeze([
  'node_modules',
  '.git',
  'dist',
  'build',
  'coverage',
  '.cache',
  'tmp',
  '.tmp',
]);

/**
 * ملفات مستثناة **بمسارها النسبي من الجذر** (XIR-004)، لا باسمها في أي مكان.
 * هي الفاحص نفسه واختباره (فيهما الأنماط) وقفل الاعتماديات الجذري.
 */
export const REPO_SKIP_FILES = Object.freeze([
  'package-lock.json',
  'scripts/scan-secrets.mjs',
  'tests/tooling/scan-secrets.test.mjs',
]);

const BINARY_EXT = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.ico',
  '.pdf',
  '.zip',
  '.gz',
  '.tar',
  '.woff',
  '.woff2',
  '.ttf',
  '.eot',
  '.mp4',
  '.mp3',
  '.wasm',
  '.node',
]);

/**
 * كواشف بنيويّة تُطبَّق حتى على الوسائط الحقيقيّة (XIR-012): صيغتها لا تقع صدفةً في بايتات.
 * رأسُ كتلةِ المفتاح، وكلُّ رمزٍ ذي بادئةٍ ثابتةٍ وطولٍ محدَّد (‏`ghp_` و`github_pat_` و`gh[ousr]_`
 * و`AKIA`/`ASIA` و`xox?-` و`sk-` و`AIza` وJWT)، واسمُ `aws_secret_access_key` الحرفيّ
 * (‏WL-791، متابعةُ المراجعِ في XIR-3). وتبقى خارجَها الكواشفُ العامّةُ التي تطابقُ أيَّ
 * «اسم = قيمة» (‏`GENERIC_SECRET_ASSIGNMENT` و`CONNECTION_STRING_WITH_PASSWORD`) تجنّباً لضجيجِ البايتات.
 */
export const STRUCTURAL_IDS = new Set([
  'PRIVATE_KEY_BLOCK',
  'GITHUB_PAT_CLASSIC',
  'GITHUB_PAT_FINE_GRAINED',
  'GITHUB_OTHER_TOKEN',
  'AWS_ACCESS_KEY_ID',
  'AWS_SECRET_ACCESS_KEY',
  'SLACK_TOKEN',
  'OPENAI_KEY',
  'GOOGLE_API_KEY',
  'JWT',
]);

/** امتدادات ملفات المفاتيح: وجودها في المستودع مخالفة بذاتها. */
const FORBIDDEN_EXT = new Set(['.pem', '.key', '.p12', '.pfx', '.keystore', '.jks']);

/**
 * الحدّ الأعلى لما يُقرأ كاملاً. ما فوقه لا يُتخطّى بصمت (XIR-005): يُسجَّل
 * «غير مفحوص» ويُفشل الفحص. الحدّ سابقاً 2 MiB وكان يُسقط `05-work-log.md`.
 */
export const MAX_SCAN_BYTES = 64 * 1024 * 1024;

/**
 * مخالفة واحدة: الملف والسطر ومعرّف النمط وسببه ومقتطف محجوب.
 * يُسمّى النوع مرة واحدة هنا لأنه عقد مشترك بين الفحص النصي وفحص المستودع
 * والاختبارات، فلا يُعاد وصف شكله في كل موضع.
 * @typedef {{ file: string, line: number, id: string, reason: string, excerpt: string }} Finding
 */

/**
 * مسار لم يُفحص ولماذا. كل عنصر منه يُفشل الفحص (XIR-005): الفشل مغلق لا مفتوح.
 * @typedef {{ path: string, reason: string }} Unscanned
 */

/**
 * يحوّل مساراً نسبياً إلى صيغة `/` الموحّدة للمقارنة مع قوائم الاستثناء.
 * @param {string} rel - مسار نسبي بفاصل النظام
 * @returns {string}
 */
export function toPosix(rel) {
  return rel.split(sep).join('/');
}

/**
 * يحوّل مسارات لم تُفحص إلى مخالفات تُفشل الفحص.
 * @param {Unscanned[]} unscanned - ما لم يُفحص
 * @returns {Finding[]}
 */
export function unscannedFindings(unscanned) {
  return unscanned.map((u) => ({
    file: u.path,
    line: 0,
    id: 'UNSCANNED',
    reason: `لم يُفحص: ${u.reason} — الفشل مغلق، فما لا يُفحص لا يُعدّ نظيفاً`,
    excerpt: basename(u.path),
  }));
}

/**
 * يفحص نصًا واحدًا ويعيد قائمة المخالفات.
 * @param {string} text - النص المفحوص
 * @param {string} [label='<نص>'] - اسم يُنسب إليه الاكتشاف في التقرير
 * @returns {Finding[]}
 */
export function scanText(text, label = '<نص>') {
  /** @type {Finding[]} */
  const findings = [];
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    // سطر مُعلَّم صراحةً كمثال غير حقيقي يُتجاوز، ليبقى التوثيق ممكنًا
    if (line.includes('secret-scan:allow')) continue;
    for (const p of PATTERNS) {
      const m = p.re.exec(line);
      if (m) {
        findings.push({
          file: label,
          line: i + 1,
          id: p.id,
          reason: p.reason,
          excerpt: redact(m[0]),
        });
      }
    }
  }
  return findings;
}

/**
 * يحجب وسط المطابقة حتى لا يُطبع السر في السجلات.
 * @param {string} value - النص المطابِق كما وُجد في الملف
 * @returns {string} نصّ محجوب يُظهر أربعة أحرف من كل طرف فقط
 */
export function redact(value) {
  if (value.length <= 10) return '*'.repeat(value.length);
  return `${value.slice(0, 4)}${'*'.repeat(Math.min(24, value.length - 8))}${value.slice(-4)}`;
}

/**
 * يجمع الملفات تحت جذر، ويسجّل كل ما تعذّر الوصول إليه بدل ابتلاعه.
 *
 * - الجذر قد يكون ملفاً: يُعاد هو نفسه (كان `readdirSync` يفشل عليه فيعود
 *   الفحص فارغاً بصمت).
 * - `skipDirs` مسارات نسبية من الجذر بصيغة `/`، لا أسماء في أي عمق (XIR-003).
 * - الرابط الرمزي إلى ملف يُتبع ويُفحص هدفه باسم الرابط؛ وإلى مجلد لا يُتبع
 *   (منعاً للحلقات) ويُسجَّل «غير مفحوص».
 * @param {string} root - الجذر المراد فحصه (مجلد أو ملف)
 * @param {{ skipDirs?: readonly string[] }} [options]
 * @returns {{ files: string[], unscanned: Unscanned[] }}
 */
export function collectEntries(root, options = {}) {
  const skip = new Set(options.skipDirs ?? REPO_SKIP_DIRS);
  /** @type {string[]} */
  const files = [];
  /** @type {Unscanned[]} */
  const unscanned = [];
  /** @param {string} full */
  const label = (full) => toPosix(relative(root, full)) || basename(full);

  let rootStat;
  try {
    rootStat = statSync(root);
  } catch (error) {
    unscanned.push({ path: root, reason: `الجذر غير قابل للوصول (${codeOf(error)})` });
    return { files, unscanned };
  }
  if (rootStat.isFile()) return { files: [root], unscanned };

  /** @param {string} dir */
  const walk = (dir) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch (error) {
      unscanned.push({ path: label(dir), reason: `مجلد غير مقروء (${codeOf(error)})` });
      return;
    }
    for (const e of entries) {
      const full = join(dir, e.name);
      if (e.isDirectory()) {
        if (skip.has(label(full))) continue;
        walk(full);
      } else if (e.isFile()) {
        files.push(full);
      } else if (e.isSymbolicLink()) {
        let target;
        try {
          target = statSync(full);
        } catch (error) {
          unscanned.push({ path: label(full), reason: `رابط رمزي مكسور (${codeOf(error)})` });
          continue;
        }
        if (target.isFile()) files.push(full);
        else unscanned.push({ path: label(full), reason: 'رابط رمزي إلى غير ملف لا يُتبع' });
      }
    }
  };
  walk(root);
  return { files, unscanned };
}

/**
 * توافق خلفي: الملفات وحدها. من يحتاج «غير المفحوص» يستعمل `collectEntries`.
 * @param {string} root - الجذر المراد فحصه
 * @returns {string[]}
 */
export function collectFiles(root) {
  return collectEntries(root).files;
}

/**
 * رمز الخطأ المختصر للتقرير.
 * @param {unknown} error
 * @returns {string}
 */
function codeOf(error) {
  return error && typeof error === 'object' && 'code' in error ? String(error.code) : 'UNKNOWN';
}

/**
 * يقرأ ملفاً للفحص أو يسجّل سبب تعذّره.
 * @param {string} file - المسار المطلق
 * @param {number} maxBytes - الحدّ الأعلى للحجم
 * @returns {{ buffer: Buffer } | { reason: string }}
 */
export function readForScan(file, maxBytes = MAX_SCAN_BYTES) {
  let size;
  try {
    size = statSync(file).size;
  } catch (error) {
    return { reason: `تعذّرت معرفة الحجم (${codeOf(error)})` };
  }
  if (size > maxBytes) return { reason: `أكبر من ${maxBytes} بايت (${size})` };
  try {
    return { buffer: readFileSync(file) };
  } catch (error) {
    return { reason: `ملف غير مقروء (${codeOf(error)})` };
  }
}

/**
 * الفحص الكامل لمستودع. الملفات التي فيها بايت NUL تُفحص نصياً أيضاً (XIR-005):
 * السر المزروع لا يختفي لأن بجواره بايتاً صفرياً.
 * @param {string} root - جذر المستودع
 * @returns {Finding[]} كل المطابقات، ومعها ما لم يُفحص بمعرّف `UNSCANNED`
 */
export function scanRepository(root) {
  /** @type {Finding[]} */
  const findings = [];
  const { files, unscanned } = collectEntries(root);
  const skipFiles = new Set(REPO_SKIP_FILES);
  const pinned = loadPinnedEvidence(root);
  for (const file of files) {
    const rel = toPosix(relative(root, file)) || basename(file);
    const ext = extname(file).toLowerCase();

    if (FORBIDDEN_EXT.has(ext)) {
      findings.push({
        file: rel,
        line: 0,
        id: 'FORBIDDEN_KEY_FILE',
        reason: `ملف بامتداد مواد مفاتيح (${ext}) لا يجوز وجوده في المستودع`,
        excerpt: basename(file),
      });
      continue;
    }
    if (skipFiles.has(rel)) continue;

    const read = readForScan(file);
    if ('reason' in read) {
      unscanned.push({ path: rel, reason: read.reason });
      continue;
    }
    // XIR-012: الامتداد لا يُعفي. وسائطُ حقيقيةٌ بتوقيعها تُفحص بالكواشف البنيويّة
    // وحدها (رأس كتلة المفتاح) تجنّباً لضجيج البايتات، وما لا يطابق توقيعَ امتداده
    // يُفحص كاملاً كأيّ ملفٍّ نصّي.
    let fileFindings = scanText(read.buffer.toString('utf8'), rel);
    if (BINARY_EXT.has(ext) && isGenuineMedia(ext, read.buffer)) {
      fileFindings = fileFindings.filter((f) => STRUCTURAL_IDS.has(f.id));
    }
    // XIR-011: استثناءُ الدليل المثبَّت بمساره وبصمته في الإعدادات، لا بتعليقٍ فيه.
    findings.push(...applyPinnedAllowances(fileFindings, rel, read.buffer, pinned, 'secrets'));
  }
  findings.push(...unscannedFindings(unscanned));
  return findings;
}

// ── التشغيل من سطر الأوامر ──
const isMain = process.argv[1] && import.meta.url.endsWith(basename(process.argv[1]));
if (isMain) {
  const idx = process.argv.indexOf('--path');
  const root = idx !== -1 ? (process.argv[idx + 1] ?? '.') : '.';
  const findings = scanRepository(root);

  if (findings.length === 0) {
    console.log('✅ فحص الأسرار: لا مادة سرية مكتشفة.');
    process.exit(0);
  }

  console.error(`⛔ فحص الأسرار: ${findings.length} مخالفة.\n`);
  for (const f of findings) {
    console.error(`  ${f.file}:${f.line}  [${f.id}]  ${f.reason}`);
    console.error(`      المقتطف المحجوب: ${f.excerpt}`);
  }
  console.error(
    '\nالمطلوب: أزل المادة السرية من الملف ومن تاريخ Git، وأبطل المفتاح المكشوف وأصدر غيره.',
  );
  console.error('إن كان المقتطف مثالًا توثيقيًا لا سرًا، أضف في نهاية السطر: secret-scan:allow');
  process.exit(1);
}

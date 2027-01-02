#!/usr/bin/env node
// فحص مادة المفاتيح الخاصة — الخطوة M2.03 (الفجوة G1)
//
// الغرض:      يفشل عند اكتشاف مادة مفتاح خاص في أي مسار: في المستودع أو على
//             قرص الخدمة. هو الدليل الآلي لمعيار M2.03، لا وعدٌ في وثيقة.
// المدخلات:   مسار أو أكثر (--path يتكرر). الافتراضي: المستودع ومسارات
//             التشغيل المعلَنة أدناه إن وُجدت.
// المخرجات:   0 إذا لم توجد مخالفة، و1 مع تقرير محجوب عند وجودها.
// التشغيل:    node scripts/scan-private-keys.mjs [--path <مسار>]... [--production]
// الاختبار:   node --test tests/tooling/scan-private-keys.test.mjs
// الصلاحيات:  قراءة فقط. لا يمرّ ببوابة التاج.
// المالك:     مسؤول جذر الثقة.
//
// لماذا فاحص ثانٍ مع وجود scan-secrets؟ لأن سؤالهما مختلف: الأول يمنع دفع
// **سرّ** إلى المستودع، وهذا يمنع **إقامة مادة مفتاح خاص** في أي مسار يقرأه
// جذر الثقة — ومنه قرص الخدمة الذي لا يدخل Git أصلاً فلا يراه الأول. وأدوات
// القراءة والحجب مشتركة بينهما (تُستورد من الأول) فلا تنفيذان للحجب يتفارقان.

import { existsSync, statSync } from 'node:fs';
import { basename, extname, relative, resolve } from 'node:path';
import {
  REPO_SKIP_DIRS,
  collectEntries,
  readForScan,
  redact,
  toPosix,
  unscannedFindings,
} from './scan-secrets.mjs';
import {
  applyPinnedAllowances,
  dedupeFindings,
  isGenuineMedia,
  loadPinnedEvidence,
  textsForScan,
} from './lib/scan-evidence.mjs';

// الأنماط تُركَّب من قِطع لأن كتابة رأس PEM كاملاً في ملف الفاحص يجعله يُبلّغ
// عن نفسه. والتركيب هنا ليس تحايلاً على الفاحص: هذا الملف مستثنى صراحةً أدناه،
// والتركيب يبقي الأنماط مقروءة لمن يراجعها.
const B = '-----BEGIN';
const PK = 'PRIVATE KEY-----';
const PGP_PK = 'PRIVATE KEY BLOCK-----';

/**
 * كاشف واحد: معرّف وسبب وتعبير ودرجة خطورة.
 * الخطورة `error` تُفشل الفحص دائماً، و`production` تُفشله في وضع الإنتاج فقط.
 * @typedef {{ id: string, reason: string, re: RegExp, severity: 'error' | 'production' }} Detector
 */

/** @type {Detector[]} */
export const DETECTORS = [
  {
    id: 'PEM_PRIVATE_KEY',
    reason: 'كتلة مفتاح خاص بترميز PEM',
    re: new RegExp(`${B}(?: [A-Z0-9]+)* ${PK}`),
    severity: 'error',
  },
  {
    // XIR-008: `PRIVATE KEY BLOCK` لا يطابق نمط PEM لأن بعد KEY تأتي ` BLOCK`.
    id: 'PGP_PRIVATE_KEY_BLOCK',
    reason: 'كتلة مفتاح PGP خاص',
    re: new RegExp(`${B} PGP ${PGP_PK}`),
    severity: 'error',
  },
  {
    id: 'OPENSSH_PRIVATE_KEY',
    reason: 'مفتاح OpenSSH خاص',
    re: new RegExp(`${B} OPENSSH ${PK}`),
    severity: 'error',
  },
  {
    id: 'PKCS8_ED25519_DER',
    reason: 'مفتاح Ed25519 خاص بترميز PKCS8 مُصمَّت (base64) — رأس معروف',
    re: /MC4CAQAwBQYDK2Vw/,
    severity: 'error',
  },
  {
    // رؤوس base64 دقيقة لا تخمينية: كل واحد منها هو ترميز رأس DER لنوع مفتاح
    // خاص بعينه. التخمين بأنماط فضفاضة على كتل base64 كان يُنتج إنذارات كاذبة
    // على كل تجزئة وتوقيع في المستودع، وفاحصٌ يصيح كذباً يُعطَّل بعد أسبوع.
    id: 'DER_PRIVATE_KEY_HEADER',
    reason: 'مفتاح خاص بترميز DER مُصمَّت (base64) — رأس نوع معروف',
    re: new RegExp(
      [
        'MII[A-Za-z0-9+/]{2,4}IBADANBgkqhkiG9w0BAQ', // RSA بترميز PKCS8
        'MII[A-Za-z0-9+/]{2,4}IBAAKCAQEA', // RSA بترميز PKCS1
        'MIGHAgEAMBMGByqGSM49', // منحنى إهليلجي بترميز PKCS8
        'MHcCAQEE[A-Za-z0-9+/]{20,}', // منحنى إهليلجي بترميز SEC1
      ].join('|'),
    ),
    severity: 'error',
  },
  {
    id: 'JWK_PRIVATE_KEY',
    reason: 'مفتاح JWK يحمل المُركّب الخاص "d"',
    // الترتيبان معاً: Node يُصدِّر JWK وفيه `kty` بعد `d`، وغيره يعكس، وحارسٌ
    // يشترط ترتيباً واحداً يمرّ عليه أشهر مُصدِّر في المشروع نفسه.
    re: /"kty"\s*:\s*"(?:OKP|EC|RSA)"[^}]{0,400}?"d"\s*:\s*"[A-Za-z0-9_-]{20,}"|"d"\s*:\s*"[A-Za-z0-9_-]{20,}"[^}]{0,400}?"kty"\s*:\s*"(?:OKP|EC|RSA)"/,
    severity: 'error',
  },
  {
    id: 'RAW_PRIVATE_MATERIAL_ASSIGNMENT',
    reason: 'إسناد مادة خاصة خامّة (بذرة أو مفتاح توقيع) بقيمة حرفية',
    // XIR-007: لا `\b` قبل الكلمة (لأن `_` حرف كلمة فتفوت `KING_PRIVATE_KEY`)،
    // وغير حساس لحالة الأحرف لتُلتقط `XUUX_KEY_SEED` و`king_signing_key`.
    re: /(?<![A-Za-z0-9])(?:private_?key|signing_?key|key_?seed|ed25519_?seed)(?![A-Za-z0-9])\s*[=:]\s*['"][A-Za-z0-9+/_=-]{40,}['"]/i,
    severity: 'error',
  },
  {
    id: 'ENCRYPTED_KEY_AT_REST',
    reason:
      'مادة مفتاح مشفَّرة على القرص (شكل EncryptedKeyStore) — مقبولة للتطوير، ممنوعة في الإنتاج',
    re: /"salt"\s*:\s*"[^"]+"\s*,\s*"iv"\s*:\s*"[^"]+"\s*,\s*"tag"\s*:/,
    severity: 'production',
  },
];

/** امتدادات ملفات مواد المفاتيح: وجود الملف بذاته مخالفة، بلا قراءة محتواه. */
// XIR-006: `.der` هي الصيغة الأصلية لتصدير المفاتيح في Node وOpenSSL.
const FORBIDDEN_EXT = new Set([
  '.pem',
  '.key',
  '.der',
  '.p8',
  '.p12',
  '.pfx',
  '.keystore',
  '.jks',
  '.ppk',
]);

/**
 * ملفات تحمل الأنماط بحكم وظيفتها، **بمسارها النسبي من جذر المستودع** (XIR-004):
 * الفاحصان واختباراهما وقفل الاعتماديات الجذري. تُطبَّق على جذر المستودع فقط،
 * ولا تُطبَّق على مسارات التشغيل.
 */
export const REPO_SKIP_FILES = Object.freeze([
  'scripts/scan-private-keys.mjs',
  'tests/tooling/scan-private-keys.test.mjs',
  'scripts/scan-secrets.mjs',
  'tests/tooling/scan-secrets.test.mjs',
  'package-lock.json',
]);

/**
 * رؤوس DER ثنائية لمفاتيح خاصة (XIR-006). كل رأس تسلسل بايتات محدد لبنية
 * مفتاح خاص بعينها، لا تخمين؛ و`null` بايت حرّ (طول متغيّر).
 * @type {ReadonlyArray<{ id: string, bytes: ReadonlyArray<number | null> }>}
 */
export const DER_SIGNATURES = Object.freeze([
  // PKCS8 OneAsymmetricKey لـ Ed25519/Ed448/X25519/X448: version 0 ثم OID 1.3.101.x
  { id: 'PKCS8_OKP', bytes: [0x02, 0x01, 0x00, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, null, 0x04] },
  // PKCS8 لـ RSA: version 0 ثم rsaEncryption 1.2.840.113549.1.1.1
  {
    id: 'PKCS8_RSA',
    bytes: [
      0x02, 0x01, 0x00, 0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01,
      0x01,
    ],
  },
  // PKCS8 لـ EC: version 0 ثم id-ecPublicKey 1.2.840.10045.2.1
  {
    id: 'PKCS8_EC',
    bytes: [0x02, 0x01, 0x00, 0x30, 0x13, 0x06, 0x07, 0x2a, 0x86, 0x48, 0xce, 0x3d, 0x02, 0x01],
  },
  // PKCS1 RSAPrivateKey: SEQUENCE طويل، version 0، ثم INTEGER المقياس بطول طويل
  { id: 'PKCS1_RSA', bytes: [0x30, 0x82, null, null, 0x02, 0x01, 0x00, 0x02, 0x82] },
  // SEC1 ECPrivateKey لـ P-256 (32 بايتاً) وP-384 (48) وP-521 (66)
  { id: 'SEC1_EC_P256', bytes: [0x30, 0x77, 0x02, 0x01, 0x01, 0x04, 0x20] },
  { id: 'SEC1_EC_P384', bytes: [0x30, 0x81, 0xa4, 0x02, 0x01, 0x01, 0x04, 0x30] },
  { id: 'SEC1_EC_P521', bytes: [0x30, 0x81, 0xdc, 0x02, 0x01, 0x01, 0x04, 0x42] },
]);

/**
 * يبحث في البايتات عن رأس مفتاح خاص DER.
 * @param {Buffer} buffer - محتوى الملف
 * @returns {string | null} معرّف الرأس أو null
 */
export function findDerPrivateKey(buffer) {
  for (const sig of DER_SIGNATURES) {
    const first = /** @type {number} */ (sig.bytes[0]);
    let from = 0;
    for (;;) {
      const at = buffer.indexOf(first, from);
      if (at === -1 || at + sig.bytes.length > buffer.length) break;
      let ok = true;
      for (let k = 1; k < sig.bytes.length; k += 1) {
        const want = sig.bytes[k];
        if (want !== null && buffer[at + k] !== want) {
          ok = false;
          break;
        }
      }
      if (ok) return sig.id;
      from = at + 1;
    }
  }
  return null;
}

const SKIP_EXT = new Set([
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
  '.mp4',
  '.mp3',
  '.wasm',
  '.node',
]);

/** علامة تجاوز سطرٍ صُرّح أنه توثيق لا مادة. */
const ALLOW_MARKER = 'private-key-scan:allow';

/** كواشف بنيويّة تُطبَّق حتى على الوسائط الحقيقيّة (XIR-012). */
const STRUCTURAL_IDS = new Set(['PEM_PRIVATE_KEY', 'PGP_PRIVATE_KEY_BLOCK', 'OPENSSH_PRIVATE_KEY']);

/**
 * مسارات التشغيل التي قد تسكن فيها مادة مفتاح على قرص الخدمة. تُفحص إن وُجدت.
 * الغرض أن الفحص لا يقتصر على ما يدخل Git: قرص الخدمة لا يدخله أصلاً، وهو
 * موضع الفجوة G1 نفسها.
 */
export const RUNTIME_PATHS = ['var', 'data', 'state', '.state', 'secrets', 'keys', '.keys'];

/** متغيّرات بيئة قد تُشير إلى مجلد مفاتيح؛ تُفحص قيمتها إن كانت موجودة. */
export const RUNTIME_ENV_VARS = ['KING_KEY_DIR', 'XUUX_KEY_DIR', 'KEY_STORE_DIR'];

/**
 * مخالفة واحدة.
 * @typedef {{ file: string, line: number, id: string, reason: string, excerpt: string, severity: 'error' | 'production' }} KeyFinding
 */

/**
 * يفحص نصاً واحداً.
 * @param {string} text - النص المفحوص
 * @param {string} [label='<نص>'] - اسم يُنسب إليه الاكتشاف
 * @returns {KeyFinding[]}
 */
export function scanTextForKeys(text, label = '<نص>') {
  /** @type {KeyFinding[]} */
  const findings = [];
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    if (line.includes(ALLOW_MARKER)) continue;
    for (const d of DETECTORS) {
      const m = d.re.exec(line);
      if (m) {
        findings.push({
          file: label,
          line: i + 1,
          id: d.id,
          reason: d.reason,
          excerpt: redact(m[0]),
          severity: d.severity,
        });
      }
    }
  }
  return findings;
}

/**
 * يفحص جذراً واحداً: كل ملف تحته، وامتداداته الممنوعة، ومحتواه نصاً وبايتات.
 *
 * - `repo: true` (الافتراضي) يطبّق استثناءات جذر المستودع بمسارات نسبية من
 *   الجذر (XIR-003/004). `repo: false` لمسارات التشغيل: لا يُتخطّى فيها شيء.
 * - ما لم يُفحص (غير مقروء، أكبر من الحد، رابط لا يُتبع) يصير مخالفة `UNSCANNED`
 *   تُفشل الفحص (XIR-005).
 * - الملف الثنائي لا يُتخطّى: يُفحص برؤوس DER (XIR-006) وبالأنماط النصية معاً.
 * @param {string} root - الجذر المفحوص (مجلد أو ملف)
 * @param {{ repo?: boolean }} [options]
 * @returns {KeyFinding[]}
 */
export function scanPathForKeys(root, options = {}) {
  const repo = options.repo ?? true;
  /** @type {KeyFinding[]} */
  const findings = [];
  if (!existsSync(root)) return findings;
  const { files, unscanned } = collectEntries(root, { skipDirs: repo ? REPO_SKIP_DIRS : [] });
  const skipFiles = new Set(repo ? REPO_SKIP_FILES : []);
  // مسارات التشغيل لا استثناء فيها: الإعدادات تُقرأ لجذر المستودع وحده.
  const pinned = repo ? loadPinnedEvidence(root) : [];
  for (const file of files) {
    const rel = toPosix(relative(root, file)) || basename(file);
    const ext = extname(file).toLowerCase();

    if (FORBIDDEN_EXT.has(ext)) {
      findings.push({
        file: rel,
        line: 0,
        id: 'FORBIDDEN_KEY_FILE',
        reason: `ملف بامتداد مواد مفاتيح (${ext}) لا يجوز وجوده في أي مسار للخدمة`,
        excerpt: basename(file),
        severity: 'error',
      });
      continue;
    }
    if (skipFiles.has(rel)) continue;

    const read = readForScan(file);
    if ('reason' in read) {
      unscanned.push({ path: rel, reason: read.reason });
      continue;
    }
    const der = findDerPrivateKey(read.buffer);
    if (der) {
      findings.push({
        file: rel,
        line: 0,
        id: 'DER_PRIVATE_KEY_BINARY',
        reason: `مفتاح خاص بترميز DER ثنائي (${der})`,
        excerpt: basename(file),
        severity: 'error',
      });
    }
    // XIR-012: الوسائط الحقيقيّة (بتوقيعها لا بامتدادها) تُفحص بالكواشف البنيويّة
    // وحدها تجنّباً للضجيج؛ وما لا يطابق توقيعَ امتداده يُفحص كاملاً.
    const media = SKIP_EXT.has(ext) && isGenuineMedia(ext, read.buffer);
    // XIR-023: النصُّ بـUTF-16 (‏BOM أو NUL متناوب) يُفَكُّ وتُشغَّلُ الكواشفُ عليه وعلى الخامّ معاً؛
    // وما كُشِفَ ترميزُه ولم يُفَكَّ `UNSCANNED` (‏فشلٌ مغلق).
    const { texts, unscanned: undecodable } = textsForScan(read.buffer, { media });
    if (undecodable !== undefined) unscanned.push({ path: rel, reason: undecodable });
    let fileFindings = dedupeFindings(texts.flatMap((text) => scanTextForKeys(text, rel)));
    if (media) {
      fileFindings = fileFindings.filter((f) => STRUCTURAL_IDS.has(f.id));
    }
    // XIR-011: استثناءُ الدليل المثبَّت بمساره وبصمته في الإعدادات.
    findings.push(...applyPinnedAllowances(fileFindings, rel, read.buffer, pinned, 'keys'));
  }
  for (const f of unscannedFindings(unscanned)) findings.push({ ...f, severity: 'error' });
  return findings;
}

/**
 * يجمع الجذور المطلوبة: ما طُلب صراحة (أو المستودع)، ومسارات التشغيل المعلَنة،
 * وما تُشير إليه متغيّرات البيئة. مسارات التشغيل تُفحص بلا أي استثناء.
 * @param {string[]} explicit - مسارات مطلوبة صراحة
 * XIR-020: المسارُ **الصريحُ** الغائبُ لا يُسقَطُ بصمت — يبقى في الخطّةِ بـ`missing: true`، فيصيرُ في
 * `scanAll` مخالفةَ `UNSCANNED` تُفشِلُ الفحص (‏كما في `scan-secrets`). وكان يُسقَطُ فيُعلَنُ «نظيف» عن خطأٍ
 * مطبعيٍّ في `--path` أو تركيبٍ لم يُركَّب. أمّا مساراتُ التشغيلِ الافتراضيّةُ فغيابُها لا يعني مادّةً غيرَ مفحوصة.
 * @returns {Array<{ root: string, repo: boolean, missing?: true }>} الجذورُ بلا تكرار، والصريحُ الغائبُ معلَّم
 */
export function resolveScanPlan(explicit = []) {
  /** @type {Array<{ root: string, repo: boolean, explicit: boolean }>} */
  const wanted = (explicit.length > 0 ? explicit : ['.']).map((r) => ({
    root: r,
    repo: true,
    explicit: explicit.length > 0,
  }));
  for (const p of RUNTIME_PATHS) wanted.push({ root: p, repo: false, explicit: false });
  for (const v of RUNTIME_ENV_VARS) {
    const value = process.env[v];
    if (value) wanted.push({ root: value, repo: false, explicit: false });
  }
  /** @type {Array<{ root: string, repo: boolean, missing?: true }>} */
  const out = [];
  for (const w of wanted) {
    const abs = resolve(w.root);
    if (out.some((o) => o.root === abs)) continue;
    if (existsSync(abs)) out.push({ root: abs, repo: w.repo });
    else if (w.explicit) out.push({ root: abs, repo: w.repo, missing: true });
  }
  return out;
}

/**
 * توافق خلفي: الجذور **الموجودة** وحدها (‏الصريحُ الغائبُ في `resolveScanPlan` بـ`missing`).
 * @param {string[]} explicit - مسارات مطلوبة صراحة
 * @returns {string[]}
 */
export function resolveScanRoots(explicit = []) {
  return resolveScanPlan(explicit)
    .filter((p) => !p.missing)
    .map((p) => p.root);
}

/**
 * الفحص الكامل عبر عدة جذور. السلاسل النصية تُعامَل جذوراً للمستودع.
 * @param {Array<string | { root: string, repo: boolean, missing?: boolean }>} roots - الجذور المفحوصة
 * @returns {KeyFinding[]}
 */
export function scanAll(roots) {
  /** @type {KeyFinding[]} */
  const findings = [];
  for (const entry of roots) {
    const { root, repo, missing } =
      typeof entry === 'string' ? { root: entry, repo: true, missing: undefined } : entry;
    const shown = relative(process.cwd(), root) || '.';
    if (missing || !existsSync(root)) {
      // ‏XIR-020: الجذرُ المطلوبُ غائبٌ ⇒ لم يُفحص، والفشلُ مغلق.
      for (const f of unscannedFindings([{ path: shown, reason: 'الجذر غير موجود (ENOENT)' }])) {
        findings.push({ ...f, severity: 'error' });
      }
      continue;
    }
    // ‏XIR-021: الجذرُ ملفٌّ مفرد ⇒ `f.file` اسمُه، والمسارُ المعروضُ مسارُ الملفِّ نفسِه لا `ملف/ملف`.
    const single = statSync(root).isFile();
    for (const f of scanPathForKeys(root, { repo })) {
      findings.push({ ...f, file: single ? shown : `${shown}/${f.file}` });
    }
  }
  return findings;
}

/**
 * يفصل ما يُفشل الفحص عمّا يُذكر فقط، حسب وضع التشغيل.
 * @param {KeyFinding[]} findings - كل المخالفات
 * @param {boolean} production - هل الفحص بوضع الإنتاج
 * @returns {{ blocking: KeyFinding[], noted: KeyFinding[] }}
 */
export function partitionBySeverity(findings, production) {
  /** @type {KeyFinding[]} */
  const blocking = [];
  /** @type {KeyFinding[]} */
  const noted = [];
  for (const f of findings) {
    if (f.severity === 'error' || production) blocking.push(f);
    else noted.push(f);
  }
  return { blocking, noted };
}

// ── التشغيل من سطر الأوامر ──
const isMain = process.argv[1] && import.meta.url.endsWith(basename(process.argv[1]));
if (isMain) {
  /** @type {string[]} */
  const explicit = [];
  for (let i = 2; i < process.argv.length; i += 1) {
    if (process.argv[i] === '--path' && process.argv[i + 1]) {
      explicit.push(/** @type {string} */ (process.argv[i + 1]));
      i += 1;
    }
  }
  const production = process.argv.includes('--production') || process.env.NODE_ENV === 'production';
  const plan = resolveScanPlan(explicit);
  const roots = plan.map((p) => (p.missing ? `${p.root} (غائب)` : p.root));
  const { blocking, noted } = partitionBySeverity(scanAll(plan), production);

  console.log(`═══ فحص مادة المفاتيح الخاصة (M2.03) ═══`);
  console.log(
    `الجذور المفحوصة: ${roots.map((r) => relative(process.cwd(), r) || '.').join(' · ')}`,
  );
  console.log(`الوضع: ${production ? 'إنتاج (المشفَّر على القرص ممنوع أيضاً)' : 'تطوير'}`);

  for (const f of noted) {
    console.log(`  ℹ ${f.file}:${f.line}  [${f.id}]  ${f.reason}`);
  }

  if (blocking.length === 0) {
    console.log('✅ لا مادة مفتاح خاص في أي مسار مفحوص.');
    process.exit(0);
  }

  console.error(`\n⛔ ${blocking.length} مخالفة مادة مفتاح خاص.\n`);
  for (const f of blocking) {
    console.error(`  ${f.file}:${f.line}  [${f.id}]  ${f.reason}`);
    console.error(`      المقتطف المحجوب: ${f.excerpt}`);
  }
  console.error(
    '\nالمطلوب: أزل المادة من المسار، وأبطل المفتاح المكشوف، وزوّد غيره في المخزن الخارجي',
  );
  console.error('عبر `provisionKingKey` (‏src/root-of-trust/king-key.mts).');
  console.error(`إن كان السطر توثيقاً لا مادة، أضف في نهايته: ${ALLOW_MARKER}`);
  process.exit(1);
}

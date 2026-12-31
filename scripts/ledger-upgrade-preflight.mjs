#!/usr/bin/env node
/**
 * `WL-785` — فحصُ ما قبلَ ترقيةِ دفترِ الأوامرِ (قراءةٌ فقط).
 *
 * يكشفُ ما يمنعُ ترقيةً آمنةً إلى إصدارِ `command-ledger.mts` ذي البصمةِ `f289c106`، **ولا يكتبُ
 * شيئاً**: لا يُصلحُ سطراً، ولا يحذفُ حدثاً، ولا يُعيدُ ترتيباً، ولا يُنشئُ مجلَّداً. والتحقّقُ من
 * قابليةِ التحميلِ يجري على **نسخةٍ** في مجلَّدٍ مؤقّتٍ خارجَ الدفتر.
 *
 * ثلاثةُ أقسام:
 * 1. **محتوى الدفتر:** `aborted` بعدَ `committed` (يرفضُه الإصدارُ الجديدُ فيتعطّلُ الدفترُ كلُّه)،
 *    و`committed` المكرَّر (تأكيدٌ مزدوجٌ سابق — تدقيقٌ لا رفض)، والسطرُ التالفُ أو بلا معرّف،
 *    والذيلُ المبتور، والحالةُ المجهولة. ثمّ تحميلُ نسخةٍ بالإصدارِ الجديد.
 * 2. **مجلَّدُ الحجوزات:** حجزٌ حيٌّ (أمرٌ قيدَ التنفيذ)، وحجزٌ ميتٌ بلا قرار (غامض)، وقفلٌ حيّ،
 *    وقفلٌ بصيغةِ الإصدارِ القديمِ (بلا `nonce`)، وعلامةُ استعادةٍ عالقة (‏`.breaking-*`).
 * 3. **بوابةُ التشغيلِ المختلط:** أيُّ عمليةٍ أخرى تُشيرُ إلى مجلَّدِ الدفترِ بواصفٍ مفتوحٍ أو
 *    مجلَّدِ عملٍ أو سطرِ أوامرَ أو بيئة. الإصدارُ القديمُ يحذفُ قفلَ الجديدِ الحيَّ (حدُّ `L12-1`
 *    المثبَتُ في الدورة 12)، ولا يستطيعُ الجديدُ منعَه؛ فالشرطُ إيقافُ **كلِّ** عملياتِ الدفترِ قبلَ
 *    الترقية، وهذه البوابةُ تتحقّقُ منه ولا تدّعي ترقيةً متدرّجة.
 *
 * المخرَج: تقريرُ JSON على stdout (أو `--out <ملف>`). رمزُ الخروج: 0 لا مانع، و2 مانعٌ واحدٌ على
 * الأقلّ، و1 خطأُ استعمال. حدودُه معلنةٌ في التقريرِ نفسِه (`limits`).
 *
 * الاستعمال: `node scripts/ledger-upgrade-preflight.mjs <مسار ledger.jsonl> [--out report.json]`
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const CLAIMS_SUFFIX = '.claims';

/**
 * @typedef {{ code: string, severity: 'blocker' | 'warning' | 'info', detail: string, id?: string, line?: number, path?: string, pid?: number }} Finding
 */

/** @param {string} text */
const sha256 = (text) => createHash('sha256').update(text).digest('hex');

/**
 * بدءُ العمليةِ بنبضاتِ الساعةِ من `/proc/<pid>/stat` (الحقل 22)، أو `null` إن لم توجد.
 * @param {number} pid
 * @returns {number | null}
 */
export function startTicksOf(pid) {
  try {
    const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
    const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
    const ticks = Number(fields[19]);
    return Number.isFinite(ticks) ? ticks : null;
  } catch {
    return null;
  }
}

/**
 * حيٌّ بالمعيارِ نفسِه الذي يستعملُه الدفتر: وجودُ العمليةِ، ومطابقةُ `startTicks` إن سُجّلت.
 * @param {number} pid
 * @param {number | null | undefined} startTicks
 */
export function holderAlive(pid, startTicks) {
  const now = startTicksOf(pid);
  if (now === null) return false;
  if (typeof startTicks === 'number') return now === startTicks;
  return true; // بلا `startTicks` (صيغةٌ قديمة — R10-02): الوجودُ وحدَه، والشكُّ يُغلق.
}

/**
 * @param {string} file
 * @returns {{ findings: Finding[], stats: Record<string, number>, committed: Set<string>, lastState: Map<string, string> }}
 */
function scanLedger(file) {
  /** @type {Finding[]} */
  const findings = [];
  const stats = { lines: 0, committed: 0, aborted: 0, legacy: 0, signed: 0 };
  /** @type {Set<string>} */
  const committed = new Set();
  /** @type {Map<string, string>} */
  const lastState = new Map();
  if (!fs.existsSync(file)) {
    findings.push({ code: 'LEDGER_ABSENT', severity: 'info', detail: 'لا ملفَ دفتر', path: file });
    return { findings, stats, committed, lastState };
  }
  const raw = fs.readFileSync(file, 'utf8');
  const parts = raw.split('\n');
  const tail = parts.pop() ?? '';
  if (tail.length > 0) {
    findings.push({
      code: 'TORN_TAIL',
      severity: 'warning',
      detail: `ذيلٌ بلا سطرٍ جديدٍ (${Buffer.byteLength(tail, 'utf8')} بايت) يُسقطُه التحميل`,
    });
  }
  let lineNo = 0;
  for (const line of parts) {
    lineNo += 1;
    if (line.length === 0) continue;
    stats.lines += 1;
    /** @type {any} */
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      findings.push({
        code: 'MALFORMED_LINE',
        severity: 'blocker',
        detail: 'سطرٌ لا يُعرَب',
        line: lineNo,
      });
      continue;
    }
    if (typeof entry?.id !== 'string' || entry.id.length === 0) {
      findings.push({
        code: 'MISSING_ID',
        severity: 'blocker',
        detail: 'سطرٌ بلا معرّف',
        line: lineNo,
      });
      continue;
    }
    const id = entry.id;
    if (typeof entry.signature === 'string' || typeof entry.sig === 'string') stats.signed += 1;
    if (entry.state === undefined) stats.legacy += 1;
    if (entry.state !== undefined && entry.state !== 'committed' && entry.state !== 'aborted') {
      findings.push({
        code: 'UNKNOWN_STATE',
        severity: 'warning',
        detail: `حالةٌ مجهولةٌ «${String(entry.state)}» يقرؤها التحميلُ تثبيتاً`,
        id,
        line: lineNo,
      });
    }
    if (entry.state === 'aborted') {
      stats.aborted += 1;
      if (committed.has(id)) {
        findings.push({
          code: 'ABORTED_AFTER_COMMITTED',
          severity: 'blocker',
          detail:
            'aborted بعدَ committed للمعرّفِ نفسِه (R11-01) — يرفضُ الإصدارُ الجديدُ تحميلَ الدفترِ كلِّه',
          id,
          line: lineNo,
        });
      }
      lastState.set(id, 'aborted');
    } else {
      stats.committed += 1;
      if (lastState.get(id) === 'aborted' && committed.has(id) === false) {
        findings.push({
          code: 'COMMITTED_AFTER_ABORTED',
          severity: 'info',
          detail: 'إعادةُ إرسالٍ بعدَ إلغاء — تسلسلٌ مشروع',
          id,
          line: lineNo,
        });
      }
      if (committed.has(id)) {
        findings.push({
          code: 'DUPLICATE_COMMITTED',
          severity: 'warning',
          detail:
            'committed مكرَّرٌ للمعرّفِ نفسِه — أثرُ تأكيدٍ مزدوجٍ سابق؛ يُقرأُ بصمت، فيُدقَّقُ يدوياً',
          id,
          line: lineNo,
        });
      }
      committed.add(id);
      lastState.set(id, 'committed');
    }
  }
  return { findings, stats, committed, lastState };
}

/**
 * @param {string} file
 * @param {Map<string, string>} lastState
 * @returns {Finding[]}
 */
function scanClaims(file, lastState) {
  /** @type {Finding[]} */
  const findings = [];
  const dir = file + CLAIMS_SUFFIX;
  if (!fs.existsSync(dir)) {
    findings.push({
      code: 'CLAIMS_DIR_ABSENT',
      severity: 'info',
      detail: 'لا مجلَّدَ حجوزات',
      path: dir,
    });
    return findings;
  }
  for (const name of fs.readdirSync(dir).sort()) {
    const p = path.join(dir, name);
    if (name.includes('.breaking-')) {
      findings.push({
        code: 'BREAK_MARKER',
        severity: 'blocker',
        detail:
          'علامةُ استعادةٍ عالقة — المعرّفُ مقفلٌ حتى تُعالَجَ بـ scripts/ledger-lock-recover.mjs',
        path: p,
      });
      continue;
    }
    if (name.startsWith('.locking-')) {
      findings.push({
        code: 'LOCKING_TEMP',
        severity: 'info',
        detail: 'ملفٌّ مؤقّتٌ لاكتسابِ قفلٍ لم يُنظَّف',
        path: p,
      });
      continue;
    }
    /** @type {any} */
    let parsed;
    try {
      parsed = JSON.parse(fs.readFileSync(p, 'utf8'));
    } catch {
      findings.push({
        code: 'CLAIMS_ENTRY_UNREADABLE',
        severity: 'blocker',
        detail: 'ملفٌّ لا يُقرأ',
        path: p,
      });
      continue;
    }
    if (name.startsWith('.lock-')) {
      const alive = typeof parsed?.pid === 'number' && holderAlive(parsed.pid, parsed.startTicks);
      const oldFormat = typeof parsed?.nonce !== 'string';
      if (alive) {
        findings.push({
          code: oldFormat ? 'LIVE_LOCK_OLD_FORMAT' : 'LIVE_LOCK',
          severity: 'blocker',
          detail: oldFormat
            ? 'قفلٌ حيٌّ بصيغةِ الإصدارِ القديمِ (بلا nonce) — عمليةٌ قديمةٌ تعمل: تشغيلٌ مختلط'
            : 'قفلٌ حيّ — عمليةُ دفترٍ تعمل',
          path: p,
          pid: parsed.pid,
        });
      } else {
        findings.push({
          code: oldFormat ? 'DEAD_LOCK_OLD_FORMAT' : 'DEAD_LOCK',
          severity: 'warning',
          detail: 'قفلٌ ميّتٌ يستعيدُه أوّلُ طالب',
          path: p,
        });
      }
      continue;
    }
    // ملفُّ حجز: اسمُه بصمةُ المعرّف.
    const id = typeof parsed?.id === 'string' ? parsed.id : undefined;
    if (id === undefined || sha256(id) !== name) {
      findings.push({
        code: 'CLAIM_MISNAMED',
        severity: 'blocker',
        detail: 'حجزٌ لا يطابقُ اسمُه معرّفَه',
        path: p,
      });
      continue;
    }
    const alive = typeof parsed.pid === 'number' && holderAlive(parsed.pid, parsed.startTicks);
    const terminal = lastState.get(id);
    if (terminal === 'committed') {
      // مُثبَّتٌ نهائيّ: شاهدُ قبرٍ أياً كانت حياةُ صاحبِه (لا يُعادُ إصدارُ مُثبَّت).
      findings.push({
        code: 'CLAIM_TOMBSTONE',
        severity: 'info',
        detail: 'شاهدُ قبرٍ لأمرٍ مُثبَّت',
        id,
        path: p,
      });
    } else if (alive) {
      findings.push({
        code: 'CLAIM_LIVE',
        severity: 'blocker',
        detail: 'أمرٌ قيدَ التنفيذ',
        id,
        pid: parsed.pid,
        path: p,
      });
    } else {
      findings.push({
        code: 'CLAIM_INDETERMINATE',
        severity: 'warning',
        detail: 'حجزٌ صاحبُه ميتٌ بلا قرار — غامض؛ لا يُحسمُ «نُفِّذ» إلّا بدليلٍ صالح',
        id,
        path: p,
      });
    }
  }
  return findings;
}

/**
 * يقرأُ مراجعَ العملياتِ إلى مجلَّدِ الدفتر: واصفاتٌ مفتوحةٌ ومجلَّدُ عملٍ وسطرُ أوامرَ وبيئة.
 * @param {string} file
 * @param {number[]} ignore
 * @returns {Finding[]}
 */
export function scanProcesses(file, ignore) {
  /** @type {Finding[]} */
  const findings = [];
  const dir = path.dirname(path.resolve(file));
  const real = (() => {
    try {
      return fs.realpathSync(dir);
    } catch {
      return dir;
    }
  })();
  const targets = [...new Set([dir, real])];
  const inside = (/** @type {string} */ p) =>
    targets.some((t) => p === t || p.startsWith(t + path.sep));
  const mentions = (/** @type {string} */ s) => targets.some((t) => s.includes(t));
  let entries;
  try {
    entries = fs.readdirSync('/proc');
  } catch {
    findings.push({
      code: 'PROCESS_SCAN_UNAVAILABLE',
      severity: 'blocker',
      detail: 'لا /proc — البوابةُ لا تُقاس',
    });
    return findings;
  }
  for (const name of entries) {
    if (!/^\d+$/.test(name)) continue;
    const pid = Number(name);
    if (ignore.includes(pid)) continue;
    /** @type {string[]} */
    const why = [];
    try {
      if (inside(fs.readlinkSync(`/proc/${pid}/cwd`))) why.push('cwd');
    } catch {
      /* لا صلاحيةَ أو انتهت */
    }
    try {
      for (const fd of fs.readdirSync(`/proc/${pid}/fd`)) {
        try {
          if (inside(fs.readlinkSync(`/proc/${pid}/fd/${fd}`))) {
            why.push('fd');
            break;
          }
        } catch {
          /* أُغلقَ بينَ القراءتين */
        }
      }
    } catch {
      /* لا صلاحية */
    }
    for (const part of ['cmdline', 'environ']) {
      try {
        if (mentions(fs.readFileSync(`/proc/${pid}/${part}`, 'latin1').replaceAll('\0', ' ')))
          why.push(part);
      } catch {
        /* لا صلاحية */
      }
    }
    if (why.length > 0) {
      findings.push({
        code: 'LEDGER_PROCESS',
        severity: 'blocker',
        detail: `عمليةٌ تُشيرُ إلى مجلَّدِ الدفتر (${why.join('، ')}) — أوقِفْ كلَّ عملياتِ الدفترِ قبلَ الترقية`,
        pid,
      });
    }
  }
  return findings;
}

/**
 * يحمّلُ **نسخةً** من الدفترِ بالإصدارِ الجديدِ في مجلَّدٍ مؤقّت. بلا موقِّع: التواقيعُ لا تُتحقَّقُ هنا.
 * @param {string} file
 * @returns {Promise<Finding[]>}
 */
async function loadCopy(file) {
  if (!fs.existsSync(file)) return [];
  const { CommandLedger } = await import(
    pathToFileURL(path.join(ROOT, 'src', 'root-of-trust', 'command-ledger.mjs')).href
  );
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-preflight-'));
  try {
    const copy = path.join(tmp, 'ledger.jsonl');
    fs.copyFileSync(file, copy);
    fs.mkdirSync(copy + CLAIMS_SUFFIX);
    const ledger = new CommandLedger(copy, { fsync: false, env: { NODE_ENV: 'test' } });
    ledger.load();
    return [
      {
        code: 'LOAD_OK',
        severity: 'info',
        detail: 'نسخةُ الدفترِ تُحمَّلُ بالإصدارِ الجديد (بلا تحقّقِ تواقيع)',
      },
    ];
  } catch (error) {
    const e = /** @type {{ code?: string, detail?: string, message?: string }} */ (error);
    return [
      {
        code: 'LOAD_FAILS',
        severity: 'blocker',
        detail:
          `الإصدارُ الجديدُ يرفضُ تحميلَ الدفتر: ${e.code ?? 'ERROR'} ${e.detail ?? e.message ?? ''}`.trim(),
      },
    ];
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

/**
 * @param {string} file
 * @param {{ ignorePids?: number[] }} [options]
 */
export async function preflight(file, options = {}) {
  const ledger = scanLedger(file);
  const claims = scanClaims(file, ledger.lastState);
  const processes = scanProcesses(file, [process.pid, process.ppid, ...(options.ignorePids ?? [])]);
  const load = await loadCopy(file);
  const findings = [...ledger.findings, ...load, ...claims, ...processes];
  const blockers = findings.filter((f) => f.severity === 'blocker');
  return {
    tool: 'ledger-upgrade-preflight',
    wl: 'WL-785',
    ledger: path.resolve(file),
    checkedAt: new Date().toISOString(),
    verdict: blockers.length === 0 ? 'NO_BLOCKER_FOUND' : 'BLOCKED',
    blockers: blockers.length,
    stats: ledger.stats,
    findings,
    limits: [
      'قراءةٌ فقط: لا يُصلحُ ولا يحذفُ ولا يُعيدُ ترتيباً.',
      'التواقيعُ لا تُتحقَّقُ (لا مفتاحَ هنا)؛ تحميلُ النسخةِ بنيويٌّ فقط.',
      'الشاهدُ والبيانُ (LedgerWitness/StateManifest) لا يُقابَلان.',
      'بوابةُ العملياتِ ترى ما تسمحُ به صلاحياتُ /proc للمستخدمِ الحاليّ، ولا تمنعُ تشغيلَ عمليةٍ بعدَها.',
      'الحكمُ بالحياةِ بـ pid و startTicks؛ القفلُ أو الحجزُ بلا startTicks يُحكَمُ بالوجودِ وحدَه (R10-02).',
    ],
  };
}

const isMain =
  process.argv[1] && path.resolve(process.argv[1]) === new URL(import.meta.url).pathname;
if (isMain) {
  const args = process.argv.slice(2);
  const outAt = args.indexOf('--out');
  const outFile = outAt === -1 ? undefined : args[outAt + 1];
  const file = args.find((a, i) => !a.startsWith('--') && (outAt === -1 || i !== outAt + 1));
  if (file === undefined) {
    console.error(
      'الاستعمال: node scripts/ledger-upgrade-preflight.mjs <ledger.jsonl> [--out report.json]',
    );
    process.exit(1);
  }
  const report = await preflight(file);
  const text = JSON.stringify(report, null, 2) + '\n';
  if (outFile !== undefined) fs.writeFileSync(outFile, text);
  else process.stdout.write(text);
  process.exit(report.blockers === 0 ? 0 : 2);
}

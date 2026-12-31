#!/usr/bin/env node
/**
 * `WL-785` — معالجةُ علامةِ استعادةِ القفلِ العالقة (حدُّ `L12-2` المثبَتُ في الدورة 12).
 *
 * إن ماتَ مستعيدُ القفلِ بينَ المقارنةِ والحذفِ بقيت علامتُه `.lock-<h>.breaking-<d>`، فيبقى
 * المعرّفُ مقفلاً (‏`LEDGER_CLAIMS_LOCKED`) — فشلٌ مغلق. هذه الأداةُ **لا تحذفُ بمرورِ الزمن**:
 * تُزيلُ العلامةَ وحدَها (لا القفلَ ولا الحجز) بعدَ أن يثبتَ كلُّ ما يلي، وإلّا رفضت:
 *
 * 1. **موتُ حاملِ العلامة:** `pid` المسجَّلُ فيها غيرُ موجودٍ بمعيارِ الدفتر (‏`kill(pid, 0)` يردُّ
 *    `ESRCH`)، أو موجودٌ لكنّه بدأ **بعدَ** وقتِ العلامةِ (‏`at`)، فهو عمليةٌ أخرى أُعيدَ إليها الرقم.
 *    العلامةُ لا تحملُ `startTicks`، فيُقارَنُ زمنُ بدءِ العمليةِ المطلقُ (‏`btime` + `starttime/CLK_TCK`)
 *    بوقتِها. **وإن كانت موجودةً وتعذّرت قراءةُ زمنِ بدئِها** (‏لا `/proc`، أو `hidepid`، أو حاويةٌ
 *    مقيّدة) فلا يُحكَمُ بموتِها، والرفضُ هو الحكم (‏`R13-02`، مراجعةُ الدورة 13: كانَ تعذّرُ القراءةِ
 *    يُقرأُ «غيرَ موجودة» فتُزالُ علامةُ حاملٍ حيّ). **وحدُّه المعلن:** تعملُ الأداةُ في فضاءِ الـpid
 *    نفسِه الذي تعملُ فيه عملياتُ الدفتر؛ عمليةٌ في فضاءٍ آخرَ يردُّ لها `kill` ‏`ESRCH`.
 * 2. **ملكيّةُ الحالة:** اسمُ العلامةِ بصمةُ محتوى القفلِ الميتِ الذي كانَ يُستعاد. إن كانَ القفلُ
 *    ما زالَ في المسارِ فيجبُ أن تطابقَ بصمتُه اسمَ العلامة، وأن يكونَ صاحبُه ميتاً.
 * 3. **سلامةُ القفل:** لا تمسُّ الأداةُ القفلَ. بعدَ إزالةِ العلامةِ يستعيدُ أوّلُ طالبٍ القفلَ
 *    الميتَ بالمسارِ المعتاد (علامةٌ حصريةٌ ثمّ مقارنةٌ ثمّ حذف)، فلا يدخلُ اثنان.
 *
 * لماذا تكفي الإزالةُ بالمسار: علامةٌ لا يُزيلُها إلّا حاملُها، وحاملُها ميت؛ ولا تُنشأُ علامةٌ
 * بالاسمِ نفسِه ما دامت قائمة (‏`wx`). فما بينَ الفحصِ والحذفِ لا تتغيّر — ومع ذلك يُعادُ
 * قراءةُ محتواها قبلَ الحذفِ ويُقارَن.
 *
 * بلا `--apply` تقريرٌ فقط. رمزُ الخروج: 0 لا شيءَ مرفوض، و2 علامةٌ واحدةٌ رُفضت على الأقلّ، و1 خطأ.
 *
 * الاستعمال: `node scripts/ledger-lock-recover.mjs <ledger.jsonl> [--apply]`
 */
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import {
  holderAlive,
  pidPresence,
  procfs,
  scanProcesses,
  startTicksOf,
} from './ledger-upgrade-preflight.mjs';

/** @returns {number} */
function clockTicks() {
  const r = spawnSync('getconf', ['CLK_TCK'], { encoding: 'utf8' });
  const n = Number(r.stdout?.trim());
  return Number.isFinite(n) && n > 0 ? n : 100;
}

/** @returns {number | null} ثواني بدءِ النظامِ منذ epoch */
function bootTime() {
  try {
    const m = /^btime (\d+)$/m.exec(fs.readFileSync(`${procfs.root}/stat`, 'utf8'));
    return m ? Number(m[1]) : null;
  } catch {
    return null;
  }
}

/**
 * زمنُ بدءِ العمليةِ بالمللي ثانية منذ epoch، أو `null`.
 * @param {number} pid
 */
export function processStartMs(pid) {
  const ticks = startTicksOf(pid);
  const boot = bootTime();
  if (ticks === null || boot === null) return null;
  return (boot + ticks / clockTicks()) * 1000;
}

/** هامشُ دقّةِ ساعةِ البدء: نبضةٌ واحدةٌ وثانيةٌ لـ btime. */
const START_SLACK_MS = 1500;

/**
 * @param {{ pid?: unknown, at?: unknown }} marker
 * @returns {{ dead: boolean, why: string }}
 */
export function markerHolderDead(marker) {
  if (typeof marker.pid !== 'number' || typeof marker.at !== 'string') {
    return { dead: false, why: 'علامةٌ بلا pid أو at — لا يُحكَمُ بموتِ حاملِها' };
  }
  const at = Date.parse(marker.at);
  if (!Number.isFinite(at)) return { dead: false, why: 'وقتُ العلامةِ لا يُقرأ' };
  const presence = pidPresence(marker.pid);
  if (presence === 'absent') {
    return { dead: true, why: `العمليةُ ${marker.pid} غيرُ موجودة (kill 0: ESRCH)` };
  }
  if (presence === 'unknown') {
    return { dead: false, why: `وجودُ العمليةِ ${marker.pid} لا يُحكَمُ به — رفض` };
  }
  const started = processStartMs(marker.pid);
  if (started === null) {
    return {
      dead: false,
      why: `العمليةُ ${marker.pid} موجودةٌ (kill 0) وزمنُ بدئِها لا يُقرأ (/proc) — لا يُحكَمُ بموتِها`,
    };
  }
  if (started > at + START_SLACK_MS) {
    return { dead: true, why: `العمليةُ ${marker.pid} بدأت بعدَ العلامة — رقمٌ أُعيدَ استعمالُه` };
  }
  return { dead: false, why: `العمليةُ ${marker.pid} حيّةٌ وبدأت قبلَ العلامة — قد تكونُ حاملَها` };
}

/**
 * @param {string} file
 * @param {{ apply?: boolean }} [options]
 */
export function recover(file, options = {}) {
  const dir = file + '.claims';
  /** @type {Array<{ marker: string, action: 'removed' | 'would-remove' | 'refused', why: string[] }>} */
  const results = [];
  if (!fs.existsSync(dir))
    return { tool: 'ledger-lock-recover', ledger: path.resolve(file), results, refused: 0 };
  for (const name of fs.readdirSync(dir).sort()) {
    const m = /^(\.lock-[0-9a-f]{64})\.breaking-([0-9a-f]{32})$/.exec(name);
    if (!m) continue;
    const markerPath = path.join(dir, name);
    const lockPath = path.join(dir, m[1] ?? '');
    const digest = m[2] ?? '';
    /** @type {string[]} */
    const why = [];
    let ok = true;
    let raw;
    try {
      raw = fs.readFileSync(markerPath, 'utf8');
    } catch {
      results.push({ marker: markerPath, action: 'refused', why: ['العلامةُ لا تُقرأ'] });
      continue;
    }
    /** @type {any} */
    let marker = {};
    try {
      marker = JSON.parse(raw);
    } catch {
      // علامةٌ فارغة: ماتَ حاملُها قبلَ أن يكتبَ فيها. لا pid، فلا حكمَ بالموت.
    }
    let holder = markerHolderDead(marker);
    if (!holder.dead && raw.length === 0) {
      // ماتَ حاملُها بينَ إنشائِها والكتابةِ فيها، فلا pid. البديلُ القابلُ للتحقّق: لا عمليةَ
      // تُشيرُ إلى مجلَّدِ الدفترِ الآن (بوابةُ الفحصِ المسبق). لا حكمَ بالزمن.
      const procs = scanProcesses(file, [process.pid, process.ppid]);
      holder = procs.some((f) => f.code === 'PROCESS_SCAN_UNAVAILABLE')
        ? { dead: false, why: 'علامةٌ فارغةٌ و/proc لا يُقرأ — لا يُحكَمُ بغيابِ العمليات' }
        : procs.length === 0
          ? { dead: true, why: 'علامةٌ فارغةٌ ولا عمليةَ تُشيرُ إلى مجلَّدِ الدفتر' }
          : {
              dead: false,
              why: `علامةٌ فارغةٌ و${procs.length} عمليةً تُشيرُ إلى مجلَّدِ الدفتر — أوقِفها أوّلاً`,
            };
    }
    why.push(holder.why);
    if (!holder.dead) ok = false;
    if (fs.existsSync(lockPath)) {
      const lockRaw = fs.readFileSync(lockPath, 'utf8');
      const lockDigest = createHash('sha256').update(lockRaw).digest('hex').slice(0, 32);
      if (lockDigest !== digest) {
        why.push(
          'القفلُ الحاليُّ ليس النسخةَ التي كانت تُستعاد — العلامةُ يتيمة، وإزالتُها لا تمسُّه',
        );
      } else {
        /** @type {any} */
        let lock = {};
        try {
          lock = JSON.parse(lockRaw);
        } catch {
          /* قفلٌ لا يُقرأ يُعامَلُ حيّاً */
        }
        const lockAlive = typeof lock.pid !== 'number' || holderAlive(lock.pid, lock.startTicks);
        if (lockAlive) {
          ok = false;
          why.push('القفلُ الذي كانت تستعيدُه العلامةُ يبدو حيّاً أو لا يُقرأ — رفض');
        } else {
          why.push(
            'القفلُ الميتُ نفسُه ما زالَ في المسار؛ يستعيدُه أوّلُ طالبٍ بعدَ إزالةِ العلامة',
          );
        }
      }
    } else {
      why.push('لا قفلَ في المسار');
    }
    if (!ok) {
      results.push({ marker: markerPath, action: 'refused', why });
      continue;
    }
    if (options.apply !== true) {
      results.push({ marker: markerPath, action: 'would-remove', why });
      continue;
    }
    // إعادةُ القراءةِ قبلَ الحذف: لا يُحذفُ إلّا ما حُكمَ عليه.
    let again;
    try {
      again = fs.readFileSync(markerPath, 'utf8');
    } catch {
      results.push({
        marker: markerPath,
        action: 'refused',
        why: [...why, 'زالت العلامةُ بينَ الفحصِ والحذف'],
      });
      continue;
    }
    if (again !== raw) {
      results.push({
        marker: markerPath,
        action: 'refused',
        why: [...why, 'تغيّرت العلامةُ بينَ الفحصِ والحذف'],
      });
      continue;
    }
    fs.rmSync(markerPath);
    results.push({ marker: markerPath, action: 'removed', why });
  }
  return {
    tool: 'ledger-lock-recover',
    wl: 'WL-785',
    ledger: path.resolve(file),
    applied: options.apply === true,
    results,
    refused: results.filter((r) => r.action === 'refused').length,
  };
}

const isMain =
  process.argv[1] && path.resolve(process.argv[1]) === new URL(import.meta.url).pathname;
if (isMain) {
  const args = process.argv.slice(2);
  const file = args.find((a) => !a.startsWith('--'));
  if (file === undefined) {
    console.error('الاستعمال: node scripts/ledger-lock-recover.mjs <ledger.jsonl> [--apply]');
    process.exit(1);
  }
  const report = recover(file, { apply: args.includes('--apply') });
  process.stdout.write(JSON.stringify(report, null, 2) + '\n');
  process.exit(report.refused === 0 ? 0 : 2);
}

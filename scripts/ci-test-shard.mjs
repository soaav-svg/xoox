#!/usr/bin/env node
/**
 * تقسيمُ ملفّاتِ `test:suite` على وظائفِ CI المتوازية، والتحقّقُ من أنّ كلَّ ملفٍّ جرى **مرّةً واحدةً بالضبط** — `WL-745`.
 *
 * **علّةُ وجودِه:** خطوةُ «الاختبارات» تأخذُ ~50 د من سقفِ 60 د (‏التشغيلة `51173032327`: 3001 ث). التفويضُ المحدودُ
 * من المالك: ثلاثُ وظائفَ متوازيةٍ ووظيفةُ تجميع، **دونَ حذفِ اختبارٍ ولا رفعِ حدِّ الستّين**.
 *
 * وضعان:
 *
 * - **مُرشِّح** (‏بلا وسيط): يقرأُ قائمةَ الملفّاتِ من stdin (‏سطرٌ لكلِّ ملفّ، مرتّبةً بـ`LC_ALL=C sort` في `package.json`)
 *   ويكتبُ ما يخصُّ الجزءَ `XUUX_TEST_SHARD=k/n` — الملفُّ ذو الترتيبِ `i` (‏من صفر) للجزءِ `(i mod n) + 1`.
 *   **بلا `XUUX_TEST_SHARD` (‏أو فارغاً) يمرُّ كلُّ شيءٍ كما هو** — فـ`npm test` محلّيّاً وفي كلِّ مسارٍ آخرَ بلا تغيير.
 *   وقيمةٌ فاسدةٌ ⇒ `CI_TEST_SHARD_INVALID` على stderr، ويُكتَبُ مسارٌ غيرُ موجودٍ بدلَ القائمة، فيسقطُ `node --test`
 *   بملفٍّ مفقود؛ لا قائمةَ فارغةً (‏`node --test` بلا ملفّاتٍ يكتشفُ الشجرةَ كلَّها بمهلةٍ غيرِ مهلتِها).
 *   ومع `XUUX_TEST_SHARD_MANIFEST` تُكتَبُ القائمةُ المختارةُ في ذلك الملفِّ أيضاً (‏أثرٌ للتحقّق) — للجزءِ
 *   وحدَه لا للمرورِ الكامل، وإنشاءً حصريّاً: أثرٌ موجودٌ ⇒ `CI_TEST_SHARD_MANIFEST_EXISTS` والملفُّ الحارس.
 * - **`verify --of n --dir D`**: لوظيفةِ التجميع. يُعيدُ توليدَ القائمةِ الكاملةِ من أمرِ `find` في `test:suite` نفسِه،
 *   ويقرأُ `D/**\/ci-tests-files.txt` و`ci-tests.tap` لكلِّ جزء، ويسقطُ إن: غابَ جزء، أو تكرّرَ ملفٌّ في جزأين،
 *   أو غابَ ملفٌّ عن كلِّ الأجزاء، أو ظهرَ ملفٌّ ليس في القائمة، أو غابَ ملخّصُ TAP، أو كانَ `fail` أو `cancelled` غيرَ صفر.
 *
 * رموزُ الخروج: `0` سليم · `1` حكمٌ راسب · `2` مُدخَلٌ فاسد.
 *
 * @module ci-test-shard
 */

import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const SHARD_INVALID_SENTINEL = 'tests/__XUUX_TEST_SHARD_INVALID__.test.mjs';
export const MANIFEST_NAME = 'ci-tests-files.txt';
export const TAP_NAME = 'ci-tests.tap';
/** ما **جرى** فعلاً (‏`scripts/ci-test-ran-reporter.mjs`) — مراجعةُ #17: الإسنادُ وحدَه لا يُثبتُ التشغيل. */
export const RAN_NAME = 'ci-tests-ran.txt';
const MAX_SHARDS = 16;

/**
 * @param {string | undefined} raw
 * @returns {{ ok: true, k: number, n: number } | { ok: true, all: true } | { ok: false, reason: string }}
 */
export function parseShard(raw) {
  if (raw === undefined || raw === '') return { ok: true, all: true };
  const m = /^([1-9][0-9]?)\/([1-9][0-9]?)$/.exec(raw);
  if (m === null) return { ok: false, reason: `صيغةٌ غيرُ «k/n»: ${JSON.stringify(raw)}` };
  const k = Number(m[1]);
  const n = Number(m[2]);
  if (n > MAX_SHARDS || k > n)
    return { ok: false, reason: `k=${k} n=${n} خارجَ 1≤k≤n≤${MAX_SHARDS}` };
  return { ok: true, k, n };
}

/**
 * @param {readonly string[]} files مرتّبة
 * @param {number} k
 * @param {number} n
 * @returns {string[]}
 */
export function selectShard(files, k, n) {
  return files.filter((_, i) => i % n === k - 1);
}

/**
 * @param {string} text
 * @returns {string[]}
 */
const lines = (text) =>
  text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

/**
 * @param {string} input
 * @param {NodeJS.ProcessEnv} env
 * @returns {{ out: string, err: string, code: number }}
 */
export function filter(input, env) {
  const files = lines(input);
  const shard = parseShard(env.XUUX_TEST_SHARD);
  if (!shard.ok) {
    return {
      out: `${SHARD_INVALID_SENTINEL}\n`,
      err: `CI_TEST_SHARD_INVALID: ${shard.reason}\n`,
      code: 2,
    };
  }
  if ('all' in shard) return { out: files.map((f) => `${f}\n`).join(''), err: '', code: 0 };
  const chosen = selectShard(files, shard.k, shard.n);
  if (env.XUUX_TEST_SHARD_MANIFEST) {
    // WL-745 (‏تشغيلةُ CI ‏51217051434): المرورُ الكاملُ لا يكتبُ الأثرَ أبداً، والأثرُ يُنشأُ حصريّاً (‏`wx`) —
    // فاختبارٌ داخلَ الجزءِ يستدعي المُرشِّحَ ببيئتِه الموروثةِ لا يستطيعُ أن يكتبَ فوقَ قائمةِ الجزء.
    try {
      writeFileSync(env.XUUX_TEST_SHARD_MANIFEST, chosen.map((f) => `${f}\n`).join(''), {
        flag: 'wx',
      });
    } catch (e) {
      return {
        out: `${SHARD_INVALID_SENTINEL}\n`,
        err: `CI_TEST_SHARD_MANIFEST_EXISTS: ${String(/** @type {any} */ (e)?.code ?? e)}\n`,
        code: 2,
      };
    }
  }
  return { out: chosen.map((f) => `${f}\n`).join(''), err: '', code: 0 };
}

/**
 * القائمةُ الكاملةُ من أمرِ `find` في `test:suite` نفسِه — لا نسخةَ ثانيةً من النمط.
 * @param {string} root
 * @returns {string[]}
 */
export function fullSuiteList(root) {
  const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
  const suite = String(pkg.scripts?.['test:suite'] ?? '');
  const command = /\$\((find tests [^|]*\| LC_ALL=C sort)/.exec(suite)?.[1];
  if (command === undefined) throw new Error('CI_TEST_SHARD_NO_FIND: لا أمرَ find في test:suite');
  return lines(execFileSync('sh', ['-c', command], { cwd: root, encoding: 'utf8' }));
}

/**
 * @param {string} tap
 * @returns {{ blocks: number, totals: Record<string, number> }}
 */
export function tapTotals(tap) {
  /** @type {Record<string, number>} */
  const totals = { tests: 0, pass: 0, fail: 0, cancelled: 0, skipped: 0, todo: 0 };
  let blocks = 0;
  for (const line of tap.split('\n')) {
    const m = /^# (tests|pass|fail|cancelled|skipped|todo) (\d+)$/.exec(line);
    if (m === null) continue;
    const key = String(m[1]);
    if (key === 'tests') blocks += 1;
    totals[key] = (totals[key] ?? 0) + Number(m[2]);
  }
  return { blocks, totals };
}

/**
 * @param {string} dir
 * @param {string} name
 * @returns {string[]}
 */
function findNamed(dir, name) {
  /** @type {string[]} */
  const found = [];
  const walk = (/** @type {string} */ d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name === name) found.push(p);
    }
  };
  walk(dir);
  return found.sort();
}

/**
 * الحكمُ الخالصُ على الأجزاء.
 * @param {readonly string[]} full
 * @param {ReadonlyArray<{ label: string, files: readonly string[], ran: readonly string[] | null, tap: string | null }>} shards
 * @param {number} n
 * @returns {{ ok: boolean, code: string, lines: string[] }}
 */
export function judgeShards(full, shards, n) {
  /** @type {string[]} */
  const out = [];
  let ok = true;
  if (shards.length !== n) {
    ok = false;
    out.push(`✗ عددُ الأجزاءِ ${shards.length} لا ${n}`);
  }
  const fullSet = new Set(full);
  /** @type {Map<string, string>} */
  const seen = new Map();
  const sum = { tests: 0, pass: 0, fail: 0, cancelled: 0, skipped: 0, todo: 0 };
  for (const s of shards) {
    for (const f of s.files) {
      if (!fullSet.has(f)) {
        ok = false;
        out.push(`✗ ${s.label}: ${f} ليس في قائمةِ test:suite`);
      }
      const prev = seen.get(f);
      if (prev !== undefined) {
        ok = false;
        out.push(`✗ ${f}: في ${prev} و${s.label}`);
      } else seen.set(f, s.label);
    }
    // مراجعةُ #17: «جرى مرّةً» = في قائمةِ ما جرى، لا في قائمةِ الإسنادِ وحدَها.
    if (s.ran === null) {
      ok = false;
      out.push(`✗ ${s.label}: CI_TEST_RAN_MISSING — لا قائمةَ لما جرى`);
    } else {
      const ranSet = new Set(s.ran);
      const assigned = new Set(s.files);
      const notRan = s.files.filter((f) => !ranSet.has(f));
      const unassigned = s.ran.filter((f) => !assigned.has(f));
      if (notRan.length > 0) {
        ok = false;
        out.push(
          `✗ ${s.label}: CI_TEST_RAN_MISMATCH — ${notRan.length} أُسنِدَ ولم يجرِ: ${notRan.slice(0, 10).join('، ')}`,
        );
      }
      if (unassigned.length > 0) {
        ok = false;
        out.push(
          `✗ ${s.label}: CI_TEST_RAN_MISMATCH — ${unassigned.length} جرى ولم يُسنَد: ${unassigned.slice(0, 10).join('، ')}`,
        );
      }
    }
    if (s.tap === null) {
      ok = false;
      out.push(`✗ ${s.label}: لا TAP`);
      continue;
    }
    const t = tapTotals(s.tap);
    if (t.blocks === 0) {
      ok = false;
      out.push(`✗ ${s.label}: TAP بلا ملخّصٍ ختاميّ`);
    }
    if (t.totals.fail !== 0 || t.totals.cancelled !== 0) {
      ok = false;
      out.push(`✗ ${s.label}: fail=${t.totals.fail} cancelled=${t.totals.cancelled}`);
    }
    for (const key of Object.keys(sum))
      sum[/** @type {keyof typeof sum} */ (key)] += t.totals[key] ?? 0;
    out.push(
      `${s.label}: ملفّات ${s.files.length} · جرى ${s.ran === null ? '—' : s.ran.length} · ملخّصات ${t.blocks} · tests ${t.totals.tests} pass ${t.totals.pass} fail ${t.totals.fail} cancelled ${t.totals.cancelled} skipped ${t.totals.skipped} todo ${t.totals.todo}`,
    );
  }
  const missing = full.filter((f) => !seen.has(f));
  if (missing.length > 0) {
    ok = false;
    out.push(`✗ ${missing.length} ملفّاً لم يجرِ في أيِّ جزء: ${missing.slice(0, 10).join('، ')}`);
  }
  out.push(
    `المجموع: ملفّات ${seen.size}/${full.length} (‏أُسنِدَت وجرَت) · tests ${sum.tests} pass ${sum.pass} fail ${sum.fail} cancelled ${sum.cancelled} skipped ${sum.skipped} todo ${sum.todo} (‏backup-restore يجري في كلِّ جزءٍ فيُعَدُّ ${n} مرّات)`,
  );
  return { ok, code: ok ? 'CI_TEST_SHARDS_COMPLETE' : 'CI_TEST_SHARDS_INCOMPLETE', lines: out };
}

/**
 * @param {string[]} argv
 * @param {string} root
 * @returns {number}
 */
export function verifyMain(argv, root) {
  const of = Number(argv[argv.indexOf('--of') + 1]);
  const dir = argv[argv.indexOf('--dir') + 1];
  if (!Number.isInteger(of) || of < 1 || of > MAX_SHARDS || argv.indexOf('--of') < 0) {
    process.stderr.write('CI_TEST_SHARD_USAGE: verify --of n --dir D\n');
    return 2;
  }
  if (argv.indexOf('--dir') < 0 || !dir || !existsSync(dir) || !statSync(dir).isDirectory()) {
    process.stderr.write(`CI_TEST_SHARD_DIR_INVALID: ${String(dir)}\n`);
    return 2;
  }
  const manifests = findNamed(dir, MANIFEST_NAME);
  const shards = manifests.map((m) => {
    const tapPath = path.join(path.dirname(m), TAP_NAME);
    const ranPath = path.join(path.dirname(m), RAN_NAME);
    return {
      label: path.relative(dir, path.dirname(m)) || '.',
      files: lines(readFileSync(m, 'utf8')),
      ran: existsSync(ranPath) ? lines(readFileSync(ranPath, 'utf8')) : null,
      tap: existsSync(tapPath) ? readFileSync(tapPath, 'utf8') : null,
    };
  });
  const verdict = judgeShards(fullSuiteList(root), shards, of);
  for (const l of verdict.lines) process.stdout.write(`${l}\n`);
  process.stdout.write(`${verdict.code}\n`);
  return verdict.ok ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  if (process.argv[2] === 'verify') {
    process.exitCode = verifyMain(process.argv.slice(3), root);
  } else {
    const r = filter(readFileSync(0, 'utf8'), process.env);
    process.stdout.write(r.out);
    if (r.err) process.stderr.write(r.err);
    process.exitCode = r.code;
  }
}

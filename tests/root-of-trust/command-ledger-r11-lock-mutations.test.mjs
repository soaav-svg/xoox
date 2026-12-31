/**
 * `R11-01` وسباقُ القفل — قياسُ الإصلاحِ بالطفرات.
 *
 * كلُّ طفرةٍ تحذفُ جزءاً من الإصلاحِ في نسخةٍ مؤقّتةٍ من الشجرةِ المبنيّة، ثمّ يُشغَّلُ
 * الاختبارُ الحامي عليها **ويجبُ أن يرسبَ باسمِه**؛ والشجرةُ غيرُ المطفَّرةِ يجبُ أن تنجحَ في
 * النسخةِ نفسِها. ولا تُمسُّ الشجرةُ الأصل.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { registerTmpRoot } from '../helpers/tmp-roots.mjs';

const ROOT = process.cwd();
const SUITE = path.join('tests', 'root-of-trust', 'command-ledger-r11-lock.test.mjs');
const LEDGER = path.join('src', 'root-of-trust', 'command-ledger.mjs');

/** @returns {string} */
function copyTree() {
  const dir = registerTmpRoot(fs.mkdtempSync(path.join(os.tmpdir(), 'r11-lock-mutants-')));
  for (const rel of ['src', 'config', path.join('tests', 'helpers'), 'package.json']) {
    fs.cpSync(path.join(ROOT, rel), path.join(dir, rel), { recursive: true });
  }
  fs.mkdirSync(path.join(dir, 'tests', 'root-of-trust'), { recursive: true });
  fs.copyFileSync(path.join(ROOT, SUITE), path.join(dir, SUITE));
  fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(dir, 'node_modules'), 'dir');
  return dir;
}

/**
 * @param {string} dir
 * @param {string} pattern
 */
function run(dir, pattern) {
  const r = spawnSync(
    process.execPath,
    ['--test', '--test-reporter=tap', `--test-name-pattern=${pattern}`, SUITE],
    {
      cwd: dir,
      encoding: 'utf8',
      env: { ...process.env, NODE_ENV: 'test', NODE_TEST_CONTEXT: undefined },
    },
  );
  return { status: r.status, out: `${r.stdout}\n${r.stderr}` };
}

/**
 * @param {string} dir
 * @param {[string, string][]} edits
 */
function mutate(dir, edits) {
  const file = path.join(dir, LEDGER);
  let text = fs.readFileSync(file, 'utf8');
  for (const [from, to] of edits) {
    assert.equal(
      text.split(from).length - 1,
      1,
      `الطفرةُ لم تنطبق مرّةً واحدةً على الشجرةِ المبنيّة: ${from} — حدِّثْها ولا تُسقِطْها`,
    );
    text = text.replace(from, to);
  }
  fs.writeFileSync(file, text);
}

/**
 * @param {string} name
 * @param {[string, string][]} edits
 * @param {string} killer - بادئةُ اسمِ الاختبارِ الذي يجبُ أن يرسب
 */
function mutant(name, edits, killer) {
  test(`${name} ⇒ يرسبُ ${killer}`, () => {
    const control = copyTree();
    const before = run(control, killer);
    assert.equal(before.status, 0, `الشجرةُ غيرُ المطفَّرةِ رسبت في النسخة:\n${before.out}`);
    assert.doesNotMatch(before.out, /# SKIP(?! test name does not match)/, 'تخطٍّ ليس نجاحاً');
    const dir = copyTree();
    mutate(dir, edits);
    const after = run(dir, killer);
    assert.notEqual(after.status, 0, `الطفرةُ نجت: ${name}`);
    assert.match(after.out, new RegExp(`not ok \\d+ - ${killer}`), `رسبَ غيرُ ${killer}`);
  });
}

const RECHECK = /** @type {[string, string]} */ ([
  "const now = this.state(id);\n        if (now !== 'indeterminate') {",
  'const now = this.state(id);\n        if (false) {',
]);
const LOAD = /** @type {[string, string]} */ ([
  'if (committedEver.has(entry.id)) {',
  'if (false) {',
]);
const BREAK = /** @type {[string, string]} */ ([
  'const broke = this.#breakStaleLock(id, lockPath, current.raw);',
  "rmSync(lockPath, { force: true });\n                    const broke = 'broken';",
]);
const RELEASE = /** @type {[string, string]} */ ([
  'this.#releaseOwnLock(lockPath, own);',
  'rmSync(lockPath, { force: true });',
]);

mutant('R11-01-M1 حذفُ إعادةِ الفحصِ تحتَ القفلِ من الفرعين', [RECHECK], 'R11-01 ①');
mutant(
  'R11-01-M2 حذفُ إعادةِ الفحصِ من فرعِ «نُفِّذ» وحدَه',
  [['this.#assertStillIndeterminate(id);\n                const claim', 'const claim']],
  'R11-01 ④',
);
mutant(
  'R11-01-M3 حذفُ إعادةِ الفحصِ من فرعِ «لم يُنفَّذ» وحدَه',
  [
    [
      "this.#assertStillIndeterminate(id);\n                this.#appendEntry(id, 'aborted'",
      "this.#appendEntry(id, 'aborted'",
    ],
  ],
  'R11-01 ①',
);
mutant('R11-01-M4 حذفُ رفضِ aborted بعدَ committed عندَ التحميل', [LOAD], 'R11-01 ②');
mutant(
  'R11-01-M5 حذفُ الإصلاحِ كلِّه (الفحصُ والتحميل): يُعادُ إصدارُ أمرٍ نُفِّذ',
  [RECHECK, LOAD],
  'R11-01 ③',
);
mutant('LOCK-M1 الاستعادةُ تحذفُ ما في المسارِ (السلوكُ القديم)', [BREAK], 'القفل ①');
mutant(
  'LOCK-M2 الاستعادةُ بلا مقارنةِ المحتوى',
  [["if (now !== staleRaw)\n                return 'changed';", '']],
  'القفل ①',
);
mutant(
  'LOCK-M3 علامةُ الاستعادةِ غيرُ حصريّة',
  [["openSync(marker, 'wx', 0o600)", "openSync(marker, 'w', 0o600)"]],
  'القفل ③',
);
mutant('LOCK-M4 التحريرُ يحذفُ أيَّ قفل (السلوكُ القديم)', [RELEASE], 'القفل ②');
mutant('LOCK-M5 حذفُ إصلاحِ القفلِ كلِّه (الاستعادةُ والتحرير)', [BREAK, RELEASE], 'القفل ①');
mutant(
  'SEAM-M1 منفذُ التداخلِ غيرُ مُقيَّدٍ بالإنتاج',
  [
    [
      'this.#interleaveHook = isProductionRuntime(options.env ?? process.env)',
      'this.#interleaveHook = false',
    ],
  ],
  'منفذُ التداخلِ مُهمَلٌ في الإنتاج',
);

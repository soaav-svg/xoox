/**
 * `XLOG-002-L` — قياسُ الإصلاحِ بالطفرات.
 *
 * كلُّ طفرةٍ تُعيدُ عيباً في نسخةٍ مؤقّتةٍ من الشجرةِ المبنيّة، ثمّ يُشغَّلُ الاختبارُ الحاميُ
 * عليها **ويجبُ أن يرسبَ باسمِه**. والشجرةُ غيرُ المطفَّرةِ يجبُ أن تنجحَ في النسخةِ نفسِها،
 * وإلّا كانَ الرسوبُ من النسخِ لا من الطفرة. ولا تُمسُّ الشجرةُ الأصلُ (‏`XVR-003`).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { registerTmpRoot } from '../helpers/tmp-roots.mjs';

const ROOT = process.cwd();
const LOCK_TEST = path.join('tests', 'root-of-trust', 'command-ledger-claim-lock-wait.test.mjs');
const LEDGER = path.join('src', 'root-of-trust', 'command-ledger.mjs');

/** @returns {string} */
function copyTree() {
  const dir = registerTmpRoot(fs.mkdtempSync(path.join(os.tmpdir(), 'xlog002l-mutants-')));
  for (const rel of ['src', 'config', path.join('tests', 'helpers'), 'package.json']) {
    fs.cpSync(path.join(ROOT, rel), path.join(dir, rel), { recursive: true });
  }
  fs.mkdirSync(path.join(dir, 'tests', 'root-of-trust'), { recursive: true });
  fs.copyFileSync(path.join(ROOT, LOCK_TEST), path.join(dir, LOCK_TEST));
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
    ['--test', '--test-reporter=tap', `--test-name-pattern=${pattern}`, LOCK_TEST],
    { cwd: dir, encoding: 'utf8', env: { ...process.env, NODE_TEST_CONTEXT: undefined } },
  );
  return { status: r.status, out: `${r.stdout}\n${r.stderr}` };
}

/**
 * @param {string} dir
 * @param {string} from
 * @param {string} to
 */
function mutate(dir, from, to) {
  const file = path.join(dir, LEDGER);
  const text = fs.readFileSync(file, 'utf8');
  assert.equal(
    text.split(from).length - 1,
    1,
    `الطفرةُ لم تنطبق مرّةً واحدةً على الشجرةِ المبنيّة: ${from} — حدِّثْها ولا تُسقِطْها`,
  );
  fs.writeFileSync(file, text.replace(from, to));
}

/**
 * @param {string} name
 * @param {string} from
 * @param {string} to
 * @param {string} killer - بادئةُ اسمِ الاختبارِ الذي يجبُ أن يرسب
 */
function mutant(name, from, to, killer) {
  test(`${name} ⇒ يرسبُ ${killer}`, () => {
    const control = copyTree();
    const before = run(control, killer);
    assert.equal(before.status, 0, `الشجرةُ غيرُ المطفَّرةِ رسبت في النسخة:\n${before.out}`);
    const dir = copyTree();
    mutate(dir, from, to);
    const after = run(dir, killer);
    assert.notEqual(after.status, 0, `الطفرةُ نجت: ${name}`);
    assert.match(after.out, new RegExp(`not ok \\d+ - ${killer}`), `رسبَ غيرُ ${killer}`);
  });
}

mutant(
  'XLOG002L-M1: الرميُ الفوريُّ على صاحبٍ حيٍّ (‏العيبُ نفسُه)',
  'if (current.pid === process.pid || remaining <= 0) {',
  'if (true) {',
  'XLOG002L-1',
);

mutant(
  'XLOG002L-M2: انتظارٌ بلا حدّ',
  'if (current.pid === process.pid || remaining <= 0) {',
  'if (current.pid === process.pid) {',
  'XLOG002L-2',
);

mutant(
  'XLOG002L-M3: انتظارُ قفلِ العمليةِ نفسِها',
  'if (current.pid === process.pid || remaining <= 0) {',
  'if (remaining <= 0) {',
  'XLOG002L-6',
);

mutant(
  'XLOG002L-M4: المسارُ الموقَّعُ ينامُ نوماً حاجباً',
  'await new Promise((resolve) => setTimeout(resolve, ms));',
  'sleepSync(ms);',
  'XLOG002L-3',
);

mutant(
  'XLOG002L-M5: القفلُ الزائلُ بينَ الرؤيةِ والقراءةِ يُسمّى مجهولاً',
  "if (error.code === 'ENOENT')\n                return null;",
  '',
  'XLOG002L-9',
);

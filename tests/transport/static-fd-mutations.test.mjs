/**
 * `XVR-002` — قياسُ القراءةِ من الواصفِ بالطفرات، على نمطِ `static-mutations.test.mjs`:
 * كلُّ طفرةٍ تُعيدُ الثغرةَ بعينِها في نسخةٍ مؤقّتةٍ، ثمّ يُشغَّلُ `static-fd-toctou.test.mjs` عليها
 * **ويجبُ أن يرسب**. فاختبارٌ ينجحُ على الطفرةِ لا يحمي ممّا تُعيدُه. والشجرةُ
 * غيرُ المطفَّرةِ يجبُ أن تنجحَ في النسخةِ نفسِها، وإلا كانَ الرسوبُ من النسخِ لا
 * من الطفرة. ولا تُمَسُّ ملفّاتُ المستودع.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { registerTmpRoot } from '../helpers/tmp-roots.mjs';

const ROOT = process.cwd();
const TARGET = path.join('tests', 'transport', 'static-fd-toctou.test.mjs');
const STATIC = path.join('src', 'transport', 'static.mjs');

/**
 * @typedef {{ name: string, expect: string[], edits: Array<[string | RegExp, string]> }} Mutant
 * @type {Mutant[]}
 */
const MUTANTS = [
  {
    name: 'القراءةُ بالمسارِ لا بالواصف (‏الشكلُ قبلَ الإصلاح)',
    expect: ['XVR002-1'],
    edits: [['const body = fs.readFileSync(fd);', 'const body = fs.readFileSync(realCandidate);']],
  },
  {
    name: 'لا تحقُّقَ من مسارِ الواصفِ عبرَ /proc/self/fd',
    expect: ['XVR002-3'],
    edits: [
      ['if (opened !== rootReal && !opened.startsWith(rootReal + path.sep)) return null;', ''],
    ],
  },
  {
    name: 'لا O_NOFOLLOW ولا تحقُّقَ من الواصف',
    expect: ['XVR002-2'],
    edits: [
      [' | fs.constants.O_NOFOLLOW', ''],
      ['if (opened !== rootReal && !opened.startsWith(rootReal + path.sep)) return null;', ''],
    ],
  },
];

/** @returns {string} */
function copyTree() {
  const dir = registerTmpRoot(fs.mkdtempSync(path.join(os.tmpdir(), 'xvr002-mutants-')));
  for (const rel of ['src', 'config', path.join('tests', 'helpers'), 'package.json']) {
    fs.cpSync(path.join(ROOT, rel), path.join(dir, rel), { recursive: true });
  }
  fs.mkdirSync(path.join(dir, 'tests', 'transport'), { recursive: true });
  fs.copyFileSync(path.join(ROOT, TARGET), path.join(dir, TARGET));
  fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(dir, 'node_modules'), 'dir');
  return dir;
}

/** @param {string} dir */
function runTarget(dir) {
  const r = spawnSync(process.execPath, ['--test', '--test-reporter=tap', TARGET], {
    cwd: dir,
    encoding: 'utf8',
    env: { ...process.env, NODE_TEST_CONTEXT: undefined },
  });
  return { status: r.status, out: `${r.stdout}\n${r.stderr}` };
}

test('XVR002-M0: الشجرةُ غيرُ المطفَّرةِ تنجحُ في النسخة', () => {
  const r = runTarget(copyTree());
  assert.equal(r.status, 0, r.out.slice(-2000));
  assert.match(r.out, /^# pass 4$/mu, r.out.slice(-800));
});

for (const mutant of MUTANTS) {
  test(`XVR002-M: ${mutant.name} ⇒ يرسبُ ${mutant.expect.join(' و')}`, () => {
    const dir = copyTree();
    const file = path.join(dir, STATIC);
    let text = fs.readFileSync(file, 'utf8');
    for (const [from, to] of mutant.edits) {
      const after = text.replace(from, to);
      assert.notEqual(after, text, `الطفرةُ لم تنطبق — حدِّثْها ولا تُسقِطْها: ${mutant.name}`);
      text = after;
    }
    fs.writeFileSync(file, text);
    const r = runTarget(dir);
    assert.notEqual(
      r.status,
      0,
      `نجحَ الاختبارُ على الطفرة: ${mutant.name}\n${r.out.slice(-1500)}`,
    );
    for (const id of mutant.expect) {
      assert.match(
        r.out,
        new RegExp(`^not ok \\d+ - ${id}:`, 'mu'),
        `${id} لم يرسب على: ${mutant.name}`,
      );
    }
  });
}

/**
 * `XR-004` — قياسُ إصلاحِ الروابطِ الرمزيةِ بالطفرات: كلُّ طفرةٍ تُعيدُ الثغرةَ
 * بعينِها في نسخةٍ مؤقّتةٍ من الشجرة، ثمّ يُشغَّلُ `static-symlink.test.mjs` عليها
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
const TARGET = path.join('tests', 'transport', 'static-symlink.test.mjs');
const STATIC = path.join('src', 'transport', 'static.mjs');

/**
 * @typedef {{ name: string, expect: string[], edits: Array<[string | RegExp, string]> }} Mutant
 * @type {Mutant[]}
 */
const MUTANTS = [
  {
    name: 'الحلُّ الفعليُّ للمرشَّحِ يُستبدَلُ بتطبيعٍ نصّيٍّ (‏الشكلُ قبلَ الإصلاح)',
    expect: ['XR004-1'],
    edits: [
      ['realCandidate = fs.realpathSync(candidate);', 'realCandidate = path.resolve(candidate);'],
      // و`O_NOFOLLOW` يرفضُ الرابطَ الأخيرَ الذي لم يُحَلّ، فيُعطَّلُ كذلك.
      [' | fs.constants.O_NOFOLLOW', ''],
      // `XVR-002`: فحصُ الواصفِ طبقةٌ ثانيةٌ تلتقطُ ما تُعيدُه هذه الطفرةُ، فتُعطَّلُ معها
      // كي تُقاسَ طبقةُ الحلِّ وحدَها؛ وطبقةُ الواصفِ تُقاسُ في `static-fd-mutations.test.mjs`.
      ['if (opened !== rootReal && !opened.startsWith(rootReal + path.sep)) return null;', ''],
    ],
  },
  {
    name: 'جذرُ الواجهةِ لا يُحَلُّ فعليّاً',
    expect: ['XR004-5'],
    edits: [['rootReal = fs.realpathSync(path.resolve(root));', 'rootReal = path.resolve(root);']],
  },
  {
    name: 'فحصُ البادئةِ بلا فاصلِ مسارٍ (‏مجلدٌ شقيقٌ يشتركُ في البادئة)',
    expect: ['XR004-7'],
    edits: [
      ['!realCandidate.startsWith(rootReal + path.sep)', '!realCandidate.startsWith(rootReal)'],
      // `XVR-002`: فحصُ الواصفِ طبقةٌ ثانيةٌ تلتقطُ ما تُعيدُه هذه الطفرةُ، فتُعطَّلُ معها
      // كي تُقاسَ طبقةُ الحلِّ وحدَها؛ وطبقةُ الواصفِ تُقاسُ في `static-fd-mutations.test.mjs`.
      ['if (opened !== rootReal && !opened.startsWith(rootReal + path.sep)) return null;', ''],
    ],
  },
];

/** @returns {string} */
function copyTree() {
  const dir = registerTmpRoot(fs.mkdtempSync(path.join(os.tmpdir(), 'xr004-mutants-')));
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

test('XR004-M0: الشجرةُ غيرُ المطفَّرةِ تنجحُ في النسخة', () => {
  const r = runTarget(copyTree());
  assert.equal(r.status, 0, r.out.slice(-2000));
  assert.match(r.out, /^# pass 7$/mu, r.out.slice(-800));
});

for (const mutant of MUTANTS) {
  test(`XR004-M: ${mutant.name} ⇒ يرسبُ ${mutant.expect.join(' و')}`, () => {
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

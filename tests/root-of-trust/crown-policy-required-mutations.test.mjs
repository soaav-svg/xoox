/**
 * `XR-005` — قياسُ إصلاحِ سياسةِ التاجِ بالطفرات: طفرةٌ تُعيد الشرطَ المعيبَ
 * (`if (this.policy && command.certificate)`) في نسخةٍ مؤقّتةٍ من الشجرة، ثمّ
 * يُشغَّلُ `crown-policy-required.test.mjs` عليها **ويجبُ أن يرسب**. فاختبارٌ
 * ينجحُ على الطفرةِ لا يحمي ممّا تُعيدُه. والشجرةُ غيرُ المطفَّرةِ يجبُ أن تنجحَ
 * في النسخةِ نفسِها، وإلا كانَ الرسوبُ من النسخِ لا من الطفرةِ.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { registerTmpRoot } from '../helpers/tmp-roots.mjs';

const ROOT = process.cwd();
const TARGET = path.join('tests', 'root-of-trust', 'crown-policy-required.test.mjs');
const CROWN = path.join('src', 'root-of-trust', 'crown.mjs');

/** @returns {string} */
function copyTree() {
  const dir = registerTmpRoot(fs.mkdtempSync(path.join(os.tmpdir(), 'xr005-mutants-')));
  for (const rel of ['src', 'config', path.join('tests', 'helpers'), 'package.json']) {
    fs.cpSync(path.join(ROOT, rel), path.join(dir, rel), { recursive: true });
  }
  fs.mkdirSync(path.join(dir, 'tests', 'root-of-trust'), { recursive: true });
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

test('XR005-M0: الشجرةُ غيرُ المطفَّرةِ تنجحُ في النسخة', () => {
  const r = runTarget(copyTree());
  assert.equal(r.status, 0, r.out.slice(-2000));
  assert.match(r.out, /^# pass 5$/mu, r.out.slice(-800));
});

test('XR005-M1: إعادةُ الشرطِ المعيبِ (السياسةُ مشروطةٌ بالشهادة) ⇒ يرسبُ XR005-1', () => {
  const dir = copyTree();
  const file = path.join(dir, CROWN);
  const text = fs.readFileSync(file, 'utf8');
  const mutated = text.replace('if (this.policy)', 'if (this.policy && command.certificate)');
  assert.notEqual(mutated, text, 'الطفرةُ لم تنطبق على الشجرةِ المبنيةِ — حدِّثْها ولا تُسقِطْها');
  fs.writeFileSync(file, mutated);
  const r = runTarget(dir);
  assert.notEqual(r.status, 0, `نجحَ الاختبارُ على الطفرة\n${r.out.slice(-1500)}`);
  assert.match(r.out, /^not ok \d+ - XR005-1:/mu, r.out.slice(-1500));
});

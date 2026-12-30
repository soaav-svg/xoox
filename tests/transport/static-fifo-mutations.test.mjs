/**
 * `XVR-006` — طفرةُ حذفِ `O_NONBLOCK` تُعيدُ الحجبَ فيرسبُ `static-fifo.test.mjs` (‏بمهلةِ فرعيّتِه لا
 * بتعليقِ المجموعة). والشجرةُ غيرُ المطفَّرةِ تنجحُ في النسخةِ نفسِها. ولا تُمَسُّ ملفّاتُ المستودع.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { registerTmpRoot } from '../helpers/tmp-roots.mjs';

const ROOT = process.cwd();
const TARGET = path.join('tests', 'transport', 'static-fifo.test.mjs');
const STATIC = path.join('src', 'transport', 'static.mjs');

/** @returns {string} */
function copyTree() {
  const dir = registerTmpRoot(fs.mkdtempSync(path.join(os.tmpdir(), 'xvr006-mutants-')));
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

test('XVR006-M0: الشجرةُ غيرُ المطفَّرةِ تنجحُ في النسخة', () => {
  const r = runTarget(copyTree());
  assert.equal(r.status, 0, r.out.slice(-2000));
  assert.match(r.out, /^# pass 2$/mu, r.out.slice(-800));
});

test('XVR006-M1: حذفُ O_NONBLOCK ⇒ يرسبُ XVR006-1', () => {
  const dir = copyTree();
  const file = path.join(dir, STATIC);
  const text = fs.readFileSync(file, 'utf8');
  const after = text.replace(' | fs.constants.O_NONBLOCK', '');
  assert.notEqual(after, text, 'الطفرةُ لم تنطبق — حدِّثْها ولا تُسقِطْها');
  fs.writeFileSync(file, after);
  const r = runTarget(dir);
  assert.notEqual(r.status, 0, `نجحَ الاختبارُ على الطفرة\n${r.out.slice(-1500)}`);
  assert.match(r.out, /^not ok \d+ - XVR006-1:/mu, r.out.slice(-1500));
});

/**
 * `XVR-001` و`XC2-001` و`XC2-007` — قياسُ الإصلاحاتِ بالطفرات.
 *
 * كلُّ طفرةٍ تُعيدُ العيبَ في نسخةٍ مؤقّتةٍ من الشجرةِ المبنيّة، ثمّ يُشغَّلُ الاختبارُ الحاميُ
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
const CROWN_TEST = path.join('tests', 'root-of-trust', 'crown-halt-recheck.test.mjs');
const LEDGER_TEST = path.join('tests', 'root-of-trust', 'command-ledger-claim-ownership.test.mjs');
const CROWN = path.join('src', 'root-of-trust', 'crown.mjs');
const LEDGER = path.join('src', 'root-of-trust', 'command-ledger.mjs');

/** @returns {string} */
function copyTree() {
  const dir = registerTmpRoot(fs.mkdtempSync(path.join(os.tmpdir(), 'xvr001-mutants-')));
  for (const rel of ['src', 'config', path.join('tests', 'helpers'), 'package.json']) {
    fs.cpSync(path.join(ROOT, rel), path.join(dir, rel), { recursive: true });
  }
  fs.mkdirSync(path.join(dir, 'tests', 'root-of-trust'), { recursive: true });
  for (const rel of [CROWN_TEST, LEDGER_TEST]) {
    fs.copyFileSync(path.join(ROOT, rel), path.join(dir, rel));
  }
  fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(dir, 'node_modules'), 'dir');
  return dir;
}

/**
 * @param {string} dir
 * @param {string} target
 */
function run(dir, target) {
  const r = spawnSync(process.execPath, ['--test', '--test-reporter=tap', target], {
    cwd: dir,
    encoding: 'utf8',
    env: { ...process.env, NODE_TEST_CONTEXT: undefined },
  });
  return { status: r.status, out: `${r.stdout}\n${r.stderr}` };
}

/**
 * @param {string} dir
 * @param {string} rel
 * @param {(text: string) => string} mutate
 */
function mutateFile(dir, rel, mutate) {
  const file = path.join(dir, rel);
  const text = fs.readFileSync(file, 'utf8');
  const mutated = mutate(text);
  assert.notEqual(mutated, text, 'الطفرةُ لم تنطبق على الشجرةِ المبنيةِ — حدِّثْها ولا تُسقِطْها');
  fs.writeFileSync(file, mutated);
}

/**
 * يحذفُ أوّلَ ظهورٍ لـ`needle` بعدَ المرساةِ `anchor`.
 * @param {string} anchor
 * @param {string} needle
 */
function dropAfter(anchor, needle) {
  return (/** @type {string} */ text) => {
    const at = text.indexOf(anchor);
    assert.ok(at >= 0, `المرساةُ غائبة: ${anchor}`);
    const hit = text.indexOf(needle, at);
    assert.ok(hit >= 0, `النصُّ غائبٌ بعدَ المرساة: ${needle}`);
    return text.slice(0, hit) + text.slice(hit + needle.length);
  };
}

const RECHECK_ANCHOR = '`XVR-001`: الفحصُ الأوّلُ في `precheck`';

test('XVR001-M0: الشجرةُ غيرُ المطفَّرةِ تنجحُ في النسخة', () => {
  const dir = copyTree();
  /** @type {[string, number][]} */
  const cases = [
    [CROWN_TEST, 4],
    [LEDGER_TEST, 5],
  ];
  for (const [target, n] of cases) {
    const r = run(dir, target);
    assert.equal(r.status, 0, r.out.slice(-2000));
    assert.match(r.out, new RegExp(`^# pass ${n}$`, 'mu'), r.out.slice(-800));
  }
});

test('XVR001-M1: حذفُ إعادةِ فحصِ الإيقافِ بعدَ flush ⇒ يرسبُ XVR001-1', () => {
  const dir = copyTree();
  mutateFile(dir, CROWN, dropAfter(RECHECK_ANCHOR, 'this.haltSwitch?.assertOperational();'));
  const r = run(dir, CROWN_TEST);
  assert.notEqual(r.status, 0, `نجحَ الاختبارُ على الطفرة\n${r.out.slice(-1500)}`);
  assert.match(r.out, /^not ok \d+ - XVR001-1:/mu, r.out.slice(-1500));
});

test('XVR001-M2: حذفُ إعادةِ فحصِ النقضِ بعدَ flush ⇒ يرسبُ XVR001-2', () => {
  const dir = copyTree();
  mutateFile(dir, CROWN, dropAfter(RECHECK_ANCHOR, 'this.veto.assertOpen();'));
  const r = run(dir, CROWN_TEST);
  assert.notEqual(r.status, 0, `نجحَ الاختبارُ على الطفرة\n${r.out.slice(-1500)}`);
  assert.match(r.out, /^not ok \d+ - XVR001-2:/mu, r.out.slice(-1500));
});

test('XVR001-M3: حذفُ إعادةِ فحصِ الإيقافِ المحلّيّ ⇒ يرسبُ XVR001-3', () => {
  const dir = copyTree();
  mutateFile(dir, CROWN, (text) => {
    const at = text.indexOf(RECHECK_ANCHOR);
    assert.ok(at >= 0);
    return (
      text.slice(0, at) +
      text.slice(at).replace(/if \(this\.stopped\)\s*throw new Error\('CROWN_STOPPED'\);/u, '')
    );
  });
  const r = run(dir, CROWN_TEST);
  assert.notEqual(r.status, 0, `نجحَ الاختبارُ على الطفرة\n${r.out.slice(-1500)}`);
  assert.match(r.out, /^not ok \d+ - XVR001-3:/mu, r.out.slice(-1500));
});

test('XC2-001-M1: commitSigned بلا برهانِ ملكيّة ⇒ يرسبُ XC2-001-1', () => {
  const dir = copyTree();
  mutateFile(
    dir,
    LEDGER,
    dropAfter('`XC2-001`: نظيرُ التثبيتِ', 'this.#assertClaimOwned(id, claim);'),
  );
  const r = run(dir, LEDGER_TEST);
  assert.notEqual(r.status, 0, `نجحَ الاختبارُ على الطفرة\n${r.out.slice(-1500)}`);
  assert.match(r.out, /^not ok \d+ - XC2-001-1:/mu, r.out.slice(-1500));
});

test('XC2-001-M2: commit متزامنٌ بلا برهانِ ملكيّة ⇒ يرسبُ XC2-001-2', () => {
  const dir = copyTree();
  mutateFile(
    dir,
    LEDGER,
    dropAfter('`XC2-001`: التثبيتُ يُبرهِنُ', 'this.#assertClaimOwned(id, claim);'),
  );
  const r = run(dir, LEDGER_TEST);
  assert.notEqual(r.status, 0, `نجحَ الاختبارُ على الطفرة\n${r.out.slice(-1500)}`);
  assert.match(r.out, /^not ok \d+ - XC2-001-2:/mu, r.out.slice(-1500));
});

test('XC2-007-M1: إعادةُ الفصلِ الموقَّعِ عبرَ abortSigned (‏اشتراطُ الملكيّة) ⇒ يرسبُ XC2-007-1', () => {
  const dir = copyTree();
  mutateFile(dir, LEDGER, (text) =>
    text.replace(
      "return this.transactAsync('ledger.resolve',",
      "if (!decision.executed) return this.abortSigned({ id }, decision.reason);\n        return this.transactAsync('ledger.resolve',",
    ),
  );
  const r = run(dir, LEDGER_TEST);
  assert.notEqual(r.status, 0, `نجحَ الاختبارُ على الطفرة\n${r.out.slice(-1500)}`);
  assert.match(r.out, /^not ok \d+ - XC2-007-1:/mu, r.out.slice(-1500));
});

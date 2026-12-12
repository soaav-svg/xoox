// `WL-696` (‏`DRILL-O6`، الملاحظةُ O-6 من مراجعةِ #696): `person` في عقدِ التمرينِ معرِّفٌ بنمطٍ لا أيُّ نصّ.
//
// قبلَ الإصلاح: أيُّ نصٍّ غيرِ فارغٍ في `staffing.onCall[].person` يجعلُ الحكمَ 0 (‏جرّبَ المراجعُ `"x"`)، وتثبيتُ
// الاختبارِ `test-fixture:not-a-person:*` يمرُّ لو التُزِمَ خطأً. بعدَه: المخطَّطُ يشترطُ `person:<معرّف>`
// (‏`^person:[\p{L}\p{M}\p{N}]+(?:[-._][\p{L}\p{M}\p{N}]+)*$`)، والحاجزُ `R14` يرفضُ في العقدِ **المُلتزَم** كلَّ قيمةٍ لا
// تطابقُ النمطَ وكلَّ ما يحوي `test-fixture`، ويرفضُ مخطَّطاً بلا نمط.
//
// **لا شخصَ مُختلَق:** العقدُ المُلتزَمُ يبقى `person: null` وحكمُه 78؛ والقيمُ أدناه في نُسَخٍ مؤقّتةٍ وحدَها،
// ونصُّها يقولُ إنها ليست أشخاصاً.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import YAML from 'yaml';

import { registerTmpRoot } from '../helpers/tmp-roots.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const TREE = process.env.O6_TREE ?? ROOT;
const DRILL_SCRIPT = path.join(TREE, 'scripts', 'incident-drill.mjs');
const GUARD = path.join('scripts', 'guard-incident-response.mjs');
const CONTRACT = path.join('config', 'incident-drill.yaml');
const SCHEMA = path.join('config', 'schemas', 'incident-drill.schema.json');

/** @returns {string} */
function makeRoot() {
  return registerTmpRoot(fs.mkdtempSync(path.join(os.tmpdir(), 'incident-drill-o6-')));
}

/**
 * نسخةٌ مؤقّتةٌ من `config/` بأشخاصٍ مُبدَّلين (‏دالّةٌ من الدورِ إلى القيمة).
 *
 * @param {(contact: string) => unknown} personFor
 * @returns {string}
 */
function configWithPersons(personFor) {
  const dir = path.join(makeRoot(), 'config');
  fs.cpSync(path.join(TREE, 'config'), dir, { recursive: true });
  const file = path.join(dir, 'incident-drill.yaml');
  const doc = YAML.parse(fs.readFileSync(file, 'utf8'));
  for (const entry of doc.staffing.onCall) entry.person = personFor(String(entry.contact));
  fs.writeFileSync(file, YAML.stringify(doc), 'utf8');
  return dir;
}

/** @param {string} contact */
const role = (contact) => contact.replace('contact:', '');

/** @param {string[]} args */
function runDrill(args) {
  const outcome = spawnSync(process.execPath, [DRILL_SCRIPT, ...args, '--json'], {
    encoding: 'utf8',
    shell: false,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return { status: outcome.status, stderr: String(outcome.stderr ?? '') };
}

/**
 * نسخةٌ من الشجرةِ يُشغَّلُ عليها الحاجز.
 *
 * @param {(text: string) => string} [editContract]
 * @param {(text: string) => string} [editSchema]
 */
function runGuardOnCopy(editContract, editSchema) {
  const dir = makeRoot();
  for (const rel of [
    'src',
    'scripts',
    'config',
    'package.json',
    path.join('docs', 'INCIDENT_RESPONSE.md'),
    path.join('tests', 'incident-response'),
    path.join('tests', 'helpers'),
    path.join('.github', 'workflows', 'ci.yml'),
  ]) {
    fs.cpSync(path.join(TREE, rel), path.join(dir, rel), { recursive: true });
  }
  fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(dir, 'node_modules'), 'dir');
  for (const [rel, edit] of /** @type {Array<[string, ((t: string) => string) | undefined]>} */ ([
    [CONTRACT, editContract],
    [SCHEMA, editSchema],
  ])) {
    if (edit === undefined) continue;
    const file = path.join(dir, rel);
    const before = fs.readFileSync(file, 'utf8');
    const after = edit(before);
    assert.notEqual(after, before, `التعديلُ لا يجدُ موضعَه في ${rel}`);
    fs.writeFileSync(file, after, 'utf8');
  }
  const r = spawnSync(process.execPath, [GUARD], { cwd: dir, encoding: 'utf8' });
  return { status: r.status, out: `${r.stdout}\n${r.stderr}` };
}

/** يُبدِّلُ `person: null` الأوّلَ في العقدِ المُلتزَمِ نصّاً (‏فتبقى التعليقاتُ والبنية). */
const commitPerson = (/** @type {string} */ value) => (/** @type {string} */ text) =>
  text.replace('      person: null\n', `      person: ${JSON.stringify(value)}\n`);

test('O6-1: person = "x" ⇒ 78 INCIDENT_DRILL_CONFIG_INVALID لا 0', () => {
  const { status, stderr } = runDrill([
    '--root',
    makeRoot(),
    '--config',
    configWithPersons(() => 'x'),
  ]);
  assert.equal(status, 78, stderr);
  assert.match(stderr, /INCIDENT_DRILL_CONFIG_INVALID/u);
  assert.match(stderr, /\/staffing\/onCall\/0\/person/u);
});

test('O6-2: تثبيتُ الاختبارِ القديمُ test-fixture:not-a-person:* ⇒ 78 لا 0', () => {
  const config = configWithPersons((contact) => `test-fixture:not-a-person:${role(contact)}`);
  const { status, stderr } = runDrill(['--root', makeRoot(), '--config', config]);
  assert.equal(status, 78, stderr);
  assert.match(stderr, /INCIDENT_DRILL_CONFIG_INVALID/u);
});

test('O6-3: البادئةُ وحدَها «person:» وفراغٌ داخلَ المعرِّف ⇒ 78', () => {
  for (const value of ['person:', 'person: audit', 'person:audit desk', 'Person:audit']) {
    const { status, stderr } = runDrill([
      '--root',
      makeRoot(),
      '--config',
      configWithPersons(() => value),
    ]);
    assert.equal(status, 78, `«${value}»: ${stderr}`);
  }
});

test('O6-4 (‏حدّ): معرِّفٌ بالنمطِ في نسخةٍ مؤقّتة (‏person:test-fixture-not-a-person-*) ⇒ 0', () => {
  const config = configWithPersons(
    (contact) => `person:test-fixture-not-a-person-${role(contact)}`,
  );
  const { status, stderr } = runDrill(['--root', makeRoot(), '--config', config]);
  assert.equal(status, 0, stderr);
});

test('O6-5 (‏حدّ): معرِّفٌ بحروفٍ عربيّةٍ وتشكيلٍ وأرقامٍ وفواصلَ - . _ ⇒ 0', () => {
  const config = configWithPersons((contact) => `person:مثال_ليس.شخصاً-${role(contact)}-1`);
  const { status, stderr } = runDrill(['--root', makeRoot(), '--config', config]);
  assert.equal(status, 0, stderr);
});

test('O6-6 (‏حدّ): العقدُ المُلتزَمُ person: null لكلِّ دورٍ وحكمُه 78', () => {
  const doc = YAML.parse(fs.readFileSync(path.join(TREE, CONTRACT), 'utf8'));
  assert.ok(doc.staffing.onCall.length > 0);
  for (const entry of doc.staffing.onCall) assert.equal(entry.person, null);
  const { status, stderr } = runDrill(['--root', makeRoot()]);
  assert.equal(status, 78, stderr);
});

test('O6-7: R14 يرفضُ تثبيتَ اختبارٍ مُلتزَماً ولو طابقَ النمط', () => {
  const r = runGuardOnCopy(commitPerson('person:test-fixture-not-a-person-audit-desk'));
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /R14\/FIXTURE: /u);
});

test('O6-8: R14 يرفضُ في العقدِ المُلتزَمِ قيمةً لا تطابقُ النمط («x»، والتثبيتُ القديم)', () => {
  for (const value of ['x', 'test-fixture:not-a-person:audit-desk']) {
    const r = runGuardOnCopy(commitPerson(value));
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /R14\/PATTERN: /u, value);
  }
});

test('O6-9: R14 يرفضُ مخطَّطاً لا يشترطُ نمطاً لـperson', () => {
  const r = runGuardOnCopy(undefined, (text) =>
    text.replace(/\n\s*"pattern": "\^person:[^\n]*"/u, ''),
  );
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /R14\/SCHEMA: /u);
});

test('O6-10 (‏حدّ): الحاجزُ على الشجرةِ كما هي ينجح', () => {
  const r = runGuardOnCopy();
  assert.equal(r.status, 0, r.out);
});

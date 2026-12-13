/**
 * `WL-703` (‏منقولٌ من `#711`) — الحاجزُ R14 مقيسٌ بطفرات: هويّةُ المناوبِ في العقدِ المُلتزَم.
 *
 * المخطَّطُ يقبلُ `person:test-fixture-not-a-person-<role>` لأنه يطابقُ النمط (‏وهو تثبيتُ الاختبارِ في
 * النسخِ المؤقّتة)، فلو التُزِمَ في `config/incident-drill.yaml` خطأً لصارَ الدورُ «مسمّىً» بلا شخص. R14 يرفضُه
 * في العقدِ المُلتزَم، ويرفضُ ما لا يطابقُ النمط، ويرفضُ مخطَّطاً لا يشترطُ نمطاً يبدأُ بـ`^person:`.
 *
 * الطفراتُ في **نسخةٍ مؤقّتةٍ** من الشجرة ويُشغَّلُ عليها الحاجزُ المنسوخ؛ والضابطُ: النسخةُ بلا طفرةٍ تمرّ.
 * **حدٌّ معلَن:** النمطُ يقيسُ الشكلَ لا أنّ المعرِّفَ لشخصٍ حقيقيّ — والتسميةُ مدخلُ المالك (‏م8).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import { registerTmpRoot } from '../helpers/tmp-roots.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const DRILL = path.join('config', 'incident-drill.yaml');
const SCHEMA = path.join('config', 'schemas', 'incident-drill.schema.json');

function copyTree() {
  const dir = registerTmpRoot(fs.mkdtempSync(path.join(os.tmpdir(), 'xuux-r14-')));
  for (const rel of [
    'src',
    'scripts',
    'config',
    'package.json',
    path.join('docs', 'INCIDENT_RESPONSE.md'),
    path.join('tests', 'incident-response'),
    path.join('.github', 'workflows', 'ci.yml'),
  ]) {
    fs.cpSync(path.join(ROOT, rel), path.join(dir, rel), { recursive: true });
  }
  fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(dir, 'node_modules'), 'dir');
  return dir;
}

/** @param {string} dir */
function runGuard(dir) {
  const r = spawnSync(
    process.execPath,
    [path.join(dir, 'scripts', 'guard-incident-response.mjs')],
    {
      cwd: dir,
      encoding: 'utf8',
      timeout: 60_000,
    },
  );
  return { status: r.status, out: `${r.stdout}\n${r.stderr}` };
}

/** @param {string} dir @param {string} rel @param {(s: string) => string} fn */
function mutate(dir, rel, fn) {
  const file = path.join(dir, rel);
  const before = fs.readFileSync(file, 'utf8');
  const after = fn(before);
  assert.notEqual(after, before, `الطفرةُ لم تُغيِّرْ ${rel}`);
  fs.writeFileSync(file, after);
}

const AUDIT_NULL = /(contact: contact:audit-desk\n\s+person:) null/u;

/** @param {string} pattern */
function schemaWith(pattern) {
  return (/** @type {string} */ s) => {
    const json = JSON.parse(s);
    const person = json.properties.staffing.properties.onCall.items.properties.person;
    person.anyOf = person.anyOf.map((/** @type {{ type: string }} */ v) =>
      v.type === 'string' ? { ...v, pattern } : v,
    );
    return `${JSON.stringify(json, null, 2)}\n`;
  };
}

test('R14-M0: الشجرةُ غيرُ المطفَّرةِ تمرُّ في النسخة', () => {
  const r = runGuard(copyTree());
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /R14/u);
});

const CASES = [
  [
    'R14-M1',
    'تثبيتُ الاختبارِ مُلتزَماً ولو طابقَ النمط',
    DRILL,
    (/** @type {string} */ s) =>
      s.replace(AUDIT_NULL, '$1 person:test-fixture-not-a-person-audit-desk'),
    /R14\/FIXTURE/u,
  ],
  [
    'R14-M2',
    'نصٌّ عابثٌ «x» لا يطابقُ النمط',
    DRILL,
    (/** @type {string} */ s) => s.replace(AUDIT_NULL, '$1 x'),
    /R14\/PATTERN/u,
  ],
  [
    'R14-M3',
    'التثبيتُ القديمُ test-fixture:not-a-person',
    DRILL,
    (/** @type {string} */ s) => s.replace(AUDIT_NULL, "$1 'test-fixture:not-a-person:audit-desk'"),
    /R14\/(FIXTURE|PATTERN)/u,
  ],
  [
    'R14-M4',
    'قيمةٌ غيرُ نصّيّة (‏عدد)',
    DRILL,
    (/** @type {string} */ s) => s.replace(AUDIT_NULL, '$1 7'),
    /R14\/PATTERN/u,
  ],
  ['R14-M5', 'مخطَّطٌ بنمطٍ مفتوح «^.+$»', SCHEMA, schemaWith('^.+$'), /R14\/SCHEMA/u],
  [
    'R14-M6',
    'مخطَّطٌ بنمطٍ بلا مرساةِ نهاية',
    SCHEMA,
    schemaWith('^person:[^\\s:]+'),
    /R14\/SCHEMA/u,
  ],
  [
    'R14-M7',
    'مخطَّطٌ ببديلٍ يفتحُ النمط «^person:|.*$» (‏مراجعةُ #714 N-1)',
    SCHEMA,
    schemaWith('^person:|.*$'),
    /R14\/SCHEMA/u,
  ],
];

for (const [id, name, rel, fn, expected] of CASES) {
  test(`${id}: ${name} ⇒ R14 يرسب`, () => {
    const dir = copyTree();
    mutate(dir, /** @type {string} */ (rel), /** @type {(s: string) => string} */ (fn));
    const r = runGuard(dir);
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /** @type {RegExp} */ (expected));
  });
}

test('R14-B1 (‏حدّ): معرِّفٌ بالنمطِ بلا test-fixture يمرُّ — النمطُ يقيسُ الشكلَ لا الشخص', () => {
  const dir = copyTree();
  mutate(dir, DRILL, (s) => s.replace(AUDIT_NULL, '$1 person:owner-named-placeholder'));
  const r = runGuard(dir);
  assert.equal(r.status, 0, r.out);
});

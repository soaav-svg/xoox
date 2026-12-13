/**
 * `WL-705` — قياسُ `incident-drill-review-n2-n4.test.mjs` بالطفرات: كلُّ طفرةٍ تُعيدُ شكلاً قبلَ الإصلاحِ في
 * نسخةٍ مؤقّتةٍ من `scripts/` و`src/` و`config/` ويجبُ أن يرسبَ اختبارُها المسمّى؛ والضابطُ: النسخةُ غيرُ
 * المطفَّرةِ تنجح. ولا تُمَسُّ ملفّاتُ المستودع.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { registerTmpRoot } from '../helpers/tmp-roots.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const TARGET = path.join(ROOT, 'tests/incident-response/incident-drill-review-n2-n4.test.mjs');
const DRILL = path.join('scripts', 'incident-drill.mjs');
const FACTS = path.join('scripts', 'lib', 'incident-drill-facts.mjs');

/**
 * @typedef {{ name: string, expect: string, file: string, edits: Array<[string, string]> }} Mutant
 * @type {Mutant[]}
 */
const MUTANTS = [
  {
    name: 'N2 — التقريرُ باسمِه قبلَ القيد (‏الترتيبُ السابق)',
    expect: 'N2-1',
    file: DRILL,
    edits: [
      ['const pendingReport = `${paths.report}.pending`;', 'const pendingReport = paths.report;'],
      ['    fs.rmSync(pendingReport, { force: true });\n', ''],
    ],
  },
  {
    name: 'N3 — فشلُ ما بعدَ القيدِ يُقيَّدُ refused',
    expect: 'N3-1',
    file: DRILL,
    edits: [['if (error instanceof IncidentDrillPostCommitError) {', 'if (error === undefined) {']],
  },
  {
    name: 'N4 — لا فحصَ لعضويّةِ الرمز',
    expect: 'N4-1',
    file: FACTS,
    edits: [
      [
        'error instanceof IncidentDrillError && NAMED_CODES.has(error.code)',
        'error instanceof IncidentDrillError',
      ],
    ],
  },
];

function copyTree() {
  const dir = registerTmpRoot(fs.mkdtempSync(path.join(os.tmpdir(), 'xuux-n2n4-mutants-')));
  for (const rel of ['src', 'scripts', 'config']) {
    fs.cpSync(path.join(ROOT, rel), path.join(dir, rel), { recursive: true });
  }
  fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(dir, 'node_modules'), 'dir');
  return dir;
}

/** @param {string} dir @param {string[]} ids */
function runTarget(dir, ids) {
  const pattern = ids.map((id) => `^${id}[ :(]`).join('|');
  const r = spawnSync(
    process.execPath,
    ['--test', '--test-reporter=tap', `--test-name-pattern=${pattern}`, TARGET],
    {
      cwd: ROOT,
      encoding: 'utf8',
      env: {
        ...process.env,
        NODE_TEST_CONTEXT: undefined,
        N2N4_SCRIPTS_DIR: path.join(dir, 'scripts'),
      },
    },
  );
  return { status: r.status, out: `${r.stdout}\n${r.stderr}` };
}

test('N2N4-MM0: النسخةُ غيرُ المطفَّرةِ تنجح', () => {
  const dir = copyTree();
  const r = runTarget(dir, ['N2-1', 'N3-1', 'N4-1', 'N4-2']);
  assert.equal(r.status, 0, r.out.slice(-2000));
  assert.match(r.out, /# pass 4/u);
});

for (const mutant of MUTANTS) {
  test(`N2N4-MM: ${mutant.name} ⇒ يرسبُ ${mutant.expect}`, () => {
    const dir = copyTree();
    const file = path.join(dir, mutant.file);
    let text = fs.readFileSync(file, 'utf8');
    for (const [from, to] of mutant.edits) {
      assert.ok(text.includes(from), `مرساةُ الطفرةِ غائبة: ${from}`);
      text = text.replace(from, to);
    }
    fs.writeFileSync(file, text, 'utf8');
    const r = runTarget(dir, [mutant.expect]);
    assert.notEqual(r.status, 0, `${mutant.expect} نجحَ على الطفرة:\n${r.out.slice(-1500)}`);
    assert.match(r.out, new RegExp(`not ok \\d+ - ${mutant.expect}[ :(]`, 'u'));
  });
}

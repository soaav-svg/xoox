/**
 * `WL-696` (‏`DRILL-O6`) — قياسُ اختباراتِ O6 بالطفرات: كلُّ طفرةٍ تنزعُ شطراً من الإصلاحِ (‏نمطَ المخطَّطِ أو فحصاً
 * من `R14`) في نسخةٍ مؤقّتةٍ من الشجرة، ثمّ تُشغَّلُ `incident-drill-person-id.test.mjs` عليها (‏`O6_TREE`) بأسماءِ
 * اختباراتِها، **ويجبُ أن يرسبَ كلٌّ منها**. والضابطُ: النسخةُ غيرُ المطفَّرةِ تنجح. ولا تُمَسُّ ملفّاتُ المستودع.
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
const TARGET = path.join(ROOT, 'tests', 'incident-response', 'incident-drill-person-id.test.mjs');
const SCHEMA = path.join('config', 'schemas', 'incident-drill.schema.json');
const GUARD = path.join('scripts', 'guard-incident-response.mjs');

/**
 * @typedef {{ name: string, file: string, expect: string[], edits: Array<[string, string]> }} Mutant
 * @type {Mutant[]}
 */
const MUTANTS = [
  {
    name: 'المخطَّطُ بلا نمطٍ لـperson (‏الشكلُ قبلَ الإصلاح)',
    file: SCHEMA,
    expect: ['O6-1', 'O6-2', 'O6-3'],
    edits: [
      [
        ',\n                "pattern": "^person:[\\\\p{L}\\\\p{M}\\\\p{N}]+(?:[-._][\\\\p{L}\\\\p{M}\\\\p{N}]+)*$"',
        '',
      ],
    ],
  },
  {
    name: 'نمطٌ بلا بادئةِ person: يقبلُ أيَّ نصّ',
    file: SCHEMA,
    expect: ['O6-1', 'O6-3'],
    edits: [
      [
        '"pattern": "^person:[\\\\p{L}\\\\p{M}\\\\p{N}]+(?:[-._][\\\\p{L}\\\\p{M}\\\\p{N}]+)*$"',
        '"pattern": "^.+$"',
      ],
    ],
  },
  {
    name: 'R14 لا يفحصُ test-fixture',
    file: GUARD,
    expect: ['O6-7'],
    edits: [['/test-fixture/iu.test(person)', '/(?!)/u.test(person)']],
  },
  {
    name: 'R14 لا يفحصُ النمطَ في العقدِ المُلتزَم',
    file: GUARD,
    expect: ['O6-8'],
    edits: [
      [
        "if (typeof person !== 'string' || (matcher !== null && !matcher.test(person))) {",
        'if (false) {',
      ],
    ],
  },
  {
    name: 'R14 لا يفحصُ أنَّ المخطَّطَ يشترطُ النمط',
    file: GUARD,
    expect: ['O6-9'],
    edits: [
      [
        "if (typeof personPattern !== 'string' || !personPattern.startsWith('^person:')) {",
        'if (false) {',
      ],
    ],
  },
];

function copyTree() {
  const dir = registerTmpRoot(fs.mkdtempSync(path.join(os.tmpdir(), 'xuux-o6-mutants-')));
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
    fs.cpSync(path.join(ROOT, rel), path.join(dir, rel), { recursive: true });
  }
  fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(dir, 'node_modules'), 'dir');
  return dir;
}

/** @param {string} dir @param {string[]} ids */
function runTarget(dir, ids) {
  const pattern = ids.map((id) => `^${id}[ :]`).join('|');
  const r = spawnSync(
    process.execPath,
    ['--test', '--test-reporter=tap', `--test-name-pattern=${pattern}`, TARGET],
    {
      cwd: ROOT,
      encoding: 'utf8',
      env: {
        ...process.env,
        NODE_TEST_CONTEXT: undefined,
        O6_TREE: dir,
      },
    },
  );
  return { status: r.status, out: `${r.stdout}\n${r.stderr}` };
}

test('O6-MM0: النسخةُ غيرُ المطفَّرةِ تنجح', () => {
  const dir = copyTree();
  const r = runTarget(dir, ['O6-1', 'O6-2', 'O6-3', 'O6-7', 'O6-8', 'O6-9', 'O6-10']);
  assert.equal(r.status, 0, r.out.slice(-2000));
  assert.match(r.out, /# pass 7/u);
});

for (const mutant of MUTANTS) {
  test(`O6-MM: ${mutant.name} ⇒ يرسبُ اختبارُ O6 المسمّى`, () => {
    const dir = copyTree();
    const file = path.join(dir, mutant.file);
    let text = fs.readFileSync(file, 'utf8');
    for (const [from, to] of mutant.edits) {
      assert.ok(text.includes(from), `الطفرةُ لا تجدُ موضعَها: ${from}`);
      text = text.replace(from, to);
    }
    fs.writeFileSync(file, text, 'utf8');
    for (const id of mutant.expect) {
      const r = runTarget(dir, [id]);
      assert.notEqual(r.status, 0, `${id} نجحَ على الطفرة:\n${r.out.slice(-1500)}`);
      assert.match(r.out, new RegExp(`not ok \\d+ - ${id}[ :]`, 'u'));
    }
  });
}

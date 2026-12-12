/**
 * `WL-694` (‏`DRILL-O3`) — قياسُ اختباراتِ O3 بالطفرات: كلُّ طفرةٍ تنزعُ شطراً من الإصلاحِ في نسخةٍ مؤقّتةٍ من
 * `scripts/` و`src/` و`config/`، ثمّ تُشغَّلُ `incident-drill-internal-verdict.test.mjs` على المنفِّذِ المطفَّرِ (‏`O3_DRILL_SCRIPT`)
 * بأسماءِ اختباراتِها، **ويجبُ أن يرسبَ كلٌّ منها**. والضابطُ: النسخةُ غيرُ المطفَّرةِ تنجح. ولا تُمَسُّ ملفّاتُ المستودع.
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
const TARGET = path.join(
  ROOT,
  'tests',
  'incident-response',
  'incident-drill-internal-verdict.test.mjs',
);
const SCRIPT = path.join('scripts', 'incident-drill.mjs');

/**
 * @typedef {{ name: string, expect: string[], edits: Array<[string, string]> }} Mutant
 * @type {Mutant[]}
 */
const MUTANTS = [
  {
    name: 'الخطأُ غيرُ المتوقَّعِ برمزِ CONFIG_INVALID (‏الشكلُ قبلَ الإصلاح)',
    expect: ['O3-1', 'O3-2'],
    edits: [[': INCIDENT_DRILL_ERRORS.INTERNAL;', ': INCIDENT_DRILL_ERRORS.CONFIG_INVALID;']],
  },
  {
    name: 'الحكمُ في القيدِ precondition-missing دائماً',
    expect: ['O3-1', 'O3-2'],
    edits: [
      [
        'const verdict = expected ? VERDICT_PRECONDITION_MISSING : VERDICT_FAILED;',
        'const verdict = VERDICT_PRECONDITION_MISSING;',
      ],
    ],
  },
  {
    name: 'مسارُ الدفترِ حرفيٌّ ولو حُمِّلَ العقد',
    expect: ['O3-2'],
    edits: [['loaded.contract?.ledger.path ?? FALLBACK_LEDGER', 'FALLBACK_LEDGER']],
  },
  {
    name: 'العقدُ المحمَّلُ لا يُسجَّلُ لمعالجِ الرفض',
    expect: ['O3-2'],
    edits: [['  loaded.contract = contract;\n', '']],
  },
  {
    name: 'رمزُ الخروجِ 79 لكلِّ رفض',
    expect: ['O3-3', 'O3-5'],
    edits: [
      [
        'const exitCode = expected ? PRECONDITION_EXIT : INTERNAL_EXIT;',
        'const exitCode = INTERNAL_EXIT;',
      ],
    ],
  },
];

function copyTree() {
  const dir = registerTmpRoot(fs.mkdtempSync(path.join(os.tmpdir(), 'xuux-o3-mutants-')));
  for (const rel of ['src', 'scripts', 'config']) {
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
        O3_DRILL_SCRIPT: path.join(dir, SCRIPT),
      },
    },
  );
  return { status: r.status, out: `${r.stdout}\n${r.stderr}` };
}

test('O3-MM0: المنفِّذُ غيرُ المطفَّرِ في النسخةِ ينجح', () => {
  const dir = copyTree();
  const r = runTarget(dir, ['O3-1', 'O3-2', 'O3-3', 'O3-5']);
  assert.equal(r.status, 0, r.out.slice(-2000));
  assert.match(r.out, /# pass 4/u);
});

for (const mutant of MUTANTS) {
  test(`O3-MM: ${mutant.name} ⇒ يرسبُ اختبارُ O3 المسمّى`, () => {
    const dir = copyTree();
    const file = path.join(dir, SCRIPT);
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

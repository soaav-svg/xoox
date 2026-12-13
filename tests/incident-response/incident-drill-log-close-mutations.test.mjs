/**
 * `WL-695` (‏`DRILL-O4`) — قياسُ اختباراتِ O4 بالطفرات: كلُّ طفرةٍ تنزعُ شطراً من الإصلاحِ في نسخةٍ مؤقّتةٍ من
 * `scripts/` و`src/` و`config/`، ثمّ تُشغَّلُ `incident-drill-log-close.test.mjs` على النسخةِ المطفَّرة
 * (‏`O4_SCRIPTS_DIR`) بأسماءِ اختباراتِها، **ويجبُ أن يرسبَ كلٌّ منها**. والضابطُ: النسخةُ غيرُ المطفَّرةِ تنجح.
 * ولا تُمَسُّ ملفّاتُ المستودع.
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
const TARGET = path.join(ROOT, 'tests', 'incident-response', 'incident-drill-log-close.test.mjs');
const SCRIPT = path.join('scripts', 'lib', 'incident-drill-facts.mjs');

// `WL-703`: مواضعُ الطفراتِ تبعت شكلَ الإغلاقِ الجديد (‏إغلاقٌ على طريقِ الرمي في `catch` وعلى طريقِ النجاحِ بعدَه —
// `DRILL-O4/CLOSE-THROW`) بالمعنى نفسِه: الأولى تنزعُ الإغلاقَين، والثانيةُ تُبقي طريقَ النجاحِ وحدَه.
const CATCH_CLOSE = [
  '    try {\n      log.close();\n    } catch (closeError) {\n',
  '    try {\n      // لا إغلاق\n    } catch (closeError) {\n',
];
const SUCCESS_CLOSE = ['  log.close();\n  return result;\n', '  // لا إغلاق\n  return result;\n'];
/**
 * @typedef {{ name: string, expect: string[], edits: Array<[string, string]> }} Mutant
 * @type {Mutant[]}
 */
const MUTANTS = [
  {
    name: 'السجلُّ لا يُغلَق (‏الشكلُ قبلَ الإصلاح)',
    expect: ['O4-1', 'O4-2', 'O4-3', 'O4-4'],
    edits: [
      /** @type {[string, string]} */ (CATCH_CLOSE),
      /** @type {[string, string]} */ (SUCCESS_CLOSE),
    ],
  },
  {
    name: 'الإغلاقُ على طريقِ النجاحِ وحدَه لا على طريقِ الرمي',
    expect: ['O4-4'],
    edits: [/** @type {[string, string]} */ (CATCH_CLOSE)],
  },
];

function copyTree() {
  const dir = registerTmpRoot(fs.mkdtempSync(path.join(os.tmpdir(), 'xuux-o4-mutants-')));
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
        O4_SCRIPTS_DIR: path.join(dir, 'scripts'),
      },
    },
  );
  return { status: r.status, out: `${r.stdout}\n${r.stderr}` };
}

test('O4-MM0: النسخةُ غيرُ المطفَّرةِ تنجح', () => {
  const dir = copyTree();
  const r = runTarget(dir, ['O4-1', 'O4-2', 'O4-3', 'O4-4', 'O4-5']);
  assert.equal(r.status, 0, r.out.slice(-2000));
  assert.match(r.out, /# pass 5/u);
});

for (const mutant of MUTANTS) {
  test(`O4-MM: ${mutant.name} ⇒ يرسبُ اختبارُ O4 المسمّى`, () => {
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

/**
 * `WL-693` (‏`DRILL-O2`) — قياسُ اختبارِ R13 بالطفرات: كلُّ طفرةٍ تنزعُ شطراً من إصلاحِ R13 في نسخةٍ مؤقّتةٍ
 * من الحاجز، ثمّ يُشغَّلُ `guard-incident-response-r13.test.mjs` على النسخةِ بأسماءِ اختباراتِه المسمّاة،
 * **ويجبُ أن يرسبَ كلٌّ منها**. فاختبارٌ ينجحُ على الطفرةِ لا يحمي ممّا تنزعُه. والضابطُ: النسخةُ غيرُ المطفَّرةِ
 * تنجح. ولا تُمَسُّ ملفّاتُ المستودع.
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
const TARGET = path.join('tests', 'tooling', 'guard-incident-response-r13.test.mjs');
const GUARD = path.join('scripts', 'guard-incident-response.mjs');

/**
 * `expect`: معرِّفاتُ اختباراتِ R13 التي **يجبُ** أن ترسبَ على الطفرة.
 * @typedef {{ name: string, expect: string[], edits: Array<[string | RegExp, string]> }} Mutant
 * @type {Mutant[]}
 */
const MUTANTS = [
  {
    name: 'القائمةُ البيضاءُ لا تُقابَل (‏كلُّ استيرادٍ مأذون)',
    expect: ['R13-M1', 'R13-M2', 'R13-M3', 'R13-M5', 'R13-M6', 'R13-M7', 'R13-M14'],
    edits: [['if (!allowed.has(spec)) {', 'if (false) {']],
  },
  {
    name: 'الاستيرادُ الديناميكيُّ في الملفَّين لا يُرفَض',
    expect: ['R13-M4', 'R13-M8'],
    edits: [
      [
        /for \(const call of info\.dynamic\) \{\n\s*found\.push\(\n\s*`R13\/DYNAMIC/u,
        'for (const call of []) {\n found.push(\n `R13/DYNAMIC',
      ],
    ],
  },
  {
    name: 'طرقُ الهروبِ في الملفَّين لا تُرفَض',
    expect: ['R13-M10', 'R13-M11', 'R13-M12', 'R13-M13'],
    edits: [
      ['for (const what of [...info.escapes, ...info.globals]) {', 'for (const what of []) {'],
    ],
  },
  {
    name: 'الإغلاقُ لا يُمشى (‏الملفّانِ وحدَهما)',
    expect: ['R13-M15', 'R13-M16', 'R13-M17'],
    edits: [
      [
        '          queue.push(resolved);\n        }\n      }\n    }\n    for (const call of info.dynamic) {',
        '        }\n      }\n    }\n    for (const call of info.dynamic) {',
      ],
    ],
  },
  {
    // بعدَ F-1 تلتقطُ قائمةُ السماحِ `'http'` أيضاً، فالطفرةُ تنزعُ الطبقتَين معاً (‏وإلا نجت بالأخرى).
    name: 'وحدةُ الشبكةِ في الإغلاقِ بالبادئةِ وحدَها وبلا قائمةِ سماح (‏شكلُ القائمةِ القديمة)',
    expect: ['R13-M17', 'R13-M18'],
    edits: [
      ['/^(?:node:)?(?:https?|http2', '/^(?:node:)(?:https?|http2'],
      ['} else if (!DRILL_CLOSURE_BARE_ALLOW.has(spec)) {', '} else if (false) {'],
    ],
  },
  {
    name: 'F-1: المُعيِّناتُ غيرُ النسبيّةِ في الإغلاقِ بلا قائمةِ سماح (‏شكلُ `9059d3af`)',
    expect: ['R13-M18', 'R13-M19'],
    edits: [['} else if (!DRILL_CLOSURE_BARE_ALLOW.has(spec)) {', '} else if (false) {']],
  },
  {
    name: 'F-2: `process` بلا قائمةِ وصولٍ مباشر',
    expect: ['R13-M26'],
    edits: [["if (name === 'process' && !ts.isImportClause(node.parent)) {", 'if (false) {']],
  },
  {
    name: 'F-2: الأسماءُ الجديدةُ (‏`Reflect`/`constructor`/`binding`…) خارجَ قائمةِ الملفَّين',
    expect: ['R13-M23', 'R13-M25', 'R13-M27'],
    edits: [
      [
        "  'Reflect',\n  'Proxy',\n  'constructor',\n  'binding',\n  '_linkedBinding',\n  'dlopen',\n",
        '',
      ],
    ],
  },
  {
    name: 'F-2: الفهرسةُ بمفتاحٍ محسوبٍ مقبولةٌ في كلِّ موضع',
    expect: ['R13-M24'],
    edits: [['!DRILL_COMPUTED_INDEX_ALLOW.has(node.expression.getText(source))', 'false']],
  },
  {
    name: 'F-2: الفهرسةُ بالاسمِ الحرفيِّ لا تُقابَلُ بالقائمة',
    expect: ['R13-M28'],
    edits: [
      [
        '(DRILL_GLOBAL_IDENTIFIERS.has(node.argumentExpression.text) ||\n        DRILL_ESCAPE_IDENTIFIERS.has(node.argumentExpression.text))',
        'false',
      ],
    ],
  },
  {
    name: 'R13 لا يُنادي الفحصَ الجديدَ (‏الشكلُ قبلَ الإصلاح)',
    expect: [
      'R13-M1',
      'R13-M4',
      'R13-M5',
      'R13-M6',
      'R13-M7',
      'R13-M14',
      'R13-M15',
      'R13-M18',
      'R13-M20',
      'R13-M22',
      'R13-M23',
    ],
    edits: [
      [
        '  for (const violation of drillImportViolations()) violations.push(violation);\n',
        '  drillImportViolations();\n',
      ],
    ],
  },
];

function copyTree() {
  const dir = registerTmpRoot(fs.mkdtempSync(path.join(os.tmpdir(), 'xuux-r13-mutants-')));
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
  fs.mkdirSync(path.join(dir, 'tests', 'tooling'), { recursive: true });
  fs.copyFileSync(path.join(ROOT, TARGET), path.join(dir, TARGET));
  fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(dir, 'node_modules'), 'dir');
  return dir;
}

/** @param {string} dir @param {string[]} ids */
function runTarget(dir, ids) {
  const pattern = ids.map((id) => `^${id}:`).join('|');
  const r = spawnSync(
    process.execPath,
    ['--test', '--test-reporter=tap', `--test-name-pattern=${pattern}`, TARGET],
    { cwd: dir, encoding: 'utf8', env: { ...process.env, NODE_TEST_CONTEXT: undefined } },
  );
  return { status: r.status, out: `${r.stdout}\n${r.stderr}` };
}

test('R13-MM0: الحاجزُ غيرُ المطفَّرِ ينجحُ في النسخة', () => {
  const dir = copyTree();
  const r = runTarget(dir, ['R13-M0', 'R13-M1', 'R13-M15']);
  assert.equal(r.status, 0, r.out.slice(-2000));
});

for (const mutant of MUTANTS) {
  test(`R13-MM: ${mutant.name} ⇒ يرسبُ اختبارُ R13 المسمّى`, () => {
    const dir = copyTree();
    const file = path.join(dir, GUARD);
    let text = fs.readFileSync(file, 'utf8');
    for (const [from, to] of mutant.edits) {
      const after = text.replace(from, to);
      assert.notEqual(after, text, `الطفرةُ لم تنطبق — حدِّثْها ولا تُسقِطْها: ${mutant.name}`);
      text = after;
    }
    fs.writeFileSync(file, text);
    const r = runTarget(dir, mutant.expect);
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

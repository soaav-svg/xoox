/**
 * `EGRESS-R8` — قياسُ الحمايةِ بالطفرات: كلُّ طفرةٍ تُعيدُ ثغرةً بعينِها في نسخةٍ مؤقّتةٍ من الشجرة، ثمّ
 * يُشغَّلُ `egress-r8-sealed-transport.test.mjs` عليها، **ويجبُ أن يرسب**. فاختبارٌ ينجحُ على الطفرةِ لا
 * يحمي ممّا تُعيدُه. والشجرةُ الأصليّةُ يجبُ أن تنجحَ في النسخةِ نفسِها، وإلا كان الرسوبُ من النسخِ لا من
 * الطفرة. ولا تُمَسُّ ملفّاتُ المستودع.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { registerTmpRoot } from '../helpers/tmp-roots.mjs';

const ROOT = process.cwd();
const TARGET = path.join('tests', 'egress', 'egress-r8-sealed-transport.test.mjs');
const GATE = path.join('src', 'egress', 'egress-gate.mjs');
const HTTPS = path.join('src', 'egress', 'https-transport.mjs');

/**
 * `expect`: اختباراتُ الختمِ التي **يجبُ** أن ترسبَ على الطفرة — رسوبُ غيرِها لا يُحتسَب.
 * `edits`: أزواجُ استبدالٍ في الملفّ، كلٌّ منها يجبُ أن ينطبق.
 * @typedef {{ name: string, file: string, expect: string[], edits?: Array<[string | RegExp, string]>, create?: string }} Mutant
 * @type {Mutant[]}
 */
const MUTANTS = [
  {
    name: 'المصنعُ يُرجِعُ الدالّةَ الخامَ (‏الشكلُ قبلَ الإصلاح)',
    file: HTTPS,
    expect: ['R8-1', 'R8-2'],
    edits: [
      // `WL-704`: الوسمُ صارَ `'https'` أو `'https+halt-fence'`، فالنمطُ يُطابقُ النداءَ كلَّه.
      [
        /return sealEgressTransport\([\s\S]*?'https\+halt-fence',\s*\);/u,
        'return httpsEgressTransport;',
      ],
    ],
  },
  {
    name: 'المقبضُ يحملُ دالّتَه',
    file: GATE,
    expect: ['R8-1', 'R8-2'],
    edits: [
      [
        "Object.defineProperty(this, 'label', { value: label, enumerable: true });",
        "Object.defineProperty(this, 'label', { value: label, enumerable: true });\n    Object.defineProperty(this, 'send', { value: impl });",
      ],
    ],
  },
  {
    name: 'الدالّةُ في جدولٍ جانبيٍّ يمرُّ بنموذجٍ عامّ (‏شكلُ `WeakMap` قبلَ M-1)',
    file: GATE,
    expect: ['R8-8'],
    edits: [
      [
        '    this.#impl = impl;\n',
        '    this.#impl = impl;\n    new WeakMap().set(this, { impl, bound: false });\n',
      ],
    ],
  },
  {
    name: 'الختمُ بالشكلِ لا بالعلامةِ الخاصّة',
    file: GATE,
    expect: ['R8-3'],
    edits: [
      [
        "isSealedHandle = (c) => typeof c === 'object' && c !== null && #impl in c;",
        "isSealedHandle = (c) => typeof c === 'object' && c !== null && 'label' in c;",
      ],
    ],
  },
  {
    name: 'البوابةُ تقبلُ ما يُشبِهُ المقبض',
    file: GATE,
    expect: ['R8-3'],
    edits: [
      [
        'const sealed = isSealedHandle(transport);',
        "const sealed = isSealedHandle(transport) || (typeof transport === 'object' && transport !== null && 'label' in transport);",
      ],
    ],
  },
  {
    name: 'لا فحصَ للربطِ المكرَّر',
    file: GATE,
    expect: ['R8-4'],
    edits: [
      ['if (sealed && isBoundHandle(transport)) {', 'if (false) {'],
      ['if (handle.#bound) {', 'if (false) {'],
    ],
  },
  {
    name: 'الربطُ قبلَ اكتمالِ البناء',
    file: GATE,
    expect: ['R8-5'],
    edits: [
      [
        /this\.#transport = sealed\n\s*\? bindHandle\(\/\*\* @type \{object\} \*\/ \(transport\)\)/u,
        'this.#transport = sealed\n      ? earlyImpl',
      ],
      [
        '    // R5-B-05: بلا مُصنِّفٍ يَصيرُ التصنيفُ قولَ المُنادي',
        '    const earlyImpl = sealed ? bindHandle(/** @type {object} */ (transport)) : undefined;\n    // R5-B-05: بلا مُصنِّفٍ يَصيرُ التصنيفُ قولَ المُنادي',
      ],
    ],
  },
  {
    name: 'وحدةٌ في `src/` تستوردُ الناقلَ بهدفٍ مركَّب',
    file: path.join('src', 'egress', 'r8-mutant-leak.mjs'),
    expect: ['R8-7'],
    create: "export const leak = () => import('./https-' + 'transport.mjs');\n",
  },
  {
    name: 'وحدةٌ في `src/` تُعيدُ تصديرَ المصنع',
    file: path.join('src', 'egress', 'r8-mutant-reexport.mjs'),
    expect: ['R8-7'],
    create: "export { createHttpsEgressTransport } from './https-transport.mjs';\n",
  },
  {
    name: 'وحدةٌ في `scripts/` تُنشئُ الناقل',
    file: path.join('scripts', 'r8-mutant-factory.mjs'),
    expect: ['R8-7'],
    create:
      "import * as t from '../src/egress/https-' + 'transport.mjs';\nexport const make = () => t.createHttpsEgressTransport();\n",
  },
];

/** نسخةٌ من الشجرةِ تكفي لتشغيلِ الاختبار: الشفرةُ والإعدادُ والمساندُ، و`node_modules` رابطاً. */
function copyTree() {
  const dir = registerTmpRoot(fs.mkdtempSync(path.join(os.tmpdir(), 'xuux-r8-mutants-')));
  for (const rel of ['src', 'scripts', 'config', path.join('tests', 'helpers'), 'package.json']) {
    fs.cpSync(path.join(ROOT, rel), path.join(dir, rel), { recursive: true });
  }
  fs.mkdirSync(path.join(dir, 'tests', 'egress'), { recursive: true });
  fs.copyFileSync(path.join(ROOT, TARGET), path.join(dir, TARGET));
  fs.cpSync(
    path.join(ROOT, 'tests', 'egress', 'fixtures'),
    path.join(dir, 'tests', 'egress', 'fixtures'),
    {
      recursive: true,
    },
  );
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

test('R8-M0: الشجرةُ غيرُ المطفَّرةِ تنجحُ في النسخة', () => {
  const dir = copyTree();
  const r = runTarget(dir);
  assert.equal(r.status, 0, r.out.slice(-2000));
});

for (const mutant of MUTANTS) {
  test(`R8-M: ${mutant.name} ⇒ يرسبُ اختبارُ الختم`, () => {
    const dir = copyTree();
    const file = path.join(dir, mutant.file);
    if (mutant.create !== undefined) {
      fs.writeFileSync(file, mutant.create);
    } else {
      let text = fs.readFileSync(file, 'utf8');
      for (const [from, to] of mutant.edits ?? []) {
        const after = text.replace(from, to);
        assert.notEqual(after, text, `الطفرةُ لم تنطبق — حدِّثْها ولا تُسقِطْها: ${mutant.name}`);
        text = after;
      }
      fs.writeFileSync(file, text);
    }
    const r = runTarget(dir);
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

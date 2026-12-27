/**
 * `LIVE-89` (‏`WL-707`): طفراتٌ تُعيدُ كلَّ إصلاحٍ إلى ما كانَ عليه فيرسبُ اختبارُه المسمّى في
 * `tests/egress/live89-async-redaction.test.mjs`، وينجحُ غيرُه (‏فالرسوبُ مقصودٌ لا خطأُ تحميل).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { registerTmpRoot } from '../helpers/tmp-roots.mjs';

const ROOT = process.cwd();
const TARGET = path.join('tests', 'egress', 'live89-async-redaction.test.mjs');
const GATE = path.join('src', 'egress', 'egress-gate.mjs');
const HTTPS = path.join('src', 'egress', 'https-transport.mjs');

/** @type {Array<{ name: string, file: string, expect: string[], edits?: Array<[string | RegExp, string]>, create?: string }>} */
const MUTANTS = [
  {
    name: 'نصُّ خطأِ `https` غيرِ المتزامنِ الخامُّ يعودُ إلى رسالةِ الناقل (‏شكلُ ما قبلَ الإصلاح)',
    file: HTTPS,
    expect: ['L89-1', 'L89-2'],
    edits: [
      [
        /`\$\{code\}: فشلَ طلبُ https \([^`]*`/u,
        '`${code}: ${String(/** @type {any} */ (error)?.message ?? error)} [محجوب]`',
      ],
    ],
  },
  {
    name: 'التشخيصُ يحملُ النصَّ الخامَّ في تفصيلِ خطأِ الناقل',
    file: HTTPS,
    expect: ['L89-1'],
    edits: [
      [
        '{ destination: destination.id, errorCode: diagnostic.errorCode },',
        '{ destination: destination.id, errorCode: diagnostic.errorCode, raw: String(/** @type {any} */ (error)?.message) },',
      ],
    ],
  },
  {
    name: 'رمزُ Node يُنسَخُ بلا قائمةٍ مغلقة',
    file: HTTPS,
    expect: ['L89-2'],
    edits: [
      [
        "(${diagnostic.errorCode ?? 'بلا رمز'})",
        "(${String(/** @type {any} */ (error)?.code ?? 'بلا رمز')})",
      ],
    ],
  },
  {
    name: 'المسمّى يُعرَفُ بـ`instanceof` غيرِ المحروس (‏وكيلٌ يرمي فخُّه)',
    file: HTTPS,
    expect: ['L89-3'],
    edits: [['if (EgressError.isNamed(error)) {', 'if (error instanceof EgressError) {']],
  },
  {
    name: 'نصُّ `verify` الخامُّ يعودُ إلى رفضِ `TICKET_INVALID`',
    file: GATE,
    expect: ['L89-5'],
    edits: [
      [
        '`تذكرة القرار غير مقبولة: ${verifyRefusalCode(error)}`',
        '`تذكرة القرار غير مقبولة: ${error instanceof Error ? error.message : String(error)}`',
      ],
    ],
  },
  {
    name: 'رمزُ `verify` يُقبَلُ بلا قائمةٍ مغلقة',
    file: GATE,
    expect: ['L89-5'],
    edits: [
      [
        'const code = closedCode(KNOWN_VERIFY_CODES, KNOWN_VERIFY_CANON, desc.value);',
        "const code = typeof desc.value === 'string' ? desc.value : null;",
      ],
    ],
  },
  {
    name: 'القائمةُ المغلقةُ تنقصُ رمزاً من رموزِ `verify` (‏انجراف)',
    file: GATE,
    expect: ['L89-7'],
    edits: [["  'ROYAL_COMMAND_MISMATCH',\n]);", ']);']],
  },
  {
    name: 'القائمةُ المغلقةُ تُستبدَلُ بنمطِ رمز (‏N-2 من مراجعةِ `#716`)',
    file: GATE,
    expect: ['L89-5'],
    edits: [
      [
        'const code = closedCode(KNOWN_VERIFY_CODES, KNOWN_VERIFY_CANON, desc.value);',
        "const code = typeof desc.value === 'string' && /^[A-Z][A-Z0-9_]*$/u.test(desc.value) ? desc.value : null;",
      ],
    ],
  },
  {
    name: 'رمزُ `verify` يُقرأُ بالمُحصِّلِ لا بالوصفِ الذاتيّ (‏N-3 من مراجعةِ `#716`)',
    file: GATE,
    expect: ['L89-8'],
    edits: [
      [
        "const desc = getOwnPropertyDescriptor(/** @type {object} */ (error), 'message');",
        'const desc = { value: /** @type {any} */ (error).message };',
      ],
    ],
  },
  {
    name: 'التفصيلُ للمُنادي يحملُ التشخيصَ كاملاً (‏N-1 من مراجعةِ `#716`)',
    file: HTTPS,
    expect: ['L89-2'],
    edits: [
      [
        '{ destination: destination.id, errorCode: diagnostic.errorCode },',
        '{ destination: destination.id, ...diagnostic },',
      ],
    ],
  },
];

/** نسخةٌ من الشجرةِ تكفي لتشغيلِ الاختبار: الشفرةُ والإعدادُ والمساندُ، و`node_modules` رابطاً. */
function copyTree() {
  const dir = registerTmpRoot(fs.mkdtempSync(path.join(os.tmpdir(), 'xuux-live89-mutants-')));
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

test('L89-M0: الشجرةُ غيرُ المطفَّرةِ تنجحُ في النسخة', () => {
  const dir = copyTree();
  const r = runTarget(dir);
  assert.equal(r.status, 0, r.out.slice(-2000));
});

for (const mutant of MUTANTS) {
  test(`L89-M: ${mutant.name} ⇒ يرسبُ اختبارُ التنقيح`, () => {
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
    // والرسوبُ مقصودٌ لا عَرَضيّ: اختبارٌ غيرُ متوقَّعٍ ينجحُ على الطفرة، فلا يكونُ سببُ الرسوبِ خطأَ تحميلٍ يُسقِطُ كلَّ شيء.
    const passed = [...r.out.matchAll(/^ok \d+ - (L89-[0-9]+): /gmu)].map((m) => m[1]);
    assert.ok(
      passed.some((id) => !mutant.expect.includes(/** @type {string} */ (id))),
      `الطفرةُ أسقطَت الاختباراتِ كلَّها (‏خطأُ تحميلٍ لا رسوبٌ مقصود): ${mutant.name}\n${r.out.slice(-1500)}`,
    );
    for (const id of mutant.expect) {
      assert.match(
        r.out,
        new RegExp(`^not ok \\d+ - ${id}: `, 'mu'),
        `${id} لم يرسب على: ${mutant.name}`,
      );
    }
  });
}

/**
 * `LIVE-84` (‏`WL-699`) — قياسُ التنقيحِ بالطفرات: كلُّ طفرةٍ تُعيدُ تسرُّباً بعينِه (‏أو تُسقِطُ سبباً مسمّىً) في
 * نسخةٍ مؤقّتةٍ من الشجرة، ثمّ يُشغَّلُ `live84-sync-throw-redaction.test.mjs` عليها، **ويجبُ أن يرسبَ** اختبارُها
 * المسمّى وينجحَ غيرُه. والشجرةُ غيرُ المطفَّرةِ تنجحُ في النسخةِ نفسِها. ولا تُمَسُّ ملفّاتُ المستودع.
 * (‏النمطُ نفسُه في `egress-r8-mutations.test.mjs`.)
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { registerTmpRoot } from '../helpers/tmp-roots.mjs';

const ROOT = process.cwd();
const TARGET = path.join('tests', 'egress', 'live84-sync-throw-redaction.test.mjs');
const GATE = path.join('src', 'egress', 'egress-gate.mjs');

/**
 * `expect`: اختباراتُ التنقيحِ التي **يجبُ** أن ترسبَ على الطفرة — رسوبُ غيرِها لا يُحتسَب.
 * `edits`: أزواجُ استبدالٍ في الملفّ، كلٌّ منها يجبُ أن ينطبق.
 * @typedef {{ name: string, file: string, expect: string[], edits?: Array<[string | RegExp, string]>, create?: string }} Mutant
 * @type {Mutant[]}
 */
const MUTANTS = [
  {
    name: 'نصُّ الخطأِ الخامُّ يعودُ إلى رسالةِ الرفض (‏التسرُّبُ قبلَ الإصلاح)',
    file: GATE,
    expect: ['L84-1', 'L84-2'],
    edits: [
      [
        /: `فشل النقل إلى \$\{destination\.id\}: خطأُ ناقلٍ غيرُ مسمّى[^`]*`,/u,
        ': `فشل النقل إلى ${destination.id}: ${error instanceof Error ? error.message : String(error)}`,',
      ],
    ],
  },
  {
    name: 'الخطأُ الخامُّ يعودُ سبباً للمُنادي',
    file: GATE,
    expect: ['L84-1', 'L84-2'],
    edits: [['      if (named) refusal.cause = error;', '      refusal.cause = error;']],
  },
  {
    name: 'التشخيصُ يحملُ النصَّ لا بصمتَه',
    file: GATE,
    expect: ['L84-1'],
    edits: [[/messageHmac = createHmac\('sha256', DIAGNOSTIC_KEY\)[^;]*;/u, 'messageHmac = text;']],
  },
  {
    name: 'التشخيصُ يُعادُ إلى المُنادي (‏في الحقائقِ لا في السجلِّ وحدَه)',
    file: GATE,
    expect: ['L84-1'],
    edits: [
      [
        '{ ...facts, attemptId, afterAttempt: true },\n        named ? {} : { diagnostic: transportFailureDiagnostic(error) },',
        '{ ...facts, attemptId, afterAttempt: true, ...(named ? {} : { diagnostic: transportFailureDiagnostic(error) }) },',
      ],
    ],
  },
  {
    name: 'الرمزُ الحرُّ يُنسَخُ بلا قائمةٍ مغلقة',
    file: GATE,
    expect: ['L84-1', 'L84-1ب', 'L84-4ج'],
    edits: [
      [
        "errorCode = closedCode(KNOWN_TRANSPORT_CODES, KNOWN_TRANSPORT_CANON, desc.value) ?? 'OTHER';",
        "errorCode = typeof desc.value === 'string' ? desc.value : 'OTHER';",
      ],
    ],
  },
  {
    name: 'المسمّى يُعرَفُ بالشكلِ (‏`code` نصّيّ) لا بالصنف',
    file: GATE,
    expect: ['L84-1', 'L84-1ب', 'L84-1ج'],
    edits: [
      [
        'const named = safe !== null;',
        "const named = safe !== null || typeof (/** @type {any} */ (error)?.code) === 'string';",
      ],
    ],
  },
  {
    name: 'الأسبابُ المسمّاةُ تُحجَبُ كذلك (‏تنقيحٌ أعمى)',
    file: GATE,
    expect: ['L84-3', 'L84-4د'],
    edits: [['const named = safe !== null;', 'const named = false;']],
  },
  // مراجعةُ `#707` C-1: البوابةُ تقرأُ نصَّ المسمّى بـ`String(error.message)` فيُنادى المُحصِّلُ وينسخُ سرَّه.
  {
    name: 'نصُّ المسمّى يُقرأُ بالمُحصِّل (‏`String(error.message)`) لا بـ`EgressError.namedText`',
    file: GATE,
    expect: ['L84-4هـ'],
    edits: [
      ['const named = safe !== null;', 'const named = EgressError.isNamed(error);'],
      [
        'const namedText = named ? safe.text : null;',
        'const namedText = named ? String(/** @type {any} */ (error).message) : null;',
      ],
    ],
  },
  // مراجعةُ `9d6a9f2a` (‏B-1، R-1، R-2، N-1، N-2): كلُّ إصلاحٍ تُعيدُه طفرةٌ إلى ما كانَ عليه فيرسبُ اختبارُه.
  {
    name: '`instanceof` غيرُ المحروسِ يعودُ (‏وكيلٌ يرمي فخُّه يُسقِطُ الرفض، ونموذجٌ مزوَّرٌ مسمّى)',
    file: GATE,
    expect: ['L84-4أ', 'L84-4د'],
    edits: [
      ['const named = safe !== null;', 'const named = error instanceof EgressError;'],
      [
        'const namedText = named ? safe.text : null;',
        'const namedText = named ? String(/** @type {any} */ (error).message) : null;',
      ],
    ],
  },
  {
    name: 'الصنفُ يُقرأُ من `constructor.name` لا من القائمةِ المغلقة',
    file: GATE,
    expect: ['L84-4ب'],
    edits: [
      [
        "      errorClass = 'Other';",
        "      errorClass = String(/** @type {any} */ (error).constructor?.name ?? 'Other');",
      ],
    ],
  },
  {
    name: 'الرمزُ بنمطٍ مفتوحٍ (‏`ERR_*`) لا بقائمةٍ صريحة',
    file: GATE,
    expect: ['L84-4ج'],
    edits: [
      [
        "errorCode = closedCode(KNOWN_TRANSPORT_CODES, KNOWN_TRANSPORT_CANON, desc.value) ?? 'OTHER';",
        "errorCode = typeof desc.value === 'string' && /^(?:E[A-Z]+|ERR_[A-Z0-9_]{1,60})$/u.test(desc.value) ? desc.value : 'OTHER';",
      ],
    ],
  },
  {
    name: 'البصمةُ `sha256` عاريةٌ لا `HMAC` بمفتاحِ العمليّة',
    file: GATE,
    expect: ['L84-1ب'],
    edits: [
      [
        "import { createHmac, randomBytes, randomUUID } from 'node:crypto';",
        "import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';",
      ],
      ["createHmac('sha256', DIAGNOSTIC_KEY)", "createHash('sha256')"],
    ],
  },
];

/** نسخةٌ من الشجرةِ تكفي لتشغيلِ الاختبار: الشفرةُ والإعدادُ والمساندُ، و`node_modules` رابطاً. */
function copyTree() {
  const dir = registerTmpRoot(fs.mkdtempSync(path.join(os.tmpdir(), 'xuux-live84-mutants-')));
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

test('L84-M0: الشجرةُ غيرُ المطفَّرةِ تنجحُ في النسخة', () => {
  const dir = copyTree();
  const r = runTarget(dir);
  assert.equal(r.status, 0, r.out.slice(-2000));
});

for (const mutant of MUTANTS) {
  test(`L84-M: ${mutant.name} ⇒ يرسبُ اختبارُ التنقيح`, () => {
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
    const passed = [...r.out.matchAll(/^ok \d+ - (L84-[0-9\u0600-\u06FF]+) /gmu)].map((m) => m[1]);
    assert.ok(
      passed.some((id) => !mutant.expect.includes(/** @type {string} */ (id))),
      `الطفرةُ أسقطَت الاختباراتِ كلَّها (‏خطأُ تحميلٍ لا رسوبٌ مقصود): ${mutant.name}\n${r.out.slice(-1500)}`,
    );
    for (const id of mutant.expect) {
      assert.match(
        r.out,
        new RegExp(`^not ok \\d+ - ${id} `, 'mu'),
        `${id} لم يرسب على: ${mutant.name}`,
      );
    }
  });
}

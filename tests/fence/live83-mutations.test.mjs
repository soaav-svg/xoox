/**
 * `LIVE-83` (‏`WL-704`) — قياسُ ضابطِ الإيقافِ بالطفرات: كلُّ طفرةٍ تُعيدُ عيباً بعينِه في نسخةٍ مؤقّتةٍ من الشجرة
 * (‏الإشارةُ خارجَ الظرف، دالّةٌ مكشوفة، إغلاقٌ لا ينتظر، ضابطٌ يُعرَفُ بالشكل…)، ثمّ يُشغَّلُ
 * `live83-halt-fenced-egress.test.mjs` عليها **ويجبُ أن يرسبَ** اختبارُها المسمّى وينجحَ غيرُه. والشجرةُ غيرُ
 * المطفَّرةِ تنجحُ في النسخةِ نفسِها. ولا تُمَسُّ ملفّاتُ المستودع. (‏النمطُ نفسُه في `live84-mutations.test.mjs`.)
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { registerTmpRoot } from '../helpers/tmp-roots.mjs';

const ROOT = process.cwd();
const TARGET = path.join('tests', 'fence', 'live83-halt-fenced-egress.test.mjs');
const FX = path.join('src', 'fence', 'effects.mjs');
const HT = path.join('src', 'egress', 'https-transport.mjs');

/**
 * @typedef {{ name: string, file: string, expect: string[], edits?: Array<[string | RegExp, string]>, create?: string }} Mutant
 * @type {Mutant[]}
 */
const MUTANTS = [
  {
    name: 'حارسٌ يُعيدُ قيمةً يُمرَّرُ بلا فحصٍ — فالنقلُ يقعُ بلا قرارِ إيقاف (‏F-06)',
    file: FX,
    expect: ['L83-13'],
    edits: [['if (verdict !== undefined) {', 'if (false) {']],
  },
  {
    name: 'وعدٌ مرفوضٌ من الحارسِ بلا معالِجِ رفضٍ — فيصيرُ رفضاً غيرَ معالَج (‏F-06)',
    file: FX,
    expect: ['L83-12'],
    edits: [
      ['          reflectApply(promiseThen, verdict, [swallowVerdict, swallowVerdict]);\n', ''],
    ],
  },
  {
    name: 'بديلُ ما قبلَ Node 20.3 لا يُمرِّرُ إجهاضَ المُنادي',
    file: FX,
    expect: ['L83-10'],
    edits: [["  a.addEventListener('abort', onA, { once: true });\n", '']],
  },
  {
    name: 'بديلُ ما قبلَ Node 20.3 يُبقي مستمعَه على إشارةِ المُنادي',
    file: FX,
    expect: ['L83-10'],
    edits: [['        merged.dispose();\n', '']],
  },
  {
    name: 'وحدةُ الضابطِ تستوردُ وحدةَ شبكة',
    file: FX,
    expect: ['L83-11'],
    edits: [
      [
        "import { join } from 'node:path';\n",
        "import { join } from 'node:path';\nimport { request as _unusedRequest } from 'node:https';\n",
      ],
    ],
  },
  {
    name: 'وحدةٌ أخرى في `src/` تستوردُ `runHaltFenced`',
    file: path.join('src', 'egress', 'rogue-fenced.mjs'),
    expect: ['L83-11'],
    create:
      "import { runHaltFenced } from '../fence/effects.mjs';\nexport const rogue = runHaltFenced;\n",
  },
  {
    name: 'الإغلاقُ المكرَّرُ يعدُّ المُجهَضَ مرّةً أخرى (‏N-1)',
    file: FX,
    expect: ['L83-8'],
    edits: [['      if (controller.signal.aborted) continue;\n', '']],
  },
  {
    name: 'الجاري يُسجَّلُ بعدَ بدءِ النقل (‏N-2)',
    file: FX,
    expect: ['L83-9'],
    edits: [
      [
        '      fence.#inflight.set(controller, run);\n      start();',
        '      start();\n      await Promise.resolve();\n      await Promise.resolve();\n      fence.#inflight.set(controller, run);',
      ],
    ],
  },
  {
    name: 'الإشارةُ تعودُ إلى `record.signal` (‏العيبُ (١) قبلَ الإصلاح)',
    file: FX,
    expect: ['L83-1', 'L83-4', 'L83-7'],
    edits: [
      [
        'impl({ ...record, envelope: Object.freeze({ ...envelope, signal }) })',
        'impl({ ...record, signal })',
      ],
    ],
  },
  {
    name: 'إشارةُ المُنادي تُسقَطُ عندَ الدمج',
    file: FX,
    expect: ['L83-4'],
    edits: [['callerSignal instanceof globalThis.AbortSignal\n', 'false\n']],
  },
  {
    name: 'الإغلاقُ لا يُجهِضُ الجاري',
    file: FX,
    expect: ['L83-1'],
    edits: [
      [
        "      controller.abort(new EffectsError(EFFECTS_ERRORS.EGRESS_CLOSED, 'أُجهِضَ بالإيقاف'));\n",
        '',
      ],
    ],
  },
  {
    name: 'الإغلاقُ يُعلِنُ الدليلَ قبلَ استقرارِ الجاري',
    file: FX,
    // ‏`https` المُجهَضُ يستقرُّ في دورةٍ واحدة، فـ`L83-1` لا يكشفُها؛ ناقلٌ يستقرُّ بعدَ مهلةٍ (‏`L83-5`) يكشفُها.
    expect: ['L83-5'],
    edits: [['    await Promise.race([', '    void Promise.race([']],
  },
  {
    name: 'اكتمالٌ بعدَ الإجهاضِ يُعادُ نجاحاً',
    file: FX,
    expect: ['L83-5'],
    edits: [
      [
        '        const result = await run;\n        if (controller.signal.aborted) {',
        '        const result = await run;\n        if (false) {',
      ],
    ],
  },
  {
    name: 'المغلقُ لا يرفضُ الجديد',
    file: FX,
    expect: ['L83-2', 'L83-7'],
    edits: [['      if (!fence.#open) {', '      if (false) {']],
  },
  {
    name: 'الحارسُ لا يُقرأُ قبلَ النقل',
    file: FX,
    expect: ['L83-2'],
    edits: [['        verdict = /** @type {unknown} */ (fence.#guard.assertOperational());\n', '']],
  },
  {
    name: 'الناقلُ الداخليُّ يعودُ حقلاً عامّاً (‏العيبُ (٣) قبلَ الإصلاح)',
    file: FX,
    expect: ['L83-3'],
    edits: [
      ['    if (arguments.length > 1) {', '    if (false) {'],
      [
        '    this.#guard = haltGuard;\n',
        '    this.#guard = haltGuard;\n    this.inner = arguments[1];\n',
      ],
    ],
  },
  {
    name: 'الضابطُ يُعرَفُ بالشكلِ لا بالحقلِ الخاصّ',
    file: FX,
    expect: ['L83-6'],
    edits: [
      [
        "isFence = (c) => typeof c === 'object' && c !== null && #guard in c;",
        "isFence = (c) => typeof c === 'object' && c !== null && typeof (/** @type {any} */ (c).stats) === 'function';",
      ],
    ],
  },
  {
    name: 'الخطوة 11 لا تنتظرُ الإغلاق',
    file: FX,
    expect: ['L83-7'],
    edits: [
      [
        'const egress = await Promise.all((parts.egress ?? []).map((gate) => gate.close()));',
        'const egress = (parts.egress ?? []).map((gate) => gate.close());',
      ],
    ],
  },
  {
    name: 'ناقلُ `https` يتجاهلُ الضابط (‏العيبُ (٢): لا يُلَفُّ المختوم)',
    file: HT,
    expect: ['L83-1', 'L83-2', 'L83-7'],
    edits: [
      [
        '    fence === undefined\n      ? httpsEgressTransport',
        '    true\n      ? httpsEgressTransport',
      ],
    ],
  },
  {
    name: 'ناقلُ `https` يقبلُ ضابطاً مزيَّفاً',
    file: HT,
    expect: ['L83-6'],
    edits: [['  if (fence !== undefined && !isHaltFencedTransport(fence)) {', '  if (false) {']],
  },
];

/** نسخةٌ من الشجرةِ تكفي لتشغيلِ الاختبار: الشفرةُ والإعدادُ والمساندُ، و`node_modules` رابطاً. */
function copyTree() {
  const dir = registerTmpRoot(fs.mkdtempSync(path.join(os.tmpdir(), 'xuux-live83-mutants-')));
  for (const rel of ['src', 'scripts', 'config', path.join('tests', 'helpers'), 'package.json']) {
    fs.cpSync(path.join(ROOT, rel), path.join(dir, rel), { recursive: true });
  }
  fs.mkdirSync(path.join(dir, 'tests', 'fence'), { recursive: true });
  fs.copyFileSync(path.join(ROOT, TARGET), path.join(dir, TARGET));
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

test('L83-M0: الشجرةُ غيرُ المطفَّرةِ تنجحُ في النسخة', () => {
  const dir = copyTree();
  const r = runTarget(dir);
  assert.equal(r.status, 0, r.out.slice(-2000));
});

for (const mutant of MUTANTS) {
  test(`L83-M: ${mutant.name} ⇒ يرسبُ اختبارُ التنقيح`, () => {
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
    const passed = [...r.out.matchAll(/^ok \d+ - (L83-[0-9]+):/gmu)].map((m) => m[1]);
    assert.ok(
      passed.some((id) => !mutant.expect.includes(/** @type {string} */ (id))),
      `الطفرةُ أسقطَت الاختباراتِ كلَّها (‏خطأُ تحميلٍ لا رسوبٌ مقصود): ${mutant.name}\n${r.out.slice(-1500)}`,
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

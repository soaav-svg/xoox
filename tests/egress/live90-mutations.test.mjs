/**
 * `LIVE-90` (‏`WL-699`) — قياسُ التنقيحِ عندَ الحدودِ المتّجهةِ إلى الخارجِ بالطفرات: كلُّ طفرةٍ تُعيدُ تسرُّباً بعينِه (‏أو
 * تُعمي التنقيحَ) في نسخةٍ مؤقّتةٍ من الشجرة، ثمّ يُشغَّلُ `live90-outward-boundaries.test.mjs` عليها، **ويجبُ أن يرسبَ**
 * اختبارُها المسمّى وينجحَ غيرُه. والشجرةُ غيرُ المطفَّرةِ تنجحُ في النسخةِ نفسِها. (‏النمطُ نفسُه في `live84-mutations`.)
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { registerTmpRoot } from '../helpers/tmp-roots.mjs';

const ROOT = process.cwd();
const TARGET = path.join('tests', 'egress', 'live90-outward-boundaries.test.mjs');
const GATE = path.join('src', 'egress', 'egress-gate.mjs');
const TELEGRAM = path.join('src', 'notifications', 'channels', 'telegram-bot.mjs');
const EMAIL = path.join('src', 'notifications', 'channels', 'email.mjs');
const ADAPTER = path.join('src', 'inference', 'adapters', 'https.mjs');
const INFER = path.join('src', 'inference', 'inference-gate.mjs');
const CONTRACT = path.join('src', 'inference', 'adapters', 'contract.mjs');
const DISPATCHER = path.join('src', 'notifications', 'dispatcher.mjs');

/**
 * @typedef {{ name: string, file: string, expect: string[], edits: Array<[string | RegExp, string]> }} Mutant
 * @type {Mutant[]}
 */
const MUTANTS = [
  {
    name: 'المُرسِلُ ينسخُ نصَّ رميِ القناةِ الخامَّ (‏العيبُ قبلَ الإصلاح، `LIVE-90` ③)',
    file: DISPATCHER,
    expect: ['V90-7'],
    edits: [
      [
        'failureReason: channelThrowReason(error),',
        "failureReason: error instanceof Error ? error.message : 'خطأٌ غيرُ معروف',",
      ],
    ],
  },
  {
    name: 'المُرسِلُ يحجبُ المسمّى كذلك (‏تنقيحٌ أعمى)',
    file: DISPATCHER,
    expect: ['V90-8'],
    edits: [
      [
        '  const named = EgressError.namedText(error);\n  if (named === null)',
        '  const named = null;\n  if (named === null)',
      ],
    ],
  },
  {
    name: 'Telegram ينسخُ نصَّ الخطأِ الخامَّ (‏العيبُ قبلَ الإصلاح)',
    file: TELEGRAM,
    expect: ['V90-1'],
    edits: [
      [
        'failureReason: telegramFailureReason(error),',
        'failureReason: `EGRESS_REFUSED: ${error instanceof Error ? error.message : String(error)}`,',
      ],
    ],
  },
  {
    name: 'البريدُ ينسخُ نصَّ الخطأِ الخامَّ (‏العيبُ قبلَ الإصلاح)',
    file: EMAIL,
    expect: ['V90-2'],
    edits: [
      [
        "${named?.text ?? 'خطأٌ غيرُ مسمّى (‏نصُّه محجوبٌ، LIVE-90)'}",
        '${error instanceof Error ? error.message : String(error)}',
      ],
    ],
  },
  {
    name: 'المُوائمُ ينسخُ نصَّ الرميِ الخامِّ محجوباً منه المفتاحُ وحدَه (‏العيبُ قبلَ الإصلاح)',
    file: ADAPTER,
    expect: ['V90-5'],
    edits: [
      [
        "'نداءُ المزوّدِ فشلَ في النقلِ: خطأٌ غيرُ مسمّى من بوابةِ الخروج (‏نصُّه محجوبٌ، LIVE-90)',",
        '`نداءُ المزوّدِ فشلَ في النقلِ: ${redact(String(/** @type {any} */ (error)?.message ?? error), call.secret)}`,',
      ],
    ],
  },
  {
    name: 'namedText يقرأُ الخاصّيّةَ قراءةً (‏ينادي getter) لا وصفَها',
    file: GATE,
    expect: ['V90-4'],
    edits: [
      [
        "const d = Reflect.getOwnPropertyDescriptor(/** @type {object} */ (candidate), key);\n        return d !== undefined && 'value' in d && typeof d.value === 'string' ? d.value : null;",
        "const v = /** @type {any} */ (candidate)[key];\n        return typeof v === 'string' ? v : null;",
      ],
    ],
  },
  {
    name: 'المسمّى بـinstanceof لا بالعلامة',
    file: GATE,
    expect: ['V90-1', 'V90-2', 'V90-4'],
    edits: [
      [
        '    if (!EgressError.isNamed(candidate)) return null;',
        '    if (!(candidate instanceof EgressError)) return null;',
      ],
    ],
  },
  {
    name: 'التنقيحُ الأعمى يحجبُ المسمّى كذلك',
    file: GATE,
    expect: ['V90-3', 'V90-6'],
    edits: [['    if (!EgressError.isNamed(candidate)) return null;', '    return null;']],
  },
  {
    name: 'بوابةُ الاستدلالِ تنسخُ نصَّ الخطأِ الداخليِّ الخامَّ (‏العيبُ قبلَ `WL-723`)',
    file: INFER,
    expect: ['V90-9'],
    edits: [
      [
        '  const named = EgressError.namedText(error) ?? InferenceAdapterError.namedText(error);\n  return named === null',
        '  const named = EgressError.namedText(error) ?? InferenceAdapterError.namedText(error);\n  if (named === null) return String(/** @type {any} */ (error)?.message ?? error);\n  return named === null',
      ],
    ],
  },
  {
    name: 'بوابةُ الاستدلالِ تنسخُ نصَّ رفضِ `verify` الحرَّ',
    file: INFER,
    expect: ['V90-9'],
    edits: [
      ['${verifyRefusalCode(error)}', '${String(/** @type {any} */ (error)?.message ?? error)}'],
    ],
  },
  {
    name: 'بوابةُ الاستدلالِ تحجبُ المسمّى كذلك (‏تنقيحٌ أعمى)',
    file: INFER,
    expect: ['V90-10'],
    edits: [
      [
        '  const named = EgressError.namedText(error) ?? InferenceAdapterError.namedText(error);',
        '  const named = null;',
      ],
    ],
  },
  {
    name: 'مُوائمٌ مسمّى بـinstanceof لا بالعلامة',
    file: CONTRACT,
    expect: ['V90-10'],
    edits: [
      [
        '      if (!InferenceAdapterError.isNamed(candidate)) return null;',
        '      if (!(candidate instanceof InferenceAdapterError)) return null;',
      ],
    ],
  },
];

/** نسخةٌ من الشجرةِ تكفي لتشغيلِ الاختبار: الشفرةُ والإعدادُ والمساندُ، و`node_modules` رابطاً. */
function copyTree() {
  const dir = registerTmpRoot(fs.mkdtempSync(path.join(os.tmpdir(), 'xuux-live90-mutants-')));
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

test('V90-M0: الشجرةُ غيرُ المطفَّرةِ تنجحُ في النسخة', () => {
  const dir = copyTree();
  const r = runTarget(dir);
  assert.equal(r.status, 0, r.out.slice(-2000));
});

for (const mutant of MUTANTS) {
  test(`V90-M: ${mutant.name} ⇒ يرسبُ اختبارُ التنقيح`, () => {
    const dir = copyTree();
    const file = path.join(dir, mutant.file);
    let text = fs.readFileSync(file, 'utf8');
    for (const [from, to] of mutant.edits) {
      const after = text.replace(from, to);
      assert.notEqual(after, text, `الطفرةُ لم تنطبق — حدِّثْها ولا تُسقِطْها: ${mutant.name}`);
      text = after;
    }
    fs.writeFileSync(file, text);
    const r = runTarget(dir);
    assert.notEqual(
      r.status,
      0,
      `نجحَ الاختبارُ على الطفرة: ${mutant.name}\n${r.out.slice(-1500)}`,
    );
    // والرسوبُ مقصودٌ لا عَرَضيّ: اختبارٌ غيرُ متوقَّعٍ ينجحُ على الطفرة، فلا يكونُ سببُ الرسوبِ خطأَ تحميلٍ يُسقِطُ كلَّ شيء.
    const passed = [...r.out.matchAll(/^ok \d+ - (V90-[0-9]+): /gmu)].map((m) => m[1]);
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

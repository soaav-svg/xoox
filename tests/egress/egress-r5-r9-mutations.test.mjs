/**
 * `EGRESS-R5`/`EGRESS-R9` (‏`WL-700`) — قياسُ قياسِ الإغلاقِ بالطفرات: كلُّ طفرةٍ في `src/egress/egress-gate.mjs`
 * تُعيدُ في نسخةٍ مؤقّتةٍ من الشجرةِ ثغرةً بعينِها (‏حذفُ قيدِ المحاولة، أو نقلُه بعدَ النقل، أو تركُ انتظارِه، …)،
 * ثمّ يُشغَّلُ `egress-r5-r9-closure.test.mjs` عليها **ويجبُ أن يرسبَ الاختبارُ المسمّى**. والشجرةُ غيرُ المطفَّرةِ
 * تنجحُ في النسخةِ نفسِها، وإلّا كانَ الرسوبُ من النسخِ لا من الطفرة. ولا تُمَسُّ ملفّاتُ المستودع.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { registerTmpRoot } from '../helpers/tmp-roots.mjs';

const ROOT = process.cwd();
const TARGET = path.join('tests', 'egress', 'egress-r5-r9-closure.test.mjs');
const GATE = path.join('src', 'egress', 'egress-gate.mjs');

const ATTEMPT_CALL =
  /await this\.#attemptLog\.append\('egress\.attempted', actorId, \{([\s\S]*?)\n {6}\}\);/u;
const SENT_ALL = ['R5R9-1', 'R5R9-2 P7', 'R5R9-2 P15', 'R5R9-2 P17'];

/**
 * @typedef {{ name: string, expect: string[], edits: Array<[string | RegExp, string]> }} Mutant
 * @type {Mutant[]}
 */
const MUTANTS = [
  {
    name: 'قيدُ المحاولةِ محذوف (‏الشكلُ قبلَ `WL-691`)',
    expect: SENT_ALL,
    edits: [[ATTEMPT_CALL, 'void 0;']],
  },
  {
    name: 'قيدُ المحاولةِ بعدَ النقلِ لا قبلَه',
    expect: SENT_ALL,
    edits: [
      [
        ATTEMPT_CALL,
        // ‏`WL-730`: القيدُ داخلَ حراسةِ `try`، فالدالّةُ المؤجَّلةُ `var` (‏نطاقُ الدالّة) لتبلغَها الخاتمتان.
        "var lateAttempt = () => this.#attemptLog.append('egress.attempted', actorId, {$1\n      });",
      ],
      [
        // `WL-699` (‏`#707`): الرفضُ يسبقُه حسابُ النصِّ المسمّى، فالمرساةُ سطرُه الأخيرُ قبلَ `#refuse`.
        '      const namedText = named ? safe.text : null;\n      const refusal = await this.#refuse(',
        '      const namedText = named ? safe.text : null;\n      await lateAttempt();\n      const refusal = await this.#refuse(',
      ],
      [
        // مراجعةُ `#2` الخامسة: قيدُ الخاتمةِ يُنتظَرُ الآن، فالمرساةُ سطرُه المنتظَر.
        "      await this.#log.append('egress.sent', actorId, {",
        "      await lateAttempt();\n      await this.#log.append('egress.sent', actorId, {",
      ],
    ],
  },
  {
    name: 'قيدُ المحاولةِ لا يُنتظَر (‏M1 من مراجعةِ `WL-691`)',
    expect: SENT_ALL,
    edits: [
      [
        "await this.#attemptLog.append('egress.attempted'",
        "void this.#attemptLog.append('egress.attempted'",
      ],
    ],
  },
  {
    name: 'قيدُ المحاولةِ عبرَ `append` المؤجَّلِ لا `appendSealed` المنتظَر (‏B1)',
    expect: SENT_ALL,
    edits: [["typeof appendSealed === 'function'\n        ? {", 'false\n        ? {']],
  },
  {
    name: 'فشلُ ختمِ قيدِ المحاولةِ يُبتلَعُ ويمضي النقل',
    expect: ['R5R9-5'],
    edits: [
      [
        ATTEMPT_CALL,
        "await Promise.resolve()\n        .then(() => this.#attemptLog.append('egress.attempted', actorId, {$1\n        }))\n        .catch(() => undefined);",
      ],
    ],
  },
  {
    name: 'خاتمةُ فشلِ النقلِ بلا `afterAttempt` (‏تُقرأُ «لم يخرج» — عيبُ R5)',
    expect: ['R5R9-2 P7', 'R5R9-2 P15', 'R5R9-2 P17'],
    edits: [['{ ...facts, attemptId, afterAttempt: true },', '{ ...facts, attemptId },']],
  },
  {
    name: 'خاتمةُ النجاحِ بمعرِّفٍ غيرِ معرِّفِ المحاولة',
    expect: ['R5R9-1'],
    edits: [
      [
        "this.#log.append('egress.sent', actorId, {\n        attemptId,",
        "this.#log.append('egress.sent', actorId, {\n        attemptId: randomUUID(),",
      ],
    ],
  },
  {
    name: '`egress.sent` يُقيَّدُ قبلَ النقل (‏ادّعاءُ خروجٍ قبلَ وقوعِه)',
    expect: ['R5R9-1'],
    edits: [
      [
        '    let result;\n    try {\n      result = await this.#transport({',
        "    await this.#attemptLog.append('egress.sent', actorId, { attemptId, destination: destination.id, uri: destination.uri, purpose: destination.purpose, bytes, classification, policyId: decision.policyId, attemptsInWindow: attempts });\n    let result;\n    try {\n      result = await this.#transport({",
      ],
    ],
  },
  {
    // ‏N-4 (‏مراجعةُ `WL-700`): طفرةٌ مخصّصةٌ لـP16 — السجلُّ المتزامنُ بلا `appendSealed` لا يُقيَّدُ له شيءٌ قبلَ النقل.
    name: 'السجلُّ المتزامنُ (‏بلا `appendSealed`) لا يُكتَبُ فيه قيدُ المحاولة (‏P16)',
    expect: ['R5R9-6'],
    edits: [['          }\n        : log;', '          }\n        : { append: () => undefined };']],
  },
  {
    // ‏N-4: والحدُّ المعلَنُ لـP16 — خطأُ السجلِّ عندَ الخاتمةِ يبلغُ المُنادي ولا يُبتلَعُ فيُعلَنَ نجاحٌ بلا خاتمة.
    name: 'خطأُ السجلِّ عندَ `egress.sent` يُبتلَعُ فيُعلَنُ نجاحٌ بلا خاتمة (‏P16)',
    expect: ['R5R9-6'],
    // ‏`WL-730`: الخاتمةُ محروسةٌ فالابتلاعُ يُعادُ بقلبِ علامتِها — فشلُ القيدِ يُحسَبُ نجاحاً فلا يُرفَعُ خطأ.
    edits: [
      [
        '      outcomeLogFailed = true;\n    }\n    if (outcomeLogFailed) {',
        '      outcomeLogFailed = false;\n    }\n    if (outcomeLogFailed) {',
      ],
    ],
  },
];

/** نسخةٌ من الشجرةِ تكفي لتشغيلِ الاختبار: الشفرةُ (‏بمبنيِّها) والإعدادُ والمساندُ، و`node_modules` رابطاً. */
function copyTree() {
  const dir = registerTmpRoot(fs.mkdtempSync(path.join(os.tmpdir(), 'xuux-r5r9-mutants-')));
  for (const rel of ['src', 'config', path.join('tests', 'helpers'), 'package.json']) {
    fs.cpSync(path.join(ROOT, rel), path.join(dir, rel), { recursive: true });
  }
  fs.mkdirSync(path.join(dir, 'tests', 'egress'), { recursive: true });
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

/** @param {string} s */
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');

test('R5R9-M0: الشجرةُ غيرُ المطفَّرةِ تنجحُ في النسخة', () => {
  const r = runTarget(copyTree());
  assert.equal(r.status, 0, r.out.slice(-2000));
  assert.match(r.out, /^# pass 8$/mu, r.out.slice(-800));
});

for (const mutant of MUTANTS) {
  test(`R5R9-M: ${mutant.name} ⇒ يرسبُ ${mutant.expect.join('، ')}`, () => {
    const dir = copyTree();
    const file = path.join(dir, GATE);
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
    for (const id of mutant.expect) {
      assert.match(
        r.out,
        new RegExp(`^not ok \\d+ - ${escape(id)} `, 'mu'),
        `${id} لم يرسب على: ${mutant.name}\n${r.out.slice(-1500)}`,
      );
    }
  });
}

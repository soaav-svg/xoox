/**
 * ‏`LIVE-81` (‏`WL-701`) — قياسُ قياسِ التركيبِ بالطفرات: كلُّ طفرةٍ في `src/notifications/channels/telegram-bot.mjs`
 * تُعيدُ في نسخةٍ مؤقّتةٍ من الشجرةِ عيباً بعينِه، ثمّ يُشغَّلُ `live81-telegram-composition.test.mjs` عليها
 * **ويجبُ أن يرسبَ الاختبارُ المسمّى**. والشجرةُ غيرُ المطفَّرةِ تنجحُ في النسخةِ نفسِها، وإلّا كانَ الرسوبُ من
 * النسخِ لا من الطفرة. ولا تُمَسُّ ملفّاتُ المستودع (‏سابقةُ `tests/egress/egress-r5-r9-mutations.test.mjs`).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { registerTmpRoot } from '../helpers/tmp-roots.mjs';

const ROOT = process.cwd();
const TARGET = path.join('tests', 'notifications', 'live81-telegram-composition.test.mjs');
const CHANNEL = path.join('src', 'notifications', 'channels', 'telegram-bot.mjs');
// ‏`WL-715` (‏ط-٢): حقائقُ المحاولةِ ووسمُها وقراءةُ الوصفِ الذاتيِّ انتقلت إلى الوحدةِ المشترَكةِ مع البريدِ والاستدلال.
const FACTS = path.join('src', 'egress', 'attempt-facts.mjs');

/**
 * @typedef {{ name: string, expect: string[], file?: string, edits: Array<[string | RegExp, string]> }} Mutant
 * @type {Mutant[]}
 */
const MUTANTS = [
  {
    name: 'ردُّ الناقلِ الحقيقيِّ `{ status, text }` لا يُحلَّل (‏الشكلُ قبلَ `WL-701`)',
    expect: ['TG-1', 'TG-2'],
    edits: [["if ('ok' in result) return /** @type {any} */ (result);", 'return null;']],
  },
  {
    name: 'الحالةُ تُهمَلُ ويُقرأُ الجسمُ وحدَه',
    expect: ['TG-6'],
    edits: [
      ['ok: data.ok === true && reply.status >= 200 && reply.status < 300', 'ok: data.ok === true'],
    ],
  },
  {
    name: 'فشلُ النقلِ بعدَ المحاولةِ يُوسَمُ `EGRESS_REFUSED` (‏الشكلُ قبلَ `WL-701`)',
    expect: ['TG-3'],
    edits: [['if (attempt !== null) {', 'if (false) {']],
  },
  {
    name: '«ربّما وصلت» تسقطُ من سببِ فشلِ النقل',
    expect: ['TG-3'],
    file: FACTS,
    edits: [['(afterAttempt=${String(attempt.afterAttempt)}', '(']],
  },
  {
    name: 'عبارةُ «ربّما وصلت» تسقطُ من الوسمِ المشترَك (‏`WL-715`)',
    expect: ['TG-3'],
    file: FACTS,
    edits: [["${attempt.afterAttempt ? `؛ ${maybeArrived}` : ''}", '']],
  },
  {
    name: 'رمزُ رفضِ البوابةِ يسقطُ من السبب',
    expect: ['TG-4'],
    edits: [
      [
        'return `EGRESS_REFUSED (${listedEgressCode(named.code)}): ${NAMED_TEXT_WITHHELD}`;',
        'return `EGRESS_REFUSED: ${NAMED_TEXT_WITHHELD}`;',
      ],
    ],
  },
  // ‏مراجعةُ `#705` (‏R2/R3/R5 نجت، C-5) و C-4:
  {
    name: 'معرِّفُ المحاولةِ يسقطُ من سببِ فشلِ النقل (‏R2)',
    expect: ['TG-3'],
    file: FACTS,
    edits: [['`, attemptId=${attempt.attemptId}`', "''"]],
  },
  {
    name: 'النجاحُ «ما دونَ 500» لا 2xx (‏R3)',
    expect: ['TG-8'],
    edits: [['reply.status >= 200 && reply.status < 300', 'reply.status < 500']],
  },
  {
    name: 'الجسمُ يُهمَلُ وتُقرأُ الحالةُ وحدَها (‏R5)',
    expect: ['TG-7'],
    edits: [['ok: data.ok === true && reply.status', 'ok: reply.status']],
  },
  {
    name: 'الطلبُ يخرجُ بلا `Content-Type: application/json` (‏C-4)',
    expect: ['TG-1'],
    edits: [["envelope: { headers: { 'content-type': 'application/json' } },", '']],
  },
  {
    name: '`ownValue` يقرأُ `target[key]` لا وصفَ الخاصّيّةِ الذاتيّة (‏ملاحظةُ مراجعةِ `#705`، بـtry/catch)',
    expect: ['TG-10'],
    file: FACTS,
    edits: [
      [
        "const d = Reflect.getOwnPropertyDescriptor(target, key);\n    return d !== undefined && 'value' in d ? d.value : undefined;",
        'return /** @type {any} */ (target)[key];',
      ],
    ],
  },
  {
    name: '`ownValue` يقرأُ `target[key]` بلا try/catch (‏ملاحظةُ مراجعةِ `#705`)',
    expect: ['TG-10'],
    file: FACTS,
    edits: [
      [
        "  try {\n    const d = Reflect.getOwnPropertyDescriptor(target, key);\n    return d !== undefined && 'value' in d ? d.value : undefined;\n  } catch {\n    return undefined;\n  }",
        '  return /** @type {any} */ (target)[key];',
      ],
    ],
  },
];

/** نسخةٌ من الشجرةِ تكفي لتشغيلِ الاختبار: الشفرةُ (‏بمبنيِّها) والإعدادُ والمساندُ، و`node_modules` رابطاً. */
function copyTree() {
  const dir = registerTmpRoot(fs.mkdtempSync(path.join(os.tmpdir(), 'xuux-live81-mutants-')));
  for (const rel of ['src', 'config', path.join('tests', 'helpers'), 'package.json']) {
    fs.cpSync(path.join(ROOT, rel), path.join(dir, rel), { recursive: true });
  }
  fs.mkdirSync(path.join(dir, 'tests', 'notifications'), { recursive: true });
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

test('TG-M0: الشجرةُ غيرُ المطفَّرةِ تنجحُ في النسخة', () => {
  const r = runTarget(copyTree());
  assert.equal(r.status, 0, r.out.slice(-2000));
  // ‏`WL-734`: صارَ عددُ اختباراتِ `live81-telegram-composition.test.mjs` ‏15 بعدَ `TG-9R/M/P/U/E`،
  // فالحارسُ يتحقّقُ من أنّ النسخةَ شغّلت اختباراتٍ ونجحت كلُّها — لا من عددٍ مجمَّدٍ يكسِرُ كلَّ إضافة.
  assert.match(r.out, /^# pass [1-9]\d*$/mu, r.out.slice(-800));
  assert.doesNotMatch(r.out, /^# fail [1-9]/mu, r.out.slice(-800));
  // ‏`TG-5` وحدَه لا تشيرُ إليه طفرة، فحضورُه بالاسمِ يمنعُ أن ينقصَ الأساسُ صامتاً بدلَ أن يحمرّ.
  assert.match(r.out, /^ok \d+ - TG-5\b/mu, r.out.slice(-800));
});

for (const mutant of MUTANTS) {
  test(`TG-M: ${mutant.name} ⇒ يرسبُ ${mutant.expect.join('، ')}`, () => {
    const dir = copyTree();
    const file = path.join(dir, mutant.file ?? CHANNEL);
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
        new RegExp(`^not ok \\d+ - ${escape(id)}[: ]`, 'mu'),
        `${id} لم يرسب على: ${mutant.name}\n${r.out.slice(-1500)}`,
      );
    }
  });
}

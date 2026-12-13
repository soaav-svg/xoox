/**
 * ‏`LIVE-92` (‏`WL-701`) — قياسُ عقدِ «الغيابُ رفضٌ» بالطفرات: كلُّ طفرةٍ في `src/notifications/channels/telegram-bot.mjs`
 * تُعيدُ في نسخةٍ مؤقّتةٍ من الشجرةِ قبولَ معرِّفِ محادثةٍ غائبٍ أو فاسد، ثمّ يُشغَّلُ
 * `live81-owner-inputs-fail-closed.test.mjs` عليها **ويجبُ أن يرسبَ الاختبارُ المسمّى**. والشجرةُ غيرُ المطفَّرةِ
 * تنجحُ في النسخةِ نفسِها. ولا تُمَسُّ ملفّاتُ المستودع (‏سابقةُ `live81-telegram-composition-mutations.test.mjs`).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { registerTmpRoot } from '../helpers/tmp-roots.mjs';

const ROOT = process.cwd();
const TARGET = path.join('tests', 'notifications', 'live81-owner-inputs-fail-closed.test.mjs');
const CHANNEL = path.join('src', 'notifications', 'channels', 'telegram-bot.mjs');

/**
 * @typedef {{ name: string, expect: string[], edits: Array<[string | RegExp, string]> }} Mutant
 * @type {Mutant[]}
 */
const MUTANTS = [
  {
    name: 'فحصُ معرِّفِ المحادثةِ محذوف (‏الشكلُ قبلَ `WL-701`)',
    expect: ['FC-7', 'FC-7b'],
    edits: [
      [
        "if (typeof destination !== 'string' || !TELEGRAM_CHAT_ID_RE.test(destination)) {",
        'if (false) {',
      ],
    ],
  },
  {
    name: 'الفراغُ وحدَه يُرفَض (‏الصيغةُ لا تُفحَص)',
    expect: ['FC-7', 'FC-7b'],
    edits: [['const TELEGRAM_CHAT_ID_RE = /^-?\\d+$/;', 'const TELEGRAM_CHAT_ID_RE = /\\S/;']],
  },
  {
    name: 'الصيغةُ بلا مِرساةٍ (‏`12a` و` 123 ` تمرّ)',
    expect: ['FC-7', 'FC-7b'],
    edits: [['const TELEGRAM_CHAT_ID_RE = /^-?\\d+$/;', 'const TELEGRAM_CHAT_ID_RE = /-?\\d+/;']],
  },
  {
    name: 'الرمزُ يُقرأُ قبلَ فحصِ المعرِّف',
    expect: ['FC-7'],
    edits: [
      [
        '    async send(message, destination) {\n',
        '    async send(message, destination) {\n      deps.getToken();\n',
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

test('FC-M0: الشجرةُ غيرُ المطفَّرةِ تنجحُ في النسخة', () => {
  const r = runTarget(copyTree());
  assert.equal(r.status, 0, r.out.slice(-2000));
  assert.match(r.out, /^# pass 11$/mu, r.out.slice(-800));
});

for (const mutant of MUTANTS) {
  test(`FC-M: ${mutant.name} ⇒ يرسبُ ${mutant.expect.join('، ')}`, () => {
    const dir = copyTree();
    const file = path.join(dir, CHANNEL);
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

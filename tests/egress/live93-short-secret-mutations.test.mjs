/**
 * ‏`#9`: طفراتُ سياسةِ تنقيحِ المكوّناتِ السرّيّةِ القصيرة (`WL-734`، 2026-12-21).
 *
 * الحمايةُ المُثبَتةُ هنا: `MIN_INDEPENDENT_SECRET_PART = 4` وحلقةُ حجبِ المكوّناتِ المستقلة في
 * `redactSecretValues`. الاختبارُ المقصودُ بالرسوبِ `tests/egress/live93-short-secret-redaction.test.mjs`.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = process.cwd();
const TARGET = path.join('tests', 'egress', 'live93-short-secret-redaction.test.mjs');
const HTTPS = path.join('src', 'egress', 'https-transport.mjs');

/** @type {Array<{name: string, file: string, expect: string[], edits: Array<[string | RegExp, string]>}>} */
const MUTANTS = [
  {
    name: 'حدُّ المكوّنِ المستقلِّ يعودُ إلى 12 فيبقى المكوّنُ القصيرُ ظاهراً',
    file: HTTPS,
    expect: ['S-1'],
    edits: [['const MIN_INDEPENDENT_SECRET_PART = 4;', 'const MIN_INDEPENDENT_SECRET_PART = 12;']],
  },
  {
    name: 'حجبُ المكوّنِ المستقلِّ يُزال كلُّه فيظهرُ المكوّنُ القصيرُ وحدَه',
    file: HTTPS,
    expect: ['S-1'],
    edits: [
      [
        /for \(const part of secret\.split\(':'\)\) \{[\s\S]*?\n {2}\}/u,
        'void MIN_INDEPENDENT_SECRET_PART;',
      ],
    ],
  },
];

/** نسخةٌ مصغَّرةٌ تكفي لتشغيلِ الاختبارِ المقصود. */
function copyTree() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xuux-short-mutants-'));
  for (const rel of ['src', 'package.json']) {
    fs.cpSync(path.join(ROOT, rel), path.join(dir, rel), { recursive: true });
  }
  fs.mkdirSync(path.join(dir, path.dirname(TARGET)), { recursive: true });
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

test('S-M0: الشجرةُ غيرُ المطفَّرةِ تنجحُ في النسخة', () => {
  const dir = copyTree();
  const r = runTarget(dir);
  assert.equal(r.status, 0, r.out.slice(-2000));
});

for (const mutant of MUTANTS) {
  test(`S-M: ${mutant.name} ⇒ يرسبُ اختبارُ الضمانِ المسمّى`, () => {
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
    const passed = [...r.out.matchAll(/^ok \d+ - (S-\d+)\b/gmu)].map((m) => m[1]);
    assert.ok(
      passed.some((id) => !mutant.expect.includes(/** @type {string} */ (id))),
      `الطفرةُ أسقطَت الاختباراتِ كلَّها (خطأُ تحميلٍ لا رسوبٌ مقصود): ${mutant.name}\n${r.out.slice(-1500)}`,
    );
    for (const id of mutant.expect) {
      assert.match(
        r.out,
        new RegExp(`^not ok \\d+ - ${id}\\b`, 'mu'),
        `${id} لم يرسب على: ${mutant.name}`,
      );
    }
  });
}

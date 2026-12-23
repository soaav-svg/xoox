// طفراتُ المصنِّفِ داخلَ المستودع — `WL-744` (‏مراجعةُ #16: «الطفرات التسع … يدوية وغير مُدرجة في المستودع»،
// وطفرتانِ ناجيتان: تحويلُ `.mjs`→`.mts` وتجميعُ صنفِ المجال).
//
// **الطريقة:** لكلِّ طفرةٍ نسخةٌ مؤقّتةٌ من الأداةِ واختبارِها ومساعدِ الجذورِ المؤقّتة، تُطبَّقُ فيها الطفرةُ نصّاً
// (‏والطفرةُ التي لا تنطبقُ تُسقِطُ الاختبار: تُحدَّثُ ولا تُحذَف)، ثمّ يُشغَّلُ ملفُّ `CR` عمليّةً ابنة، ويُقاسُ أنّ
// **مجموعةَ الحالاتِ الراسبةِ تحوي المتوقَّعةَ بالضبط**. والنسخةُ السليمةُ (‏`CRM-0`) يجبُ أن تنجحَ كلُّها.
//
// **حدٌّ معلن:** `CR-8` و`CR-11` يقرآنِ الشجرةَ الحقيقيّة، فلا يُشغَّلانِ في النسخةِ المؤقّتة (‏يُستبعَدانِ بنمطِ الاسم،
// فهما «غيرُ مشغَّلَين» هنا لا «ناجحَين»)؛ وتغطيتُهما في ملفِّ `CR` نفسِه على الشجرةِ الحقيقيّة.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { registerTmpRoot } from '../helpers/tmp-roots.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const TOOL = 'scripts/classify-runtime-reach.mjs';
const SPEC = 'tests/tooling/classify-runtime-reach.test.mjs';
const HELPER = 'tests/helpers/tmp-roots.mjs';
// كلُّ حالاتِ CR عدا قارئَي الشجرةِ الحقيقيّة.
const PATTERN = '/^CR-(?:[1-79]|10):/';

/** @type {Array<{ id: string, name: string, expect: string[], from: string, to: string }>} */
const MUTANTS = [
  {
    id: 'CRM-1',
    name: 'تجاهلُ تجريدِ التعليقات',
    expect: ['CR-2', 'CR-6', 'CR-7'],
    from: 'export function stripComments(text) {\n',
    to: 'export function stripComments(text) {\n  return text;\n',
  },
  {
    id: 'CRM-2',
    name: '`import type` بلوغ',
    expect: ['CR-2'],
    from: '(?!type\\s)',
    to: '',
  },
  {
    id: 'CRM-3',
    name: 'لا تحقّقَ من دليلِ الحافّة',
    expect: ['CR-3'],
    from: "if (!fs.readFileSync(abs(from), 'utf8').includes(evidence)) {",
    to: 'if (false) {',
  },
  {
    id: 'CRM-4',
    name: 'نصٌّ بلا صنفٍ يُخمَّنُ مشغِّلاً',
    expect: ['CR-4'],
    from: '    if (cls === null) {\n      errors.push(`نصٌّ بلا صنف: scripts/${name}`);\n      continue;\n    }',
    to: "    if (cls === null) {\n      entries[`scripts/${name}`] = 'operator-tool';\n      continue;\n    }",
  },
  {
    id: 'CRM-5',
    name: 'الأسبقيّةُ مقلوبة (‏المشغِّلُ يعلو الإنتاج)',
    expect: ['CR-1'],
    from: "const PRECEDENCE = [\n  'production-runtime',\n  'operator-tool',",
    to: "const PRECEDENCE = [\n  'operator-tool',\n  'production-runtime',",
  },
  {
    id: 'CRM-6',
    name: 'الحاجزُ وحدَه يُعَدُّ إنتاجاً',
    expect: ['CR-5'],
    from: "if (by.includes('guard')) cls = 'guard-only';",
    to: "if (by.includes('guard')) cls = 'production-runtime';",
  },
  {
    id: 'CRM-7',
    name: 'البرميلُ يُعَدُّ في مقامِ المجال (‏فيصيرُ المجالُ الكاملُ جزئيّاً ومجالُ البراميلِ غيرَ برميل)',
    expect: ['CR-10'],
    from: "    const of = d.total - (d.counts['export-barrel'] ?? 0);",
    to: '    const of = d.total;',
  },
  {
    id: 'CRM-8',
    name: '`import(متغيّر)` لا يُبلَّغ',
    expect: ['CR-6'],
    from: 'unresolvedDynamic.push(relOf(full));',
    to: 'void 0;',
  },
  {
    id: 'CRM-9',
    name: 'صنفٌ لنصٍّ غائبٍ يمرّ',
    expect: ['CR-4'],
    from: 'if (!scriptNames.includes(name)) errors.push',
    to: 'if (false) errors.push',
  },
  {
    id: 'CRM-10',
    name: 'تعطيلُ تحويلِ `.mjs`→`.mts` (‏ناجيةٌ في المراجعة)',
    expect: ['CR-9'],
    from: "  if (target.endsWith('.mjs') && fs.existsSync(mts)) target = mts;\n",
    to: '',
  },
  {
    id: 'CRM-11',
    name: 'صنفُ المجالِ الأدنى بدلَ الأعلى (‏ناجيةٌ في المراجعة)',
    expect: ['CR-10'],
    from: '    const top = DOMAIN_ORDER.find((c) => (d.counts[c] ?? 0) > 0) ?? null;',
    to: '    const top = DOMAIN_ORDER.findLast((c) => (d.counts[c] ?? 0) > 0) ?? null;',
  },
  {
    id: 'CRM-12',
    name: 'التضخّم: وحدةٌ واحدةٌ تجعلُ المجالَ كاملاً (‏السلوكُ قبلَ الإصلاح)',
    expect: ['CR-10'],
    from: '    else if (hit === of) d.class = top;',
    to: '    else if (hit > 0) d.class = top;',
  },
  {
    id: 'CRM-13',
    name: 'مجالٌ بلا بلوغٍ يُعَدُّ برميلاً',
    expect: ['CR-10'],
    from: "    else if (top === null) d.class = 'unmounted';",
    to: "    else if (top === null) d.class = 'export-barrel';",
  },
];

/**
 * @param {((text: string) => string) | null} mutate
 * @returns {{ failed: string[], passed: string[], out: string }}
 */
function runCopy(mutate) {
  const dir = registerTmpRoot(fs.mkdtempSync(path.join(os.tmpdir(), 'classify-reach-mut-')));
  for (const rel of [TOOL, SPEC, HELPER]) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.copyFileSync(path.join(ROOT, rel), path.join(dir, rel));
  }
  fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(dir, 'node_modules'), 'dir');
  if (mutate) {
    const file = path.join(dir, TOOL);
    fs.writeFileSync(file, mutate(fs.readFileSync(file, 'utf8')));
  }
  const r = spawnSync(
    process.execPath,
    ['--test-reporter=tap', `--test-name-pattern=${PATTERN}`, SPEC],
    // ‏`NODE_TEST_CONTEXT` يجعلُ العمليّةَ الابنةَ ترى نفسَها داخلَ مشغِّلٍ فتتخطّى الملفّ — يُزالُ.
    { cwd: dir, encoding: 'utf8', env: { ...process.env, NODE_TEST_CONTEXT: undefined } },
  );
  const out = `${r.stdout}${r.stderr}`;
  /** @param {RegExp} re */
  const ids = (re) => [...out.matchAll(re)].map((m) => m[1] ?? '').sort();
  fs.rmSync(dir, { recursive: true, force: true });
  return {
    failed: ids(/^not ok \d+ - (CR-\d+):/gmu),
    passed: ids(/^ok \d+ - (CR-\d+):(?!.*# SKIP)/gmu),
    out,
  };
}

test('CRM-0: النسخةُ السليمةُ تنجحُ كلُّها — فالرسوبُ في الطفراتِ أثرُ الطفرةِ لا عطبُ النسخ', () => {
  const r = runCopy(null);
  assert.deepEqual(r.failed, [], r.out);
  assert.deepEqual(
    r.passed,
    ['CR-1', 'CR-10', 'CR-2', 'CR-3', 'CR-4', 'CR-5', 'CR-6', 'CR-7', 'CR-9'],
    r.out,
  );
});

for (const m of MUTANTS) {
  test(`${m.id}: ${m.name} ⇒ يرسبُ ${m.expect.join(' و')}`, () => {
    const r = runCopy((text) => {
      assert.ok(text.includes(m.from), `الطفرةُ لم تنطبق — حدِّثْها ولا تُسقِطْها: ${m.id}`);
      return text.replace(m.from, m.to);
    });
    for (const id of m.expect)
      assert.ok(r.failed.includes(id), `${m.id} لم تُقتَلْ بـ${id}:\n${r.out}`);
  });
}

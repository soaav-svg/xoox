// معرِّفاتُ اختباراتِ `LIVE-90` (‏`V90-N`) فريدةٌ في المستودعِ كلِّه (‏`WL-736`).
//
// **لماذا:** مُشغِّلُ الطفراتِ (‏`tests/egress/live90-mutations.test.mjs`) يربطُ كلَّ طفرةٍ
// بمعرِّفِ الاختبارِ الذي يقتلُها (‏`expect: ['V90-N']`) ويُشغِّلُه بنمطِ الاسم. فإن حملَ
// اختباران المعرِّفَ نفسَه صارَ قتلُ الطفرةِ بأيٍّ منهما «قتلاً» لها، وضاعَ الدليلُ على أيِّ
// سلوكٍ تحرسُه. وقد وقعَ هذا فعلاً عندَ دمجِ رأسِ `#1` (‏`e3f3851d`) في `#2`: معرِّفُ
// `V90-25` صارَ لاختبارَين مختلفَين.
//
// النطاقُ مقصود: `V90-N` سلسلةُ معرِّفاتِ اختباراتٍ بالتصميم. أمّا معرِّفاتُ الديونِ
// (‏`LIVE-14:` و`R-1:` …) فتتكرّرُ في أسماءِ الاختباراتِ عن قصدٍ ولا تدخلُ هنا.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const TESTS = join(ROOT, 'tests');
const ID_AT_TITLE = /^[ \t]*(?:test|it)\(\s*(['"`])(V90-\d+[a-z]?):/gm;

/**
 * @param {string} dir
 * @returns {string[]}
 */
function testFiles(dir) {
  /** @type {string[]} */
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...testFiles(p));
    else if (/\.test\.m?js$/.test(entry.name)) out.push(p);
  }
  return out;
}

/**
 * يجمعُ كلَّ معرِّفٍ ومواضعَه.
 * @param {Array<{ file: string, text: string }>} sources
 * @returns {Map<string, string[]>}
 */
export function collectV90Ids(sources) {
  /** @type {Map<string, string[]>} */
  const seen = new Map();
  for (const { file, text } of sources) {
    for (const m of text.matchAll(ID_AT_TITLE)) {
      const line = text.slice(0, m.index).split('\n').length;
      const at = `${file}:${line}`;
      const id = String(m[2]);
      const list = seen.get(id);
      if (list) list.push(at);
      else seen.set(id, [at]);
    }
  }
  return seen;
}

/**
 * @param {Map<string, string[]>} seen
 * @returns {string[]}
 */
function duplicates(seen) {
  return [...seen].filter(([, at]) => at.length > 1).map(([id, at]) => `${id} ← ${at.join(' · ')}`);
}

test('V90-ID-1: لا يحملُ اختباران المعرِّفَ `V90-N` نفسَه في `tests/`', () => {
  const sources = testFiles(TESTS).map((p) => ({
    file: relative(ROOT, p),
    text: readFileSync(p, 'utf8'),
  }));
  const seen = collectV90Ids(sources);
  assert.ok(seen.size > 0, 'ضابط: الماسحُ وجدَ معرِّفاتِ V90 أصلاً');
  assert.deepEqual(duplicates(seen), []);
});

test('V90-ID-2: الماسحُ حسّاسٌ — تكرارٌ مُحقَنٌ يُلتقَط، ومعرِّفُ دَينٍ مكرَّرٌ لا يُعَدّ', () => {
  const seen = collectV90Ids([
    { file: 'a.test.mjs', text: "test('V90-1: أ', () => {});\ntest('V90-2: ب', () => {});\n" },
    {
      file: 'b.test.mjs',
      text: '  test("V90-2: ج", () => {});\ntest(\'LIVE-14: د\', () => {});\n',
    },
    {
      file: 'c.test.mjs',
      text: "test('LIVE-14: هـ', () => {});\n// test('V90-1: تعليقٌ لا اختبار')\n",
    },
  ]);
  assert.deepEqual(duplicates(seen), ['V90-2 ← a.test.mjs:2 · b.test.mjs:1']);
  assert.equal(seen.has('LIVE-14'), false);
});

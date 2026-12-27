/**
 * `DOC-35` (‏`WL-698`) — قياسُ حاجزِ حالةِ الدمجِ بالطفرات: كلُّ طفرةٍ تُعيدُ ثغرةً بعينِها في نسخةٍ مؤقّتةٍ من
 * الشجرة، ثمّ يُشغَّلُ `merge-status.test.mjs` (‏MS-1…MS-4 وMS-6 وMS-7، بلا MS-5 الذي يقرأُ وثائقَ المستودع) عليها، **ويجبُ أن
 * يرسبَ الاختبارُ المسمّى**. والشجرةُ غيرُ المطفَّرةِ تنجحُ في النسخةِ نفسِها، وإلّا كانَ الرسوبُ من النسخِ لا من
 * الطفرة. ولا تُمَسُّ ملفّاتُ المستودع.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { registerTmpRoot } from '../helpers/tmp-roots.mjs';

const ROOT = process.cwd();
const TARGET = path.join('tests', 'tooling', 'merge-status.test.mjs');
const LIB = path.join('scripts', 'lib', 'project-state.mjs');
const GUARD = path.join('scripts', 'guard-project-state.mjs');

/**
 * @typedef {{ name: string, file: string, expect: string[], edits: Array<[string | RegExp, string]> }} Mutant
 * @type {Mutant[]}
 */
const MUTANTS = [
  {
    name: 'الدمجُ المُدّعى يُقبَلُ لأنّ الكوميتَ موجودٌ ولو لم يكن سلفاً',
    file: LIB,
    expect: ['MS-2', 'MS-4'],
    edits: [
      [
        'const subject = input.ancestors.get(sha);',
        'const subject = input.ancestors.get(sha) ?? (input.exists(sha) ? `Merge pull request #${pr} from x/${branch}` : undefined);',
      ],
    ],
  },
  {
    name: 'لا يُطابَقُ عنوانُ كوميتِ الدمجِ بالطلبِ والفرع',
    file: LIB,
    expect: ['MS-2'],
    edits: [['if (!want.test(subject.trim())) {', 'if (false) {']],
  },
  {
    name: 'مُدخلةٌ لا وجودَ لها في السجلِّ تُقبَل',
    file: LIB,
    expect: ['MS-2'],
    edits: [['if (!input.workLogIds.has(wl)) {', 'if (false) {']],
  },
  {
    name: 'الإعلانُ المكرَّرُ يُقبَل',
    file: LIB,
    expect: ['MS-2'],
    edits: [['if (seen.has(`${wl}${ref}`)) {', 'if (false) {']],
  },
  {
    name: 'لا فحصَ لصفوفِ الدَّينِ القديمةِ الدمج (‏PS15 محذوف)',
    file: LIB,
    expect: ['MS-3'],
    edits: [
      ['for (const phrase of text.matchAll(UNMERGED_PHRASE)) {', 'for (const phrase of []) {'],
    ],
  },
  {
    name: 'البصمةُ في أيِّ موضعٍ من الصفِّ تكفي (‏لا تصحيحٌ لاحق)',
    file: LIB,
    expect: ['MS-3'],
    edits: [
      [
        'text.slice(at).includes(c.mergeCommit.slice(0, 8))',
        'text.includes(c.mergeCommit.slice(0, 8))',
      ],
    ],
  },
  {
    name: 'العبارةُ تُنسَبُ إلى أقربِ مُدخلةٍ ولو كانت في ترويسةِ تحديثٍ لغيرِها',
    file: LIB,
    expect: ['MS-3'],
    edits: [
      [
        'const wl = header?.[1] ?? objectOf?.[1] ?? ids[ids.length - 1]?.[0];',
        'const wl = objectOf?.[1] ?? ids[ids.length - 1]?.[0];',
      ],
    ],
  },
  {
    name: 'الصفُّ المُغلَقُ يُطالَبُ كالمفتوح',
    file: LIB,
    expect: ['MS-3'],
    edits: [["if (first[1] === '~~' || String(first[4]).includes('🟢')) continue;", '']],
  },
  {
    name: 'الملخّصُ يتجاهلُ الإعلان (‏الشكلُ قبلَ الإصلاح)',
    file: LIB,
    expect: ['MS-1', 'MS-4'],
    edits: [['const merge = mergedBy.get(entry.id);', 'const merge = undefined;']],
  },
  {
    name: 'C-2: لا يُتحقَّقُ أنّ كوميتَ الدمجِ حملَ مُدخلتَه',
    file: LIB,
    expect: ['MS-4', 'MS-6'],
    edits: [["if (!heading.test(input.workLogAt(sha) ?? '')) {", 'if (false) {']],
  },
  {
    name: 'C-2: ذكرُ المُدخلةِ في المتنِ يكفي (‏لا عنوانُ ###)',
    file: LIB,
    expect: ['MS-6'],
    edits: [['`^###[^\\\\n]*—\\\\s*${wl}\\\\s*—`', '`—\\\\s*${wl}\\\\s*—`']],
  },
  {
    name: 'C-2: السجلُّ يُقرَأُ من الرأسِ لا من شجرةِ كوميتِ الدمج',
    file: GUARD,
    expect: ['MS-4'],
    edits: [['`${sha}:${manifest.workLog}`', '`HEAD:${manifest.workLog}`']],
  },
  {
    name: 'R-2: أيُّ مالكٍ في عنوانِ الدمجِ يُقبَل',
    file: LIB,
    expect: ['MS-6', 'MS-7'],
    edits: [['from ${owner}/${branch.replace', 'from [^/\\\\s]+/${branch.replace']],
  },
  {
    name: 'R-4: `merged_at` لا يُقارَنُ بتاريخِ كوميتِ الدمج',
    file: LIB,
    expect: ['MS-6'],
    edits: [['if (day !== mergedAt) {', 'if (false) {']],
  },
  {
    name: 'الحاجزُ لا يرفعُ مخالفاتِ الدمج',
    file: GUARD,
    expect: ['MS-4'],
    edits: [['violations.push(...merges.violations);', '']],
  },
  // ‏`WL-747` — `repo` المثبَّتُ بعدَ النقلِ إلى `soaav-svg/xoox` (‏`MS-7`).
  {
    name: 'WL-747: مستودعٌ غيرُ مثبَّتٍ يرجعُ إلى ovvvog',
    file: LIB,
    expect: ['MS-7'],
    edits: [['MERGE_REPOS.get(repo);', '(MERGE_REPOS.get(repo) ?? MERGE_OWNER);']],
  },
  {
    name: 'WL-747: المالكُ يُشتَقُّ من `repo` بلا تثبيت',
    file: LIB,
    expect: ['MS-7'],
    edits: [['MERGE_REPOS.get(repo);', "String(repo).split('/')[0];"]],
  },
  {
    name: 'WL-747: الصفُّ القديمُ بلا `repo` يقبلُ مالكَ المستودعِ الجديد',
    file: LIB,
    expect: ['MS-7'],
    edits: [
      [
        'const owner = repo === undefined ? MERGE_OWNER : MERGE_REPOS.get(repo);',
        'const owner = MERGE_REPOS.get(String(repo)) ?? MERGE_OWNER;',
      ],
    ],
  },
  {
    name: 'WL-747: التكرارُ يتجاهلُ المستودع',
    file: LIB,
    expect: ['MS-7'],
    edits: [["const ref = `${repo ?? ''}#${pr}`;", 'const ref = `#${pr}`;']],
  },
  {
    name: 'WL-747: الملخّصُ يُخفي المستودع',
    file: LIB,
    expect: ['MS-7'],
    edits: [["\\`${m.repo ?? ''}#${m.pr}\\`", '\\`#${m.pr}\\`']],
  },
  {
    name: 'WL-747: لا فحصَ لنوعِ `repo`',
    file: LIB,
    expect: ['MS-7'],
    edits: [["(repo !== undefined && typeof repo !== 'string') ||", '']],
  },
];

/** نسخةٌ من الشجرةِ تكفي لتشغيلِ الاختبار: الأدواتُ والإعدادُ والمساندُ، و`node_modules` رابطاً. */
function copyTree() {
  const dir = registerTmpRoot(fs.mkdtempSync(path.join(os.tmpdir(), 'xuux-ms-mutants-')));
  for (const rel of ['scripts', 'config', path.join('tests', 'helpers'), 'package.json']) {
    fs.cpSync(path.join(ROOT, rel), path.join(dir, rel), { recursive: true });
  }
  fs.mkdirSync(path.join(dir, 'tests', 'tooling'), { recursive: true });
  fs.copyFileSync(path.join(ROOT, TARGET), path.join(dir, TARGET));
  fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(dir, 'node_modules'), 'dir');
  return dir;
}

/** @param {string} dir */
function runTarget(dir) {
  const r = spawnSync(
    process.execPath,
    ['--test', '--test-reporter=tap', '--test-name-pattern=^MS-[1-467]:', TARGET],
    { cwd: dir, encoding: 'utf8', env: { ...process.env, NODE_TEST_CONTEXT: undefined } },
  );
  return { status: r.status, out: `${r.stdout}\n${r.stderr}` };
}

test('MS-M0: الشجرةُ غيرُ المطفَّرةِ تنجحُ في النسخة', () => {
  const r = runTarget(copyTree());
  assert.equal(r.status, 0, r.out.slice(-2000));
  assert.match(r.out, /^# pass 6$/mu, r.out.slice(-800));
});

for (const mutant of MUTANTS) {
  test(`MS-M: ${mutant.name} ⇒ يرسبُ ${mutant.expect.join(' و')}`, () => {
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
    for (const id of mutant.expect) {
      assert.match(
        r.out,
        new RegExp(`^not ok \\d+ - ${id}:`, 'mu'),
        `${id} لم يرسب على: ${mutant.name}`,
      );
    }
  });
}

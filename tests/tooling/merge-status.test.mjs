// حالةُ الدمجِ المُعلَنةُ المتحقَّقةُ لملخّصِ التسليمِ وسجلِّ الديون — `WL-698` (‏`DOC-35`).
//
// **العيبُ:** `docs/HANDOFF.md` يعرضُ لكلِّ مُدخلةٍ سطرَ «الحالةُ بعدَ العمل» الثابتَ وقتَ كتابتِها (‏المادة 6
// تمنعُ تعديلَه)، ولا مصدرَ لحالةِ الدمج — فعلى `5715c8fe` يقولُ عن `WL-691` (‏`#700` مدموجٌ في `b5996312`)
// و`WL-692` (‏`#701` مدموجٌ في `5715c8fe`) «غيرُ مدموج». وصفوفُ السجلِّ كذلك بلا تصحيح.
//
// **الإصلاحُ المقيسُ هنا:** مصدرٌ مُعلَنٌ `config/merge-status.yaml` (‏WL → PR → كوميتُ الدمج) يعرضُه الملخّصُ
// عموداً، ويتحقّقُ الحاجزُ أنّ كلَّ دمجٍ مُدّعىً كوميتٌ سلفٌ للرأسِ عنوانُه «Merge pull request #N from …/<الفرع>»
// (‏`PS14`)، وأنّ كلَّ صفِّ دَينٍ غيرِ مُغلَقٍ يقولُ «غيرُ مدموج» عن مُدخلةٍ مُعلَنٍ دمجُها يحملُ بعدَه بصمةَ الدمج
// (‏`PS15`) — تصحيحٌ مؤرَّخٌ يُلحَقُ لا يُعادُ به كتابةُ نصّ.

import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parse } from 'yaml';
import * as projectState from '../../scripts/lib/project-state.mjs';

const REPO = process.cwd();
const GUARD = path.join(REPO, 'scripts', 'guard-project-state.mjs');
const manifest = projectState.parseManifest(
  parse(readFileSync(path.join(REPO, 'config', 'project-state.yaml'), 'utf8')),
);

/** @type {string[]} */
const roots = [];
after(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

const SHA_A = 'a'.repeat(40);
const SHA_B = 'b'.repeat(40);

const LOG = [
  '### [2026-01-02] — WL-901 — **ثانية**\n\n- **الحالةُ بعدَ العمل:** 🟨 منفذ مختبر، غير مدموج.\n',
  '### [2026-01-01] — WL-900 — **أولى**\n\n- **الحالةُ بعدَ العمل:** 🟨 منفذ مختبر، غير مدموج.\n',
].join('\n');

test('MS-1: الملخّصُ يعرضُ حالةَ الدمجِ المُعلَنةَ عموداً، و«—» لغيرِ المُعلَن (‏لا «غيرُ مدموج»)', () => {
  const handoff = projectState.renderHandoff({
    manifest,
    workLog: LOG,
    status: '',
    debtRegister: '',
    externalReview: null,
    version: null,
    mergeStatus: [{ wl: 'WL-900', pr: 950, branch: 'wl-900-x', mergeCommit: SHA_A }],
  });
  const row900 = handoff.split('\n').find((l) => l.startsWith('| `WL-900`')) ?? '';
  const row901 = handoff.split('\n').find((l) => l.startsWith('| `WL-901`')) ?? '';
  assert.match(row900, /مدموجٌ: `#950` · `aaaaaaaa`/u, handoff);
  assert.match(row901, /\| — \|$/u, row901);
  assert.match(handoff, /\| الدمجُ \(‏`config\/merge-status\.yaml`\) \|$/mu);
});

test('MS-2: verifyMergeStatus: سلفٌ بعنوانٍ مطابقٍ يمرّ، وكلُّ ادّعاءٍ غيرِ متحقَّقٍ يُرفَضُ برمزِه', () => {
  assert.equal(typeof projectState.verifyMergeStatus, 'function', 'verifyMergeStatus غائبة');
  const ancestors = new Map([[SHA_A, 'Merge pull request #950 from ovvvog/wl-900-x']]);
  const exists = (/** @type {string} */ sha) => sha === SHA_A || sha === SHA_B;
  const run = (/** @type {unknown} */ raw) =>
    projectState.verifyMergeStatus({
      raw,
      workLogIds: new Set(['WL-900', 'WL-901']),
      ancestors,
      exists,
      workLogAt: (sha) => (sha === SHA_A ? LOG : null),
      commitDay: (sha) => (sha === SHA_A ? '2026-01-03' : null),
      debtRegister: '',
    });
  const good = {
    wl: 'WL-900',
    pr: 950,
    branch: 'wl-900-x',
    merge_commit: SHA_A,
    merged_at: '2026-01-03',
  };
  const ok = run({ version: 1, merges: [good] });
  assert.deepEqual(ok.violations, []);
  assert.equal(ok.merges.length, 1);
  assert.equal(run(null).violations.length, 0, 'ملفٌّ غائبٌ ⇒ لا إعلان');
  const code = (/** @type {unknown} */ raw) => run(raw).violations.map((v) => v.code);
  assert.deepEqual(code({ version: 1, merges: [{ ...good, merge_commit: SHA_B }] }), [
    'PS14/MERGE-NOT-ANCESTOR',
  ]);
  assert.deepEqual(code({ version: 1, merges: [{ ...good, merge_commit: 'c'.repeat(40) }] }), [
    'PS14/MERGE-NOT-FOUND',
  ]);
  assert.deepEqual(code({ version: 1, merges: [{ ...good, pr: 951 }] }), ['PS14/MERGE-SUBJECT']);
  assert.deepEqual(code({ version: 1, merges: [{ ...good, branch: 'wl-900-y' }] }), [
    'PS14/MERGE-SUBJECT',
  ]);
  assert.deepEqual(code({ version: 1, merges: [{ ...good, wl: 'WL-902' }] }), [
    'PS14/MERGE-UNKNOWN-WL',
  ]);
  assert.deepEqual(code({ version: 1, merges: [good, good] }), ['PS14/MERGE-DUPLICATE']);
  assert.deepEqual(code({ version: 1, merges: [{ ...good, merge_commit: 'aaaaaaaa' }] }), [
    'PS14/MERGE-STATUS-MALFORMED',
  ]);
  assert.deepEqual(code({ version: 2, merges: [] }), ['PS14/MERGE-STATUS-MALFORMED']);
});

test('MS-3: PS15: صفٌّ غيرُ مُغلَقٍ يقولُ «غيرُ مدموج» عن مُدخلةٍ مُعلَنٍ دمجُها بلا بصمةِ الدمجِ بعدَه يُرفَض', () => {
  const ancestors = new Map([[SHA_A, 'Merge pull request #950 from ovvvog/wl-900-x']]);
  const raw = {
    version: 1,
    merges: [
      { wl: 'WL-900', pr: 950, branch: 'wl-900-x', merge_commit: SHA_A, merged_at: '2026-01-03' },
    ],
  };
  const header = '| المعرّف | الوصف | المعيار | المالك |\n| --- | --- | --- | --- |\n';
  const verify = (/** @type {string} */ body) =>
    projectState
      .verifyMergeStatus({
        raw,
        workLogIds: new Set(['WL-900']),
        ancestors,
        exists: () => true,
        workLogAt: () => LOG,
        commitDay: () => '2026-01-03',
        debtRegister: `# س\n\n${header}${body}\n`,
      })
      .violations.map((v) => v.code);
  const stale =
    '| `LIVE-1` | **[`WL-900`، 2026-01-01:]** منفَّذٌ غيرُ مدموجٍ فغيرُ مغلق. | م | منفذ |';
  assert.deepEqual(verify(stale), ['PS15/MERGE-STALE-DEBT']);
  // ‏التصحيحُ المؤرَّخُ يُلحَقُ بعدَ النصِّ القديمِ فلا يُعادُ كتابتُه.
  const corrected = stale.replace(
    'فغيرُ مغلق.',
    'فغيرُ مغلق. **[`WL-698`، تصحيحُ دمج:]** مدموجٌ في `#950` (‏`aaaaaaaa`).',
  );
  assert.deepEqual(verify(corrected), []);
  // ‏البصمةُ قبلَ العبارةِ لا تكفي (‏ليست تصحيحاً لاحقاً).
  assert.deepEqual(
    verify('| `LIVE-1` | `aaaaaaaa` **[`WL-900`، 2026-01-01:]** غيرُ مدموج. | م | منفذ |'),
    ['PS15/MERGE-STALE-DEBT'],
  );
  // ‏العبارةُ داخلَ ترويسةِ تحديثٍ تُنسَبُ إلى مُدخلةِ الترويسةِ لا إلى أقربِ مُدخلةٍ قبلَها.
  assert.deepEqual(
    verify(
      '| `LIVE-1` | **[`WL-900`، 2026-01-01:]** مبنيٌّ على `WL-899` وغيرُ مدموج. | م | منفذ |',
    ),
    ['PS15/MERGE-STALE-DEBT'],
  );
  // ‏صفٌّ مُغلَقٌ تاريخٌ لا يُطالَب، ومُدخلةٌ غيرُ مُعلَنةِ الدمجِ لا تُطالَب.
  assert.deepEqual(verify(stale.replace('| `LIVE-1` |', '| ~~`LIVE-1`~~ 🟢 |')), []);
  assert.deepEqual(verify(stale.replace('WL-900', 'WL-901')), []);
  // ‏أقربُ مُدخلةٍ سابقةٍ في صفٍّ بلا ترويسةِ تحديث (‏خليّةُ مصفوفةِ §8).
  assert.deepEqual(
    verify('| `LIVE-1` | مدموجٌ في `WL-899`؛ ومنفَّذٌ في `WL-900` بانتظارِ الدمج | م | منفذ |'),
    ['PS15/MERGE-STALE-DEBT'],
  );
});

test('MS-9: `PS15` — موضوعُ العبارةِ مفعولُ «غير مدموج من `WL-N`» لا مؤلِّفُ تصحيحٍ مؤرَّخٍ يسبقُها (‏`LIVE-90`: `WL-730` موضوعٌ، `WL-763` مؤلِّفٌ)', () => {
  const SHA_C = 'c'.repeat(40); // WL-763 ⇐ #27
  const SHA_D = 'd'.repeat(40); // WL-730 ⇐ #2
  const fpD = SHA_D.slice(0, 8);
  const ancestorsBoth = new Map([
    [SHA_C, 'Merge pull request #27 from soaav-svg/wl-759-phase2-truth-tools'],
    [SHA_D, 'Merge pull request #2 from soaav-svg/wl-730-live90-egressgate-internal-throws'],
  ]);
  const claimC = {
    wl: 'WL-763',
    pr: 27,
    repo: 'soaav-svg/xoox',
    branch: 'wl-759-phase2-truth-tools',
    merge_commit: SHA_C,
    merged_at: '2026-12-26',
  };
  const claimD = {
    wl: 'WL-730',
    pr: 2,
    repo: 'soaav-svg/xoox',
    branch: 'wl-730-live90-egressgate-internal-throws',
    merge_commit: SHA_D,
    merged_at: '2026-12-25',
  };
  const LOG_BOTH = ['### [2026-12-26] — WL-763 — x\n', '### [2026-12-25] — WL-730 — y\n'].join('');
  const header = '| المعرّف | الوصف | المعيار | المالك |\n| --- | --- | --- | --- |\n';
  /** @param {object[]} merges @param {string} body */
  const verifyWith = (merges, body) =>
    projectState
      .verifyMergeStatus({
        raw: { version: 1, merges },
        workLogIds: new Set(['WL-763', 'WL-730']),
        ancestors: ancestorsBoth,
        exists: () => true,
        workLogAt: () => LOG_BOTH,
        commitDay: (/** @type {string} */ sha) => (sha === SHA_C ? '2026-12-26' : '2026-12-25'),
        debtRegister: `# س\n\n${header}${body}\n`,
      })
      .violations.map((v) => v.code);
  // (أ) الحالةُ الواقعيّةُ المشخَّصة (‏`LIVE-90`): عبارةٌ عن `WL-730` وبصمةُ `#2` بعدَها.
  //     النسبُ الصحيحُ إلى مفعولِ «من» يجدُ البصمةَ ⇒ لا مخالفة. أمّا النسبُ إلى المؤلِّفِ `WL-763`
  //     (السلوكُ القديم) فيطالبُ بـ`cccccccc` فيُسقِطُ — فالاختبارُ نفسه يسقطُ على السلوكِ القديم.
  const liveFeigned =
    '| `LIVE-90` | **[تصحيح مؤرخ 2026-12-26، `WL-763`:]** ما وصف أعلاه غير مدموج من `WL-730` دمج في `#2` ' +
    `\`${fpD}\`؛ والمعيار باق والصف مفتوح. | م | منفذ |`;
  assert.deepEqual(verifyWith([claimC, claimD], liveFeigned), []);
  // (ب) البرهانُ الحاسمُ أنّ العبارةَ تُنسَبُ للمفعولِ لا للمؤلِّف: `WL-730` غيرُ مُعلَنٍ مدموجاً،
  //     و`WL-763` مُعلَنٌ. النسبُ إلى الموضوعِ `WL-730` ⇒ لا مطالبة (بلا دمجٍ مُعلَنٍ له). أمّا
  //     النسبُ إلى المؤلِّفِ المعلَنِ `WL-763` فيُسقِطُ — فالاختبارُ يكشفُ عودةَ الخللِ لا يزيّنُها.
  assert.deepEqual(
    verifyWith(
      [claimC],
      '| `LIVE-90` | **[تصحيح مؤرخ 2026-12-26، `WL-763`:]** ما وصف أعلاه غير مدموج من `WL-730`؛ بلا بصمة. | م | منفذ |',
    ),
    [],
  );
  // (ج) المؤنَّثُ «غير مدموجة من `WL-730`» يُنسَبُ لمفعولِه كذلك، والبصمةُ اللاحقةُ تُبرئ.
  assert.deepEqual(
    verifyWith(
      [claimC, claimD],
      '| `LIVE-90` | مبنيٌّ على `WL-763`؛ غيرُ مدموجةٍ من `WL-730` مدموجٌ في ' +
        `\`${fpD}\`. | م | منفذ |`,
    ),
    [],
  );
  // (د) لا ترويسةَ ولا مفعولَ «من»: يبقى السقوطُ إلى أقربِ مُدخلةٍ قبلَها كما كان (‏`WL-763`).
  assert.deepEqual(
    verifyWith(
      [claimC, claimD],
      '| `LIVE-9` | منفَّذ في `WL-763` بانتظار الدمج بلا بصمة. | م | منفذ |',
    ),
    ['PS15/MERGE-STALE-DEBT'],
  );
});

/**
 * @param {string} cwd
 * @param {string[]} args
 */
function git(cwd, args) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 't',
      GIT_AUTHOR_EMAIL: 't@t',
      GIT_COMMITTER_NAME: 't',
      GIT_COMMITTER_EMAIL: 't@t',
    },
  });
}

/**
 * @param {string} root
 * @param {string} rel
 * @param {string} text
 */
function write(root, rel, text) {
  mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  writeFileSync(path.join(root, rel), text, 'utf8');
}

/** @param {string} root */
function guard(root) {
  const env = { ...process.env };
  delete env['GITHUB_EVENT_NAME'];
  delete env['GITHUB_BASE_REF'];
  delete env['PROJECT_STATE_BASE'];
  const run = spawnSync(
    process.execPath,
    [GUARD, '--root', root, '--base', 'main', '--no-consistency'],
    {
      encoding: 'utf8',
      env,
    },
  );
  return { status: run.status, out: `${run.stdout}\n${run.stderr}` };
}

test('MS-4: الحاجزُ عمليّةً: دمجٌ حقيقيٌّ سلفٌ يمرُّ ويظهرُ في الملخّص، وكوميتٌ غيرُ مدموجٍ بالعنوانِ نفسِه يُرفَضُ (‏PS14)', () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'xuux-merge-status-'));
  roots.push(root);
  git(root, ['init', '-q', '-b', 'main']);
  mkdirSync(path.join(root, 'config'), { recursive: true });
  copyFileSync(
    path.join(REPO, 'config', 'project-state.yaml'),
    path.join(root, 'config', 'project-state.yaml'),
  );
  const entry = (/** @type {string} */ id, /** @type {string} */ date) =>
    `### [${date}] — ${id} — عمل\n\n**المنفِّذُ:** اختبار · **الحالةُ بعدَ العملِ:** 🟨 منفذ، غير مدموج\n\n#### الملفات المتأثرة\n\n\`src/app.mjs\` · \`PROJECT_STATUS.md\`\n\n---\n\n`;
  write(root, 'AGENTS.md', '# د\n');
  write(root, 'GOVERNANCE_RULE.md', '# ق\n');
  write(root, 'PROJECT_STATUS.md', 'آخر تحديث: **2026-10-01** — `WL-001` — بداية.\n');
  write(root, 'docs/roadmap/05-work-log.md', `# سجل\n\n${entry('WL-001', '2026-10-01')}`);
  write(root, 'docs/roadmap/06-debt-register.md', '# ديون\n');
  for (const f of ['03-roadmap-to-100', '02-baseline-audit', '04-execution-playbook'])
    write(root, `docs/roadmap/${f}.md`, '# م\n');
  write(root, 'version.json', '{"version":"0.1.0","completion":{"percent":10}}\n');
  write(root, 'config/work-log-ids.yaml', 'gaps: []\n');
  write(root, 'docs/audit/work-log-id-map.md', '# خ\n');
  write(root, 'config/external-review.yaml', 'findings: []\n');
  write(root, 'docs/READINESS_REPORT.md', '# ت\n');
  write(root, 'docs/CURRENT_STATE.md', '# ح\n');
  write(root, 'README.md', '# م\n');
  write(root, 'src/app.mjs', 'export const v = 1;\n');
  const regen = () => {
    const r = spawnSync(process.execPath, [GUARD, '--root', root, '--write-handoff'], {
      encoding: 'utf8',
    });
    assert.equal(r.status, 0, r.stderr);
  };
  regen();
  git(root, ['add', '-A']);
  git(root, ['commit', '-qm', 'base']);
  // ‏فرعُ WL-001 يُدمَجُ في main بعنوانِ GitHub.
  git(root, ['checkout', '-qb', 'wl-001-x']);
  write(root, 'src/app.mjs', 'export const v = 2;\n');
  git(root, ['commit', '-qam', 'work']);
  git(root, ['checkout', '-q', 'main']);
  git(root, [
    'merge',
    '-q',
    '--no-ff',
    'wl-001-x',
    '-m',
    'Merge pull request #5 from ovvvog/wl-001-x',
  ]);
  const merged = git(root, ['rev-parse', 'HEAD']).trim();
  // ‏كوميتٌ بالعنوانِ نفسِه على فرعٍ جانبيٍّ لم يُدمَج.
  git(root, ['checkout', '-qb', 'side']);
  git(root, ['commit', '-q', '--allow-empty', '-m', 'Merge pull request #5 from ovvvog/wl-001-x']);
  const unmerged = git(root, ['rev-parse', 'HEAD']).trim();
  git(root, ['checkout', '-q', 'main']);
  git(root, ['checkout', '-qb', 'work']);
  const day = (/** @type {string} */ sha) =>
    new Date(Number(git(root, ['show', '-s', '--format=%ct', sha]).trim()) * 1000)
      .toISOString()
      .slice(0, 10);
  const declare = (/** @type {string} */ sha, wl = 'WL-001') => {
    write(
      root,
      'config/merge-status.yaml',
      `version: 1\nmerges:\n  - wl: ${wl}\n    pr: 5\n    branch: wl-001-x\n    merge_commit: ${sha}\n    merged_at: ${day(sha)}\n`,
    );
    write(
      root,
      'docs/roadmap/05-work-log.md',
      `# سجل\n\n${entry('WL-002', '2026-10-02').replace('`src/app.mjs` · ', '`config/merge-status.yaml` · ')}${entry('WL-001', '2026-10-01')}`,
    );
    write(
      root,
      'PROJECT_STATUS.md',
      'آخر تحديث: **2026-10-02** — `WL-002` — دمج.\nآخر تحديث: **2026-10-01** — `WL-001` — بداية.\n',
    );
    regen();
    git(root, ['add', '-A']);
    git(root, ['commit', '-qm', `declare ${sha.slice(0, 8)}`]);
  };
  declare(merged);
  const ok = guard(root);
  assert.equal(ok.status, 0, ok.out);
  const handoff = readFileSync(path.join(root, 'docs/HANDOFF.md'), 'utf8');
  assert.match(handoff, new RegExp(`مدموجٌ: \`#5\` · \`${merged.slice(0, 8)}\``, 'u'));
  declare(unmerged);
  const bad = guard(root);
  assert.equal(bad.status, 1, bad.out);
  assert.match(bad.out, /PS14\/MERGE-NOT-ANCESTOR/u);
  // ‏C-2 (‏مراجعةُ `#703`): `WL-002` في سجلِّ الرأسِ لا في شجرةِ كوميتِ الدمج ⇒ الطلبُ لم يحملْها.
  declare(merged, 'WL-002');
  const foreign = guard(root);
  assert.equal(foreign.status, 1, foreign.out);
  assert.match(foreign.out, /PS14\/MERGE-WL-NOT-IN-MERGE: `WL-002` ⇐ `#5`/u);
});

test('MS-6: مراجعةُ `#703` — C-2: المُدخلةُ في سجلِّ كوميتِ الدمجِ نفسِه؛ R-2: المالكُ ovvvog؛ R-4: `merged_at` تاريخُ الدمج', () => {
  // ‏إعادةُ إنتاجِ `#573`: الطلبُ حملَ `WL-556` لا `WL-557`، فصفُّ `WL-557 ⇐ #573` يُرفَض.
  const at573 =
    '# سجل\n\n### [2026-11-17] — WL-556 — **تدقيق**\n\nيُكمِلُه — WL-557 — لاحقاً (‏ذكرٌ في المتن لا عنوان).\n';
  const row = {
    wl: 'WL-556',
    pr: 573,
    branch: 'wl-557-audit-advisories',
    merge_commit: SHA_A,
    merged_at: '2026-11-17',
  };
  const run = (
    /** @type {Record<string, unknown>} */ entry,
    /** @type {string | null} */ log = at573,
    subject = 'Merge pull request #573 from ovvvog/wl-557-audit-advisories',
  ) =>
    projectState
      .verifyMergeStatus({
        raw: { version: 1, merges: [entry] },
        workLogIds: new Set(['WL-556', 'WL-557']),
        ancestors: new Map([[SHA_A, subject]]),
        exists: () => true,
        workLogAt: (sha) => (sha === SHA_A ? log : null),
        commitDay: (sha) => (sha === SHA_A ? '2026-11-17' : null),
        debtRegister: '',
      })
      .violations.map((v) => v.code);
  assert.deepEqual(run(row), []);
  assert.deepEqual(run({ ...row, wl: 'WL-557' }), ['PS14/MERGE-WL-NOT-IN-MERGE']);
  assert.deepEqual(run(row, null), ['PS14/MERGE-WL-NOT-IN-MERGE'], 'سجلٌّ غيرُ مقروءٍ ⇒ رفض');
  // ‏R-2: طلبٌ من مالكٍ آخرَ بالفرعِ نفسِه.
  assert.deepEqual(run(row, at573, 'Merge pull request #573 from fork/wl-557-audit-advisories'), [
    'PS14/MERGE-SUBJECT',
  ]);
  // ‏R-4: تاريخٌ غيرُ تاريخِ كوميتِ الدمج، أو غائب.
  assert.deepEqual(run({ ...row, merged_at: '2026-11-18' }), ['PS14/MERGE-DATE']);
  const { merged_at: _drop, ...undated } = row;
  assert.deepEqual(run(undated), ['PS14/MERGE-STATUS-MALFORMED']);
});

test('MS-5: على المستودع: `#700` و`#701` مُعلَنانِ مدموجَين، وكلُّ صفٍّ ظاهرٍ في الملخّصِ مُعلَنٍ دمجُه يظهرُ بطلبِه، والصفوفُ المعنيّةُ على حالِها الصحيح', () => {
  const read = (/** @type {string} */ f) => readFileSync(path.join(REPO, f), 'utf8');
  const declared = parse(read('config/merge-status.yaml'));
  const byWl = new Map(
    /** @type {Array<{wl: string, pr: number, merge_commit: string, repo?: string}>} */ (
      declared.merges
    ).map((m) => [m.wl, m]),
  );
  assert.equal(byWl.get('WL-691')?.pr, 700);
  assert.equal(byWl.get('WL-692')?.pr, 701);
  // ‏`WL-706`: الملخّصُ نافذةٌ (‏آخرُ ثمانٍ أو سلسلةُ 🟨)، فخرجَ منها `WL-691`/`WL-692` بمُدخلةِ إغلاقٍ 🟩. فالقياسُ
  // صارَ على **كلِّ** صفٍّ ظاهرٍ مُعلَنٍ دمجُه: يظهرُ «مدموجٌ: #N» بطلبِه — وصفٌّ واحدٌ على الأقلّ.
  const handoff = read(manifest.handoff);
  const shownMerged = handoff
    .split('\n')
    .map((l) => /^\| `(WL-\d+)` \|/u.exec(l))
    .filter((m) => m !== null && byWl.has(m[1] ?? ''));
  assert.ok(shownMerged.length >= 1, 'لا صفَّ مدموجاً ظاهراً في الملخّص');
  for (const m of shownMerged) {
    const wl = m?.[1] ?? '';
    const row = m?.input ?? '';
    assert.match(
      row,
      // ‏`WL-747`: صفٌّ في المستودعِ المنقولِ يُسمّي مستودعَه (‏`soaav-svg/xoox#13`).
      new RegExp(`مدموجٌ: \`${byWl.get(wl)?.repo ?? ''}#${byWl.get(wl)?.pr}\``, 'u'),
      `${wl}: ${row.slice(0, 80)}`,
    );
  }
  const rows = projectState.parseDebtRows(read(manifest.debtRegister));
  const one = (/** @type {string} */ id) => rows.filter((r) => r.id === id);
  // ‏دمجُ `#700`/`#701` ليس إغلاقاً: معاييرُ R5/R8/R9 مستقلّة. أُغلِقَ R5/R9 في `WL-706` بمعيارِهما (‏دمجُ `#704` وCI
  // ومراجعةٌ مستقلّةٌ على `65f3e0c8`) لا بدمجِ `#700`/`#701`؛ وR8 باقٍ مفتوحاً.
  for (const [id, closed] of /** @type {const} */ ([
    ['EGRESS-R5', true],
    ['EGRESS-R8', false],
    ['EGRESS-R9', true],
  ])) {
    assert.equal(one(id).length, 1, id);
    assert.equal(
      one(id)[0]?.closed,
      closed,
      `${id}: ${closed ? 'مُغلَقٌ في WL-706' : 'يبقى مفتوحاً'}`,
    );
  }
  // ‏`LIVE-84` انتقلَ إلى `B` في `WL-699` ثمّ أُغلِقَ في `WL-706` بمعيارِه فخرجَ من §8؛ و`LIVE-83` باقٍ `A`.
  assert.equal(one('LIVE-84').length, 1, 'LIVE-84 مقيَّدٌ مرّةً واحدة');
  assert.equal(one('LIVE-84')[0]?.closed, true, 'LIVE-84 مُغلَقٌ في WL-706');
  for (const [id, cls] of /** @type {const} */ ([['LIVE-83', 'A']])) {
    assert.equal(one(id).length, 1, `${id} مقيَّدٌ مرّةً واحدة`);
    const matrix = read(manifest.debtRegister)
      .split('\n')
      .filter((l) => l.startsWith(`| \`${id}\` |`) && / \| [A-F] \|$/u.test(l));
    assert.equal(matrix.length, 1, `${id} صفٌّ واحدٌ في §8`);
    assert.match(matrix[0] ?? '', new RegExp(` \\| ${cls} \\|$`, 'u'), `${id} صنفُه ${cls}`);
  }
});

test('MS-7: `WL-747` — `repo` المثبَّتُ بعدَ النقلِ إلى soaav-svg/xoox: مالكُه في العنوان، وغيرُ المثبَّتِ يُرفَض، والصفُّ القديمُ بلا `repo` يبقى ovvvog', () => {
  const ancestors = new Map([
    [SHA_A, 'Merge pull request #950 from ovvvog/wl-900-x'],
    [SHA_B, 'Merge pull request #13 from soaav-svg/wl-901-y'],
    ['c'.repeat(40), 'Merge pull request #950 from soaav-svg/wl-900-x'],
  ]);
  const run = (/** @type {unknown[]} */ merges) =>
    projectState.verifyMergeStatus({
      raw: { version: 1, merges },
      workLogIds: new Set(['WL-900', 'WL-901']),
      ancestors,
      exists: () => true,
      workLogAt: () => LOG,
      commitDay: () => '2026-01-03',
      debtRegister: '',
    });
  const code = (/** @type {unknown[]} */ merges) => run(merges).violations.map((v) => v.code);
  const legacy = {
    wl: 'WL-900',
    pr: 950,
    branch: 'wl-900-x',
    merge_commit: SHA_A,
    merged_at: '2026-01-03',
  };
  const moved = {
    wl: 'WL-901',
    pr: 13,
    branch: 'wl-901-y',
    merge_commit: SHA_B,
    merged_at: '2026-01-03',
    repo: 'soaav-svg/xoox',
  };
  const ok = run([legacy, moved]);
  assert.deepEqual(ok.violations, []);
  assert.deepEqual(
    ok.merges.map((m) => m.repo),
    [undefined, 'soaav-svg/xoox'],
  );
  assert.equal(projectState.MERGE_REPOS.size, 1, 'قائمةٌ مغلقةٌ بمستودعٍ واحد');
  // ‏بلا `repo` المالكُ ovvvog — فعنوانُ soaav-svg لا يُقبَلُ لصفٍّ قديمِ الشكل (‏لا توسيعَ صامت).
  const { repo: _r, ...movedNoRepo } = moved;
  assert.deepEqual(code([movedNoRepo]), ['PS14/MERGE-SUBJECT']);
  // ‏و`repo` المثبَّتُ لا يُمرِّرُ عنوانَ ovvvog.
  assert.deepEqual(code([{ ...legacy, repo: 'soaav-svg/xoox' }]), ['PS14/MERGE-SUBJECT']);
  for (const repo of ['ovvvog/xuux', 'soaav-svg/xuux', 'evil/xoox', 'soaav-svg/xoox ', '']) {
    assert.deepEqual(code([{ ...moved, repo }]), ['PS14/MERGE-REPO'], repo);
  }
  assert.deepEqual(code([{ ...moved, repo: 7 }]), ['PS14/MERGE-STATUS-MALFORMED']);
  // ‏الرقمُ نفسُه في مستودعَين ليس تكراراً؛ والمكرَّرُ في المستودعِ نفسِه تكرار.
  assert.deepEqual(code([moved, moved]), ['PS14/MERGE-DUPLICATE']);
  const twin = { ...legacy, merge_commit: 'c'.repeat(40), repo: 'soaav-svg/xoox' };
  assert.deepEqual(code([legacy, twin]), [], '`#950` في مستودعَين طلبانِ مختلفان');
  // ‏الملخّصُ يُسمّي المستودعَ للصفِّ المنقولِ فلا يلتبسُ `#13` بطلبٍ قديم.
  const handoff = projectState.renderHandoff({
    manifest,
    workLog: LOG,
    status: '',
    debtRegister: '',
    externalReview: null,
    version: null,
    mergeStatus: ok.merges,
  });
  const row = (/** @type {string} */ wl) =>
    handoff.split('\n').find((l) => l.startsWith(`| \`${wl}\``)) ?? '';
  assert.match(row('WL-901'), /مدموجٌ: `soaav-svg\/xoox#13` · `bbbbbbbb`/u, row('WL-901'));
  assert.match(row('WL-900'), /مدموجٌ: `#950` · `aaaaaaaa`/u, row('WL-900'));
});

// ── `WL-759` (‏XR-10): الدمجُ الواقعُ غيرُ المُعلَن ──
//
// **العيبُ (‏مقيس):** `PS14` يتحقّقُ من صدقِ المُعلَنِ ولا يقيسُ أنّ كلَّ دمجٍ وقعَ مُعلَن — فبعدَ النقلِ إلى
// `soaav-svg/xoox` دُمِجَت `WL-729`/`746`/`747`/`748`/`750`/`752`/`754` (‏ثمّ `WL-733`/`753` في `#8`) بلا صفّ،
// فعرضَها `docs/HANDOFF.md` «—» ولم يرسبْ شيء. **والقياسُ هنا من Git لا من GitHub:** كلُّ دمجٍ على الخطِّ الأوّلِ
// للرأسِ عنوانُه «Merge pull request #N from soaav-svg/‹الفرع›» تُستخرَجُ مُدخلاتُه بفرقِ عناوينِ
// `docs/roadmap/05-work-log.md` بينَ أبِه الأوّلِ وبينَه، ولكلٍّ منها صفٌّ في `config/merge-status.yaml`.
//
// **حدٌّ مُعلَنٌ (‏مهلةُ التسجيل):** الصفُّ لا يُكتَبُ إلا بعدَ وقوعِ الدمج (‏كوميتُه لا يوجدُ قبلَه)، فالحزمةُ التاليةُ
// تُسجِّلُه. لذا تُعفى أحدثُ `MERGE_STATUS_GRACE` دمجاتٍ على الخطِّ الأوّل؛ وما أقدمُ منها بلا صفٍّ يُسقِطُ الاختبار.
// ولا يُقاسُ ما قبلَ إنشاءِ المستودعِ (‏2026-12-19): ففي التاريخِ المنقولِ دمجاتٌ بعنوانِ «from soaav-svg/…» أيضاً
// (‏`#1` على `3b812072`، ‏`WL-043`) من مستودعٍ سابقٍ، وذاكَ حدُّ `#612`/`#629`–`#631` المعلَنُ في رأسِ الملفّ.
// **ويلزمُ تاريخٌ كامل:** استنساخٌ سطحيٌّ يُسقِطُ الاختبارَ صراحةً لا تخطّياً (‏CI بـ`fetch-depth: 0`).

const MERGE_STATUS_GRACE = 3;
/** إنشاءُ `soaav-svg/xoox` (‏GitHub: `created_at`، المعرّف 1502743311) — ما قبلَه تاريخٌ منقولٌ لا دمجٌ فيه. */
const REPO_CREATED_UNIX = Date.parse('2026-12-19T01:35:37Z') / 1000;
const SOAAV_MERGE = /^Merge pull request #([1-9][0-9]*) from soaav-svg\/(\S+)$/u;
const WL_HEADING = /^### \[[0-9-]+\] — (WL-[0-9]+)(?: |$)/gmu;

/** @param {string[]} args */
const gitOut = (args) =>
  execFileSync('git', ['-C', REPO, '-c', 'core.quotePath=false', ...args], {
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
  });

/** @param {string} sha */
function workLogIdsAt(sha) {
  /** @type {string} */
  let text;
  try {
    text = gitOut(['show', `${sha}:docs/roadmap/05-work-log.md`]);
  } catch {
    return new Set();
  }
  return new Set([...text.matchAll(WL_HEADING)].map((m) => String(m[1])));
}

/**
 * الدمجاتُ الواقعةُ في المستودعِ الجديدِ على الخطِّ الأوّلِ للرأس، بمُدخلاتِها، من الأحدثِ إلى الأقدم.
 * @returns {{ sha: string, pr: number, wls: string[] }[]}
 */
function landedMerges() {
  const lines = gitOut(['log', '--first-parent', '--merges', '--format=%H%x09%ct%x09%s', 'HEAD'])
    .split('\n')
    .filter(Boolean);
  /** @type {{ sha: string, pr: number, wls: string[] }[]} */
  const out = [];
  for (const line of lines) {
    const [sha = '', ct = '0', subject = ''] = line.split('\t');
    if (Number(ct) < REPO_CREATED_UNIX) continue;
    const m = SOAAV_MERGE.exec(subject);
    if (!m) continue;
    const before = workLogIdsAt(`${sha}^1`);
    const wls = [...workLogIdsAt(sha)].filter((wl) => !before.has(wl)).sort();
    out.push({ sha, pr: Number(m[1]), wls });
  }
  return out;
}

/**
 * @param {{ sha: string, pr: number, wls: string[] }[]} merges
 * @param {ReadonlySet<string>} declared
 * @param {number} grace
 */
function undeclaredMerges(merges, declared, grace) {
  return merges
    .slice(grace)
    .flatMap((m) =>
      m.wls.filter((wl) => !declared.has(wl)).map((wl) => `${wl} (#${m.pr} ${m.sha.slice(0, 8)})`),
    );
}

test('MS-8: `WL-759` (‏XR-10) — كلُّ دمجٍ واقعٍ في soaav-svg/xoox بمُدخلةٍ أقدمَ من مهلةِ التسجيلِ مُعلَنٌ في `config/merge-status.yaml`، وحذفُ صفٍّ يُكتشَف', () => {
  assert.equal(
    gitOut(['rev-parse', '--is-shallow-repository']).trim(),
    'false',
    'MS-8 يحتاجُ تاريخاً كاملاً (‏`fetch-depth: 0` أو `git fetch --unshallow`) — لا يُتخطّى.',
  );
  const raw = parse(readFileSync(path.join(REPO, 'config', 'merge-status.yaml'), 'utf8'));
  /** @type {{ wl: string }[]} */
  const rows = raw.merges;
  const declared = new Set(rows.map((r) => r.wl));
  const merges = landedMerges();
  assert.ok(
    merges.length > MERGE_STATUS_GRACE,
    `دمجاتُ المستودعِ الجديدِ ${merges.length} — القياسُ لم يجدْها`,
  );
  assert.deepEqual(
    undeclaredMerges(merges, declared, MERGE_STATUS_GRACE),
    [],
    'دمجٌ واقعٌ غيرُ مُعلَن',
  );

  // ضابطُ الحساسيّة: حذفُ صفٍّ مُعلَنٍ لدمجٍ خارجَ المهلةِ يُكتشَفُ باسمِه — وإلّا فالقياسُ لا يرى شيئاً.
  const probe = merges.slice(MERGE_STATUS_GRACE).find((m) => m.wls.length > 0);
  assert.ok(probe, 'لا دمجَ بمُدخلةٍ خارجَ المهلةِ ليُختبَرَ به الحذف');
  const removed = String(probe.wls[0]);
  const without = new Set([...declared].filter((wl) => wl !== removed));
  const found = undeclaredMerges(merges, without, MERGE_STATUS_GRACE);
  assert.ok(
    found.some((s) => s.startsWith(`${removed} (#${probe.pr} `)),
    `حذفُ ${removed} لم يُكتشَف: ${found.join(' · ')}`,
  );
  // والمهلةُ لا تُعفي إلا الأحدث: بمهلةٍ صفريّةٍ يبقى الحذفُ مكتشَفاً.
  assert.ok(undeclaredMerges(merges, without, 0).some((s) => s.startsWith(`${removed} `)));
});

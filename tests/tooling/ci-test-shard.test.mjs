// ‏`WL-745`: تقسيمُ `test:suite` على ثلاثِ وظائفَ متوازيةٍ ووظيفةِ تجميع (‏تفويضُ المالكِ المحدود) — بلا حذفِ اختبارٍ
// ولا رفعِ حدِّ الستّين. المقيس: (١) المُرشِّحُ بلا جزءٍ يُمرِّرُ كلَّ شيء، وبجزءٍ يختارُ ثلثاً منفصلاً، والأجزاءُ الثلاثةُ
// تُغطّي القائمةَ بلا تكرار؛ (٢) قيمةٌ فاسدةٌ لا تُعطي قائمةً فارغة؛ (٣) حكمُ التجميعِ يسقطُ على كلِّ نقصٍ مسمّى؛
// (٤) بنيةُ `ci.yml`: ثلاثُ وظائفَ بخطواتٍ واحدةٍ حرفيّاً، والتجميعُ لا يُتخطّى، والحكمُ يحتاجُها كلَّها؛
// (٥) مُصنِّفُ الانجرافِ يعرفُ الأسماءَ الجديدةَ حرفاً ولا يعرفُ ما يُشبهُها.

import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

import {
  SHARD_INVALID_SENTINEL,
  filter,
  fullSuiteList,
  judgeShards,
  parseShard,
  selectShard,
  tapTotals,
} from '../../scripts/ci-test-shard.mjs';
import {
  CI_JOB_NAMES,
  classifyTriggerJobs,
  isSuiteJobName,
} from '../../scripts/check-scope-drift.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const SCRIPT = path.join(repoRoot, 'scripts', 'ci-test-shard.mjs');
const RAN_REPORTER = path.join(repoRoot, 'scripts', 'ci-test-ran-reporter.mjs');
const ci = parse(readFileSync(path.join(repoRoot, '.github', 'workflows', 'ci.yml'), 'utf8'));
const SHARD_JOBS = ['validate', 'validate-2', 'validate-3'];

const FILES = ['tests/a.test.mjs', 'tests/b.test.mjs', 'tests/c.test.mjs', 'tests/d.test.mjs'];
const okTap = '# tests 4\n# pass 4\n# fail 0\n# cancelled 0\n# skipped 0\n# todo 0\n';

test('CTS-1: بلا XUUX_TEST_SHARD (‏غائباً أو فارغاً) تمرُّ القائمةُ كلُّها كما هي', () => {
  const input = `${FILES.join('\n')}\n`;
  assert.equal(filter(input, {}).out, input);
  assert.equal(filter(input, { XUUX_TEST_SHARD: '' }).out, input);
  assert.deepEqual(parseShard(undefined), { ok: true, all: true });
});

test('CTS-2: الأجزاءُ الثلاثةُ منفصلةٌ وتُغطّي القائمةَ الحقيقيّةَ بلا تكرار', () => {
  const full = fullSuiteList(repoRoot);
  assert.ok(full.length > 300, `القائمة ${full.length}`);
  const parts = [1, 2, 3].map((k) => selectShard(full, k, 3));
  const union = parts.flat();
  assert.equal(union.length, full.length);
  assert.equal(new Set(union).size, full.length);
  assert.deepEqual([...union].sort(), [...full].sort());
  for (const p of parts) assert.ok(Math.abs(p.length - full.length / 3) < 1);
  assert.ok(!full.includes('tests/persistence/backup-restore.test.mjs'));
});

test('CTS-3: قيمةٌ فاسدةٌ ⇒ CI_TEST_SHARD_INVALID ومسارٌ غيرُ موجودٍ لا قائمةٌ فارغة', () => {
  for (const bad of ['0/3', '4/3', '1/0', 'x', '1/3 ', '1/17', '-1/3', '1//3']) {
    const r = filter(`${FILES.join('\n')}\n`, { XUUX_TEST_SHARD: bad });
    assert.equal(r.code, 2, bad);
    assert.equal(r.out, `${SHARD_INVALID_SENTINEL}\n`, bad);
    assert.match(r.err, /^CI_TEST_SHARD_INVALID/, bad);
  }
});

test('CTS-4: المُرشِّحُ عمليّةً: الجزءُ يُكتَبُ في الأثرِ نفسِه الذي يجري', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'xuux-cts4-'));
  try {
    const manifest = path.join(dir, 'm.txt');
    const r = spawnSync(process.execPath, [SCRIPT], {
      input: `${FILES.join('\n')}\n`,
      env: { ...process.env, XUUX_TEST_SHARD: '2/3', XUUX_TEST_SHARD_MANIFEST: manifest },
      encoding: 'utf8',
    });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, 'tests/b.test.mjs\n');
    assert.equal(readFileSync(manifest, 'utf8'), r.stdout);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('CTS-5: حكمُ التجميعِ يسقطُ على كلِّ نقصٍ مسمّى', () => {
  const good = [
    {
      label: 's1',
      files: ['tests/a.test.mjs', 'tests/d.test.mjs'],
      ran: ['tests/a.test.mjs', 'tests/d.test.mjs'],
      tap: okTap,
    },
    { label: 's2', files: ['tests/b.test.mjs'], ran: ['tests/b.test.mjs'], tap: okTap },
    { label: 's3', files: ['tests/c.test.mjs'], ran: ['tests/c.test.mjs'], tap: okTap },
  ];
  assert.equal(judgeShards(FILES, good, 3).ok, true);
  const [g0, g1, g2] = /** @type {[any, any, any]} */ (good);
  /** @type {Array<[string, any[]]>} */
  const bad = [
    ['جزءٌ غائب', good.slice(0, 2)],
    [
      'ملفٌّ في جزأين',
      [
        g0,
        {
          ...g1,
          files: ['tests/b.test.mjs', 'tests/a.test.mjs'],
          ran: ['tests/b.test.mjs', 'tests/a.test.mjs'],
        },
        g2,
      ],
    ],
    ['ملفٌّ لم يُسنَد', [g0, { ...g1, files: [], ran: [] }, g2]],
    [
      'ملفٌّ غريب',
      [
        g0,
        g1,
        {
          ...g2,
          files: ['tests/c.test.mjs', 'tests/z.test.mjs'],
          ran: ['tests/c.test.mjs', 'tests/z.test.mjs'],
        },
      ],
    ],
    ['TAP غائب', [g0, g1, { ...g2, tap: null }]],
    ['TAP بلا ملخّص', [g0, g1, { ...g2, tap: 'ok 1 - x\n' }]],
    ['fail', [g0, g1, { ...g2, tap: okTap.replace('# fail 0', '# fail 1') }]],
    ['cancelled', [g0, g1, { ...g2, tap: okTap.replace('# cancelled 0', '# cancelled 2') }]],
  ];
  for (const [label, shards] of bad) {
    const v = judgeShards(FILES, /** @type {any} */ (shards), 3);
    assert.equal(v.ok, false, label);
    assert.equal(v.code, 'CI_TEST_SHARDS_INCOMPLETE', label);
  }
  assert.deepEqual(tapTotals(`${okTap}${okTap}`).blocks, 2);
});

test('CTS-6: `verify` عمليّةً على آثارٍ مُصطنَعة: كاملةٌ تنجح، وناقصةٌ تسقط، ومُدخَلٌ فاسدٌ 2', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'xuux-cts6-'));
  try {
    const full = fullSuiteList(repoRoot);
    for (const k of [1, 2, 3]) {
      const d = path.join(dir, `ci-tests-tap-v${k}`);
      mkdirSync(d);
      writeFileSync(path.join(d, 'ci-tests-files.txt'), selectShard(full, k, 3).join('\n') + '\n');
      writeFileSync(path.join(d, 'ci-tests-ran.txt'), selectShard(full, k, 3).join('\n') + '\n');
      writeFileSync(path.join(d, 'ci-tests.tap'), okTap);
    }
    const run = (/** @type {string[]} */ args) =>
      spawnSync(process.execPath, [SCRIPT, 'verify', ...args], { cwd: repoRoot, encoding: 'utf8' });
    const ok = run(['--of', '3', '--dir', dir]);
    assert.equal(ok.status, 0, ok.stdout + ok.stderr);
    assert.match(ok.stdout, /CI_TEST_SHARDS_COMPLETE/);
    rmSync(path.join(dir, 'ci-tests-tap-v3'), { recursive: true });
    const missing = run(['--of', '3', '--dir', dir]);
    assert.equal(missing.status, 1);
    assert.match(missing.stdout, /CI_TEST_SHARDS_INCOMPLETE/);
    assert.equal(run(['--of', '3', '--dir', path.join(dir, 'nope')]).status, 2);
    assert.equal(run(['--dir', dir]).status, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('CTS-7: ثلاثُ وظائفَ بخطواتٍ وخدماتٍ وبيئةٍ واحدةٍ حرفيّاً، وسقفُ 60 لكلٍّ منها، ولا مصفوفة', () => {
  const [first, ...rest] = SHARD_JOBS.map((k) => ci.jobs[k]);
  for (const j of rest) {
    assert.deepEqual(j.steps, first.steps);
    assert.deepEqual(j.services, first.services);
    assert.deepEqual(j.env, first.env);
  }
  for (const k of SHARD_JOBS) {
    assert.equal(ci.jobs[k]['timeout-minutes'], 60, k);
    assert.ok(!('strategy' in ci.jobs[k]), k);
    assert.ok(!('if' in ci.jobs[k]), `${k} لا تُتخطّى بشرط`);
  }
  assert.deepEqual(
    SHARD_JOBS.map((k) => ci.jobs[k].name),
    [CI_JOB_NAMES.suite, ...CI_JOB_NAMES.suiteShards],
  );
  const tests = first.steps.find((/** @type {any} */ s) => s.id === 'tests');
  assert.equal(tests.run, 'npm test | tee "$RUNNER_TEMP/ci-tests.tap"');
  assert.equal(
    tests.env.XUUX_TEST_SHARD,
    "${{ github.job == 'validate-3' && '3/3' || github.job == 'validate-2' && '2/3' || '1/3' }}",
  );
  assert.equal(tests.env.XUUX_TEST_SHARD_MANIFEST, '${{ runner.temp }}/ci-tests-files.txt');
  assert.equal(tests.env.XUUX_TEST_RAN_MANIFEST, '${{ runner.temp }}/ci-tests-ran.txt');
  // لا خطوةَ في الحزمةِ تُتخطّى بحسبِ الجزء: لا ذكرَ لـ`github.job` في أيِّ `if`.
  for (const s of first.steps)
    assert.ok(!String(s.if ?? '').includes('github.job'), String(s.name));
});

test('CTS-8: التجميعُ يحتاجُ الأجزاءَ الثلاثةَ ولا يُتخطّى، والحكمُ المطلوبُ يحتاجُها والتجميعَ', () => {
  const merge = ci.jobs['tests-merge'];
  assert.equal(merge.name, CI_JOB_NAMES.shardMerge);
  assert.deepEqual(merge.needs, SHARD_JOBS);
  assert.equal(merge.if, 'always()');
  const verify = merge.steps.find((/** @type {any} */ s) => String(s.run ?? '').includes('verify'));
  assert.equal(
    verify.run,
    'node scripts/ci-test-shard.mjs verify --of 3 --dir "$RUNNER_TEMP/shards"',
  );
  const dl = merge.steps.find((/** @type {any} */ s) =>
    String(s.uses ?? '').startsWith('actions/download-artifact@'),
  );
  assert.equal(dl.with.pattern, 'ci-tests-tap-*');
  const gate = ci.jobs['quality-gate'];
  for (const k of [...SHARD_JOBS, 'tests-merge', 'tpm-sim']) assert.ok(gate.needs.includes(k), k);
});

test('CTS-9: مُصنِّفُ الانجرافِ يعرفُ الأسماءَ حرفاً — وسقوطُ اختباراتِ جزءٍ مؤهَّلٌ، وسقوطُ التجميعِ وحدَه لا', () => {
  assert.equal(isSuiteJobName(CI_JOB_NAMES.suite), true);
  for (const n of CI_JOB_NAMES.suiteShards) assert.equal(isSuiteJobName(n), true);
  for (const n of [
    `${CI_JOB_NAMES.suite} (1)`,
    `${CI_JOB_NAMES.suite} — الجزء 4 من 3 (WL-745)`,
    `${CI_JOB_NAMES.suite} `,
    '',
  ]) {
    assert.equal(isSuiteJobName(n), false, n);
  }
  const job = (
    /** @type {string} */ name,
    /** @type {string} */ conclusion,
    /** @type {any[]} */ steps = [],
  ) => ({
    name,
    conclusion,
    steps,
  });
  const shardFail = classifyTriggerJobs({
    jobs: [
      job(CI_JOB_NAMES.suite, 'success'),
      job(
        String(CI_JOB_NAMES.suiteShards[0]),
        'failure',
        /** @type {any} */ ([{ name: 'الاختبارات', conclusion: 'failure' }]),
      ),
      job(String(CI_JOB_NAMES.suiteShards[1]), 'success'),
      job(
        CI_JOB_NAMES.shardMerge,
        'failure',
        /** @type {any} */ ([{ name: 'حكم التجميع', conclusion: 'failure' }]),
      ),
      job(
        CI_JOB_NAMES.requiredGate,
        'failure',
        /** @type {any} */ ([{ name: CI_JOB_NAMES.verdictStep, conclusion: 'failure' }]),
      ),
    ],
  });
  assert.equal(shardFail.eligible, true, shardFail.reason);
  const mergeOnly = classifyTriggerJobs({
    jobs: [
      job(CI_JOB_NAMES.suite, 'success'),
      job(
        CI_JOB_NAMES.shardMerge,
        'failure',
        /** @type {any} */ ([{ name: 'حكم التجميع', conclusion: 'failure' }]),
      ),
    ],
  });
  assert.equal(mergeOnly.eligible, false);
  assert.match(mergeOnly.reason, /SCOPE_DRIFT_NO_SELF_FAILURE/);
  const lookalike = classifyTriggerJobs({
    jobs: [
      job(
        `${CI_JOB_NAMES.suite} (2)`,
        'failure',
        /** @type {any} */ ([{ name: 'الاختبارات', conclusion: 'failure' }]),
      ),
    ],
  });
  assert.equal(lookalike.eligible, false);
  assert.match(lookalike.reason, /SCOPE_DRIFT_FOREIGN_TRIGGER/);
});

test('CTS-10: المرورُ الكاملُ لا يكتبُ الأثر، والأثرُ لا يُكتَبُ فوقَه (‏تشغيلة CI ‏51217051434)', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'xuux-cts10-'));
  try {
    const manifest = path.join(dir, 'm.txt');
    const input = `${FILES.join('\n')}\n`;
    // ما حدثَ في CI: اختبارٌ داخلَ الجزءِ 2 استدعى المُرشِّحَ بلا جزءٍ والأثرُ موروثٌ فكتبَ القائمةَ كلَّها.
    assert.equal(
      filter(input, { XUUX_TEST_SHARD: '', XUUX_TEST_SHARD_MANIFEST: manifest }).code,
      0,
    );
    assert.equal(existsSync(manifest), false, 'المرورُ الكاملُ لا يكتبُ أثرَ جزء');
    const first = filter(input, { XUUX_TEST_SHARD: '2/3', XUUX_TEST_SHARD_MANIFEST: manifest });
    assert.equal(first.code, 0);
    assert.equal(readFileSync(manifest, 'utf8'), 'tests/b.test.mjs\n');
    const again = filter(input, { XUUX_TEST_SHARD: '1/3', XUUX_TEST_SHARD_MANIFEST: manifest });
    assert.equal(again.code, 2);
    assert.match(again.err, /CI_TEST_SHARD_MANIFEST_EXISTS/);
    assert.equal(
      again.out,
      'tests/__XUUX_TEST_SHARD_INVALID__.test.mjs\n',
      'الملفُّ الحارسُ لا قائمةٌ',
    );
    assert.equal(readFileSync(manifest, 'utf8'), 'tests/b.test.mjs\n', 'الأثرُ الأوّلُ باقٍ');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('CTS-11: «جرى مرّةً» يُقاسُ بما جرى لا بما أُسنِد (‏مراجعةُ #17 على e1fb4ade)', () => {
  const g = [
    {
      label: 's1',
      files: ['tests/a.test.mjs', 'tests/d.test.mjs'],
      ran: ['tests/a.test.mjs', 'tests/d.test.mjs'],
      tap: okTap,
    },
    { label: 's2', files: ['tests/b.test.mjs'], ran: ['tests/b.test.mjs'], tap: okTap },
    { label: 's3', files: ['tests/c.test.mjs'], ran: ['tests/c.test.mjs'], tap: okTap },
  ];
  assert.equal(judgeShards(FILES, g, 3).ok, true);
  const [g0, g1, g2] = /** @type {[any, any, any]} */ (g);
  /** @type {Array<[string, any[], RegExp]>} */
  const bad = [
    ['لا قائمةَ لما جرى', [g0, { ...g1, ran: null }, g2], /CI_TEST_RAN_MISSING/],
    [
      'أُسنِدَ ولم يجرِ',
      [{ ...g0, ran: ['tests/a.test.mjs'] }, g1, g2],
      /أُسنِدَ ولم يجرِ: tests\/d\.test\.mjs/,
    ],
    [
      'جرى ولم يُسنَد',
      [g0, g1, { ...g2, ran: ['tests/c.test.mjs', 'tests/a.test.mjs'] }],
      /جرى ولم يُسنَد: tests\/a\.test\.mjs/,
    ],
    ['قائمةٌ فارغة', [g0, g1, { ...g2, ran: [] }], /CI_TEST_RAN_MISMATCH/],
  ];
  for (const [label, shards, re] of bad) {
    const v = judgeShards(FILES, /** @type {any} */ (shards), 3);
    assert.equal(v.ok, false, label);
    assert.equal(v.code, 'CI_TEST_SHARDS_INCOMPLETE', label);
    assert.match(v.lines.join('\n'), re, label);
  }
});

test('CTS-12: المُبلِّغُ عمليّةً: يسجّلُ الملفَّ الفارغَ والمتخطّى والمنهار، ولا يكتبُ بلا متغيّر، ولا فوقَ أثرٍ موجود', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'xuux-cts12-'));
  try {
    writeFileSync(path.join(dir, 'a.test.mjs'), '\n');
    writeFileSync(
      path.join(dir, 'b.test.mjs'),
      "import t from 'node:test';\nt.skip('x', () => {});\n",
    );
    writeFileSync(path.join(dir, 'c.test.mjs'), "throw new Error('boom');\n");
    writeFileSync(path.join(dir, 'd.test.mjs'), "import t from 'node:test';\nt('ok', () => {});\n");
    // ‏تشغيلة CI ‏51239661544: اختبارٌ يُعرِّفُه مساعدٌ يُنسَبُ إلى ملفِّ الدخولِ لا إلى المساعد.
    mkdirSync(path.join(dir, 'h'));
    writeFileSync(
      path.join(dir, 'h', 'suite.mjs'),
      "import t from 'node:test';\nexport const def = () => t('from-helper', () => {});\n",
    );
    writeFileSync(path.join(dir, 'e.test.mjs'), "import { def } from './h/suite.mjs';\ndef();\n");
    const out = path.join(dir, 'ran.txt');
    // `NODE_TEST_CONTEXT` الموروثُ يجعلُ `node --test` المتداخلَ عمليّةً فرعيّةً تُرسلُ أحداثَها للأب بلا مُبلِّغاتِها.
    const { NODE_TEST_CONTEXT: _ctx, ...childEnv } = process.env;
    const run = (/** @type {string} */ ran) =>
      spawnSync(
        process.execPath,
        [
          '--test',
          '--test-reporter=tap',
          '--test-reporter-destination=stdout',
          `--test-reporter=${RAN_REPORTER}`,
          '--test-reporter-destination=stdout',
          'a.test.mjs',
          'b.test.mjs',
          'c.test.mjs',
          'd.test.mjs',
          'e.test.mjs',
        ],
        { cwd: dir, encoding: 'utf8', env: { ...childEnv, XUUX_TEST_RAN_MANIFEST: ran } },
      );
    const first = run(out);
    assert.equal(first.status, 1, 'c ينهارُ فيسقطُ التشغيل');
    assert.equal(
      readFileSync(out, 'utf8'),
      'a.test.mjs\nb.test.mjs\nc.test.mjs\nd.test.mjs\ne.test.mjs\n',
    );
    assert.match(first.stdout, /^TAP version 13$/m, 'TAP باقٍ على stdout');
    const again = run(out);
    assert.notEqual(again.status, 0);
    assert.match(again.stderr, /CI_TEST_RAN_MANIFEST_EXISTS/);
    assert.equal(
      readFileSync(out, 'utf8'),
      'a.test.mjs\nb.test.mjs\nc.test.mjs\nd.test.mjs\ne.test.mjs\n',
      'الأثرُ الأوّلُ باقٍ',
    );
    rmSync(out);
    run('');
    assert.equal(existsSync(out), false, 'بلا متغيّرٍ لا أثر');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

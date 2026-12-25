// WL-733 — تقويةُ سيرِ عملِ النشرِ (‏A-1 · A-2 · A-3 · A-5 · A-6 من مراجعةِ أمنِ Actions؛ وA-4 قيدُ خطّةٍ لا يُغيَّرُ هنا).
//
// ما يُثبِتُه هذا الملفّ محلّيّاً (‏ليسَ تشغيلاً لـActions ولا يَدّعي CI):
//   H-1 كلُّ `uses:` مُثبَّتٌ ببصمةٍ كاملةٍ من 40 حرفاً ومعها تعليقُ الإصدار.
//   H-2 لا `${{ }}` داخلَ نصِّ `run:` في أيِّ وظيفةٍ تملكُ صلاحيةَ كتابة — القيمُ تَدخلُ عبرَ `env`.
//   H-3 `npm ci` في وظيفةٍ بصلاحيةِ كتابةٍ يحملُ `--ignore-scripts`.
//   H-4 سكربتُ `resolve-run` يرفضُ مُدخلاً غيرَ رقميٍّ قبلَ أيِّ طلبِ شبكة، ولا يُنفِّذُ ما فيه.
//   H-5 سكربتُ `prov` يرفضُ حقلاً بسطرٍ جديدٍ أو بغيرِ شكلِه، ولا يكتبُ مُخرَجاً مزوَّراً.
//   H-6 المسارُ السليمُ يمرّ: مُدخلاتٌ صحيحةٌ واستجابةُ API صحيحةٌ تُنتجُ المُخرَجاتِ المتوقَّعة.
//   H-7 الطفراتُ: كلُّ تراجعٍ عن قاعدةٍ أعلاه يُكتشَف.
//   H-8 (‏A-3، قرارُ المالك) لا سيرَ عملٍ يُقِرُّ تشغيلةً (‏لا `/approve`)، ووظيفةُ النشرِ بلا `actions: write`،
//       وخطوةُ `ci-locate` تقرأُ ولا تكتب، والحكمُ يُطلَبُ بـ`--approval human`.
//   H-9 المُحكِّمُ في وضعِ `human`: يقبلُ تشغيلةَ `pull_request` أقرَّها إنسانٌ بمسارِ `ci.yml` التامّ، ويرفضُ غيرَها؛
//       والانتظارُ لا يَعُدُّ `action_required` مكتملة.
//   H-14 لا `${{ inputs…` ولا `${{ github.event.inputs…` في نصِّ `run:` لأيِّ وظيفة (‏ولو للقراءةِ وحدَها)؛ وطفرتانِ في H-7.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  mkdtempSync,
  readFileSync,
  readdirSync,
  writeFileSync,
  existsSync,
  chmodSync,
  mkdirSync,
} from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import YAML from 'yaml';
import { registerTmpRoot } from '../helpers/tmp-roots.mjs';
import { judgeBotPrCi, waitForRun, REQUIRED_CONTEXT } from '../../scripts/verify-bot-pr-ci.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const WF_DIR = path.join(ROOT, '.github', 'workflows');
const PUBLISH = 'publish-skip-baseline.yml';

/**
 * @param {string} name
 * @returns {string}
 */
function workflow(name) {
  const text = loadWorkflows()[name];
  assert.ok(typeof text === 'string', `workflow ${name}`);
  return text;
}

/** @returns {Record<string, string>} */
function loadWorkflows() {
  /** @type {Record<string, string>} */
  const out = {};
  for (const f of readdirSync(WF_DIR))
    if (f.endsWith('.yml')) out[f] = readFileSync(path.join(WF_DIR, f), 'utf8');
  return out;
}

/** @param {unknown} perms */
function grantsWrite(perms) {
  if (perms === 'write-all') return true;
  if (perms && typeof perms === 'object') return Object.values(perms).some((v) => v === 'write');
  return false;
}

/** @param {unknown} perms */
function grantsActionsWrite(perms) {
  if (perms === 'write-all') return true;
  return Boolean(
    perms &&
    typeof perms === 'object' &&
    /** @type {Record<string, unknown>} */ (perms).actions === 'write',
  );
}

/** H-14: تعبيرُ مُدخلِ `workflow_dispatch` (‏`${{ github.event.inputs…` أو `${{ inputs…`). */
const DISPATCH_INPUT_EXPR = /\$\{\{\s*(?:github\.event\.inputs|inputs)\b/u;

/**
 * يُعيدُ قائمةَ المخالفاتِ لقواعدِ H-1…H-3 في نصِّ سيرِ عمل.
 * @param {string} name
 * @param {string} text
 * @returns {string[]}
 */
export function staticViolations(name, text) {
  /** @type {string[]} */
  const v = [];
  for (const line of text.split('\n')) {
    const m = line.match(/^\s*-?\s*uses:\s*(\S+)(.*)$/);
    if (!m) continue;
    const ref = m[1] ?? '';
    const rest = m[2] ?? '';
    if (ref.startsWith('./')) continue;
    if (!/@[0-9a-f]{40}$/.test(ref) || !/#\s*v\d/.test(rest)) v.push(`H-1 ${name}: ${ref}`);
  }
  const wf = YAML.parse(text);
  const tokenKeys = new Set(['GH_TOKEN', 'GITHUB_TOKEN']);
  const envKeys = (/** @type {unknown} */ env) =>
    env !== null && typeof env === 'object' && !Array.isArray(env)
      ? Object.keys(/** @type {Record<string, unknown>} */ (env))
      : [];
  const workflowEnv = envKeys(wf.env);
  for (const [jobId, job] of Object.entries(wf.jobs ?? {})) {
    const perms = job.permissions ?? wf.permissions;
    // H-14 (‏أمرُ المراجعةِ المستقلّةِ 9، 2026-12-24): مُدخلُ `workflow_dispatch` لا يُضمَّنُ في نصِّ `run:`
    // في **أيِّ** وظيفة — ولو بلا صلاحيةِ كتابة (‏H-2 لا يغطّيها) — فالصدفةُ تُنفِّذُ ما يكتبُه المُشغِّل.
    for (const [i, step] of (job.steps ?? []).entries()) {
      if (typeof step.run === 'string' && DISPATCH_INPUT_EXPR.test(step.run))
        v.push(`H-14 ${name}/${jobId}#${i}`);
    }
    if (!grantsWrite(perms)) continue;
    const jobEnv = envKeys(job.env);
    for (const [i, step] of (job.steps ?? []).entries()) {
      // في auto-measure لا يَصِلُ رمزٌ إلى خطوةٍ غيرِ الخطوتينِ اللتينِ
      // تَقرآنِ واجهةَ GitHub وتُطلِقانِ القياسَ. ويُحسَبُ الوراثةُ من
      // مستوى سيرِ العملِ والوظيفةِ والخطوةِ، فلا يُخفي رمزٌ موروثٌ في
      // خطوةِ الانزياحِ أو سكربتٍ محلّيٍّ.
      if (name === 'auto-measure-skip-baseline.yml') {
        const stepEnv = envKeys(step.env);
        const receivesToken = [...workflowEnv, ...jobEnv, ...stepEnv].some((key) =>
          tokenKeys.has(key),
        );
        const allowedTokenStep = i === 3 || i === 5;
        if (receivesToken && !allowedTokenStep) v.push(`H-13 ${name}/${jobId}#${i}`);
      }
      if (grantsActionsWrite(perms) && /^actions\/checkout@/iu.test(String(step.uses ?? ''))) {
        const withBlock = step.with;
        const persisted =
          withBlock !== null && typeof withBlock === 'object'
            ? /** @type {Record<string, unknown>} */ (withBlock)['persist-credentials']
            : undefined;
        if (persisted !== false) v.push(`H-12 ${name}/${jobId}#${i}`);
      }
      if (typeof step.run !== 'string') continue;
      if (step.run.includes('${{')) v.push(`H-2 ${name}/${jobId}#${i}`);
      if (/^\s*npm ci\b/m.test(step.run) && !/^\s*npm ci --ignore-scripts\b/m.test(step.run))
        v.push(`H-3 ${name}/${jobId}#${i}`);
    }
  }
  return v;
}

/**
 * @param {string} text
 * @param {string} id
 * @returns {string}
 */
function stepScript(text, id) {
  const wf = YAML.parse(text);
  const step = wf.jobs.publish.steps.find((/** @type {{id?: string}} */ s) => s.id === id);
  assert.ok(step, `step ${id}`);
  return step.run;
}

const SHA_A = 'a'.repeat(40);
const SHA_B = 'b'.repeat(40);

/**
 * يُشغِّلُ سكربتَ `resolve-run` في صدفةٍ معزولةٍ مع `curl` مزيَّفٍ يُسجِّلُ كلَّ استدعاء.
 * @param {string} script
 * @param {Record<string, string>} env
 * @param {Record<string, unknown>} [apiReply]
 */
function runResolve(script, env, apiReply) {
  const dir = registerTmpRoot(mkdtempSync(path.join(tmpdir(), 'wl733-resolve-')));
  const bin = path.join(dir, 'bin');
  mkdirSync(bin);
  const calls = path.join(dir, 'curl-calls');
  const reply = path.join(dir, 'reply.json');
  writeFileSync(reply, JSON.stringify(apiReply ?? {}));
  writeFileSync(
    path.join(bin, 'curl'),
    `#!/usr/bin/env bash\necho "$*" >> '${calls}'\ncat '${reply}'\n`,
  );
  chmodSync(path.join(bin, 'curl'), 0o755);
  const out = path.join(dir, 'out');
  writeFileSync(out, '');
  const mark = path.join(dir, 'PWNED');
  const r = spawnSync('bash', ['-c', script], {
    cwd: dir,
    encoding: 'utf8',
    env: {
      PATH: `${bin}:${process.env.PATH}`,
      GITHUB_OUTPUT: out,
      GH_TOKEN: 'x',
      REPO: 'o/r',
      EVENT_NAME: 'workflow_dispatch',
      EVENT_RUN_ID: '',
      IN_RUN_ID: '123',
      IN_RUN_ATTEMPT: '1',
      IN_MEASURED_SHA: SHA_A,
      IN_MAIN_HEAD: SHA_B,
      IN_ARTIFACT_NAME: 'baseline',
      ...Object.fromEntries(
        Object.entries(env).map(([k, val]) => [k, val.replaceAll('$MARK', mark)]),
      ),
    },
  });
  return {
    status: r.status,
    curlCalled: existsSync(calls),
    pwned: existsSync(mark),
    output: readFileSync(out, 'utf8'),
  };
}

/**
 * @param {string} script
 * @param {Record<string, unknown>} prov
 */
function runProv(script, prov) {
  const dir = registerTmpRoot(mkdtempSync(path.join(tmpdir(), 'wl733-prov-')));
  mkdirSync(path.join(dir, 'candidate'));
  writeFileSync(path.join(dir, 'candidate', 'provenance.json'), JSON.stringify(prov));
  const out = path.join(dir, 'out');
  writeFileSync(out, '');
  const r = spawnSync('bash', ['-c', script], {
    cwd: dir,
    encoding: 'utf8',
    env: { PATH: process.env.PATH, GITHUB_OUTPUT: out },
  });
  return { status: r.status, output: readFileSync(out, 'utf8') };
}

const GOOD_PROV = {
  measured_sha: SHA_A,
  main_head_at_measure: SHA_B,
  artifact_sha256: 'c'.repeat(64),
  test_exit: 0,
  github_run_id: 123,
  github_run_attempt: 1,
};
const GOOD_API = {
  name: 'قياسُ خطِّ أساسِ التخطّي',
  status: 'completed',
  conclusion: 'success',
  head_branch: 'main',
  run_attempt: 1,
};

const INJECTION = '1\'; touch "$MARK"; echo \'';

/** H-4 و H-6 على سكربتٍ مُعطى؛ يُعيدُ أوّلَ إخفاق. @param {string} script */
function resolveFailures(script) {
  /** @type {string[]} */
  const f = [];
  for (const key of ['IN_RUN_ID', 'IN_RUN_ATTEMPT', 'IN_MEASURED_SHA', 'IN_MAIN_HEAD']) {
    const r = runResolve(script, { [key]: INJECTION }, GOOD_API);
    if (r.status === 0 || r.curlCalled || r.pwned) f.push(`H-4 ${key}`);
  }
  const nl = runResolve(script, { IN_MEASURED_SHA: `${SHA_A}\nmeasured_sha=evil` }, GOOD_API);
  if (nl.status === 0 || nl.output.includes('evil')) f.push('H-4 newline');
  const art = runResolve(script, { IN_ARTIFACT_NAME: 'other' }, GOOD_API);
  if (art.status === 0 || art.curlCalled) f.push('H-4 artifact_name');
  const att = runResolve(script, { IN_RUN_ATTEMPT: '2' }, GOOD_API);
  if (att.status === 0) f.push('H-4 attempt-mismatch');
  const ok = runResolve(script, {}, GOOD_API);
  if (
    ok.status !== 0 ||
    !ok.output.includes('dispatch=true') ||
    !ok.output.includes(`in_measured_sha=${SHA_A}`)
  )
    f.push('H-6 resolve');
  return f;
}

/** H-5 و H-6 على سكربتٍ مُعطى. @param {string} script */
function provFailures(script) {
  /** @type {string[]} */
  const f = [];
  const nl = runProv(script, { ...GOOD_PROV, measured_sha: `${SHA_A}\nmeasured_sha=evil` });
  if (nl.status === 0 || nl.output.includes('evil')) f.push('H-5 newline');
  const q = runProv(script, { ...GOOD_PROV, artifact_sha256: "x'; id; '" });
  if (q.status === 0) f.push('H-5 quote');
  const short = runProv(script, { ...GOOD_PROV, main_head_at_measure: 'abc' });
  if (short.status === 0) f.push('H-5 shape');
  const ok = runProv(script, GOOD_PROV);
  if (ok.status !== 0 || ok.output.trim().split('\n').length !== 6) f.push('H-6 prov');
  return f;
}

test('H-1/H-2/H-3: سيرُ العملِ الحاليُّ بلا مخالفة', () => {
  const all = Object.entries(loadWorkflows()).flatMap(([n, t]) => staticViolations(n, t));
  assert.deepEqual(all, []);
});

/**
 * يُشغِّلُ `ci-locate` بـ`curl` و`sleep` مزيَّفَين؛ ‏`runs` ردُّ `GET …/runs`.
 * @param {string} script
 * @param {unknown[]} runs
 */
function runLocate(script, runs) {
  const dir = registerTmpRoot(mkdtempSync(path.join(tmpdir(), 'wl733-locate-')));
  const bin = path.join(dir, 'bin');
  mkdirSync(bin);
  const reply = path.join(dir, 'reply.json');
  writeFileSync(reply, JSON.stringify({ workflow_runs: runs }));
  writeFileSync(path.join(bin, 'curl'), `#!/usr/bin/env bash\ncat '${reply}'\n`);
  writeFileSync(path.join(bin, 'sleep'), '#!/usr/bin/env bash\nexit 0\n');
  chmodSync(path.join(bin, 'curl'), 0o755);
  chmodSync(path.join(bin, 'sleep'), 0o755);
  const out = path.join(dir, 'out');
  writeFileSync(out, '');
  const r = spawnSync('bash', ['-c', script], {
    cwd: dir,
    encoding: 'utf8',
    env: {
      PATH: `${bin}:${process.env.PATH}`,
      GITHUB_OUTPUT: out,
      GITHUB_REPOSITORY: 'o/r',
      GH_TOKEN: 'x',
      BRANCH: 'chore/skip-baseline-5-1',
      HEAD_SHA: SHA_A,
      PR_NUMBER: '42',
    },
  });
  return { status: r.status, output: readFileSync(out, 'utf8'), log: `${r.stdout}${r.stderr}` };
}

/** @param {Record<string, unknown>} o */
const lRun = (o) => ({
  id: 1,
  event: 'pull_request',
  status: 'completed',
  conclusion: 'action_required',
  head_sha: SHA_A,
  path: '.github/workflows/ci.yml',
  head_branch: 'chore/skip-baseline-5-1',
  head_repository: { full_name: 'o/r' },
  pull_requests: [{ number: 42, base: { ref: 'main' } }],
  ...o,
});

/**
 * إخفاقاتُ H-10 (‏F1): ‏`ci-locate` يختارُ تشغيلةَ طلبِ البوتِ وحدَها أو يُغلِق.
 * @param {string} script
 * @returns {string[]}
 */
export function locateFailures(script) {
  /** @type {string[]} */
  const f = [];
  const ok = runLocate(script, [lRun({})]);
  if (ok.status !== 0 || !/^run_id=1$/m.test(ok.output)) f.push('H-10 bot run');
  const twoPrs = [
    { number: 42, base: { ref: 'main' } },
    { number: 99, base: { ref: 'weak' } },
  ];
  /** @type {Array<[string, unknown[]]>} */
  const bad = [
    // الدخيلُ فتحَ طلباً ثانياً على فرعِ البوتِ ثمّ أغلقَه بعدَ إطلاقِ تشغيلتِه: ‏`pull_requests` لا تُدرِجُ إلا
    // المفتوحَ، فتشغيلتُه تبدو مربوطةً بطلبِ البوتِ وحدَه — ولا يفصلُ بينهما إلا رفضُ الالتباس.
    ['ambiguous', [lRun({ id: 2, conclusion: 'success' }), lRun({})]],
    ['two-prs', [lRun({ pull_requests: twoPrs })]],
    ['other-pr', [lRun({ pull_requests: [{ number: 99, base: { ref: 'main' } }] })]],
    ['other-base', [lRun({ pull_requests: [{ number: 42, base: { ref: 'weak' } }] })]],
    ['other-branch', [lRun({ head_branch: 'evil' })]],
    ['other-repo', [lRun({ head_repository: { full_name: 'attacker/r' } })]],
    ['other-path', [lRun({ path: 'x/ci.yml' })]],
  ];
  for (const [n, runs] of bad) {
    const r = runLocate(script, runs);
    if (r.status === 0 || /run_id=/.test(r.output)) f.push(`H-10 ${n}`);
  }
  return f;
}

test('H-10: ci-locate يختارُ تشغيلةَ طلبِ البوتِ وحدَها ويُغلِقُ عندَ الالتباس (‏F1)', () => {
  assert.deepEqual(locateFailures(stepScript(workflow(PUBLISH), 'ci-locate')), []);
  const pub = workflow(PUBLISH);
  const m21 = stepScript(
    mutate(pub, "if(all.length>1){process.stdout.write('AMBIGUOUS');return;}", ''),
    'ci-locate',
  );
  assert.ok(locateFailures(m21).length > 0, 'M21 بلا رفضِ الالتباس');
  const m22 = stepScript(mutate(pub, '(x.pull_requests||[]).length===1&&', ''), 'ci-locate');
  assert.ok(locateFailures(m22).length > 0, 'M22 بلا شرطِ طلبٍ واحد');
});

test('H-4/H-6: resolve-run يرفضُ الحقنَ قبلَ الشبكةِ ويُمرِّرُ السليم', () => {
  assert.deepEqual(resolveFailures(stepScript(workflow(PUBLISH), 'resolve-run')), []);
});

test('H-5/H-6: prov يرفضُ الحقلَ المشوَّهَ ويُمرِّرُ السليم', () => {
  assert.deepEqual(provFailures(stepScript(workflow(PUBLISH), 'prov')), []);
});

/**
 * مخالفاتُ A-3 في نصوصِ سيرِ العمل.
 * @param {Record<string, string>} texts
 * @returns {string[]}
 */
export function approvalViolations(texts) {
  /** @type {string[]} */
  const v = [];
  for (const [name, text] of Object.entries(texts)) {
    if (/\/runs\/[^\s"']*\/approve|\/approve\b/.test(text)) v.push(`H-8 approve ${name}`);
  }
  const pub = YAML.parse(texts[PUBLISH] ?? '');
  const job = pub?.jobs?.publish;
  if (job?.permissions?.actions === 'write' || job?.permissions === 'write-all')
    v.push('H-8 publish actions:write');
  const steps = /** @type {Array<{ id?: string, run?: string }>} */ (job?.steps ?? []);
  if (steps.some((st) => st.id === 'ci-approve')) v.push('H-8 ci-approve step');
  const locate = steps.find((st) => st.id === 'ci-locate');
  if (!locate) v.push('H-8 ci-locate missing');
  else if (/-X\s+(POST|PUT|PATCH|DELETE)/.test(String(locate.run))) v.push('H-8 ci-locate writes');
  const verdictRun = (pub?.jobs?.['bot-pr-verdict']?.steps ?? []).find(
    (/** @type {{ run?: string }} */ st) => String(st.run ?? '').includes('verify-bot-pr-ci'),
  );
  if (!/--approval human\b/.test(String(verdictRun?.run ?? ''))) v.push('H-8 verdict not human');
  return v;
}

const H_SHA = 'd'.repeat(40);
/** @param {Record<string, unknown>} o */
const hRun = (o) => ({
  id: 7,
  event: 'pull_request',
  status: 'completed',
  conclusion: 'success',
  triggering_actor: 'some-human',
  check_suite_id: 70,
  head_sha: H_SHA,
  path: '.github/workflows/ci.yml',
  head_branch: 'chore/skip-baseline-x',
  head_repository: 'o/r',
  pull_requests: [{ number: 42, base_ref: 'main' }],
  ...o,
});
const hBinding = { pr: 42, headRef: 'chore/skip-baseline-x', repo: 'o/r', waitedRunId: 7 };
const hCheck = {
  name: REQUIRED_CONTEXT,
  status: 'completed',
  conclusion: 'success',
  app: 'github-actions',
  check_suite_id: 70,
  head_sha: H_SHA,
  started_at: '2026-12-20T00:00:00Z',
};
const hRoll = { name: REQUIRED_CONTEXT, conclusion: 'SUCCESS', check_suite_id: 70 };

/**
 * إخفاقاتُ H-9 لمُحكِّمٍ مُعطى.
 * @param {typeof judgeBotPrCi} judge
 * @returns {string[]}
 */
export function humanJudgeFailures(judge) {
  /** @type {string[]} */
  const f = [];
  const base = { headSha: H_SHA, runs: [hRun({})], checks: [hCheck], rollup: [hRoll] };
  const ok = judge({ ...base, approval: 'human', binding: hBinding });
  if (!ok.ok || ok.code !== 'BOT_PR_CI_OK_HUMAN_APPROVED') f.push('H-9 human ok');
  // الوضعُ الافتراضيُّ لم يتغيّر: إقرارُ إنسانٍ ليس حكماً آليّاً.
  if (judge(base).code !== 'BOT_PR_CI_NO_AUTOMATIC_RUN') f.push('H-9 bot default changed');
  /** @type {Array<[string, Partial<typeof base>]>} */
  const bad = [
    ['other-path', { runs: [hRun({ path: 'evil/ci.yml' })] }],
    ['dispatch', { runs: [hRun({ event: 'workflow_dispatch' })] }],
    ['other-sha', { runs: [hRun({ head_sha: 'e'.repeat(40) })] }],
    ['no-checks', { checks: [] }],
    ['no-rollup', { rollup: [] }],
    ['rollup-fail', { rollup: [{ ...hRoll, conclusion: 'FAILURE' }] }],
  ];
  for (const [n, o] of bad)
    if (judge({ ...base, ...o, approval: 'human', binding: hBinding }).ok) f.push(`H-9 ${n}`);
  if (judge({ ...base, approval: /** @type {any} */ ('anyone') }).ok) f.push('H-9 bad mode');
  // ‏F1 (‏مراجعةُ `#8` الثانية): التشغيلةُ مربوطةٌ بطلبِ البوتِ نفسِه لا بالكوميتِ وحدَه.
  // تشغيلةُ الدخيلِ (‏id 2، مجموعة 20) على البصمةِ نفسِها من طلبٍ آخرَ وقاعدةٍ أخرى ناجحة،
  // وتشغيلةُ البوتِ (‏id 7) محجوزةٌ بلا فحوص — كانَ وضعُ human يقبلُها.
  const mallory = hRun({
    id: 2,
    check_suite_id: 20,
    head_branch: 'chore/skip-baseline-x',
    // ‏`pull_requests` كما يُعيدُها REST: كلُّ طلبٍ مفتوحٍ على الرأس — طلبُ البوتِ وطلبُ الدخيل.
    pull_requests: [
      { number: 42, base_ref: 'main' },
      { number: 99, base_ref: 'weak' },
    ],
  });
  const botPending = hRun({
    conclusion: 'action_required',
    pull_requests: [
      { number: 42, base_ref: 'main' },
      { number: 99, base_ref: 'weak' },
    ],
  });
  const mCheck = { ...hCheck, check_suite_id: 20 };
  const mRoll = { ...hRoll, check_suite_id: 20 };
  /** @type {Array<[string, Record<string, unknown>]>} */
  const unbound = [
    ['no-binding', { binding: null }],
    ['bad-binding', { binding: { ...hBinding, pr: 0 } }],
    // ربطٌ فارغٌ يطابقُ حقولاً غابت عن ردِّ API (‏`collect` يُعيدُها '') — لا يُقبَل.
    [
      'empty-binding',
      {
        runs: [hRun({ head_branch: '', head_repository: '' })],
        binding: { ...hBinding, headRef: '', repo: '' },
      },
    ],
    ['other-pr', { runs: [hRun({ pull_requests: [{ number: 99, base_ref: 'main' }] })] }],
    ['other-base', { runs: [hRun({ pull_requests: [{ number: 42, base_ref: 'weak' }] })] }],
    ['no-prs', { runs: [hRun({ pull_requests: [] })] }],
    ['other-branch', { runs: [hRun({ head_branch: 'evil' })] }],
    ['other-repo', { runs: [hRun({ head_repository: 'attacker/r' })] }],
    ['waited-not-accepted', { binding: { ...hBinding, waitedRunId: 8 } }],
    [
      'mallory-run-unwaited',
      {
        runs: [botPending, mallory],
        checks: [mCheck],
        rollup: [mRoll],
        binding: { ...hBinding, waitedRunId: null },
      },
    ],
    [
      'closed-second-pr',
      {
        runs: [
          hRun({ conclusion: 'action_required', check_suite_id: 10, id: 1 }),
          hRun({ id: 2, check_suite_id: 20 }),
        ],
        checks: [mCheck],
        rollup: [mRoll],
        binding: { ...hBinding, waitedRunId: 2 },
      },
    ],
    [
      'two-prs-on-head',
      {
        runs: [
          hRun({
            pull_requests: [
              { number: 42, base_ref: 'main' },
              { number: 99, base_ref: 'weak' },
            ],
          }),
        ],
      },
    ],
    [
      'mallory-run',
      {
        runs: [botPending, mallory],
        checks: [mCheck],
        rollup: [mRoll],
        binding: { ...hBinding, waitedRunId: 2 },
      },
    ],
    [
      'rollup-other-suite',
      {
        runs: [hRun({}), hRun({ id: 9, check_suite_id: 90 })],
        checks: [hCheck, { ...hCheck, check_suite_id: 90 }],
        rollup: [{ ...hRoll, check_suite_id: 90 }],
      },
    ],
  ];
  for (const [n, o] of unbound)
    if (judge({ ...base, binding: hBinding, ...o, approval: 'human' }).ok) f.push(`H-9 ${n}`);
  return f;
}

/**
 * يُعيدُ عددَ استطلاعاتِ `waitForRun` قبلَ أن تُعيدَ تشغيلةً محجوزةً ثمّ مُقَرَّة.
 * @param {typeof waitForRun} wait
 */
async function waitPolls(wait) {
  const states = [
    { status: 'completed', conclusion: 'action_required' },
    { status: 'queued', conclusion: null },
    { status: 'completed', conclusion: 'success' },
  ];
  let i = 0;
  const realFetch = globalThis.fetch;
  globalThis.fetch = /** @type {any} */ (
    async () => ({ ok: true, json: async () => ({ id: 7, ...states[Math.min(i++, 2)] }) })
  );
  const realLog = console.log;
  console.log = () => {};
  try {
    const run = await wait({ token: 't', repo: 'o/r', runId: 7, timeoutSec: 30, intervalSec: 0 });
    return { polls: i, conclusion: run?.conclusion };
  } finally {
    // الاستعادةُ بعدَ الانتظار: لا تعديلَ لاحقٌ على `globalThis` في هذا الملفّ.
    Object.assign(globalThis, { fetch: realFetch });
    Object.assign(console, { log: realLog });
  }
}

test('H-8: لا إقرارَ آليّاً لتشغيلةِ CI (‏A-3)', () => {
  assert.deepEqual(approvalViolations(loadWorkflows()), []);
});

/**
 * مفاتيحُ محفِّزاتِ سيرِ عملٍ كما يفهمُها GitHub — لقياسِ عزلِ `A-4` بنيةً لا نصّاً.
 * @param {string} text
 * @returns {string[]}
 */
function triggerKeys(text) {
  const doc = /** @type {{ on?: unknown }} */ (YAML.parse(text));
  const on = doc.on;
  if (on === null || typeof on !== 'object') return [];
  return Object.keys(on);
}

/**
 * مخالفاتُ عزلِ النشرِ (`A-4`): لا محفِّزَ تلقائيّاً، وتأكيدٌ بشريٌّ حرفيٌّ إلزاميٌّ
 * يُفحَصُ في الصدفةِ من `env` لا بإدراجٍ، ولا وظيفةَ نشرٍ تُقبلُ بغيرِ إطلاقٍ يدويٍّ.
 * @param {string} text
 * @returns {string[]}
 */
export function publishIsolationViolations(text) {
  /** @type {string[]} */
  const v = [];
  const triggers = triggerKeys(text);
  if (triggers.length !== 1 || triggers[0] !== 'workflow_dispatch') {
    v.push(`A-4: محفِّزاتُ النشرِ ليستِ الإطلاقَ اليدويَّ وحدَهُ: ${triggers.join(',')}`);
  }
  const doc = /** @type {any} */ (YAML.parse(text));
  const dispatch = doc?.on?.workflow_dispatch;
  const confirm = dispatch?.inputs?.confirm;
  if (!confirm || confirm.required !== true || typeof confirm.type !== 'string') {
    v.push('A-4: لا مُدخلَ تأكيدٍ إلزاميّاً في workflow_dispatch.');
  }
  const job = doc?.jobs?.publish;
  const humanOnly =
    "github.event_name == 'workflow_dispatch' && github.event.sender.type == 'User'";
  if (typeof job?.if !== 'string' || job.if.trim() !== humanOnly) {
    v.push('A-4: وظيفةُ النشرِ ليستْ محصورةً بالإطلاقِ اليدويِّ وحسابٍ بشريٍّ.');
  }
  if (!text.includes('PUBLISH_CONFIRM_REQUIRED')) {
    v.push('A-4: لا حرسَ تأكيدٍ بشريٍّ في خطواتِ النشر.');
  }
  if (!text.includes('if [ "$CONFIRM" != \'publish-skip-baseline\' ]; then')) {
    v.push('A-4: المقارنةُ الحرفيّةُ للتأكيدِ غائبةٌ أو مُخفَّفة.');
  }
  // القيمةُ تَدخلُ عبرَ `env` ولا تُدرَجُ في نصِّ الصدفة.
  if (
    /\$\{\{\s*github\.event\.inputs\.confirm\s*\}\}/.test(
      text.split('run: |').slice(1).join('run: |'),
    )
  ) {
    v.push('A-4: تأكيدُ النشرِ مُدرَجٌ في نصِّ الصدفة.');
  }
  return v;
}

test('H-11: النشرُ معزولٌ عن التشغيلِ التلقائيِّ ويشترطُ تأكيداً بشريّاً (‏A-4)', () => {
  assert.deepEqual(publishIsolationViolations(workflow(PUBLISH)), []);
  // طفرةُ العَودةِ: إعادةُ `workflow_run` تُكتشَف.
  const withAuto = mutate(
    workflow(PUBLISH),
    'on:\n  # ‏`A-4`',
    "on:\n  workflow_run:\n    workflows: ['قياسُ خطِّ أساسِ التخطّي']\n    types: [completed]\n  # ‏`A-4`",
  );
  assert.ok(
    publishIsolationViolations(withAuto).length > 0,
    'إعادةُ التشغيلِ التلقائيِّ لم تُكتشَف',
  );
  // وطفرةُ حذفِ حرسِ التأكيدِ تُكتشَف.
  const noGate = mutate(
    workflow(PUBLISH),
    'if [ "$CONFIRM" != \'publish-skip-baseline\' ]; then',
    'if false; then',
  );
  assert.ok(publishIsolationViolations(noGate).length > 0, 'حذفُ حرسِ التأكيدِ لم يُكتشَف');
  // وطفرةُ حذفِ شرطِ الحسابِ البشريِّ تُكتشَف — لا يبقى الإطلاقُ اليدويُّ وحده كافياً.
  const noHuman = mutate(workflow(PUBLISH), " && github.event.sender.type == 'User'", '');
  assert.ok(
    publishIsolationViolations(noHuman).some((x) => x.includes('حسابٍ بشريٍّ')),
    'حذفُ حاجزِ الحسابِ الآليِّ لم يُكتشَف',
  );
});

test('H-9: المُحكِّمُ يقبلُ الإقرارَ البشريَّ وحدَه بشروطِه، والانتظارُ يتخطّى action_required', async () => {
  assert.deepEqual(humanJudgeFailures(judgeBotPrCi), []);
  const w = await waitPolls(waitForRun);
  assert.equal(w.conclusion, 'success', 'لا يُعادُ المحجوزُ مكتملاً');
  assert.equal(w.polls, 3);
});

/**
 * @param {string} text
 * @param {string} from
 * @param {string} to
 */
function mutate(text, from, to) {
  assert.ok(text.includes(from), `mutation anchor missing: ${from}`);
  return text.replace(from, to);
}

test('H-7: الطفراتُ تُكتشَف', () => {
  const pub = workflow(PUBLISH);
  /** @type {Array<[string, () => boolean]>} */
  const mutants = [
    [
      'M-H14 مُدخلُ `inputs.ref` يُضمَّنُ في `run:` وظيفةٍ للقراءةِ وحدَها (‏H-2 لا يراه)',
      () => {
        const measure = 'measure-skip-baseline.yml';
        const mutated = mutate(
          workflow(measure),
          `printf '%s' "$REQUESTED_REF" | grep -Eq`,
          `printf '%s' "\${{ inputs.ref }}" | grep -Eq`,
        );
        const found = staticViolations(measure, mutated);
        return found.some((x) => x.startsWith('H-14 ')) && !found.some((x) => x.startsWith('H-2 '));
      },
    ],
    [
      'M-H14ب `github.event.inputs.confirm` يُضمَّنُ في `run:`',
      () =>
        staticViolations(
          PUBLISH,
          mutate(pub, 'RUN_ID="$IN_RUN_ID"', 'RUN_ID="${{ github.event.inputs.measure_run_id }}"'),
        ).some((x) => x.startsWith('H-14 ')),
    ],
    [
      'M1 إعادةُ تضمينِ المُدخلِ في الصدفة',
      () =>
        staticViolations(
          PUBLISH,
          mutate(pub, 'RUN_ID="$IN_RUN_ID"', "RUN_ID='${{ github.event.inputs.measure_run_id }}'"),
        ).length > 0,
    ],
    [
      'M2 فكُّ تثبيتِ checkout',
      () =>
        staticViolations(
          PUBLISH,
          mutate(
            pub,
            'actions/checkout@11d5960a326750d5838078e36cf38b85af677262 # v4.4.0',
            'actions/checkout@v4',
          ),
        ).length > 0,
    ],
    [
      'M3 حذفُ --ignore-scripts',
      () =>
        staticViolations(PUBLISH, mutate(pub, 'run: npm ci --ignore-scripts', 'run: npm ci'))
          .length > 0,
    ],
    [
      'M4 حذفُ فحصِ شكلِ measure_run_id',
      () =>
        resolveFailures(
          mutate(
            stepScript(pub, 'resolve-run'),
            'is_id "$IN_RUN_ID" || { echo "::error::DISPATCH_INPUT_SHAPE: measure_run_id ليسَ رقماً موجباً."; exit 1; }',
            ':',
          ),
        ).length > 0,
    ],
    [
      'M5 حذفُ فحصِ المحاولةِ عبرَ API',
      () =>
        resolveFailures(
          mutate(
            stepScript(pub, 'resolve-run'),
            'if [ "$ATTEMPT" != "$IN_RUN_ATTEMPT" ]; then',
            'if false; then',
          ),
        ).length > 0,
    ],
    [
      'M6 حذفُ فحصِ شكلِ حقولِ المنشأ',
      () =>
        provFailures(
          mutate(
            stepScript(pub, 'prov'),
            'if ! [[ "$VALUE" =~ $PATTERN ]]; then',
            'if false; then',
          ),
        ).length > 0,
    ],
    [
      'M7 تضمينُ تعبيرٍ في سكربتِ النشرِ بدلَ المقارنةِ الحرفيّة',
      () =>
        staticViolations(
          'publish-skip-baseline.yml',
          mutate(pub, "'publish-skip-baseline'", "'${{ github.event.inputs.confirm }}'"),
        ).length > 0,
    ],
    [
      'M8 إعادةُ نداءِ /approve في ci-locate',
      () =>
        approvalViolations({
          ...loadWorkflows(),
          [PUBLISH]: mutate(
            pub,
            'echo "run_id=$RUN_ID" >> "$GITHUB_OUTPUT"',
            'curl -sS -X POST "$API/runs/$RUN_ID/approve"\n          echo "run_id=$RUN_ID" >> "$GITHUB_OUTPUT"',
          ),
        }).length > 0,
    ],
    [
      'M9 إعادةُ actions: write لوظيفةِ النشر',
      () =>
        approvalViolations({
          ...loadWorkflows(),
          [PUBLISH]: mutate(
            pub,
            '      pull-requests: write\n      actions: read',
            '      pull-requests: write\n      actions: write',
          ),
        }).length > 0,
    ],
    [
      'M10 الحكمُ بلا --approval human',
      () =>
        approvalViolations({
          ...loadWorkflows(),
          [PUBLISH]: mutate(pub, '            --approval human \\\n', ''),
        }).length > 0,
    ],
  ];
  const survivors = mutants.filter(([, killed]) => !killed()).map(([n]) => n);
  assert.deepEqual(survivors, []);
});

test('H-12: checkout في وظيفةٍ حساسةٍ لا يَفلتُ بتغييرِ حالةِ الاسمِ ولا بحذفِ persist-credentials', () => {
  const auto = workflow('auto-measure-skip-baseline.yml');
  assert.deepEqual(
    staticViolations('auto-measure-skip-baseline.yml', auto).filter((x) => x.startsWith('H-12 ')),
    [],
    'الشجرةُ الحاليةُ لا تُخالفُ H-12.',
  );
  const withoutPersist = mutate(auto, '          persist-credentials: false\n', '');
  assert.ok(
    staticViolations('auto-measure-skip-baseline.yml', withoutPersist).some((x) =>
      x.startsWith('H-12 '),
    ),
    'حذفُ persist-credentials من checkout يجب أن يُرفَض.',
  );
  const caseChanged = mutate(withoutPersist, 'actions/checkout@', 'Actions/Checkout@');
  assert.ok(
    staticViolations('auto-measure-skip-baseline.yml', caseChanged).some((x) =>
      x.startsWith('H-12 '),
    ),
    'تغييرُ حالةِ اسمِ checkout مع حذف persist يجب أن يُرفَض.',
  );
  const extraCheckout = mutate(
    auto,
    '      - uses: actions/setup-node@49933ea5288caeca8642d1e84afbd3f7d6820020 # v4.4.0\n',
    '      - uses: actions/checkout@11d5960a326750d5838078e36cf38b85af677262 # v4.4.0\n        with:\n          ref: main\n      - uses: actions/setup-node@49933ea5288caeca8642d1e84afbd3f7d6820020 # v4.4.0\n',
  );
  assert.ok(
    staticViolations('auto-measure-skip-baseline.yml', extraCheckout).some((x) =>
      x.startsWith('H-12 '),
    ),
    'checkout إضافيٌّ بلا persist-credentials لا يَستُرُه checkout آخرُ آمن.',
  );
});

test('H-13: رمزُ auto-measure لا يَصِلُ إلى خطوةِ الانزياحِ', () => {
  const auto = workflow('auto-measure-skip-baseline.yml');
  assert.deepEqual(
    staticViolations('auto-measure-skip-baseline.yml', auto).filter((x) => x.startsWith('H-13 ')),
    [],
    'نطاقُ الرمزِ الحاليُّ محصورٌ في الخطوتينِ المسموحِ بهما.',
  );
  const withDriftToken = mutate(
    auto,
    '      - name: فحصُ انزياحِ النطاقِ\n        id: drift\n        env:\n          HEAD_SHA:',
    '      - name: فحصُ انزياحِ النطاقِ\n        id: drift\n        env:\n          GH_TOKEN: ${{ secrets.GITHUB_TOKEN }}\n          HEAD_SHA:',
  );
  assert.ok(
    staticViolations('auto-measure-skip-baseline.yml', withDriftToken).some((x) =>
      x.includes('H-13 auto-measure-skip-baseline.yml/check-and-dispatch#4'),
    ),
    'TOK_a: إضافةُ GH_TOKEN إلى خطوةِ drift يجب أن تُرفَض.',
  );
});

const VERIFIER = path.join(ROOT, 'scripts', 'verify-bot-pr-ci.mjs');

/**
 * يُحمِّلُ نسخةً مُطفَّرةً من المُحكِّمِ في جذرٍ مؤقّتٍ (‏لا يمسُّ الشجرة).
 * @param {string} from
 * @param {string} to
 * @returns {Promise<typeof import('../../scripts/verify-bot-pr-ci.mjs')>}
 */
async function mutatedVerifier(from, to) {
  const dir = registerTmpRoot(mkdtempSync(path.join(tmpdir(), 'wl733-verifier-')));
  const file = path.join(dir, 'verify-bot-pr-ci.mjs');
  writeFileSync(file, mutate(readFileSync(VERIFIER, 'utf8'), from, to));
  return import(pathToFileURL(file).href);
}

test('H-7ب: طفراتُ المُحكِّمِ (‏M11–M16 وM18–M20 وM23) تُكتشَف', async () => {
  const m11 = await mutatedVerifier(
    "(human ? r.path === '.github/workflows/ci.yml' : r.path.endsWith('ci.yml'))",
    "r.path.endsWith('ci.yml')",
  );
  assert.ok(humanJudgeFailures(m11.judgeBotPrCi).length > 0, 'M11 مسارٌ بلاحقةٍ يُقبَل');
  const m12 = await mutatedVerifier(
    "if (run.status === 'completed' && run.conclusion !== 'action_required') return run;",
    "if (run.status === 'completed') return run;",
  );
  const w = await waitPolls(m12.waitForRun);
  assert.notEqual(w.conclusion, 'success', 'M12 المحجوزُ يُعادُ مكتملاً');
  // ‏F1: طفراتُ ربطِ التشغيلةِ بالطلب.
  /** @type {Array<[string, string, string]>} */
  const bindMutants = [
    ['M13 بلا فحصِ رقمِ الطلب', 'r.pull_requests[0]?.number === binding.pr &&', ''],
    ['M20 بلا فحصِ قاعدةِ الطلب', "r.pull_requests[0]?.base_ref === 'main');", 'true);'],
    ['M14 بلا فحصِ فرعِ الرأس', 'r.head_branch === binding.headRef &&', ''],
    ['M15 بلا فحصِ مستودعِ الرأس', 'r.head_repository === binding.repo &&', ''],
    [
      'M16 التشغيلةُ المنتظَرةُ لا تُشترَط',
      'if (waitedRunId !== null && !waited) {',
      'if (false) {',
    ],
    // ‏M17 («الـrollup من أيِّ مجموعةٍ مقبولة») حُذِفَت: صارت مكافئةً بعدَ `BOT_PR_CI_AMBIGUOUS_RUNS` —
    // تشغيلةُ `pull_request` واحدةٌ على الأكثرِ، فمجموعتُها هي المجموعةُ المقبولةُ الوحيدة.
    ['M19 بلا شرطِ طلبٍ واحد', 'r.pull_requests.length === 1 &&', ''],
    ['M23 بلا رفضِ تشغيلاتٍ متعدّدة', 'if (human && onHead.filter', 'if (false && onHead.filter'],
    ['M18 وضعُ human بلا ربط', '    human &&\n    !(', '    false &&\n    !('],
  ];
  for (const [n, from, to] of bindMutants) {
    const m = await mutatedVerifier(from, to);
    assert.ok(humanJudgeFailures(m.judgeBotPrCi).length > 0, n);
  }
});

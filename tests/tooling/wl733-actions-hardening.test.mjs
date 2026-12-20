// WL-733 — تقويةُ سيرِ عملِ النشرِ (‏A-1 · A-2 · A-5 · A-6 من مراجعةِ أمنِ Actions؛ وA-3 وA-4 قرارانِ للمالكِ لا يمسُّهما).
//
// ما يُثبِتُه هذا الملفّ محلّيّاً (‏ليسَ تشغيلاً لـActions ولا يَدّعي CI):
//   H-1 كلُّ `uses:` مُثبَّتٌ ببصمةٍ كاملةٍ من 40 حرفاً ومعها تعليقُ الإصدار.
//   H-2 لا `${{ }}` داخلَ نصِّ `run:` في أيِّ وظيفةٍ تملكُ صلاحيةَ كتابة — القيمُ تَدخلُ عبرَ `env`.
//   H-3 `npm ci` في وظيفةٍ بصلاحيةِ كتابةٍ يحملُ `--ignore-scripts`.
//   H-4 سكربتُ `resolve-run` يرفضُ مُدخلاً غيرَ رقميٍّ قبلَ أيِّ طلبِ شبكة، ولا يُنفِّذُ ما فيه.
//   H-5 سكربتُ `prov` يرفضُ حقلاً بسطرٍ جديدٍ أو بغيرِ شكلِه، ولا يكتبُ مُخرَجاً مزوَّراً.
//   H-6 المسارُ السليمُ يمرّ: مُدخلاتٌ صحيحةٌ واستجابةُ API صحيحةٌ تُنتجُ المُخرَجاتِ المتوقَّعة.
//   H-7 الطفراتُ: كلُّ تراجعٍ عن قاعدةٍ أعلاه يُكتشَف.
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
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';
import { registerTmpRoot } from '../helpers/tmp-roots.mjs';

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
  for (const [jobId, job] of Object.entries(wf.jobs ?? {})) {
    const perms = job.permissions ?? wf.permissions;
    if (!grantsWrite(perms)) continue;
    for (const [i, step] of (job.steps ?? []).entries()) {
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

test('H-4/H-6: resolve-run يرفضُ الحقنَ قبلَ الشبكةِ ويُمرِّرُ السليم', () => {
  assert.deepEqual(resolveFailures(stepScript(workflow(PUBLISH), 'resolve-run')), []);
});

test('H-5/H-6: prov يرفضُ الحقلَ المشوَّهَ ويُمرِّرُ السليم', () => {
  assert.deepEqual(provFailures(stepScript(workflow(PUBLISH), 'prov')), []);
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
  const measure = workflow('measure-skip-baseline.yml');
  /** @type {Array<[string, () => boolean]>} */
  const mutants = [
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
      'M7 تضمينُ قيمةٍ في سكربتِ dispatch-publish',
      () =>
        staticViolations(
          'measure-skip-baseline.yml',
          mutate(measure, 'measure_run_id: e.D_RUN_ID,', "measure_run_id: '${{ github.run_id }}',"),
        ).length > 0,
    ],
  ];
  const survivors = mutants.filter(([, killed]) => !killed()).map(([n]) => n);
  assert.deepEqual(survivors, []);
});

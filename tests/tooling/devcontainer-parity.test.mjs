// WL-794: بيئةُ Codespaces طبقُ الأصلِ في CI، والرسوبُ فيها مانعٌ للدمج. يُقاسُ هنا بنيويّاً:
//   (أ) وظائفُ `devcontainer-*` الثلاثُ (‏شريحتا الحزمةِ والمحاكي) في `ci.yml` بلا `if:` وفي `needs` وظيفةِ الحكمِ
//       وفي `EXPECTED_JOBS`، متطابقةُ الخطوات،
//       وتُشغِّلُ `.devcontainer/run-tests.sh` **النصَّ نفسَه** الذي يُشغَّلُ في Codespaces.
//   (ب) الواجهةُ مثبَّتةُ الإصدارِ والبصمة، والسقفُ لا يتجاوزُ 60 د (‏قرارُ المالكِ م10 = أ).
//   (ج) الحاويةُ على عناوينِ `ci.yml` نفسِها (‏`127.0.0.1:5432` و`127.0.0.1:5415`) عبرَ مساحةِ شبكةِ `postgres`،
//       فاختباراتُ وسيطِ الأعطالِ التي تستهدفُ `127.0.0.1` حرفيّاً تُقاسُ كما في `validate`.
//   (د) ‏`run-tests.sh` يرفضُ أيَّ قاعدةٍ غيرِ المحلّيّةِ قبلَ أيِّ عمليّةٍ هدّامة — سرُّ Codespaces (‏Neon) لا يُمَسّ.
// **حدٌّ معلَن:** هذا لا يُثبتُ أنّ الحزمةَ خضراءُ في الحاوية؛ ذاك حكمُ الوظيفةِ نفسِها في كلِّ تشغيلة.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (/** @type {string} */ rel) => readFileSync(path.join(repoRoot, rel), 'utf8');
/** @type {{ jobs: Record<string, any> }} */
const ci = parse(read('.github/workflows/ci.yml'));
/** @type {{ services: Record<string, any> }} */
const compose = parse(read('.devcontainer/compose.devcontainer.yml'));
/** @type {Record<string, any>} */
const dc = JSON.parse(read('.devcontainer/devcontainer.json'));

const DC_JOBS = /** @type {const} */ ({
  'devcontainer-suite-1': 'suite:1/2',
  'devcontainer-suite-2': 'suite:2/2',
  'devcontainer-sim': 'sim',
});

test('WL-794 (أ) — وظائفُ devcontainer بلا شرطٍ وفي حكمِ البوابة وتُشغِّلُ نصَّ Codespaces نفسَه', () => {
  const gate = ci.jobs['quality-gate'];
  const verdict = gate.steps.find((/** @type {any} */ s) => s.env?.EXPECTED_JOBS);
  const expected = String(verdict.env.EXPECTED_JOBS).split(/\s+/);
  const dcKeys = Object.keys(ci.jobs).filter((k) => k.startsWith('devcontainer'));
  assert.deepEqual(
    dcKeys.sort(),
    Object.keys(DC_JOBS).sort(),
    'وظائفُ devcontainer هي الثلاثُ وحدَها',
  );
  for (const [key, part] of Object.entries(DC_JOBS)) {
    const job = ci.jobs[key];
    assert.ok(job, `وظيفةُ ${key} غائبة`);
    assert.ok(!('if' in job), `لا شرطَ على ${key}: تخطٍّ = سقوط`);
    assert.ok(gate.needs.includes(key), `quality-gate لا تحتاجُ ${key}`);
    assert.ok(expected.includes(key), `EXPECTED_JOBS بلا ${key}`);
    /** @type {string[]} */
    const runs = job.steps.map((/** @type {any} */ s) => String(s.run ?? ''));
    const exec = runs.findIndex((r) =>
      /^devcontainer exec --workspace-folder \. bash \.devcontainer\/run-tests\.sh "\$PART"$/m.test(
        r,
      ),
    );
    const up = runs.findIndex((r) => /devcontainer up --workspace-folder \./.test(r));
    assert.ok(up > -1 && exec > up, `${key}: up ثمّ exec run-tests.sh`);
    assert.equal(job.steps[exec].env.PART, part);
    for (const i of [up, exec]) assert.ok(!('if' in job.steps[i]), 'لا شرطَ على خطوتَي الحكم');
    const checkout = job.steps.find((/** @type {any} */ s) =>
      String(s.uses ?? '').startsWith('actions/checkout@'),
    );
    assert.equal(checkout.with['fetch-depth'], 0);
    assert.equal(checkout.with['persist-credentials'], false);
    assert.ok(!JSON.stringify(job).includes('secrets.'), 'لا سرَّ يَصِلُ إلى الوظيفة');
  }
  // الحزمةُ كلُّها مغطّاةٌ: الشرائحُ 1..N من N بلا ثغرةٍ ولا تكرار، والمحاكي.
  const parts = Object.values(DC_JOBS);
  const shards = parts.filter((p) => p.startsWith('suite:'));
  const n = shards.length;
  assert.deepEqual(
    [...shards].sort(),
    Array.from({ length: n }, (_, i) => `suite:${i + 1}/${n}`),
  );
  assert.ok(parts.includes('sim'));
});

test('WL-794 (أ٢) — الوظائفُ الثلاثُ متطابقةُ الخطواتِ لا يفرقُها إلّا PART واسمُ الأثر', () => {
  const norm = (/** @type {string} */ key) => {
    const job = structuredClone(ci.jobs[key]);
    delete job.name;
    for (const s of job.steps) {
      if (s.env?.PART) s.env.PART = '<PART>';
      if (s.with?.name?.startsWith?.('devcontainer-tests-')) s.with.name = '<ARTIFACT>';
    }
    return job;
  };
  const [first = '', ...rest] = Object.keys(DC_JOBS);
  for (const key of rest) assert.deepEqual(norm(key), norm(first), `${key} افترقت عن ${first}`);
  const names = Object.keys(DC_JOBS).map(
    (k) =>
      ci.jobs[k].steps.find((/** @type {any} */ s) =>
        s.with?.name?.startsWith?.('devcontainer-tests-'),
      ).with.name,
  );
  assert.equal(new Set(names).size, names.length, 'أسماءُ الآثارِ متمايزة');
});

test('WL-794 (ب) — الواجهةُ مثبَّتةُ الإصدارِ والبصمة، والسقفُ ≤ 60', () => {
  const job = ci.jobs['devcontainer-suite-1'];
  for (const k of Object.keys(DC_JOBS)) assert.ok(ci.jobs[k]['timeout-minutes'] <= 60, k);
  assert.ok(job['timeout-minutes'] <= 60);
  const install = job.steps.map((/** @type {any} */ s) => String(s.run ?? '')).join('\n');
  assert.match(install, /@devcontainers\/cli@\d+\.\d+\.\d+$/m);
  assert.match(install, /want='sha512-[A-Za-z0-9+/=]{88}'/);
  assert.match(install, /--ignore-scripts/);
});

test('WL-794 (ج) — الحاويةُ على عناوينِ ci.yml نفسِها، بلا privileged', () => {
  const { app, 'postgres-legacy': legacy } = compose.services;
  const env = ci.jobs['validate'].env ?? {};
  assert.equal(app.network_mode, 'service:postgres');
  assert.equal(legacy.network_mode, 'service:postgres');
  assert.ok(!app.privileged && !app.cap_add, 'لا privileged ولا قدراتٌ مضافة');
  assert.deepEqual(app.security_opt, [
    'seccomp=unconfined',
    'systempaths=unconfined',
    'apparmor=unconfined',
  ]);
  // عمليّةٌ أولى تحصدُ اليتامى كـsystemd على العدّاء، ولا `init: true`: تركيبُ `docker-init` فوقَ `/usr`
  // يُسقِطُ ربطَ `/usr` في مُنفِّذِ العزل.
  assert.ok(!('init' in app), 'لا init: true');
  assert.deepEqual(app.command.slice(0, 2), ['/usr/bin/tini', '--']);
  assert.match(read('.devcontainer/Dockerfile'), /apt-get install[^\n]*\btini\b/);
  assert.ok(app.ulimits.nofile.soft > 6000, 'حدُّ الواصفاتِ الليّنُ فوقَ ما يفتحُه ISO-57');
  // المصادقةُ كـ`validate`: كلمةُ مرورٍ بـscram على TCP لا `trust` (‏WL-538 في db-fence).
  const pg = compose.services.postgres;
  assert.equal(pg.environment.POSTGRES_HOST_AUTH_METHOD, 'scram-sha-256');
  assert.match(pg.environment.POSTGRES_INITDB_ARGS, /--auth-host=scram-sha-256/);
  assert.match(legacy.environment.POSTGRES_INITDB_ARGS, /--auth-host=scram-sha-256/);
  assert.equal(
    pg.environment.POSTGRES_PASSWORD,
    env.DATABASE_URL && new URL(env.DATABASE_URL).password,
  );
  const postCreate = read('.devcontainer/post-create.sh');
  assert.match(postCreate, /ALL=\(ALL:ALL\) NOPASSWD:ALL/);
  assert.match(postCreate, /visudo -cf/);
  // ‏pam_limits في sudo يُعيدُ الليّنَ إلى 1024 ما لم يُضبَط (‏ISO-57 تحتَ sudo).
  assert.match(postCreate, /\/etc\/security\/limits\.d\/90-xuux-nofile\.conf/);
  assert.match(postCreate, /root soft nofile 65536/);
  // أدواتُ العدّاءِ التي تُتخطّى بغيابِها: ‏pwsh بمفتاحٍ مُتحقَّقٍ من بصمتِه، وsystemd-analyze.
  assert.match(postCreate, /ms_fpr=BC528686B50D79E339D3721CEB3E94ADBE1229CF/);
  assert.match(postCreate, /apt-get install[^\n]*powershell/);
  assert.match(postCreate, /command -v systemd-analyze/);
  // أدواتُ العدّاءِ التي تُتخطّى بغيابِها: ‏pwsh بمفتاحٍ مُتحقَّقٍ من بصمتِه، وsystemd-analyze.
  assert.match(postCreate, /ms_fpr=BC528686B50D79E339D3721CEB3E94ADBE1229CF/);
  assert.match(postCreate, /apt-get install[^\n]*powershell/);
  assert.match(postCreate, /command -v systemd-analyze/);
  const local = app.environment.XUUX_LOCAL_DATABASE_URL;
  assert.equal(local, app.environment.DATABASE_URL);
  assert.equal(new URL(local).host, new URL(env.DATABASE_URL).host);
  assert.equal(
    new URL(app.environment.XUUX_LEGACY_PG_URL).host,
    new URL(env.XUUX_LEGACY_PG_URL).host,
  );
  assert.deepEqual(dc.runServices, ['app', 'postgres', 'postgres-legacy']);
  assert.equal(dc.postCreateCommand, 'bash .devcontainer/post-create.sh');
});

test('WL-794 (د) — run-tests.sh يرفضُ قاعدةً غيرَ محلّيّةٍ قبلَ أيِّ عمليّة', () => {
  for (const url of [
    'postgresql://u:p@ep-example.neon.tech/db?sslmode=require',
    'postgresql://state:state@postgres:5432/state',
    'postgresql://state:state@127.0.0.1:6432/state',
  ]) {
    const r = spawnSync('bash', [path.join(repoRoot, '.devcontainer', 'run-tests.sh')], {
      encoding: 'utf8',
      env: { PATH: process.env['PATH'], XUUX_LOCAL_DATABASE_URL: url },
    });
    assert.equal(r.status, 2, `${url}: ${r.stderr}`);
    assert.ok(!r.stderr.includes(url), 'الوصلةُ لا تُطبَع');
  }
  const r = spawnSync('bash', [path.join(repoRoot, '.devcontainer', 'run-tests.sh')], {
    encoding: 'utf8',
    env: { PATH: process.env['PATH'] },
  });
  assert.notEqual(r.status, 0, 'بلا XUUX_LOCAL_DATABASE_URL لا تشغيل');
  // جزءٌ مجهولٌ أو شريحةٌ خارجَ مداها تُرفَضُ قبلَ القاعدةِ وقبلَ أيِّ عمليّة.
  for (const part of ['suite', 'suite:4/3', 'suite:0/3', 'everything', 'suite:1/3;id']) {
    const p = spawnSync('bash', [path.join(repoRoot, '.devcontainer', 'run-tests.sh'), part], {
      encoding: 'utf8',
      env: { PATH: process.env['PATH'] },
    });
    assert.equal(p.status, 64, `${part}: ${p.stderr}`);
  }
});

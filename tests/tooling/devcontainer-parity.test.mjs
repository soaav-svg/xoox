// WL-794: بيئةُ Codespaces طبقُ الأصلِ في CI، والرسوبُ فيها مانعٌ للدمج. يُقاسُ هنا بنيويّاً:
//   (أ) وظائفُ `devcontainer-*` الثلاثُ (‏شريحتا الحزمةِ والمحاكي) في `ci.yml` بلا `if:` وفي `needs` وظيفةِ الحكمِ
//       وفي `EXPECTED_JOBS`، متطابقةُ الخطوات،
//       وتُشغِّلُ `.devcontainer/run-tests.sh` **النصَّ نفسَه** الذي يُشغَّلُ في Codespaces.
//   (ب) الواجهةُ مثبَّتةُ الإصدارِ والبصمة، والسقفُ لا يتجاوزُ 60 د (‏قرارُ المالكِ م10 = أ).
//   (ج) الحاويةُ على عناوينِ `ci.yml` نفسِها (‏`127.0.0.1:5432` و`127.0.0.1:5415`) عبرَ مساحةِ شبكةِ `postgres`،
//       فاختباراتُ وسيطِ الأعطالِ التي تستهدفُ `127.0.0.1` حرفيّاً تُقاسُ كما في `validate`.
//   (د) ‏`run-tests.sh` يرفضُ أيَّ قاعدةٍ غيرِ المحلّيّةِ قبلَ أيِّ عمليّةٍ هدّامة — سرُّ Codespaces (‏Neon) لا يُمَسّ —
//       بمحلِّلِ pg لا بنمطٍ نصّيّ (‏XIR-017).
//   (هـ) سلوكيّاً على مستودعٍ مصغَّر: أيُّ رسوبٍ (‏حزمة، نسخٌ واستعادة، /tmp، محاكٍ، بناء) ⇒ خروجٌ غيرُ صفريّ،
//       بـ`CI=true` و`XUUX_ED_SODIUM=required`، وفحصُ العزلِ الكاملُ مانع (‏XIR-018).
//   (و) لا تركيبَ على `/var/lib/postgresql/data` مع صورة postgres ≥ 18 (‏XIR-019).
// **حدٌّ معلَن:** هذا لا يُثبتُ أنّ الحزمةَ خضراءُ في الحاوية؛ ذاك حكمُ الوظيفةِ نفسِها في كلِّ تشغيلة.

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  chmodSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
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

// ─── مختبرٌ مصغَّرٌ لـ`run-tests.sh` (‏XIR-017 وXIR-018) ───────────────────────────────────────────
// النصُّ الحقيقيُّ يُنسَخُ إلى مستودعٍ اصطناعيٍّ فيه `package.json` بحزمةٍ من ملفَّين، وبدائلُ لـ`unshare` و`git`
// و`npm` عبرَ `PATH`، ولمقايسةِ /tmp ومحاكي TPM في `scripts/`. كلُّ بديلٍ يسجّلُ استدعاءَه وبيئتَه في سجلٍّ واحد،
// ويسقطُ حينَ يُطلَبُ منه. فيُقاسُ الحكمُ نفسُه لا نصُّه: أيُّ رسوبٍ ⇒ خروجٌ غيرُ صفريّ.

const LOCAL_URL = 'postgresql://state:state@127.0.0.1:5432/state';

/** @returns {{ dir: string, run: (args: string[], env?: Record<string, string>) => { status: number | null, stderr: string, log: string[] } }} */
function fixture() {
  const dir = mkdtempSync(path.join(tmpdir(), 'xuux-dc-run-tests-'));
  const repo = path.join(dir, 'repo');
  const bin = path.join(dir, 'bin');
  for (const d of [
    path.join(repo, '.devcontainer'),
    path.join(repo, 'scripts'),
    path.join(repo, 'fake'),
    bin,
  ]) {
    mkdirSync(d, { recursive: true });
  }
  for (const f of ['run-tests.sh', 'assert-local-db.mjs']) {
    copyFileSync(path.join(repoRoot, '.devcontainer', f), path.join(repo, '.devcontainer', f));
  }
  symlinkSync(path.join(repoRoot, 'node_modules'), path.join(repo, 'node_modules'));
  writeFileSync(
    path.join(repo, 'package.json'),
    JSON.stringify({ scripts: { 'test:suite': 'node --test fake/a.test.mjs fake/b.test.mjs' } }),
  );
  const fakeTest = `import test from 'node:test';
import { appendFileSync } from 'node:fs';
import path from 'node:path';
test('fake', () => {
  appendFileSync(process.env.FAKE_LOG, 'suite ' + path.basename(import.meta.url) + ' CI=' + process.env.CI + ' SODIUM=' + process.env.XUUX_ED_SODIUM + '\\n');
  if (process.env.FAKE_SUITE_FAIL === '1') throw new Error('راسبٌ مقصود');
});
`;
  writeFileSync(path.join(repo, 'fake', 'a.test.mjs'), fakeTest);
  writeFileSync(path.join(repo, 'fake', 'b.test.mjs'), fakeTest);
  const sh = (/** @type {string} */ file, /** @type {string} */ body) => {
    writeFileSync(file, `#!/usr/bin/env bash\n${body}\n`);
    chmodSync(file, 0o755);
  };
  // ‏`node scripts/ci-tmp-inventory.mjs` يُشغَّلُ بـnode: ملفٌّ مُشغَّلٌ بـnode لا bash.
  writeFileSync(
    path.join(repo, 'scripts', 'ci-tmp-inventory.mjs'),
    `import { appendFileSync } from 'node:fs';
appendFileSync(process.env.FAKE_LOG, 'hygiene ' + process.argv.slice(2).join(' ') + '\\n');
process.exit(Number(process.env.FAKE_HYGIENE_RC ?? 0));
`,
  );
  sh(
    path.join(repo, 'scripts', 'tpm-sim-ci.sh'),
    'echo "sim CI=$CI" >>"$FAKE_LOG"; exit "${FAKE_SIM_RC:-0}"',
  );
  sh(
    path.join(bin, 'unshare'),
    `echo "unshare $*" >>"$FAKE_LOG"
if [ "\${FAKE_UNSHARE_DENY:-}" = full ] && [[ " $* " == *" --mount "* ]]; then
  echo "unshare: cannot change root filesystem propagation: Permission denied" >&2; exit 1
fi
if [ "\${FAKE_UNSHARE_DENY:-}" = user ]; then echo "unshare: unshare failed: Operation not permitted" >&2; exit 1; fi
exit 0`,
  );
  sh(path.join(bin, 'git'), 'echo "git $*" >>"$FAKE_LOG"; exit 0');
  sh(
    path.join(bin, 'npm'),
    `echo "npm $* CI=$CI SODIUM=\${XUUX_ED_SODIUM:-}" >>"$FAKE_LOG"
case "$*" in
  test) echo "# tests 1"; [ "\${FAKE_SUITE_FAIL:-}" = 1 ] && exit 1; exit 0 ;;
  "run build") exit "\${FAKE_BUILD_RC:-0}" ;;
  "run -s test:backup-restore") exit "\${FAKE_BACKUP_RC:-0}" ;;
  *) exit 0 ;;
esac`,
  );
  let n = 0;
  return {
    dir,
    run(args, env = {}) {
      n += 1;
      const log = path.join(dir, `log-${n}`);
      writeFileSync(log, '');
      const r = spawnSync('bash', [path.join(repo, '.devcontainer', 'run-tests.sh'), ...args], {
        encoding: 'utf8',
        timeout: 60_000,
        env: {
          PATH: `${bin}:${process.env['PATH']}`,
          HOME: dir,
          // ‏CI=false في البيئةِ الموروثةِ قصداً: النصُّ هو الذي يضبطُها true.
          CI: 'false',
          XUUX_LOCAL_DATABASE_URL: LOCAL_URL,
          XUUX_DEVCONTAINER_OUT: path.join(dir, `out-${n}`),
          FAKE_LOG: log,
          ...env,
        },
      });
      return {
        status: r.status,
        stderr: r.stderr,
        log: readFileSync(log, 'utf8').split('\n').filter(Boolean),
      };
    },
  };
}

test('WL-794 (د) · XIR-017 — run-tests.sh يرفضُ كلَّ قاعدةٍ غيرِ المحلّيّةِ قبلَ أيِّ عمليّة، بمحلِّلِ pg لا بنمط', (t) => {
  const fx = fixture();
  t.after(() => rmSync(fx.dir, { recursive: true, force: true }));
  for (const url of [
    'postgresql://u:p@ep-example.neon.tech/db?sslmode=require',
    'postgresql://state:state@postgres:5432/state',
    'postgresql://state:state@127.0.0.1:6432/state',
    // ‏XIR-017: كان glob ‏`*@127.0.0.1:5432/*` يقبلُهما ووجهتُهما خارجيّة.
    'postgresql://state:state@db.neon.example/neondb?x=@127.0.0.1:5432/',
    'postgresql://state:state@127.0.0.1:5432/state?host=db.neon.example',
    'postgresql://state:state@127.0.0.1:5432/state?hostaddr=203.0.113.7',
    'postgresql://state:state@127.0.0.1:5432/state?HOST=db.neon.example',
    'postgresql://state:state@127.0.0.1:5432/state?service=prod',
    'mysql://state:state@127.0.0.1:5432/state',
    'not a url',
  ]) {
    const r = fx.run(['sim'], { XUUX_LOCAL_DATABASE_URL: url });
    assert.equal(r.status, 2, `${url}: ${r.stderr}`);
    assert.ok(!r.stderr.includes(url), 'الوصلةُ لا تُطبَع');
    assert.deepEqual(r.log, [], `${url}: لا عمليّةَ قبلَ الرفض (${r.log.join(' | ')})`);
  }
  const ok = fx.run(['sim']);
  assert.equal(ok.status, 0, `العنوانُ المحلّيُّ يُقبَل: ${ok.stderr}`);
  // ‏PGHOSTADDR يغلبُ مضيفَ العنوانِ في libpq: يُمحى قبلَ أيِّ اختبار.
  assert.match(
    readFileSync(path.join(repoRoot, '.devcontainer', 'run-tests.sh'), 'utf8'),
    /^unset PGHOST PGHOSTADDR /m,
  );
  const bare = spawnSync('bash', [path.join(repoRoot, '.devcontainer', 'run-tests.sh')], {
    encoding: 'utf8',
    env: { PATH: process.env['PATH'] },
  });
  assert.notEqual(bare.status, 0, 'بلا XUUX_LOCAL_DATABASE_URL لا تشغيل');
  // جزءٌ مجهولٌ أو شريحةٌ خارجَ مداها تُرفَضُ قبلَ القاعدةِ وقبلَ أيِّ عمليّة.
  for (const part of ['suite', 'suite:4/3', 'suite:0/3', 'everything', 'suite:1/3;id']) {
    const p = fx.run([part]);
    assert.equal(p.status, 64, `${part}: ${p.stderr}`);
    assert.deepEqual(p.log, []);
  }
});

test('WL-794 (هـ) · XIR-018 — أيُّ رسوبٍ في أيِّ جزءٍ يُسقِطُ النصَّ، بالبيئةِ الصارمةِ نفسِها', (t) => {
  const fx = fixture();
  t.after(() => rmSync(fx.dir, { recursive: true, force: true }));
  const FULL_PROBE = 'unshare --map-root-user --net --mount --pid --fork --mount-proc -- true';

  // الأساس: كلُّ شيءٍ أخضر ⇒ 0، وإلّا فالحالاتُ الراسبةُ أدناه لا تثبتُ شيئاً.
  for (const part of ['suite:1/2', 'suite:2/2', 'sim', 'all']) {
    const r = fx.run([part]);
    assert.equal(r.status, 0, `${part} أخضرُ في الأساس: ${r.stderr}`);
    assert.ok(
      r.log.includes(FULL_PROBE),
      `${part}: فحصُ العزلِ الكاملُ نفسُه الذي يُجريه probeIsolation`,
    );
    assert.ok(
      r.log.some((l) => l === 'npm run build CI=true SODIUM='),
      `${part}: البناءُ قبلَ الحزمة`,
    );
  }

  // البيئة: ‏CI=true وXUUX_ED_SODIUM=required في الحزمةِ (‏الشرائحِ وall) والنسخِ والاستعادة، وCI=true في المحاكي.
  const s1 = fx.run(['suite:1/2']);
  const suiteLines = s1.log.filter((l) => l.startsWith('suite '));
  assert.equal(suiteLines.length, 1, 'الشريحةُ 1/2 تُشغِّلُ نصفَ الملفّاتِ بـ--test-shard');
  assert.match(suiteLines[0] ?? '', / CI=true SODIUM=required$/);
  assert.ok(
    s1.log.includes('npm run -s test:backup-restore CI=true SODIUM=required'),
    'الشريحةُ 1 تحملُ النسخَ والاستعادة',
  );
  const s2 = fx.run(['suite:2/2']);
  assert.ok(!s2.log.some((l) => l.includes('test:backup-restore')), 'والشريحةُ 2 لا تحملُها');
  assert.equal(s2.log.filter((l) => l.startsWith('suite ')).length, 1);
  assert.ok(fx.run(['all']).log.includes('npm test CI=true SODIUM=required'));
  assert.ok(fx.run(['sim']).log.includes('sim CI=true'));

  // الرسوب: كلُّ مصدرٍ وحدَه ⇒ خروجٌ غيرُ صفريّ.
  /** @type {Array<[string, string[], Record<string, string>]>} */
  const failing = [
    ['رسوبُ الشريحة 1', ['suite:1/2'], { FAKE_SUITE_FAIL: '1' }],
    ['رسوبُ الشريحة 2', ['suite:2/2'], { FAKE_SUITE_FAIL: '1' }],
    ['رسوبُ الحزمةِ كاملةً', ['all'], { FAKE_SUITE_FAIL: '1' }],
    ['رسوبُ النسخِ والاستعادة', ['suite:1/2'], { FAKE_BACKUP_RC: '1' }],
    ['رسوبُ مقايسةِ /tmp', ['suite:2/2'], { FAKE_HYGIENE_RC: '1' }],
    ['رسوبُ مقايسةِ /tmp في all', ['all'], { FAKE_HYGIENE_RC: '1' }],
    ['رسوبُ المحاكي', ['sim'], { FAKE_SIM_RC: '1' }],
    ['رسوبُ المحاكي في all', ['all'], { FAKE_SIM_RC: '1' }],
    ['رسوبُ البناء', ['suite:1/2'], { FAKE_BUILD_RC: '1' }],
  ];
  for (const [label, args, env] of failing) {
    const r = fx.run(args, env);
    assert.ok(r.status !== 0 && r.status !== null, `${label}: الخروجُ ${r.status} لا غيرُ صفريّ`);
  }
  // والرسوبُ يُلتقَطُ حكماً لا خروجاً مبكّراً: مقايسةُ /tmp تجري بعدَ شريحةٍ راسبة، والسطرُ الأخيرُ يسمّي السبب.
  const late = fx.run(['suite:1/2'], { FAKE_SUITE_FAIL: '1' });
  assert.ok(
    late.log.some((l) => l.startsWith('hygiene ')),
    'مقايسةُ /tmp بعدَ الرسوب',
  );
  assert.ok(
    late.log.includes('npm run -s test:backup-restore CI=true SODIUM=required'),
    'والنسخُ والاستعادةُ بعدَ الرسوب',
  );

  // العزل: رفضُ الفحصِ الكاملِ (‏AppArmor) أو مساحاتِ المستخدمِ ⇒ 3 قبلَ أيِّ اختبار، لا تخطٍّ صامت.
  for (const deny of ['full', 'user']) {
    const r = fx.run(['suite:1/2'], { FAKE_UNSHARE_DENY: deny });
    assert.equal(r.status, 3, `${deny}: ${r.stderr}`);
    assert.ok(
      !r.log.some((l) => l.startsWith('suite ') || l.startsWith('npm ')),
      `${deny}: لا حزمةَ بعدَ الرفض`,
    );
  }
});

test('WL-794 (و) · XIR-019 — لا تركيبَ على /var/lib/postgresql/data مع صورة postgres ≥ 18', () => {
  /** @type {{ services: Record<string, any> }} */
  const root = parse(read('docker-compose.yml'));
  const targets = (/** @type {any} */ svc) =>
    [...(svc?.volumes ?? []), ...(svc?.tmpfs ?? [])].map((/** @type {any} */ v) =>
      typeof v === 'string' ? (v.includes(':') ? v.split(':')[1] : v) : v.target,
    );
  let checked = 0;
  for (const name of new Set([...Object.keys(root.services), ...Object.keys(compose.services)])) {
    const image = String(compose.services[name]?.image ?? root.services[name]?.image ?? '');
    const m = /^postgres:(\d+)/.exec(image);
    if (!m || Number(m[1]) < 18) continue;
    checked += 1;
    // ‏docker-entrypoint.sh في صورِ 18+ يرفضُ الإقلاعَ إن كان `/var/lib/postgresql/data` نقطةَ تركيب،
    // ‏وPGDATA صار `/var/lib/postgresql/18/docker`؛ فالتركيبُ على الأبِ `/var/lib/postgresql`.
    for (const file of [root.services[name], compose.services[name]]) {
      assert.ok(
        !targets(file).includes('/var/lib/postgresql/data'),
        `${name} (${image}): تركيبٌ على /var/lib/postgresql/data`,
      );
    }
    assert.ok(
      [...targets(root.services[name]), ...targets(compose.services[name])].includes(
        '/var/lib/postgresql',
      ),
      `${name}: البياناتُ على /var/lib/postgresql`,
    );
  }
  assert.ok(checked >= 1, 'خدمةُ postgres ‏18 مفحوصة');
});

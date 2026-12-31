/**
 * `WL-785` — فحصُ ما قبلَ الترقية: يكشفُ ولا يُصلح، وبوابةُ التشغيلِ المختلط.
 *
 * يُثبَتُ: دفترٌ نظيفٌ بلا مانع؛ ودفاترُ اصطناعيّةٌ بكلِّ تناقضٍ معروفٍ تُكشَفُ برموزٍ ثابتة؛ وأنّ
 * الأداةَ لا تُغيّرُ بايتاً ولا وقتَ تعديلٍ ولا تُنشئُ ملفّاً؛ وأنّ عمليةً تُشيرُ إلى الدفترِ (ومنها
 * عمليةٌ تحملُ قفلاً حيّاً بصيغةِ الإصدارِ القديمِ بلا `nonce`) تمنعُ الترقية، ويزولُ المانعُ بإيقافِها.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { CommandLedger } from '../../src/root-of-trust/command-ledger.mjs';
import {
  holderAlive,
  pidPresence,
  preflight,
  procfs,
} from '../../scripts/ledger-upgrade-preflight.mjs';
import { registerTmpRoot } from '../helpers/tmp-roots.mjs';

const TOOL = path.resolve('scripts/ledger-upgrade-preflight.mjs');
const sha = (/** @type {string} */ s) => createHash('sha256').update(s).digest('hex');

function fresh() {
  const dir = registerTmpRoot(fs.mkdtempSync(path.join(os.tmpdir(), 'wl785-preflight-')));
  return { dir, file: path.join(dir, 'ledger.jsonl') };
}

/** @returns {number} */
function deadPid() {
  const r = spawnSync(process.execPath, ['-e', 'process.stdout.write(String(process.pid))'], {
    encoding: 'utf8',
  });
  return Number(r.stdout);
}

/**
 * لقطةٌ لكلِّ ما تحتَ المجلَّد: المسار، وبصمةُ المحتوى، ووقتُ التعديل.
 * @param {string} dir
 * @returns {Record<string, string>}
 */
function snapshot(dir) {
  /** @type {Record<string, string>} */
  const out = {};
  const walk = (/** @type {string} */ d) => {
    for (const name of fs.readdirSync(d).sort()) {
      const p = path.join(d, name);
      const st = fs.statSync(p);
      if (st.isDirectory()) {
        out[p] = `dir ${st.mtimeMs}`;
        walk(p);
      } else out[p] = `${sha(fs.readFileSync(p, 'latin1'))} ${st.mtimeMs}`;
    }
  };
  walk(dir);
  return out;
}

/**
 * @param {Awaited<ReturnType<typeof preflight>>} r
 * @returns {string[]}
 */
const codes = (r) => r.findings.map((f) => `${f.severity}:${f.code}`).sort();

/** @param {object[]} entries */
const jsonl = (entries) => entries.map((e) => JSON.stringify(e)).join('\n') + '\n';

test('WL-785 ① دفترٌ نظيفٌ أنتجَه الإصدارُ الجديد: بلا مانع، ولا يتغيّرُ شيء', async () => {
  const env = fresh();
  const ledger = new CommandLedger(env.file, { fsync: false });
  ledger.begin({ id: 'a' });
  ledger.commit({ id: 'a' });
  ledger.begin({ id: 'b' });
  ledger.abort({ id: 'b' });
  ledger.begin({ id: 'b' });
  ledger.commit({ id: 'b' });
  const before = snapshot(env.dir);
  const r = await preflight(env.file);
  assert.deepEqual(snapshot(env.dir), before, 'لا بايتَ ولا وقتَ تعديلٍ ولا ملفَّ جديد');
  assert.equal(r.verdict, 'NO_BLOCKER_FOUND', JSON.stringify(r.findings));
  assert.equal(r.blockers, 0);
  assert.ok(codes(r).includes('info:LOAD_OK'));
  assert.ok(
    codes(r).includes('info:COMMITTED_AFTER_ABORTED'),
    'إعادةُ إرسالٍ مشروعةٌ تُذكَرُ ولا تمنع',
  );
  assert.equal(r.stats.committed, 2);
  assert.equal(r.stats.aborted, 1);
});

test('WL-785 ② دفترٌ اصطناعيٌّ بكلِّ تناقضٍ معروف: يُكشَفُ كلٌّ برمزِه، ولا إصلاح', async () => {
  const env = fresh();
  const now = new Date().toISOString();
  const body =
    jsonl([
      { id: 'r11', state: 'committed', pid: 1, at: now },
      { id: 'r11', state: 'aborted', pid: 1, at: now, reason: 'r11' }, // R11-01
      { id: 'dup', state: 'committed', pid: 1, at: now },
      { id: 'dup', state: 'committed', pid: 2, at: now }, // تأكيدٌ مزدوج
      { id: 'odd', state: 'weird', pid: 1, at: now },
      { state: 'committed', pid: 1, at: now },
    ]) +
    '{not json\n' +
    '{"id":"torn","sta';
  fs.writeFileSync(env.file, body);
  const before = snapshot(env.dir);
  const r = await preflight(env.file);
  assert.deepEqual(snapshot(env.dir), before, 'الأداةُ لا تكتب');
  assert.equal(fs.readFileSync(env.file, 'utf8'), body, 'المحتوى بايتاً ببايت');
  assert.equal(r.verdict, 'BLOCKED');
  const c = codes(r);
  for (const expected of [
    'blocker:ABORTED_AFTER_COMMITTED',
    'blocker:LOAD_FAILS',
    'warning:DUPLICATE_COMMITTED',
    'warning:UNKNOWN_STATE',
    'blocker:MISSING_ID',
    'blocker:MALFORMED_LINE',
    'warning:TORN_TAIL',
    'info:CLAIMS_DIR_ABSENT',
  ]) {
    assert.ok(c.includes(expected), `${expected} في ${c.join(', ')}`);
  }
  const r11 = r.findings.find((f) => f.code === 'ABORTED_AFTER_COMMITTED');
  assert.equal(r11?.id, 'r11');
  assert.equal(r11?.line, 2);
  assert.match(
    r.findings.find((f) => f.code === 'LOAD_FAILS')?.detail ?? '',
    /CORRUPT_COMMAND_LEDGER/,
  );
});

test('WL-785 ③ التأكيدُ المزدوجُ وحدَه تدقيقٌ لا مانع: الإصدارُ الجديدُ يُحمّلُه', async () => {
  const env = fresh();
  const now = new Date().toISOString();
  fs.writeFileSync(
    env.file,
    jsonl([
      { id: 'dup', state: 'committed', pid: 1, at: now },
      { id: 'dup', state: 'committed', pid: 2, at: now },
    ]),
  );
  const r = await preflight(env.file);
  assert.equal(r.verdict, 'NO_BLOCKER_FOUND', JSON.stringify(r.findings));
  assert.deepEqual(
    codes(r).filter((x) => !x.startsWith('info:')),
    ['warning:DUPLICATE_COMMITTED'],
  );
});

test('WL-785 ④ مجلَّدُ الحجوزات: علامةٌ عالقةٌ وقفلٌ ميّتٌ وحجزٌ غامضٌ وشاهدُ قبر', async () => {
  const env = fresh();
  const ledger = new CommandLedger(env.file, { fsync: false });
  ledger.begin({ id: 'done' });
  ledger.commit({ id: 'done' });
  const claims = env.file + '.claims';
  const h = (/** @type {string} */ id) => sha(id);
  fs.writeFileSync(
    path.join(claims, h('lost')),
    JSON.stringify({ id: 'lost', pid: deadPid(), at: new Date().toISOString(), token: 't' }) + '\n',
  );
  const lock = path.join(claims, `.lock-${h('lost')}`);
  fs.writeFileSync(
    lock,
    JSON.stringify({ id: 'lock:lost', pid: deadPid(), at: new Date().toISOString() }) + '\n',
  );
  fs.writeFileSync(
    `${lock}.breaking-${'a'.repeat(32)}`,
    JSON.stringify({ pid: deadPid(), at: new Date().toISOString() }) + '\n',
  );
  const before = snapshot(env.dir);
  const r = await preflight(env.file);
  assert.deepEqual(snapshot(env.dir), before);
  const c = codes(r);
  for (const expected of [
    'blocker:BREAK_MARKER',
    'warning:DEAD_LOCK_OLD_FORMAT',
    'warning:CLAIM_INDETERMINATE',
    'info:CLAIM_TOMBSTONE',
  ]) {
    assert.ok(c.includes(expected), `${expected} في ${c.join(', ')}`);
  }
  assert.equal(r.verdict, 'BLOCKED');
});

test('WL-785 ⑤ بوابةُ التشغيلِ المختلط: عمليةٌ قديمةٌ تحملُ قفلاً حيّاً بلا nonce تمنعُ الترقية، وإيقافُها يرفعُ المانع', async () => {
  const env = fresh();
  const ledger = new CommandLedger(env.file, { fsync: false });
  ledger.begin({ id: 'x' });
  ledger.commit({ id: 'x' });
  // عمليةٌ تُمثّلُ إصداراً قديماً: مسارُ الدفترِ في سطرِ أوامرِها، ومجلَّدُ عملِها مجلَّدُه، وتحملُ قفلاً
  // بصيغةِ الإصدارِ القديم (بلا nonce). لا تكتبُ شيئاً ولا تحذف.
  const old = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)', env.file], {
    cwd: env.dir,
  });
  try {
    await new Promise((r) => setTimeout(r, 150));
    const lock = path.join(env.file + '.claims', `.lock-${sha('y')}`);
    fs.writeFileSync(
      lock,
      JSON.stringify({ id: 'lock:y', pid: old.pid, at: new Date().toISOString() }) + '\n',
    );
    const r = await preflight(env.file);
    assert.equal(r.verdict, 'BLOCKED');
    const procs = r.findings.filter((f) => f.code === 'LEDGER_PROCESS');
    assert.deepEqual(
      procs.map((f) => f.pid),
      [old.pid],
    );
    assert.match(procs[0]?.detail ?? '', /cwd/);
    assert.match(procs[0]?.detail ?? '', /cmdline/);
    assert.ok(codes(r).includes('blocker:LIVE_LOCK_OLD_FORMAT'));
    const cli = spawnSync(process.execPath, [TOOL, env.file], { encoding: 'utf8' });
    assert.equal(cli.status, 2, 'رمزُ الخروجِ 2 مع المانع');
  } finally {
    old.kill('SIGKILL');
    await new Promise((r) => old.on('exit', r));
  }
  const after = await preflight(env.file);
  assert.equal(after.findings.filter((f) => f.code === 'LEDGER_PROCESS').length, 0);
  assert.ok(codes(after).includes('warning:DEAD_LOCK_OLD_FORMAT'), 'القفلُ صارَ ميّتاً');
  assert.equal(after.verdict, 'NO_BLOCKER_FOUND', JSON.stringify(after.findings));
  const cli = spawnSync(process.execPath, [TOOL, env.file], { encoding: 'utf8' });
  assert.equal(cli.status, 0, cli.stdout);
});

test('WL-785 ⑥ بوابةُ التشغيلِ المختلط: عمليةٌ تحملُ المسارَ في بيئتِها فقط تُرى أيضاً', async () => {
  const env = fresh();
  const idle = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {
    env: { ...process.env, LEDGER_FILE: env.file },
  });
  try {
    await new Promise((r) => setTimeout(r, 150));
    const r = await preflight(env.file);
    const procs = r.findings.filter((f) => f.code === 'LEDGER_PROCESS');
    assert.deepEqual(
      procs.map((f) => f.pid),
      [idle.pid],
    );
    assert.match(procs[0]?.detail ?? '', /environ/);
  } finally {
    idle.kill('SIGKILL');
    await new Promise((r) => idle.on('exit', r));
  }
});

/**
 * `R13-02`: يُخفي `/proc` عن الأداةِ (جذرٌ غيرُ موجود) — محاكاةُ منصّةٍ بلا `/proc` أو بـ`hidepid`.
 * @template T
 * @param {() => Promise<T> | T} fn
 * @returns {Promise<T>}
 */
async function withoutProc(fn) {
  const saved = procfs.root;
  procfs.root = path.join(os.tmpdir(), `no-proc-${process.pid}-${Date.now()}`);
  try {
    return await fn();
  } finally {
    // الاستعادةُ إلى القيمةِ المحفوظةِ قبلَ الانتظار عمداً — الاختباراتُ في الملفِّ متتابعة.
    Object.assign(procfs, { root: saved });
  }
}

test('R13-02 ⑦ /proc لا يُقرأ: القفلُ والحجزُ الحيّانِ حيّانِ بمعيارِ الدفتر (kill 0)، لا ميّتانِ ولا غامضان', async () => {
  const env = fresh();
  const ledger = new CommandLedger(env.file, { fsync: false });
  ledger.begin({ id: 'x' });
  ledger.commit({ id: 'x' });
  const claims = env.file + '.claims';
  // حاملٌ حيٌّ (هذه العملية) بـstartTicks لا تُقرأُ حينَ يُخفى /proc.
  fs.writeFileSync(
    path.join(claims, `.lock-${sha('y')}`),
    JSON.stringify({
      id: 'lock:y',
      pid: process.pid,
      at: new Date().toISOString(),
      nonce: 'n',
      startTicks: 1,
    }) + '\n',
  );
  fs.writeFileSync(
    path.join(claims, sha('live')),
    JSON.stringify({
      id: 'live',
      pid: process.pid,
      at: new Date().toISOString(),
      token: 't',
      startTicks: 1,
    }) + '\n',
  );
  const hidden = codes(await withoutProc(() => preflight(env.file)));
  assert.ok(hidden.includes('blocker:LIVE_LOCK'), hidden.join(', '));
  assert.ok(!hidden.includes('warning:DEAD_LOCK'), 'لا يُقرأُ تعذّرُ /proc موتاً');
  assert.ok(hidden.includes('blocker:CLAIM_LIVE'), hidden.join(', '));
  assert.ok(!hidden.includes('warning:CLAIM_INDETERMINATE'));
  assert.ok(hidden.includes('blocker:PROCESS_SCAN_UNAVAILABLE'));
  // ومع /proc: startTicks المخالفةُ تُقرأُ فتُحكَمُ إعادةَ استعمالٍ للرقم — المعيارُ نفسُه.
  const visible = codes(await preflight(env.file));
  assert.ok(visible.includes('warning:DEAD_LOCK'), visible.join(', '));
  assert.ok(visible.includes('warning:CLAIM_INDETERMINATE'), visible.join(', '));
  // والميتُ ميتٌ بلا /proc أيضاً: kill(pid, 0) يردُّ ESRCH.
  fs.writeFileSync(
    path.join(claims, `.lock-${sha('y')}`),
    JSON.stringify({ id: 'lock:y', pid: deadPid(), at: new Date().toISOString(), nonce: 'n' }) +
      '\n',
  );
  assert.ok(codes(await withoutProc(() => preflight(env.file))).includes('warning:DEAD_LOCK'));
});

/**
 * عمليةٌ تُمثّلُ إصداراً قديماً خاملاً: تفتحُ الدفترَ وتُحمّلُه ثمّ تنتظر، ولا تُبقي واصفاً ولا حجزاً.
 * تكتبُ `begin(later)` حينَ يصلُها سطرٌ على stdin.
 * @param {string} ledgerArg مسارُ الدفترِ كما تعرفُه العملية
 * @param {{ cwd: string, readFrom?: string }} options
 */
function idleOldProcess(ledgerArg, options) {
  const mod = path.resolve('src/root-of-trust/command-ledger.mjs');
  const code = `
    import fs from 'node:fs';
    import { CommandLedger } from ${JSON.stringify(mod)};
    const file = ${options.readFrom ? `JSON.parse(fs.readFileSync(${JSON.stringify(options.readFrom)}, 'utf8')).ledger` : JSON.stringify(ledgerArg)};
    const ledger = new CommandLedger(file, { fsync: false });
    ledger.load();
    process.stdout.write('ready\\n');
    process.stdin.once('data', () => { ledger.begin({ id: 'later' }); process.stdout.write('wrote\\n'); });
  `;
  const p = spawn(process.execPath, ['--input-type=module', '-e', code], {
    cwd: options.cwd,
    env: { PATH: process.env.PATH ?? '' },
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  /** @param {string} word */
  const said = (word) =>
    new Promise((resolve, reject) => {
      let out = '';
      p.stdout.on('data', (d) => {
        out += d;
        if (out.includes(word)) resolve(undefined);
      });
      p.once('exit', () => reject(new Error(`exited before ${word}: ${out}`)));
    });
  return { p, said };
}

for (const [name, setup] of /** @type {const} */ ([
  [
    'A1 مسارٌ من ملفِّ إعدادٍ ومجلَّدُ العمل /',
    (/** @type {ReturnType<typeof fresh>} */ env) => {
      const cfgDir = registerTmpRoot(fs.mkdtempSync(path.join(os.tmpdir(), 'wl785-cfg-')));
      const cfg = path.join(cfgDir, 'config.json');
      fs.writeFileSync(cfg, JSON.stringify({ ledger: env.file }));
      return idleOldProcess('', { cwd: '/', readFrom: cfg });
    },
  ],
  [
    'A2 مسارٌ نسبيٌّ ومجلَّدُ العملِ المجلَّدُ الأعلى',
    (/** @type {ReturnType<typeof fresh>} */ env) =>
      idleOldProcess(path.join(path.basename(path.dirname(env.file)), path.basename(env.file)), {
        cwd: path.dirname(path.dirname(env.file)),
      }),
  ],
])) {
  test(`R13-01 ⑧ حدٌّ معلن — ${name}: عمليةٌ خاملةٌ لا تُرى، فـNO_BLOCKER_FOUND ليسَ إثباتَ إيقاف`, async () => {
    const base = fresh();
    const dir = path.join(base.dir, 'ledger-dir');
    fs.mkdirSync(dir);
    const env = { dir, file: path.join(dir, 'ledger.jsonl') };
    const ledger = new CommandLedger(env.file, { fsync: false });
    ledger.begin({ id: 'x' });
    ledger.commit({ id: 'x' });
    const { p, said } = setup(env);
    try {
      await said('ready');
      const r = await preflight(env.file);
      // الحدُّ نفسُه: لا إشارةَ (لا fd ولا cwd ولا cmdline ولا environ) — والتقريرُ يقولُ ذلك.
      assert.equal(r.findings.filter((f) => f.code === 'LEDGER_PROCESS').length, 0);
      assert.equal(r.verdict, 'NO_BLOCKER_FOUND', JSON.stringify(r.findings));
      assert.equal(r.processGate.method, 'heuristic');
      assert.equal(r.processGate.provesStopped, false);
      assert.match(r.processGate.stopProofRequired, /service-manager/);
      assert.equal(r.processGate.knownMisses.length, 3);
      assert.ok(r.limits.some((l) => l.includes('R13-01') && l.includes('NO_BLOCKER_FOUND')));
      // والأثر: العمليةُ «غيرُ المرئية» تكتبُ بعدَ الفحص.
      const wrote = said('wrote');
      p.stdin.write('go\n');
      await wrote;
      assert.equal(new CommandLedger(env.file, { fsync: false }).state('later'), 'in-flight');
    } finally {
      p.kill('SIGKILL');
      await new Promise((r) =>
        p.exitCode === null && p.signalCode === null ? p.on('exit', r) : r(undefined),
      );
    }
  });
}

test('R13-02 ⑨ الوجودُ بمعيارِ الدفتر: EPERM وجود، وESRCH غياب', async () => {
  // pid 1 قائمٌ في كلِّ فضاء؛ ولغيرِ الجذرِ يردُّ kill(1, 0) ‏EPERM — فهو موجود، لا ميت.
  assert.equal(pidPresence(1), 'present');
  assert.equal(holderAlive(1, undefined), true);
  assert.equal(await withoutProc(() => holderAlive(1, 1)), true, 'بصمةٌ لا تُقرأُ لا تُقارَن');
  assert.equal(pidPresence(deadPid()), 'absent');
  assert.equal(pidPresence(0), 'absent');
});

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
import { preflight } from '../../scripts/ledger-upgrade-preflight.mjs';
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

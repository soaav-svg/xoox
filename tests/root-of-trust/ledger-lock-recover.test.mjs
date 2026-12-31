/**
 * `WL-785` — موتُ مستعيدِ القفلِ وعلامتُه العالقة (حدُّ `L12-2`) وأداةُ معالجتِها.
 *
 * عمليةٌ ابنةٌ حقيقيّةٌ تتوقّفُ عندَ `lock-break-verified` (تحملُ العلامةَ وقد قارنت القفلَ الميت)
 * ثمّ تُقتلُ بـ `SIGKILL` فعلاً. يُثبَتُ: (1) المعرّفُ يبقى مقفلاً — فشلٌ مغلق؛ (2) الأداةُ ترفضُ
 * ما دامَ حاملُ العلامةِ حيّاً، وتحكمُ بموتِه بالـ pid وزمنِ البدءِ لا بمرورِ الزمن؛ (3) بعدَ
 * الإزالةِ يعودُ المسارُ المعتادُ ولا يدخلُ المقطعَ الحرجَ اثنان.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { CommandLedger } from '../../src/root-of-trust/command-ledger.mjs';
import { markerHolderDead, recover } from '../../scripts/ledger-lock-recover.mjs';
import { procfs } from '../../scripts/ledger-upgrade-preflight.mjs';
import { registerTmpRoot } from '../helpers/tmp-roots.mjs';

const CHILD = path.resolve('tests/helpers/r11-ledger-child.mjs');
const TOOL = path.resolve('scripts/ledger-lock-recover.mjs');
const ID = 'cmd-wl785';
const H = createHash('sha256').update(ID).digest('hex');

function fresh() {
  const dir = registerTmpRoot(fs.mkdtempSync(path.join(os.tmpdir(), 'wl785-recover-')));
  const gate = path.join(dir, 'gate');
  fs.mkdirSync(gate);
  return { dir, gate, file: path.join(dir, 'ledger.jsonl') };
}

/** @returns {number} pid عمليةٍ انتهت */
function deadPid() {
  const r = spawnSync(process.execPath, ['-e', 'process.stdout.write(String(process.pid))'], {
    encoding: 'utf8',
  });
  return Number(r.stdout);
}

/**
 * @param {{ file: string, gate: string }} env
 * @param {string} name
 * @param {string[]} ops
 * @param {string[]} [pause]
 */
function child(env, name, ops, pause = []) {
  const cfg = JSON.stringify({ file: env.file, id: ID, name, gate: env.gate, pause, ops });
  const p = spawn(process.execPath, [CHILD, cfg], {
    env: { ...process.env, NODE_ENV: 'test', NODE_TEST_CONTEXT: undefined },
  });
  let out = '';
  let err = '';
  p.stdout.on('data', (/** @type {Buffer} */ d) => (out += d));
  p.stderr.on('data', (/** @type {Buffer} */ d) => (err += d));
  /** @type {Promise<{ code: number | null, signal: string | null, results: Array<{ op: string, ok?: true, code?: string }> | null, err: string }>} */
  const done = new Promise((resolve) => {
    p.on('exit', (/** @type {number | null} */ code, /** @type {string | null} */ signal) => {
      resolve({ code, signal, results: code === 0 ? JSON.parse(out.trim()) : null, err });
    });
  });
  return { p, done };
}

/** @param {string} flag */
async function reached(flag) {
  const deadline = Date.now() + 15_000;
  while (!fs.existsSync(flag)) {
    if (Date.now() > deadline) throw new Error(`لم تصل: ${path.basename(flag)}`);
    await new Promise((r) => setTimeout(r, 5));
  }
}
/**
 * @param {string} gate
 * @param {string} name
 * @param {string} point
 */
const at = (gate, name, point) => path.join(gate, `${name}@${point}`);
/**
 * @param {string} gate
 * @param {string} name
 * @param {string} point
 */
const go = (gate, name, point) => fs.writeFileSync(`${at(gate, name, point)}-go`, '');

/** @param {string} file */
const claimsOf = (file) => file + '.claims';
/** @param {string} file */
const lockOf = (file) => path.join(claimsOf(file), `.lock-${H}`);
/** @param {string} file */
const markersOf = (file) =>
  fs.existsSync(claimsOf(file))
    ? fs.readdirSync(claimsOf(file)).filter((n) => n.includes('.breaking-'))
    : [];
/** @param {string} file */
const states = (file) =>
  (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '')
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l).state);

/**
 * أمرٌ غامضٌ وقفلٌ ميّتٌ عليه، ثمّ عمليةٌ A تستعيدُه وتتوقّفُ بينَ المقارنةِ والحذف.
 * @param {ReturnType<typeof fresh>} env
 */
async function recovererAtVerified(env) {
  const seed = await child(env, 'seed', ['begin']).done;
  assert.deepEqual(seed.results, [{ op: 'begin', ok: true }]);
  fs.writeFileSync(
    lockOf(env.file),
    JSON.stringify({ pid: deadPid(), at: new Date().toISOString() }) + '\n',
  );
  const a = child(env, 'A', ['resolve-false'], ['lock-break-verified']);
  await reached(at(env.gate, 'A', 'lock-break-verified'));
  assert.equal(markersOf(env.file).length, 1, 'A تحملُ العلامة');
  return a;
}

test('L12-2 ① SIGKILL للمستعيدِ عندَ lock-break-verified: تبقى العلامةُ والمعرّفُ مقفلٌ (فشلٌ مغلق)', async () => {
  const env = fresh();
  const a = await recovererAtVerified(env);
  a.p.kill('SIGKILL');
  const ad = await a.done;
  assert.equal(ad.signal, 'SIGKILL');
  assert.equal(markersOf(env.file).length, 1, 'العلامةُ باقيةٌ بعدَ موتِ حاملِها');
  const b = await child(env, 'B', ['resolve-false']).done;
  assert.deepEqual(b.results, [{ op: 'resolve-false', code: 'LEDGER_CLAIMS_LOCKED' }]);
  assert.deepEqual(states(env.file), [], 'لا قرارَ كُتب');
});

test('L12-2 ② الأداةُ ترفضُ ما دامَ حاملُ العلامةِ حيّاً، ولا تمسُّ شيئاً', async () => {
  const env = fresh();
  const a = await recovererAtVerified(env);
  const before = markersOf(env.file);
  const report = recover(env.file, { apply: true });
  assert.equal(report.refused, 1);
  assert.equal(report.results[0]?.action, 'refused');
  assert.deepEqual(markersOf(env.file), before, 'العلامةُ لم تُزَل');
  assert.ok(fs.existsSync(lockOf(env.file)), 'القفلُ لم يُمسّ');
  go(env.gate, 'A', 'lock-break-verified');
  const ad = await a.done;
  assert.deepEqual(ad.results, [{ op: 'resolve-false', ok: true }]);
  assert.deepEqual(markersOf(env.file), [], 'حاملُها الحيُّ أزالها بنفسِه');
});

test('L12-2 ③ بعدَ SIGKILL: تقريرٌ بلا تطبيق، ثمّ إزالةٌ، ثمّ لا يدخلُ اثنانِ معاً', async () => {
  const env = fresh();
  const a = await recovererAtVerified(env);
  a.p.kill('SIGKILL');
  await a.done;

  // تقريرٌ فقط: لا يتغيّرُ شيء.
  const dry = spawnSync(process.execPath, [TOOL, env.file], { encoding: 'utf8' });
  assert.equal(dry.status, 0, dry.stderr);
  const dryReport = JSON.parse(dry.stdout);
  assert.equal(dryReport.results[0].action, 'would-remove');
  assert.equal(markersOf(env.file).length, 1);

  const applied = spawnSync(process.execPath, [TOOL, env.file, '--apply'], { encoding: 'utf8' });
  assert.equal(applied.status, 0, applied.stderr);
  assert.equal(JSON.parse(applied.stdout).results[0].action, 'removed');
  assert.deepEqual(markersOf(env.file), []);
  assert.ok(fs.existsSync(lockOf(env.file)), 'القفلُ الميتُ لا تمسُّه الأداة');

  // المسارُ المعتاد: B تستعيدُ القفلَ الميتَ وتدخلُ وتتوقّف؛ C لا تدخلُ معها.
  const log = () =>
    fs.readFileSync(path.join(env.gate, 'cs.log'), { encoding: 'utf8', flag: 'a+' });
  const b = child(env, 'B', ['resolve-false'], ['lock-acquired']);
  await reached(at(env.gate, 'B', 'lock-acquired'));
  const c = await child(env, 'C', ['resolve-true']).done;
  assert.deepEqual(c.results, [{ op: 'resolve-true', code: 'LEDGER_CLAIMS_LOCKED' }]);
  assert.equal(log(), 'B enter\n', 'C لم تدخلِ المقطعَ الحرجَ مع B');
  go(env.gate, 'B', 'lock-acquired');
  const bd = await b.done;
  assert.deepEqual(bd.results, [{ op: 'resolve-false', ok: true }]);
  assert.equal(log(), 'B enter\nB exit\n');
  assert.deepEqual(states(env.file), ['aborted'], 'قرارٌ واحد');
  assert.equal(new CommandLedger(env.file, { fsync: false }).state(ID), 'aborted');
});

test('L12-2 ④ الحكمُ بموتِ الحاملِ بزمنِ البدءِ لا بمرورِ الزمن (إعادةُ استعمالِ الرقم)', () => {
  // رقمٌ حيٌّ (هذه العملية) بدأ بعدَ وقتِ العلامة: ليسَ حاملَها — رقمٌ أُعيدَ استعمالُه.
  assert.equal(markerHolderDead({ pid: process.pid, at: '1970-01-01T00:00:00.000Z' }).dead, true);
  // الرقمُ نفسُه بوقتٍ بعدَ بدئِه: قد يكونُ حاملَها — لا حكمَ بالموتِ مهما طالَ الزمن.
  assert.equal(markerHolderDead({ pid: process.pid, at: new Date().toISOString() }).dead, false);
  assert.equal(markerHolderDead({ pid: deadPid(), at: new Date().toISOString() }).dead, true);
  assert.equal(markerHolderDead({ at: new Date().toISOString() }).dead, false, 'بلا pid لا حكم');
  assert.equal(markerHolderDead({ pid: process.pid, at: 'x' }).dead, false);
});

test('L12-2 ⑤ القفلُ الذي تستعيدُه العلامةُ حيٌّ: رفض؛ وعلامةٌ يتيمةٌ عن قفلٍ آخر تُزالُ دونَ مسِّه', () => {
  const env = fresh();
  fs.mkdirSync(claimsOf(env.file));
  const liveLock =
    JSON.stringify({ pid: process.pid, at: new Date().toISOString(), nonce: 'n' }) + '\n';
  fs.writeFileSync(lockOf(env.file), liveLock);
  const digest = createHash('sha256').update(liveLock).digest('hex').slice(0, 32);
  const marker = `${lockOf(env.file)}.breaking-${digest}`;
  fs.writeFileSync(marker, JSON.stringify({ pid: deadPid(), at: new Date().toISOString() }) + '\n');
  assert.equal(recover(env.file, { apply: true }).results[0]?.action, 'refused');
  assert.ok(fs.existsSync(marker));

  fs.rmSync(marker);
  const orphan = `${lockOf(env.file)}.breaking-${'0'.repeat(32)}`;
  fs.writeFileSync(orphan, JSON.stringify({ pid: deadPid(), at: new Date().toISOString() }) + '\n');
  assert.equal(recover(env.file, { apply: true }).results[0]?.action, 'removed');
  assert.equal(fs.readFileSync(lockOf(env.file), 'utf8'), liveLock, 'القفلُ الحيُّ لم يُمسّ');
});

test('L12-2 ⑥ علامةٌ فارغةٌ (ماتَ قبلَ الكتابة): تُزالُ فقط إن لم تُشِر عمليةٌ إلى مجلَّدِ الدفتر', async () => {
  const env = fresh();
  fs.mkdirSync(claimsOf(env.file));
  const marker = `${lockOf(env.file)}.breaking-${'1'.repeat(32)}`;
  fs.writeFileSync(marker, '');
  const idle = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)', env.file]);
  try {
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(recover(env.file, { apply: true }).results[0]?.action, 'refused');
    assert.ok(fs.existsSync(marker));
  } finally {
    idle.kill('SIGKILL');
    await new Promise((r) => idle.on('exit', r));
  }
  assert.equal(recover(env.file, { apply: true }).results[0]?.action, 'removed');
});

/**
 * `R13-02`: يُخفي `/proc` عن الأداةِ (جذرٌ غيرُ موجود) — محاكاةُ منصّةٍ بلا `/proc` أو بـ`hidepid`.
 * @template T
 * @param {() => T} fn
 * @returns {T}
 */
function withoutProc(fn) {
  const saved = procfs.root;
  procfs.root = path.join(os.tmpdir(), `no-proc-${process.pid}-${Date.now()}`);
  try {
    return fn();
  } finally {
    procfs.root = saved;
  }
}

test('R13-02 ⑦ /proc لا يُقرأ وحاملُ العلامةِ حيّ: لا يُحكَمُ بموتِه، والأداةُ ترفضُ ولا تُزيل', async () => {
  // الحكمُ نفسُه: رقمٌ حيٌّ بوقتٍ قديم يُحكَمُ إعادةَ استعمالٍ مع /proc (‏④)، ولا يُحكَمُ به بدونه.
  const old = { pid: process.pid, at: '1970-01-01T00:00:00.000Z' };
  assert.equal(markerHolderDead(old).dead, true);
  const hidden = withoutProc(() => markerHolderDead(old));
  assert.equal(hidden.dead, false, hidden.why);
  assert.match(hidden.why, /kill 0/);
  // والميتُ ميتٌ بلا /proc: kill(pid, 0) يردُّ ESRCH.
  assert.equal(withoutProc(() => markerHolderDead({ pid: deadPid(), at: old.at })).dead, true);

  // حاملٌ حيٌّ حقيقيّ: A متوقّفةٌ بينَ المقارنةِ والحذف وتحملُ العلامة.
  const env = fresh();
  const a = await recovererAtVerified(env);
  const before = markersOf(env.file);
  const report = withoutProc(() => recover(env.file, { apply: true }));
  assert.equal(report.refused, 1, JSON.stringify(report));
  assert.equal(report.results[0]?.action, 'refused');
  assert.deepEqual(markersOf(env.file), before, 'علامةُ الحاملِ الحيِّ لم تُزَل');
  assert.ok(fs.existsSync(lockOf(env.file)), 'القفلُ لم يُمسّ');
  go(env.gate, 'A', 'lock-break-verified');
  const ad = await a.done;
  assert.deepEqual(ad.results, [{ op: 'resolve-false', ok: true }]);
  assert.deepEqual(markersOf(env.file), [], 'حاملُها الحيُّ أزالها بنفسِه');

  // والعلامةُ الفارغةُ بلا /proc: لا يُحكَمُ بغيابِ العمليات.
  const empty = `${lockOf(env.file)}.breaking-${'2'.repeat(32)}`;
  fs.writeFileSync(empty, '');
  const emptyReport = withoutProc(() => recover(env.file, { apply: true }));
  assert.equal(emptyReport.results[0]?.action, 'refused');
  assert.match(emptyReport.results[0]?.why[0] ?? '', /لا يُقرأ — لا يُحكَمُ بغيابِ العمليات/);
  assert.ok(fs.existsSync(empty));
});

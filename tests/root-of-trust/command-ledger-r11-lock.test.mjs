/**
 * `R11-01` وسباقُ القفل (البند 4 من مراجعة #41) — اختباراتُ انحدارٍ حتميّةٌ متعدّدةُ العمليات.
 *
 * `R11-01`: ‏`resolveIndeterminate` كانَ يفحصُ «غامض» خارجَ القفلِ ولا يُعيدُه داخلَه، فيقبلُ
 * قرارَينِ متعارضَين (‏`executed: true` ثمّ `false`) للأمرِ نفسِه، فيُكتبُ `committed` ثمّ
 * `aborted`، ويُقرأُ الدفترُ بعدَها «ملغى» فيقبلُ `begin` إعادةَ إصدارِ أمرٍ نُفِّذ.
 *
 * سباقُ القفل: استعادةُ القفلِ الميتِ كانت تحذفُ **ما في المسارِ الآن** لا القفلَ الذي قُرئ،
 * والتحريرُ يحذفُ أيَّ قفل — فيدخلُ المقطعَ الحرجَ اثنان.
 *
 * كلُّ عمليةٍ ابنةٌ حقيقيّةٌ تتوقّفُ عندَ نقطةٍ مُسمّاةٍ (‏`interleave`) حتى يُطلقَها المُنسِّق،
 * فالتداخلُ مفروضٌ بالترتيبِ لا بالتوقيت. ويقيسُ ملفُّ الطفراتِ المرافقُ أنّ حذفَ كلِّ إصلاحٍ
 * يُعيدُ العيبَ (‏`command-ledger-r11-lock-mutations.test.mjs`).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { CommandLedger } from '../../src/root-of-trust/command-ledger.mjs';
import { registerTmpRoot } from '../helpers/tmp-roots.mjs';

const CHILD = path.resolve('tests/helpers/r11-ledger-child.mjs');
const ID = 'cmd-r11';

function fresh() {
  const dir = registerTmpRoot(fs.mkdtempSync(path.join(os.tmpdir(), 'r11-lock-')));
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
  /** @type {Promise<Array<{ op: string, ok?: true, code?: string }>>} */
  const done = new Promise((resolve, reject) => {
    p.on('exit', (/** @type {number | null} */ code) => {
      if (code !== 0) reject(new Error(`${name} خرجت ${code}:\n${err}`));
      else resolve(JSON.parse(out.trim()));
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

/**
 * يصنعُ أمراً غامضاً: حجزٌ صاحبُه ماتَ بلا تثبيتٍ ولا إلغاء.
 * @param {{ file: string, gate: string }} env
 */
async function indeterminate(env) {
  const r = await child(env, 'seed', ['begin']).done;
  assert.deepEqual(r, [{ op: 'begin', ok: true }]);
  assert.equal(new CommandLedger(env.file, { fsync: false }).state(ID), 'indeterminate');
}

/** @param {string} file */
const lines = (file) =>
  (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '')
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l).state);

/** @param {string} file */
function lockPathOf(file) {
  return path.join(file + '.claims', `.lock-${createHash('sha256').update(ID).digest('hex')}`);
}

for (const [first, second, winner] of /** @type {[string, string, string][]} */ ([
  ['resolve-true', 'resolve-false', 'committed'],
  ['resolve-false', 'resolve-true', 'aborted'],
])) {
  test(`R11-01 ① قرارانِ متعارضانِ من عمليّتين (${first} ثمّ ${second}): يُقبلُ الأوّلُ وحدَه`, async () => {
    const env = fresh();
    await indeterminate(env);
    const a = child(env, 'A', [first], ['resolve-checked']);
    const b = child(env, 'B', [second], ['resolve-checked']);
    // كلتاهما رأت «غامض» خارجَ القفل — وهذا بالضبطِ تداخلُ R11-01.
    await reached(at(env.gate, 'A', 'resolve-checked'));
    await reached(at(env.gate, 'B', 'resolve-checked'));
    go(env.gate, 'A', 'resolve-checked');
    assert.deepEqual(await a.done, [{ op: first, ok: true }]);
    go(env.gate, 'B', 'resolve-checked');
    assert.deepEqual(await b.done, [{ op: second, code: 'UNKNOWN_COMMAND' }]);
    assert.deepEqual(lines(env.file), [winner], 'سطرُ قرارٍ واحدٌ لا قراران');
    assert.equal(new CommandLedger(env.file, { fsync: false }).state(ID), winner);
  });
}

test('R11-01 ④ قرارا «نُفِّذ» متزامنان: لا يُكتبُ تأكيدُ التنفيذِ مرّتين', async () => {
  const env = fresh();
  await indeterminate(env);
  const a = child(env, 'A', ['resolve-true'], ['resolve-checked']);
  const b = child(env, 'B', ['resolve-true'], ['resolve-checked']);
  await reached(at(env.gate, 'A', 'resolve-checked'));
  await reached(at(env.gate, 'B', 'resolve-checked'));
  go(env.gate, 'A', 'resolve-checked');
  assert.deepEqual(await a.done, [{ op: 'resolve-true', ok: true }]);
  go(env.gate, 'B', 'resolve-checked');
  assert.deepEqual(await b.done, [{ op: 'resolve-true', code: 'UNKNOWN_COMMAND' }]);
  assert.deepEqual(lines(env.file), ['committed'], 'تأكيدٌ واحدٌ لا تأكيدان');
});

test('R11-01 ② إعادةُ تحميلِ الدفترِ بعدَ القرارات، ورفضُ التسلسلِ المتناقض', async () => {
  const env = fresh();
  await indeterminate(env);
  const a = child(env, 'A', ['resolve-true'], ['resolve-checked']);
  const b = child(env, 'B', ['resolve-false'], ['resolve-checked']);
  await reached(at(env.gate, 'A', 'resolve-checked'));
  await reached(at(env.gate, 'B', 'resolve-checked'));
  go(env.gate, 'A', 'resolve-checked');
  await a.done;
  go(env.gate, 'B', 'resolve-checked');
  await b.done;
  // نسخةٌ جديدةٌ تقرأُ من القرصِ وحدَه.
  const reloaded = new CommandLedger(env.file, { fsync: false });
  assert.equal(reloaded.state(ID), 'committed');
  assert.equal(reloaded.has(ID), true);

  // التسلسلُ المتناقضُ نفسُه (كما كانَ R11-01 يكتبُه) يُرفضُ عندَ التحميلِ لا يُقرأُ «ملغى».
  const bad = fresh();
  const row = (/** @type {string} */ state) =>
    JSON.stringify({ id: ID, state, pid: 1, at: new Date().toISOString() });
  fs.writeFileSync(bad.file, `${row('committed')}\n${row('aborted')}\n`);
  assert.throws(
    () => new CommandLedger(bad.file, { fsync: false }).state(ID),
    (/** @type {any} */ e) =>
      e.code === 'CORRUPT_COMMAND_LEDGER' && /R11-01/.test(e.detail ?? e.message),
  );
  // والمشروعُ لا يُرفض: إلغاءٌ ثمّ إعادةُ إرسالٍ مُثبَّتة.
  const ok = fresh();
  fs.writeFileSync(ok.file, `${row('aborted')}\n${row('committed')}\n`);
  assert.equal(new CommandLedger(ok.file, { fsync: false }).state(ID), 'committed');
});

test('R11-01 ③ لا يُعادُ إصدارُ أمرٍ سبقَ تأكيدُ تنفيذِه — ولو بعدَ قرارٍ معاكسٍ مرفوض', async () => {
  const env = fresh();
  await indeterminate(env);
  const a = child(env, 'A', ['resolve-true'], ['resolve-checked']);
  const b = child(env, 'B', ['resolve-false'], ['resolve-checked']);
  await reached(at(env.gate, 'A', 'resolve-checked'));
  await reached(at(env.gate, 'B', 'resolve-checked'));
  go(env.gate, 'A', 'resolve-checked');
  await a.done;
  go(env.gate, 'B', 'resolve-checked');
  await b.done;
  const c = await child(env, 'C', ['begin']).done;
  assert.deepEqual(c, [{ op: 'begin', code: 'REPLAYED_COMMAND' }]);
  assert.deepEqual(lines(env.file), ['committed']);
});

test('القفل ① استعادةُ قفلٍ ميتٍ متزامنةً: لا يدخلُ المقطعَ الحرجَ اثنان', async () => {
  const env = fresh();
  await indeterminate(env);
  const lock = lockPathOf(env.file);
  fs.writeFileSync(lock, JSON.stringify({ pid: deadPid(), at: new Date().toISOString() }) + '\n');
  const a = child(env, 'A', ['resolve-true'], ['lock-stale-judged', 'lock-acquired']);
  const b = child(env, 'B', ['resolve-true'], ['lock-stale-judged']);
  // كلتاهما حكمت أنّ القفلَ ميتٌ — بينَ الفحصِ والكتابة.
  await reached(at(env.gate, 'A', 'lock-stale-judged'));
  await reached(at(env.gate, 'B', 'lock-stale-judged'));
  go(env.gate, 'A', 'lock-stale-judged');
  await reached(at(env.gate, 'A', 'lock-acquired')); // A داخلَ المقطعِ وتمسكُه
  go(env.gate, 'B', 'lock-stale-judged');
  const rb = await b.done; // B تنتهي و A ما تزالُ تمسكُ القفل
  const during = fs.readFileSync(path.join(env.gate, 'cs.log'), 'utf8');
  assert.equal(during, 'A enter\n', `دخلَ اثنانِ معاً:\n${during}`);
  assert.deepEqual(rb, [{ op: 'resolve-true', code: 'LEDGER_CLAIMS_LOCKED' }]);
  assert.equal(fs.existsSync(lock), true, 'قفلُ A الحيُّ ما زالَ قائماً');
  go(env.gate, 'A', 'lock-acquired');
  assert.deepEqual(await a.done, [{ op: 'resolve-true', ok: true }]);
  assert.equal(fs.readFileSync(path.join(env.gate, 'cs.log'), 'utf8'), 'A enter\nA exit\n');
  assert.deepEqual(lines(env.file), ['committed']);
  assert.deepEqual(
    fs.readdirSync(env.file + '.claims').filter((n) => n.includes('.breaking-')),
    [],
    'لا تبقى علامةُ استعادة',
  );
});

test('القفل ② التحريرُ لا يحذفُ قفلاً ليسَ نسختَه', async () => {
  const env = fresh();
  await indeterminate(env);
  const lock = lockPathOf(env.file);
  const a = child(env, 'A', ['resolve-true'], ['lock-release']);
  await reached(at(env.gate, 'A', 'lock-release'));
  // بينَ قرارِ A أن يُحرِّرَ وحذفِه: صارَ في المسارِ قفلُ غيرِه (حيٌّ: هذه العملية).
  const foreign =
    JSON.stringify({ pid: process.pid, at: new Date().toISOString(), nonce: 'x' }) + '\n';
  fs.writeFileSync(lock, foreign);
  go(env.gate, 'A', 'lock-release');
  assert.deepEqual(await a.done, [{ op: 'resolve-true', ok: true }]);
  assert.equal(fs.existsSync(lock) && fs.readFileSync(lock, 'utf8'), foreign, 'حُذفَ قفلُ غيرِه');
  fs.rmSync(lock);
});

test('القفل ③ علامةُ الاستعادةِ حصريّة: لا يستعيدُ النسخةَ الميتةَ نفسَها اثنان', async () => {
  const env = fresh();
  await indeterminate(env);
  const lock = lockPathOf(env.file);
  fs.writeFileSync(lock, JSON.stringify({ pid: deadPid(), at: new Date().toISOString() }) + '\n');
  const log = () =>
    fs.readFileSync(path.join(env.gate, 'cs.log'), { encoding: 'utf8', flag: 'a+' });
  const a = child(env, 'A', ['resolve-true'], ['lock-break-verified', 'lock-acquired']);
  // A قارنت القفلَ الميتَ بما قرأته وتحملُ العلامة — بينَ المقارنةِ والحذف.
  await reached(at(env.gate, 'A', 'lock-break-verified'));
  const b = child(env, 'B', ['resolve-true'], ['lock-break-verified', 'lock-acquired']);
  const bAt = at(env.gate, 'B', 'lock-break-verified');
  const outcome = await Promise.race([
    b.done.then((r) => ({ done: r })),
    reached(bAt).then(() => ({ inside: true })),
  ]);
  if ('inside' in outcome) {
    // بلا الحصريّة: B في النافذةِ نفسِها. يُكمَلُ التداخلُ ليُرى أثرُه: دخولُ اثنين.
    go(env.gate, 'B', 'lock-break-verified');
    await reached(at(env.gate, 'B', 'lock-acquired'));
    go(env.gate, 'A', 'lock-break-verified');
    const deadline = Date.now() + 15_000;
    while (!fs.existsSync(at(env.gate, 'A', 'lock-acquired')) && Date.now() < deadline) {
      if (fs.existsSync(env.file) && lines(env.file).length > 0) break;
      await new Promise((r) => setTimeout(r, 5));
    }
    const both = log();
    go(env.gate, 'A', 'lock-acquired');
    go(env.gate, 'B', 'lock-acquired');
    await Promise.allSettled([a.done, b.done]);
    assert.fail(`دخلت B نافذةَ الاستعادةِ و A تحملُ العلامة؛ المقطعُ الحرج:\n${both}`);
  }
  assert.deepEqual(outcome.done, [{ op: 'resolve-true', code: 'LEDGER_CLAIMS_LOCKED' }]);
  assert.equal(log(), '', 'لم يدخل أحد');
  go(env.gate, 'A', 'lock-break-verified');
  await reached(at(env.gate, 'A', 'lock-acquired'));
  go(env.gate, 'A', 'lock-acquired');
  assert.deepEqual(await a.done, [{ op: 'resolve-true', ok: true }]);
  assert.equal(log(), 'A enter\nA exit\n');
  assert.deepEqual(lines(env.file), ['committed']);
});

test('abort() ① صاحبٌ حيٌّ يُلغي داخلَ القفل: لا يُقبلُ قرارٌ غامضٌ ولا تثبيتٌ من غيرِه', async () => {
  const env = fresh();
  // ‏`begin` لا يأخذُ القفل؛ فأوّلُ مرورٍ به لـ abort: يتوقّفُ داخلَ قفلِه بعدَ فحصِه `REPLAYED` خارجَه.
  const p1 = child(env, 'P1', ['begin', 'abort'], ['lock-acquired#1']);
  await reached(at(env.gate, 'P1', 'lock-acquired#1'));
  const p2 = await child(env, 'P2', ['resolve-true', 'resolve-false', 'commit']).done;
  assert.deepEqual(p2, [
    { op: 'resolve-true', code: 'UNKNOWN_COMMAND' },
    { op: 'resolve-false', code: 'UNKNOWN_COMMAND' },
    { op: 'commit', code: 'LEDGER_CLAIMS_LOCKED' }, // القفلُ بيدِ P1 الحيّة: حصريّ
  ]);
  go(env.gate, 'P1', 'lock-acquired#1');
  assert.deepEqual(await p1.done, [
    { op: 'begin', ok: true },
    { op: 'abort', ok: true },
  ]);
  assert.deepEqual(lines(env.file), ['aborted']);
  assert.equal(new CommandLedger(env.file, { fsync: false }).state(ID), 'aborted');
});

test('منفذُ التداخلِ مُهمَلٌ في الإنتاج: لا يُنادى خطّافٌ بـ NODE_ENV=production', () => {
  const env = fresh();
  fs.mkdirSync(env.file + '.claims');
  fs.writeFileSync(env.file, '');
  /** @type {string[]} */
  const calls = [];
  const ledger = new CommandLedger(env.file, {
    fsync: false,
    env: { NODE_ENV: 'production' },
    interleave: (point) => calls.push(point),
  });
  ledger.begin({ id: ID });
  ledger.abort({ id: ID });
  assert.deepEqual(calls, []);
  assert.equal(ledger.state(ID), 'aborted');
});

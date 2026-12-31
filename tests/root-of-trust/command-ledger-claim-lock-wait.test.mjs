/**
 * `XLOG-002-L` — قفلُ المعرّفِ ينتظرُ صاحباً حيّاً من عمليةٍ أخرى انتظاراً **محدوداً**.
 *
 * كانَ `#acquireClaimLock` يرمي `LEDGER_CLAIMS_LOCKED` فوراً متى وجدَ القفلَ بيدِ عمليةٍ حيّة،
 * فيُرفَضُ تثبيتُ المالكِ تحتَ تنافسٍ مشروعٍ على قفلٍ يُحرَّرُ بعدَ أجزاءٍ من الثانية (قيسَ
 * 30 و34 و38 من 100 في سيناريو `command-ledger.test.mjs` «إلغاءٌ متزامنٌ مع التثبيت»).
 * الآنَ: إعادةٌ كلَّ `CLAIM_LOCK_POLL_MS` حتى `CLAIM_LOCK_WAIT_MS`، ثمّ الرفضُ نفسُه.
 * وما لم يتغيّر يُختبرُ هنا أيضاً: القفلُ المجهولُ وقفلُ العمليةِ نفسِها يُرفضان فوراً،
 * والقفلُ الميتُ يُستعاد، وغيرُ المالكِ لا يُلغي ولا يُثبِّت.
 *
 * الصاحبُ الحيُّ عمليةٌ ابنةٌ حقيقيّةٌ تكتبُ ملفَّ القفلِ بصيغةِ الدفترِ نفسِها (‏`pid`
 * و`startTicks` حقيقيّان) وتمسكُه مدةً محدّدة — فالتوقيتُ حتميٌّ لا سباق.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, generateKeyPairSync, sign, verify } from 'node:crypto';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { pathToFileURL } from 'node:url';

import * as ledgerModule from '../../src/root-of-trust/command-ledger.mjs';
import { registerTmpRoot } from '../helpers/tmp-roots.mjs';

const { CommandLedger } = ledgerModule;
// قبلَ الإصلاحِ لا يوجدُ الثابت؛ فيُقاسُ على القيمةِ المعلَنةِ نفسِها كي يرسبَ الاختبارُ بالسلوكِ لا بالاستيراد.
const WAIT = ledgerModule.CLAIM_LOCK_WAIT_MS ?? 1000;
const MODULE = pathToFileURL(path.resolve('src/root-of-trust/command-ledger.mjs')).href;

function signer() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  /** @param {object} o */
  const canon = (o) => Buffer.from(JSON.stringify(o, Object.keys(o).sort()));
  return {
    keyId: '07',
    activeVersion: 1,
    /** @param {object} p */
    async signAsync(p) {
      return sign(null, canon(p), privateKey).toString('base64url');
    },
    /**
     * @param {object} p
     * @param {string} s
     */
    verify(p, s) {
      return verify(null, canon(p), publicKey, Buffer.from(s, 'base64url'));
    },
  };
}

/** @param {{ signed?: boolean }} [o] */
function fresh(o = {}) {
  const dir = registerTmpRoot(fs.mkdtempSync(path.join(os.tmpdir(), 'xlog002l-')));
  const file = path.join(dir, 'ledger.jsonl');
  const ledger = new CommandLedger(file, {
    fsync: false,
    ...(o.signed ? { signer: signer() } : {}),
  });
  return { dir, file, ledger };
}

/**
 * @param {InstanceType<typeof CommandLedger>} ledger
 * @param {string} id
 */
function lockPathOf(ledger, id) {
  return path.join(ledger.claimsDir, `.lock-${createHash('sha256').update(id).digest('hex')}`);
}

/**
 * عمليةٌ ابنةٌ حيّةٌ تمسكُ قفلَ المعرّفِ `holdMs` ثمّ تُحرِّرُه (أو تموتُ دونَ تحريرٍ إن `leave`).
 * @param {string} lock
 * @param {string} id
 * @param {number} holdMs
 * @param {{ leave?: boolean }} [o]
 * @returns {Promise<{ exited: Promise<number | null> }>}
 */
async function holdLock(lock, id, holdMs, o = {}) {
  const script = `
    const fs = require('fs');
    const st = fs.readFileSync('/proc/self/stat', 'utf8');
    const ticks = Number(st.slice(st.lastIndexOf(')') + 2).split(' ')[19]);
    fs.writeFileSync(${JSON.stringify(lock)}, JSON.stringify({ id: ${JSON.stringify(`lock:${id}`)}, pid: process.pid, at: new Date().toISOString(), startTicks: ticks }) + '\\n', { flag: 'wx' });
    process.stdout.write('held\\n');
    setTimeout(() => { ${o.leave ? '' : `fs.rmSync(${JSON.stringify(lock)}, { force: true });`} process.exit(0); }, ${holdMs});`;
  const child = spawn(process.execPath, ['-e', script], { stdio: ['ignore', 'pipe', 'inherit'] });
  const exited = new Promise((resolve) => child.on('exit', resolve));
  await new Promise((resolve, reject) => {
    child.stdout.once('data', resolve);
    child.once('error', reject);
  });
  return { exited };
}

/** @param {() => unknown} fn */
function timed(fn) {
  const t0 = performance.now();
  let code = 'OK';
  try {
    fn();
  } catch (error) {
    code = /** @type {{ code?: string }} */ (error).code ?? String(error);
  }
  return { code, ms: performance.now() - t0 };
}

test('XLOG002L-1: قفلٌ بيدِ عمليةٍ حيّةٍ أقصرُ من المهلة ⇒ تثبيتُ المالكِ ينتظرُ وينجح', async () => {
  const { ledger } = fresh();
  const id = 'l1';
  ledger.begin({ id });
  const { exited } = await holdLock(lockPathOf(ledger, id), id, 200);
  const r = timed(() => ledger.commit({ id }));
  await exited;
  assert.equal(r.code, 'OK', `التثبيتُ رُفض (${r.code}) بدلَ أن ينتظرَ قفلاً يُحرَّرُ قبلَ المهلة`);
  assert.equal(ledger.state(id), 'committed');
  assert.ok(r.ms >= 100, `لم ينتظر (${r.ms.toFixed(0)}ms) — فالقفلُ لم يكن ممسوكاً حقّاً`);
  assert.ok(r.ms < WAIT, `انتظرَ ${r.ms.toFixed(0)}ms، أكثرَ من المهلة`);
});

test('XLOG002L-2: قفلٌ بيدِ عمليةٍ حيّةٍ أطولُ من المهلة ⇒ LEDGER_CLAIMS_LOCKED بعدَ المهلة لا قبلَها ولا بعدَها بكثير', async () => {
  const { ledger } = fresh();
  const id = 'l2';
  ledger.begin({ id });
  const { exited } = await holdLock(lockPathOf(ledger, id), id, WAIT + 2000);
  const r = timed(() => ledger.commit({ id }));
  assert.equal(r.code, 'LEDGER_CLAIMS_LOCKED');
  assert.ok(r.ms >= WAIT - 50, `رُفضَ بعدَ ${r.ms.toFixed(0)}ms، قبلَ المهلة (${WAIT}ms)`);
  assert.ok(r.ms <= WAIT + 750, `رُفضَ بعدَ ${r.ms.toFixed(0)}ms — الانتظارُ تجاوزَ حدَّه`);
  assert.equal(ledger.state(id), 'in-flight', 'الرفضُ مسَّ الحجز');
  await exited;
  ledger.commit({ id });
  assert.equal(ledger.state(id), 'committed', 'بعدَ التحريرِ لم يعد التثبيتُ ممكناً');
});

test('XLOG002L-3: المسارُ الموقَّعُ ينتظرُ دونَ حجبِ الحلقة وينجح', async () => {
  const { ledger } = fresh({ signed: true });
  const id = 'l3';
  ledger.begin({ id });
  const { exited } = await holdLock(lockPathOf(ledger, id), id, 200);
  let ticks = 0;
  const timer = setInterval(() => {
    ticks += 1;
  }, 10);
  let code = 'OK';
  try {
    await ledger.commitSigned({ id });
  } catch (error) {
    code = /** @type {{ code?: string }} */ (error).code ?? String(error);
  } finally {
    clearInterval(timer);
  }
  await exited;
  assert.equal(code, 'OK', `التثبيتُ الموقَّعُ رُفض (${code})`);
  assert.equal(ledger.state(id), 'committed');
  assert.ok(ticks >= 5, `الحلقةُ حُجبت أثناءَ الانتظار (${ticks} نبضات في ~200ms)`);
});

test('XLOG002L-4: قفلٌ ماتَ صاحبُه دونَ تحرير ⇒ يُستعادُ فوراً بلا انتظار (لم يتغيّر)', async () => {
  const { ledger } = fresh();
  const id = 'l4';
  ledger.begin({ id });
  const lock = lockPathOf(ledger, id);
  const { exited } = await holdLock(lock, id, 10, { leave: true });
  await exited;
  assert.ok(fs.existsSync(lock), 'القفلُ الميتُ لم يبقَ على القرص');
  const r = timed(() => ledger.commit({ id }));
  assert.equal(r.code, 'OK');
  assert.ok(r.ms < 200, `القفلُ الميتُ انتُظرَ ${r.ms.toFixed(0)}ms`);
  assert.equal(ledger.state(id), 'committed');
});

test('XLOG002L-5: قفلٌ لا يُقرأ صاحبُه ⇒ LEDGER_CLAIMS_LOCKED فوراً (لم يتغيّر)', () => {
  const { ledger } = fresh();
  const id = 'l5';
  ledger.begin({ id });
  fs.writeFileSync(lockPathOf(ledger, id), 'ليس JSON\n');
  const r = timed(() => ledger.commit({ id }));
  assert.equal(r.code, 'LEDGER_CLAIMS_LOCKED');
  assert.ok(r.ms < 200, `القفلُ المجهولُ انتُظرَ ${r.ms.toFixed(0)}ms`);
  assert.equal(ledger.state(id), 'in-flight');
});

test('XLOG002L-6: قفلٌ بيدِ العمليةِ نفسِها ⇒ رفضٌ فوريٌّ لا تعليقٌ يحجبُ الحلقة (لم يتغيّر)', () => {
  const { ledger } = fresh();
  const id = 'l6';
  ledger.begin({ id });
  const st = fs.readFileSync('/proc/self/stat', 'utf8');
  const ticks = Number(st.slice(st.lastIndexOf(')') + 2).split(' ')[19]);
  const lock = lockPathOf(ledger, id);
  fs.writeFileSync(
    lock,
    JSON.stringify({
      id: `lock:${id}`,
      pid: process.pid,
      at: new Date().toISOString(),
      startTicks: ticks,
    }) + '\n',
  );
  const r = timed(() => ledger.commit({ id }));
  fs.rmSync(lock, { force: true });
  assert.equal(r.code, 'LEDGER_CLAIMS_LOCKED');
  assert.ok(r.ms < 200, `قفلُ العمليةِ نفسِها انتُظرَ ${r.ms.toFixed(0)}ms`);
});

test('XLOG002L-7: غيرُ المالكِ ينتظرُ القفلَ ثمّ يُرفضُ بالملكيّة — لا يُلغي ولا يُثبِّت', async () => {
  const { file, ledger } = fresh();
  const id = 'l7';
  ledger.begin({ id });
  const stranger = new CommandLedger(file, { fsync: false });
  const { exited } = await holdLock(lockPathOf(ledger, id), id, 200);
  const aborted = timed(() => stranger.abort({ id }, 'غريب'));
  await exited;
  assert.equal(aborted.code, 'CLAIM_NOT_OWNED');
  assert.ok(aborted.ms >= 100, 'الإلغاءُ الغريبُ لم يمرّ بالقفل');
  assert.equal(timed(() => stranger.commit({ id })).code, 'CLAIM_NOT_OWNED');
  assert.equal(ledger.state(id), 'in-flight', 'غيرُ المالكِ مسَّ الحجز');
  ledger.commit({ id });
  assert.equal(ledger.state(id), 'committed');
});

test('XLOG002L-8: سيناريو «إلغاءٌ متزامنٌ مع التثبيت» نفسُه ×20 ⇒ لا رفضَ للمالك ولا إلغاءَ غريباً', async () => {
  let refused = 0;
  let foreign = 0;
  for (let i = 0; i < 20; i += 1) {
    const { file, ledger } = fresh();
    const id = 'race-commit-abort';
    ledger.begin({ id });
    const script = `
      const { CommandLedger } = await import(${JSON.stringify(MODULE)});
      const l = new CommandLedger(${JSON.stringify(file)});
      const codes = new Set();
      const until = Date.now() + 600;
      while (Date.now() < until) {
        try { l.abort({ id: '${id}' }, 'غريب'); codes.add('OK'); } catch (error) { codes.add(error.code); }
      }
      console.log(JSON.stringify([...codes]));`;
    const child = spawn(process.execPath, ['--input-type=module', '-e', script], {
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    let out = '';
    child.stdout.on('data', (chunk) => {
      out += String(chunk);
    });
    await new Promise((resolve) => setTimeout(resolve, 200));
    if (timed(() => ledger.commit({ id })).code !== 'OK') refused += 1;
    await new Promise((resolve) => child.on('exit', resolve));
    if (out.includes('"OK"')) foreign += 1;
  }
  assert.equal(foreign, 0, `إلغاءٌ غريبٌ نجح ${foreign} مرة`);
  assert.equal(refused, 0, `رُفضَ تثبيتُ المالك ${refused} من 20`);
});

test('XLOG002L-9: قفلٌ يُحرَّرُ بينَ رؤيتِه وقراءتِه ⇒ يُعامَلُ زائلاً فيُعادُ ويُثبَّت، لا مجهولاً يُرفض', () => {
  const { ledger } = fresh();
  const id = 'l9';
  ledger.begin({ id });
  const lock = lockPathOf(ledger, id);
  fs.writeFileSync(
    lock,
    JSON.stringify({
      id: `lock:${id}`,
      pid: 999999999,
      at: new Date().toISOString(),
      startTicks: null,
    }) + '\n',
  );
  // حتميّاً: أوّلُ قراءةٍ لملفِّ القفلِ تجدُه قد زالَ بعدَ أن رآه `existsSync` — كما يقعُ حينَ
  // يُحرِّرُ صاحبٌ حيٌّ قفلَه في تلك اللحظة.
  const original = fs.readFileSync;
  let raced = 0;
  fs.readFileSync = /** @type {typeof fs.readFileSync} */ (
    function (/** @type {any} */ file, /** @type {any} */ ...rest) {
      if (raced === 0 && String(file) === lock) {
        raced += 1;
        fs.rmSync(lock, { force: true });
      }
      return original.call(fs, file, ...rest);
    }
  );
  syncBuiltinESMExports();
  let r;
  try {
    r = timed(() => ledger.commit({ id }));
  } finally {
    fs.readFileSync = original;
    syncBuiltinESMExports();
  }
  assert.equal(raced, 1, 'السباقُ لم يُحقَن — فالاختبارُ لم يقس شيئاً');
  assert.equal(r.code, 'OK', `قفلٌ زالَ سُمّيَ مجهولاً فرُفضَ التثبيت (${r.code})`);
  assert.equal(ledger.state(id), 'committed');
});

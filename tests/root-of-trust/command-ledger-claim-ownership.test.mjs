/**
 * `XC2-001` (شقُّ التثبيت) و`XC2-007` — ملكيّةُ الحجزِ عندَ التثبيتِ وفصلِ الغامضِ الموقَّع.
 *
 * - `XC2-001`: نسخةٌ لا تملكُ الحجزَ كانت تُثبِّتُ (‏`commit`/`commitSigned`) أمراً حجزَه غيرُها
 *   وهو حيٌّ. التثبيتُ الآنَ يُبرهِنُ على الملكيّةِ بالرمزِ تحتَ قفلِ المعرّف.
 * - `XC2-007`: `resolveIndeterminateSigned` كانَ يمرُّ بـ`abortSigned` فيشترطُ رمزاً لا يحملُه
 *   أحدٌ بعدَ موتِ الصاحب، فيُرجِعُ `CLAIM_NOT_OWNED` أبداً. الآنَ يتحقّقُ من الموتِ لا الملكيّة.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { generateKeyPairSync, sign, verify } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { CommandLedger } from '../../src/root-of-trust/command-ledger.mjs';
import { registerTmpRoot } from '../helpers/tmp-roots.mjs';

const MODULE = pathToFileURL(path.resolve('src/root-of-trust/command-ledger.mjs')).href;
const CHILD = `import { CommandLedger } from ${JSON.stringify(MODULE)};
const l = new CommandLedger(process.argv[1], { fsync: false }); l.load(); l.begin({ id: process.argv[2] });
if (process.argv[3] === 'stay') { process.stdout.write('ready\\n'); setTimeout(() => {}, 60000); }`;
const ENV = { ...process.env, NODE_ENV: 'test' };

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

function file() {
  const dir = registerTmpRoot(fs.mkdtempSync(path.join(os.tmpdir(), 'xc2-claim-')));
  return path.join(dir, 'ledger.jsonl');
}

/**
 * حجزٌ من عمليةٍ ماتت بعدَه.
 * @param {string} ledgerFile
 * @param {string} id
 */
function deadClaim(ledgerFile, id) {
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', CHILD, ledgerFile, id], {
    env: ENV,
    encoding: 'utf8',
  });
  assert.equal(r.status, 0, r.stderr);
}

/**
 * حجزٌ من عمليةٍ حيّةٍ تبقى حتى تُقتَل.
 * @param {string} ledgerFile
 * @param {string} id
 */
async function liveClaim(ledgerFile, id) {
  const child = spawn(
    process.execPath,
    ['--input-type=module', '-e', CHILD, ledgerFile, id, 'stay'],
    { env: ENV },
  );
  await new Promise((resolve, reject) => {
    child.stdout.once('data', resolve);
    child.once('exit', (code) => reject(new Error(`child exited ${code}`)));
  });
  return child;
}

test('XC2-007-1: فصلٌ موقَّعٌ «لم يُنفَّذ» لحجزٍ مات صاحبُه ⇒ aborted ويُعادُ الإصدار', async () => {
  const f = file();
  deadClaim(f, 'cmd-dead');
  const ledger = new CommandLedger(f, { signer: signer(), fsync: false });
  ledger.load();
  assert.equal(ledger.state('cmd-dead'), 'indeterminate');
  await ledger.resolveIndeterminateSigned('cmd-dead', { executed: false, reason: 'xc2-007' });
  assert.equal(ledger.state('cmd-dead'), 'aborted');
  ledger.begin({ id: 'cmd-dead' });
  await ledger.commitSigned({ id: 'cmd-dead' });
  assert.equal(ledger.state('cmd-dead'), 'committed');
});

test('XC2-007-2: فصلٌ موقَّعٌ «نُفِّذ» لحجزٍ مات صاحبُه ⇒ committed', async () => {
  const f = file();
  deadClaim(f, 'cmd-dead-x');
  const ledger = new CommandLedger(f, { signer: signer(), fsync: false });
  ledger.load();
  await ledger.resolveIndeterminateSigned('cmd-dead-x', { executed: true, reason: 'xc2-007' });
  assert.equal(ledger.state('cmd-dead-x'), 'committed');
});

test('XC2-001-1: commitSigned من نسخةٍ لا تملكُ حجزاً حيّاً ⇒ CLAIM_NOT_OWNED بلا قيد', async (t) => {
  const f = file();
  const child = await liveClaim(f, 'cmd-live');
  t.after(() => child.kill('SIGKILL'));
  const ledger = new CommandLedger(f, { signer: signer(), fsync: false });
  ledger.load();
  assert.equal(ledger.state('cmd-live'), 'in-flight');
  await assert.rejects(ledger.commitSigned({ id: 'cmd-live' }), { code: 'CLAIM_NOT_OWNED' });
  await assert.rejects(
    ledger.resolveIndeterminateSigned('cmd-live', { executed: true, reason: 'x' }),
    { code: 'UNKNOWN_COMMAND' },
  );
  assert.equal(ledger.state('cmd-live'), 'in-flight');
});

test('XC2-001-2: commit متزامنٌ من نسخةٍ لا تملكُ حجزاً حيّاً ⇒ CLAIM_NOT_OWNED بلا قيد', async (t) => {
  const f = file();
  const child = await liveClaim(f, 'cmd-live-s');
  t.after(() => child.kill('SIGKILL'));
  const ledger = new CommandLedger(f, { fsync: false });
  ledger.load();
  assert.throws(() => ledger.commit({ id: 'cmd-live-s' }), { code: 'CLAIM_NOT_OWNED' });
  assert.equal(ledger.state('cmd-live-s'), 'in-flight');
});

test('XC2-001-3: ضابط — المالكُ نفسُه يُثبِّتُ (متزامناً وموقَّعاً)', async () => {
  const sync = new CommandLedger(file(), { fsync: false });
  sync.load();
  sync.begin({ id: 'own-s' });
  sync.commit({ id: 'own-s' });
  assert.equal(sync.state('own-s'), 'committed');
  const signed = new CommandLedger(file(), { signer: signer(), fsync: false });
  signed.load();
  await signed.recordSigned({ id: 'own-a' });
  assert.equal(signed.state('own-a'), 'committed');
});

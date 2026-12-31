/**
 * `XVR-001` — الإيقافُ أو النقضُ الواقعُ **داخلَ** `await flush()` في `commandAsync`.
 *
 * كانَ `precheck` يفحصُ الإيقافَ مرّةً قبلَ الانتظار، ثمّ يدخلُ المعاملةَ فيحجزُ ويختمُ
 * ويثبّتُ ولو صارتِ الدولةُ موقوفةً أثناءَه: قبولٌ مختومٌ بعدَ إيقافٍ، ومعرّفٌ محروقٌ لا
 * يُعادُ إصدارُه بعدَ الاستئناف. الاختبارُ حتميٌّ: الإيقافُ يُطلَقُ من داخلِ `flush` نفسِها.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setImmediate } from 'node:timers';

import { CrownGateway, createRoyalCommand } from '../../src/root-of-trust/crown.mjs';
import { KingIdentity, CertificateAuthority } from '../../src/root-of-trust/identity.mjs';
import { CommandLedger } from '../../src/root-of-trust/command-ledger.mjs';
import { registerTmpRoot } from '../helpers/tmp-roots.mjs';

/**
 * بوابةٌ بدفترٍ حقيقيٍّ وسجلٍّ يُنفِّذُ `onFlush` من داخلِ `flush` بعدَ دورةِ حدث.
 * @param {(ctx: any) => void} onFlush
 */
function rig(onFlush) {
  const king = new KingIdentity();
  const ca = new CertificateAuthority(king);
  const halt = {
    halted: false,
    assertOperational() {
      if (this.halted) throw new Error('SOVEREIGN_HALT');
    },
  };
  /** @type {string[]} */
  const appended = [];
  const ctx = { halt, appended, armed: true, gw: /** @type {any} */ (null) };
  const log = /** @type {any} */ ({
    /** @param {string} type */
    append(type) {
      appended.push(type);
    },
    async flush() {
      await new Promise((resolve) => setImmediate(resolve));
      if (ctx.armed) onFlush(ctx);
    },
  });
  const dir = registerTmpRoot(fs.mkdtempSync(path.join(os.tmpdir(), 'xvr001-')));
  const ledger = new CommandLedger(path.join(dir, 'ledger.jsonl'), { fsync: false });
  ledger.load();
  ctx.gw = new CrownGateway(king, ca, log, { haltSwitch: halt, commandLedger: ledger });
  const command = createRoyalCommand('noop', 't:xvr001', {});
  return { ...ctx, ctx, king, ledger, command, signature: king.sign(command) };
}

test('XVR001-1: إيقافٌ داخلَ flush ⇒ رفضٌ بلا قيدٍ مختومٍ ولا معرّفٍ محروق، وإعادةُ الإصدارِ تُقبَل', async () => {
  const r = rig((ctx) => {
    ctx.halt.halted = true;
  });
  await assert.rejects(r.gw.commandAsync(r.command, r.signature), /SOVEREIGN_HALT/u);
  assert.deepEqual(r.appended, [], 'قبولٌ خُتِمَ بعدَ الإيقاف');
  assert.equal(r.ledger.has(r.command.id), false, 'المعرّفُ احترقَ بأمرٍ مرفوض');
  r.ctx.armed = false;
  r.halt.halted = false;
  const accepted = await r.gw.commandAsync(r.command, r.signature);
  assert.equal(accepted.id, r.command.id);
  assert.deepEqual(r.appended, ['crown.command.accepted']);
  assert.equal(r.ledger.state(r.command.id), 'committed');
});

test('XVR001-2: نقضٌ داخلَ flush ⇒ رفضٌ بلا قيدٍ ولا معرّفٍ محروق', async () => {
  const r = rig((ctx) => {
    ctx.gw.veto.block('xvr001 probe');
  });
  await assert.rejects(r.gw.commandAsync(r.command, r.signature));
  assert.deepEqual(r.appended, []);
  assert.equal(r.ledger.has(r.command.id), false);
  r.ctx.armed = false;
  r.gw.veto.clear();
  await r.gw.commandAsync(r.command, r.signature);
  assert.equal(r.ledger.state(r.command.id), 'committed');
});

test('XVR001-3: إيقافٌ محلّيٌّ (stop) داخلَ flush ⇒ CROWN_STOPPED بلا قيد', async () => {
  const r = rig((ctx) => {
    ctx.gw.stop('xvr001 probe');
  });
  await assert.rejects(r.gw.commandAsync(r.command, r.signature), /CROWN_STOPPED/u);
  assert.deepEqual(r.appended, ['crown.emergency.stop']);
  assert.equal(r.ledger.has(r.command.id), false);
});

test('XVR001-4: ضابط — بلا إيقافٍ يُقبَلُ الأمرُ ويُثبَّت', async () => {
  const r = rig(() => {});
  await r.gw.commandAsync(r.command, r.signature);
  assert.deepEqual(r.appended, ['crown.command.accepted']);
  assert.equal(r.ledger.state(r.command.id), 'committed');
});

// WL-746 — إعادةُ إنتاجٍ حتميّةٍ لسقوطِ «المعيار: عدة عمليات، إيقاف واحد…» المتقطّع
// (‏`HALT_WORKER_UNEXPECTED HaltError: HALT_NODE_PROOF_INVALID` في CI)، بلا توقيتٍ ولا عمليّاتٍ متوازية:
// تُصنَعُ نافذةُ «العهدُ محجوزٌ والتوجيهُ لم يُنشَر» بملفِّ `.epoch` وحدَه، ثم يُنشَرُ الإيقافُ الحقيقيّ.
// المقيس: (١) القراءةُ في النافذةِ مغلقةٌ بلا توجيه؛ (٢) إقرارٌ وُقِّعَ فوقَها يُرفَضُ بـ`HALT_NODE_PROOF_INVALID`
// بعدَ النشر — وهو العطبُ نفسُه؛ (٣) `ackTarget` لا يُعطي هدفاً في النافذة، ويُعطي التوجيهَ المنشورَ بعدَها فيُقبَل.
// لا يُغيِّرُ هذا `src/` ولا عقدَ `HaltSwitch`.

import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { registerTmpRoot } from '../helpers/tmp-roots.mjs';
import { ackTarget } from '../helpers/halt-ack-target.mjs';
import {
  HaltError,
  HaltSwitch,
  KingIdentity,
  haltAckPayload,
  signHaltAck,
} from '../../src/root-of-trust/index.mjs';

test('WL-746: إقرارٌ في نافذةِ النشرِ يسقطُ بـHALT_NODE_PROOF_INVALID، وackTarget ينتظرُ التوجيهَ المنشور', () => {
  const dir = registerTmpRoot(mkdtempSync(join(tmpdir(), 'halt-ack-race-')));
  try {
    const file = join(dir, 'state', 'halt.json');
    const halt = new HaltSwitch(file, new KingIdentity(), {
      fsync: false,
      allowUnsignedTestHalt: true,
    });
    const keys = generateKeyPairSync('ed25519');
    const priv = String(keys.privateKey.export({ type: 'pkcs8', format: 'pem' }));
    halt.registerNode('node-a', {
      nodeKey: {
        publicKeyPem: String(keys.publicKey.export({ type: 'spki', format: 'pem' })),
        sign: (payload) => signHaltAck(priv, payload),
      },
    });

    // النافذة: `#reserve(1)` كتبَ العهدَ ولم يُنشَر التوجيهُ بعد.
    writeFileSync(halt.epochFile, '1\n');
    const window = halt.read();
    assert.equal(window.state, 'halted');
    assert.equal(window.epoch, 1);
    assert.equal(window.directive, null);
    assert.equal(typeof window.problem, 'string');
    assert.equal(ackTarget(window, new Set()), null, 'لا إقرارَ بقراءةٍ مغلقةٍ عابرة');
    // ما كانت العقدةُ تفعلُه قبلَ WL-746: توقيعٌ فوقَ (‏تجزئةٍ فارغة، العهد 1).
    const staleProof = signHaltAck(priv, haltAckPayload('', window.epoch, 'node-a'));

    // يكتملُ النشر: الحجزُ نفسُه ثم التوجيهُ الحقيقيُّ للعهد 1.
    rmSync(halt.epochFile);
    const directive = halt.halt('إيقاف');
    assert.equal(directive.epoch, 1);
    assert.throws(
      () => halt.confirmHalt('node-a', staleProof),
      (e) => e instanceof HaltError && e.code === 'HALT_NODE_PROOF_INVALID',
      'العطبُ المرصودُ في CI يُعادُ حتميّاً',
    );

    const target = ackTarget(halt.read(), new Set());
    assert.deepEqual(target, { epoch: 1, directiveHash: directive.hash });
    const proof = signHaltAck(priv, haltAckPayload(target.directiveHash, target.epoch, 'node-a'));
    assert.equal(halt.confirmHalt('node-a', proof).nodeId, 'node-a');
    assert.equal(ackTarget(halt.read(), new Set([1])), null, 'لا إقرارَ ثانٍ للعهدِ نفسِه');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

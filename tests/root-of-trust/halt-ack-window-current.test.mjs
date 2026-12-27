// HALT-ACK-WINDOW (‏XV-13، `WL-750`) — اختبارٌ **يوثِّقُ السلوكَ القائم** في `src/root-of-trust/halt-switch.mts`
// ولا يُقِرُّه: إقرارٌ موقَّعٌ فوقَ تجزئةٍ فارغةٍ **داخلَ** نافذةِ «العهدُ محجوزٌ والتوجيهُ لم يُنشَر» يُقبَل،
// ويبقى محسوباً بعدَ نشرِ التوجيهِ الحقيقيِّ للعهدِ نفسِه (‏`pendingConfirmations() = []`، `isFullyConfirmed() = true`)
// مع أنّ العقدةَ لم ترَ التوجيه. انظرْ §4 من `docs/audits/WL-746-halt-ack-window.md`، والدَّينَ `HALT-ACK-WINDOW`
// في `docs/roadmap/06-debt-register.md` (‏مالكُه المالك، والقرارُ بينَ (أ)/(ب)/(ج)/(د)).
//
// **هذا الاختبارُ مقصودٌ أن يسقط** حينَ يُصلَحُ `src` بقرارِ المالكِ وإذنِه الملفيّ: فيُستبدَلُ حينئذٍ باختبارِ
// انحدارٍ يرفضُ القراءةَ المغلقة ويتحقّقُ من مطابقةِ `directiveHash` المخزَّنِ لتجزئةِ التوجيهِ الجاري. لا يُحذَفُ
// ولا يُتخطّى بصمت؛ ولا يُغيِّرُ `src/`.

import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { registerTmpRoot } from '../helpers/tmp-roots.mjs';
import {
  HaltSwitch,
  KingIdentity,
  haltAckPayload,
  signHaltAck,
} from '../../src/root-of-trust/index.mjs';

test('HALT-ACK-WINDOW (السلوك القائم، دَينٌ للمالك): إقرارٌ في نافذةِ النشرِ يُقبَلُ ويُحسَبُ بعدَ النشر', () => {
  const dir = registerTmpRoot(mkdtempSync(join(tmpdir(), 'halt-ack-window-')));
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
    assert.equal(window.directive, null);

    // السلوكُ القائم (‏1): الإقرارُ فوقَ تجزئةٍ فارغةٍ **مقبولٌ** داخلَ النافذة.
    const windowProof = signHaltAck(priv, haltAckPayload('', 1, 'node-a'));
    assert.equal(
      halt.confirmHalt('node-a', windowProof).nodeId,
      'node-a',
      'HALT-ACK-WINDOW: صارَ الإقرارُ في النافذةِ مرفوضاً — حدِّثْ هذا الاختبارَ إلى انحدارٍ بقرارِ المالك',
    );

    // يكتملُ النشرُ للعهدِ نفسِه.
    rmSync(halt.epochFile);
    const directive = halt.halt('إيقاف');
    assert.equal(directive.epoch, 1);
    assert.notEqual(directive.hash, '');

    // السلوكُ القائم (‏2): ذلك الإقرارُ **يبقى محسوباً** لتوجيهٍ لم تَرَه العقدة.
    assert.deepEqual(
      halt.pendingConfirmations(),
      [],
      'HALT-ACK-WINDOW: لم يعُدِ الإقرارُ القديمُ محسوباً — حدِّثْ هذا الاختبارَ إلى انحدارٍ بقرارِ المالك',
    );
    assert.equal(halt.isFullyConfirmed(), true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

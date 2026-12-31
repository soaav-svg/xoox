/**
 * `XR-005` — سياسةُ التاجِ المُركَّبةُ تُطبَّقُ ولو غابتِ الشهادة.
 *
 * العيبُ كانَ شرطاً واحداً في `precheck`: `if (this.policy && command.certificate)`،
 * فوجودُ الشهادةِ صارَ شرطاً لتطبيقِ السياسةِ نفسِها. فمن أرسلَ أمراً حساساً بلا
 * شهادةٍ لم تُسألْ عنه السياسةُ أصلاً — فشلٌ مفتوحٌ في بوابةِ الأفعالِ السياديّة.
 *
 * والمقيسُ هنا أربعُ حالاتٍ، لا واحدة: الرفضُ عندَ غيابِ الشهادةِ، وبقاءُ الرفضِ
 * عندَ وجودِ شهادةٍ لا تملكُ القدرة، وبقاءُ السلوكِ المشروعِ حينَ لا سياسةَ
 * مُركَّبة، وأنّ التطبيقَ لا يقتصرُ على الأفعالِ الحسّاسةِ وحدَها.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  CertificateAuthority,
  CrownGateway,
  EventLog,
  KingIdentity,
  PolicyEngine,
  createRoyalCommand,
} from '../../src/root-of-trust/index.mjs';

function gatewayWithPolicy() {
  const king = new KingIdentity();
  const ca = new CertificateAuthority(king);
  const policy = new PolicyEngine();
  policy.setRole('observer', ['action:inspect']);
  return { king, ca, policy, crown: new CrownGateway(king, ca, new EventLog(), { policy }) };
}

test('XR005-1: سياسةٌ مُركَّبةٌ وأمرٌ حسّاسٌ بلا شهادةٍ ⇒ يُرفَضُ ولا يُقبَل', () => {
  const { king, crown } = gatewayWithPolicy();
  const bare = createRoyalCommand('change-policy', 'state');
  assert.throws(
    () => crown.command(bare, king.sign(bare)),
    /MISSING_CERTIFICATE/u,
    'قُبِلَ أمرٌ حسّاسٌ بلا شهادةٍ لأنّ السياسةَ لم تُسألْ — الفشلُ المفتوحُ قائم',
  );
});

test('XR005-2: شهادةٌ لا تملكُ القدرةَ تُرفَضُ كما كانت (لا توسيعَ للسلطة)', () => {
  const { king, ca, crown } = gatewayWithPolicy();
  const cmd = {
    ...createRoyalCommand('change-policy', 'state'),
    certificate: ca.issue('agent:one', 'observer', ['action:inspect']),
  };
  assert.throws(() => crown.command(cmd, king.sign(cmd)), /POLICY_DENIED/u);
});

test('XR005-3: بلا سياسةٍ مُركَّبةٍ يبقى السلوكُ كما كان (لا كسرَ لمسارٍ مشروع)', () => {
  const king = new KingIdentity();
  const crown = new CrownGateway(king, new CertificateAuthority(king), new EventLog());
  const cmd = createRoyalCommand('inspect', 'state');
  const accepted = crown.command(cmd, king.sign(cmd));
  assert.equal(accepted.id, cmd.id);
});

test('XR005-4: السياسةُ تُطبَّقُ على غيرِ الحسّاسِ أيضاً متى رُكِّبت', () => {
  const { king, crown } = gatewayWithPolicy();
  const cmd = createRoyalCommand('inspect', 'state');
  assert.throws(() => crown.command(cmd, king.sign(cmd)), /MISSING_CERTIFICATE/u);
});

test('XR005-5: شهادةٌ صحيحةٌ تملكُ القدرةَ تُقبَلُ (السياسةُ لا تُغلقُ المسارَ المشروع)', () => {
  const { king, ca, crown } = gatewayWithPolicy();
  const cmd = {
    ...createRoyalCommand('inspect', 'state'),
    certificate: ca.issue('agent:one', 'observer', ['action:inspect']),
  };
  const accepted = crown.command(cmd, king.sign(cmd));
  assert.equal(accepted.id, cmd.id);
});

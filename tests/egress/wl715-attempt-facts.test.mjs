// ‏`WL-715` (‏ط-٢ / ع-٣ في `docs/decisions/WL-701-live-81-composition-contracts.md`): دلالاتُ الفشلِ بعدَ قيدِ المحاولة.
//
// المقيس: البوابةُ الحقيقيّةُ تكتبُ `egress.attempted` بمعرِّفٍ ثمّ يفشلُ الناقل ⇒ `EGRESS_TRANSPORT_FAILED` بـ
// ‏`afterAttempt: true`. ومن يلفُّ هذا الخطأَ يحملُ العلامةَ والمعرِّفَ نفسَه و«ربّما وصل» — لا «لم يخرج»:
// - ‏AF-1…AF-3: الوحدةُ المشترَكة `src/egress/attempt-facts.mjs` (‏حقائقُ، لا مُحصِّل، والرفضُ وغيرُ المسمّى بلا حقائق).
// - ‏AF-4/AF-5: قناةُ البريدِ على بوابةٍ حقيقيّةٍ بنقطةِ تفويضٍ وحزمةِ سياساتٍ حقيقيّتَين.
// (‏ومُوائمُ الاستدلالِ مقيسٌ في `tests/inference/https-egress.test.mjs` S-6، وTelegram في TG-3/TG-10.)

import test from 'node:test';
import assert from 'node:assert/strict';

import { loadPolicyBundle } from '../../src/policy/loader.mjs';
import { createPolicyDecisionPoint } from '../../src/policy/engine.mjs';
import { EnforcementPoint } from '../../src/policy/enforcement-point.mjs';
import { EGRESS_ERRORS, EgressError, createEgressGate } from '../../src/egress/egress-gate.mjs';
import { formatTransportAttempt, transportAttemptOf } from '../../src/egress/attempt-facts.mjs';
import { EmailChannel } from '../../src/notifications/channels/email.mjs';
import { memoryLog } from '../helpers/inference-gate.mjs';

const DESTINATION = 'federation:audit-mirror';
// معرِّفُ محاولةٍ بشكلِ `randomUUID()` الذي تولِّدُه البوابة (‏مراجعةُ `#6`: ما سواه لا يُنسخ).
const ATTEMPT_UUID = '7b1e9c3d-2a4f-4e6b-8c0d-1f3a5b7c9e2d';

/** @param {() => Promise<unknown>} transport */
function gateWith(transport) {
  const log = memoryLog();
  const gate = createEgressGate({
    enforcementPoint: new EnforcementPoint({
      decisionPoint: createPolicyDecisionPoint({ bundle: loadPolicyBundle() }),
      log,
      requireIdentityGate: false,
    }),
    log,
    destinations: [
      { id: DESTINATION, uri: 'https://audit-mirror.federation.example/ingest', purpose: 'اختبار' },
    ],
    quarantine: null,
    classifier: null,
    callsPerWindow: 30,
    maxPayloadBytes: 4096,
    transport,
  });
  return { gate, log };
}

const minister = () => ({
  id: 'agent:minister-1',
  role: 'role:minister',
  kind: /** @type {const} */ ('human'),
  state: 'active',
  scope: 'org:interior',
});

/** @param {unknown} gate */
function emailOver(gate) {
  return EmailChannel({
    getSmtpConfig: () => ({ host: DESTINATION, port: 587, user: 'u', password: 'p' }),
    egressGate: /** @type {any} */ (gate),
    actor: /** @type {any} */ (minister()),
  });
}

const message = () => ({
  ownerId: 'owner:test-only',
  channel: 'email',
  subject: 'تمرين',
  body: 'رسالةُ اختبار',
  sentAtMs: 1_700_000_000_000,
});

test('AF-1: فشلُ النقلِ من البوابةِ الحقيقيّة ⇒ حقائقُ المحاولةِ بمعرِّفِ قيدِ `egress.attempted` نفسِه', async () => {
  const { gate, log } = gateWith(async () => {
    throw new Error('انقطعَ المِقبسُ بعدَ إرسالِ الجسم');
  });
  const error = await gate
    .send({
      actor: minister(),
      destination: DESTINATION,
      payload: 'سطر',
      classification: 'internal',
    })
    .then(
      () => assert.fail('نجحَ الإرسال'),
      (/** @type {unknown} */ e) => e,
    );
  const attempted = log.events.find((e) => e.type === 'egress.attempted');
  assert.equal(typeof attempted?.payload.attemptId, 'string');
  assert.deepEqual(transportAttemptOf(error), {
    afterAttempt: true,
    attemptId: attempted?.payload.attemptId,
  });
  assert.equal(
    formatTransportAttempt({ afterAttempt: true, attemptId: 'att-1' }),
    '(afterAttempt=true, attemptId=att-1؛ ربّما وصلت الرسالة)',
  );
  assert.equal(
    formatTransportAttempt({ afterAttempt: false, attemptId: null }, 'ربّما وصلَ الطلب'),
    '(afterAttempt=false)',
  );
});

test('AF-2: الرفضُ قبلَ النقلِ والخطأُ غيرُ المسمّى والشبيهُ المزوَّرُ بلا حقائقِ محاولة', () => {
  const refused = new EgressError(EGRESS_ERRORS.DESTINATION_UNKNOWN, 'غيرُ معتمدة', {
    afterAttempt: true,
    attemptId: 'att-forged',
  });
  const lookalike = Object.assign(new Error('EGRESS_TRANSPORT_FAILED'), {
    code: EGRESS_ERRORS.TRANSPORT_FAILED,
    detail: { afterAttempt: true, attemptId: 'att-forged' },
  });
  for (const error of [refused, lookalike, null, undefined, 'EGRESS_TRANSPORT_FAILED', {}]) {
    assert.equal(transportAttemptOf(error), null, String(error));
  }
});

test('AF-3: حقائقُ المحاولةِ تُقرأُ أوصافاً ذاتيّة — لا مُحصِّلَ يُنادى، ومعرِّفٌ فارغٌ أو غيرُ نصٍّ ⇒ `null`', () => {
  let calls = 0;
  const failed = () => new EgressError(EGRESS_ERRORS.TRANSPORT_FAILED, 'انقطع', {});
  const getterDetail = failed();
  Object.defineProperty(getterDetail, 'detail', {
    get() {
      calls += 1;
      return { afterAttempt: true, attemptId: 'att-getter' };
    },
  });
  assert.deepEqual(transportAttemptOf(getterDetail), { afterAttempt: false, attemptId: null });
  assert.equal(calls, 0, 'نُوديَ مُحصِّل');
  // ‏«ربّما وصل» للقيمةِ `true` وحدَها — لا لنصٍّ أو رقمٍ يُشبهُها.
  for (const afterAttempt of ['true', 1, {}]) {
    const e = new EgressError(EGRESS_ERRORS.TRANSPORT_FAILED, 'انقطع', {
      afterAttempt,
      attemptId: ATTEMPT_UUID,
    });
    assert.deepEqual(transportAttemptOf(e), { afterAttempt: false, attemptId: ATTEMPT_UUID });
  }
  for (const attemptId of ['', 42, null]) {
    const e = new EgressError(EGRESS_ERRORS.TRANSPORT_FAILED, 'انقطع', {
      afterAttempt: true,
      attemptId,
    });
    assert.deepEqual(transportAttemptOf(e), { afterAttempt: true, attemptId: null });
  }
});

test('AF-4: فشلُ نقلِ البريدِ بعدَ المحاولة ⇒ `EGRESS_TRANSPORT_FAILED (afterAttempt=true, attemptId=…؛ ربّما وصلت الرسالة)`', async () => {
  const { gate, log } = gateWith(async () => {
    throw new Error('انقطعَ SMTP بعدَ DATA');
  });
  const result = await emailOver(gate).send(message(), 'owner@example.com');
  const attempted = log.events.find((e) => e.type === 'egress.attempted');
  assert.equal(typeof attempted?.payload.attemptId, 'string', 'لم يُكتَب قيدُ المحاولة');
  assert.equal(result.state, 'failed');
  const reason = String(result.failureReason);
  assert.ok(
    reason.startsWith(
      `EGRESS_TRANSPORT_FAILED (afterAttempt=true, attemptId=${attempted?.payload.attemptId}؛ ربّما وصلت الرسالة): `,
    ),
    reason,
  );
  assert.doesNotMatch(reason, /EGRESS_REFUSED/u);
});

test('AF-5: رفضُ البوابةِ قبلَ النقلِ في البريد ⇒ `EGRESS_REFUSED (رمز)` بلا علامةِ محاولة، ولا ناقلَ يُنادى', async () => {
  let transported = 0;
  const { gate, log } = gateWith(async () => {
    transported += 1;
    return { messageId: 'x' };
  });
  const result = await EmailChannel({
    getSmtpConfig: () => ({ host: 'smtp.unapproved.example', port: 587, user: 'u', password: 'p' }),
    egressGate: /** @type {any} */ (gate),
    actor: /** @type {any} */ (minister()),
  }).send(message(), 'owner@example.com');
  assert.equal(transported, 0);
  assert.equal(log.events.filter((e) => e.type === 'egress.attempted').length, 0);
  assert.equal(result.state, 'failed');
  assert.match(String(result.failureReason), /^EGRESS_REFUSED \(EGRESS_[A-Z_]+\): /u);
  assert.doesNotMatch(String(result.failureReason), /afterAttempt|ربّما/u);
});

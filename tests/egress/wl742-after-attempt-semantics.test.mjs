// ‏`WL-742` (‏مراجعةُ `#14`، الملاحظة 2): توصيفُ دلالةِ `afterAttempt` كما هي — **لا تغييرَ سلوك**.
//
// البوابةُ تُثبِتُ `afterAttempt: true` لكلِّ رميٍ من الناقلِ بعدَ قيدِ `egress.attempted`، ولا تعرفُ أرمى الناقلُ
// قبلَ فتحِ اتّصالٍ أم بعدَه. فرفضُ الناقلِ نفسِه قبلَ أيِّ اتّصال (‏`EGRESS_HTTPS_SECRET_MISPLACED` في `TG-9M`)
// يُقيَّدُ «ربّما وصلت الرسالة» وهي لم تصل: **مبالغةٌ محافظة** — لا تَعِدُ بعدمِ الوصولِ، فلا يُعادُ إرسالٌ على ظنٍّ.
// هذا الملفُّ يُثبِّتُ المصفوفةَ الحاليّةَ ليُرى أيُّ تغييرٍ لها؛ وتمييزُ «قبلَ الاتّصال» تغييرُ سلوكٍ في تقريرِ قرار
// (‏`docs/audits/WL-742-after-attempt-semantics.md`)، لا هنا.

import test from 'node:test';
import assert from 'node:assert/strict';

import { loadPolicyBundle } from '../../src/policy/loader.mjs';
import { createPolicyDecisionPoint } from '../../src/policy/engine.mjs';
import { EnforcementPoint } from '../../src/policy/enforcement-point.mjs';
import { EGRESS_ERRORS, EgressError, createEgressGate } from '../../src/egress/egress-gate.mjs';

const bundle = loadPolicyBundle();
const DESTINATIONS = [
  {
    id: 'federation:audit-mirror',
    uri: 'https://audit-mirror.federation.example/ingest',
    purpose: 'مرآة تدقيق معتمدة',
  },
];

/**
 * @param {{ failOn?: string }} [opts]
 */
function memoryLog(opts = {}) {
  /** @type {Array<{ type: string, actor: string, payload: Record<string, unknown> }>} */
  const events = [];
  return {
    events,
    /**
     * @param {string} type
     * @param {string} actor
     * @param {object} payload
     * @returns {void}
     */
    append(type, actor, payload) {
      if (opts.failOn === type) throw new Error(`السجلُّ معطَّلٌ عندَ ${type}`);
      events.push({ type, actor, payload: /** @type {Record<string, unknown>} */ (payload) });
    },
  };
}

/**
 * @param {{ transport?: (record: object) => Promise<unknown>, failOn?: string }} [deps]
 */
function setup(deps = {}) {
  const log = memoryLog(deps.failOn === undefined ? {} : { failOn: deps.failOn });
  const calls = { count: 0 };
  const point = new EnforcementPoint({
    decisionPoint: createPolicyDecisionPoint({ bundle }),
    log,
    requireIdentityGate: false,
  });
  const gate = createEgressGate({
    enforcementPoint: point,
    log,
    destinations: DESTINATIONS,
    quarantine: null,
    classifier: null,
    callsPerWindow: 30,
    maxPayloadBytes: 1024,
    transport: async (record) => {
      calls.count += 1;
      if (deps.transport !== undefined) return deps.transport(record);
      return { status: 202 };
    },
  });
  return { gate, log, calls };
}

const minister = () => ({
  id: 'agent:minister-1',
  role: 'role:minister',
  kind: /** @type {const} */ ('human'),
  state: 'active',
  scope: 'org:interior',
});

const request = (destination = 'federation:audit-mirror') => ({
  actor: minister(),
  destination,
  payload: 'سطر تدقيق',
  classification: 'internal',
  resourceId: 'audit:2026-12-06',
});

const has = (/** @type {object | undefined} */ o, /** @type {string} */ k) =>
  o !== undefined && Object.prototype.hasOwnProperty.call(o, k);

test('AA-1 (نجاح): `egress.sent` والنتيجةُ بلا `afterAttempt`', async () => {
  const { gate, log, calls } = setup();
  const out = await gate.send(request());
  assert.equal(calls.count, 1);
  const sent = log.events.find((e) => e.type === 'egress.sent');
  assert.ok(sent !== undefined);
  assert.equal(has(sent.payload, 'afterAttempt'), false);
  assert.equal(has(out, 'afterAttempt'), false);
});

test('AA-2 (رفضٌ قبلَ قيدِ المحاولة): لا `egress.attempted` ولا `afterAttempt`', async () => {
  const { gate, log, calls } = setup();
  await assert.rejects(gate.send(request('federation:unknown')), (error) => {
    assert.equal(/** @type {any} */ (error).code, EGRESS_ERRORS.DESTINATION_UNKNOWN);
    assert.equal(has(/** @type {any} */ (error).detail, 'afterAttempt'), false);
    return true;
  });
  assert.equal(calls.count, 0);
  assert.equal(log.events.filter((e) => e.type === 'egress.attempted').length, 0);
});

test('AA-3 (فشلُ قيدِ المحاولة): لا نقلَ، و`afterAttempt` غائب', async () => {
  const { gate, calls } = setup({ failOn: 'egress.attempted' });
  await assert.rejects(gate.send(request()), (error) => {
    assert.equal(/** @type {any} */ (error).code, EGRESS_ERRORS.ATTEMPT_LOG_FAILED);
    assert.equal(/** @type {any} */ (error).detail.afterAttempt, undefined);
    return true;
  });
  assert.equal(calls.count, 0);
});

test('AA-4 (الناقلُ يرفضُ قبلَ أيِّ اتّصال): يُقيَّدُ `afterAttempt: true` — السلوكُ الحاليُّ المعلن', async () => {
  const { gate, log, calls } = setup({
    transport: async () => {
      // لا مِقبسَ ولا طلب: رفضٌ مسمّى من الناقلِ قبلَ الاتّصال، كما يفعلُ `https-transport` لعلامةِ سرٍّ في غيرِ موضعها.
      throw new EgressError('EGRESS_HTTPS_SECRET_MISPLACED', 'علامةُ سرٍّ خارجَ موضعِها');
    },
  });
  await assert.rejects(gate.send(request()), (error) => {
    assert.equal(/** @type {any} */ (error).code, EGRESS_ERRORS.TRANSPORT_FAILED);
    assert.equal(/** @type {any} */ (error).detail.afterAttempt, true);
    return true;
  });
  assert.equal(calls.count, 1);
  const refused = log.events.find((e) => e.type === 'egress.refused');
  assert.equal(
    refused?.payload.afterAttempt,
    true,
    'البوابةُ لا تميّزُ «قبلَ الاتّصال» — راجعْ تقريرَ القرار',
  );
});

test('AA-5 (فشلُ قيدِ الخاتمةِ بعدَ نقلٍ ناجح): `afterAttempt: true` ومعرِّفُ المحاولة', async () => {
  const { gate, calls } = setup({ failOn: 'egress.sent' });
  await assert.rejects(gate.send(request()), (error) => {
    assert.equal(/** @type {any} */ (error).code, EGRESS_ERRORS.OUTCOME_LOG_FAILED);
    assert.equal(/** @type {any} */ (error).detail.afterAttempt, true);
    assert.match(String(/** @type {any} */ (error).detail.attemptId), /^[0-9a-f-]{36}$/);
    return true;
  });
  assert.equal(calls.count, 1);
});

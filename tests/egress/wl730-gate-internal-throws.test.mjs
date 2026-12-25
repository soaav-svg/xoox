/**
 * `LIVE-90` ④ (‏`WL-730`): رميٌ خامٌّ من **داخلِ** `EgressGate` لا يخرجُ خامّاً إلى المُنادي.
 *
 * **العيبُ قبلَ الإصلاح (‏مقيسٌ على `wl-729-live90-residuals`):** المصنِّفُ (‏`classificationOf`)، و`authorize`
 * (‏أو قرارٌ لا يُقرأُ شكلُه)، وسجلُّ المحاولات (‏`egress.attempted`)، وقيدُ الخاتمة (‏`egress.sent`)، وقيدُ الرفضِ نفسُه
 * (‏`egress.refused`) وحاجبُ الحجر — كلٌّ منها كانَ إن رمى يعبرُ `send` برسالتِه الخامّة، وقد تحملُ كلمةَ مرورِ قاعدةٍ
 * أو عنواناً داخليّاً. و`String(recorded)` كانَ ينادي `toString` ذاتيّاً لقيمةٍ مسجَّلةٍ غيرِ نصّيّة.
 *
 * **بعدَه:** رمزٌ مسمّى ثابتٌ ونصٌّ ثابتٌ لا يحملُ نصَّ الخطأ، وتشخيصٌ آمنٌ (‏`transportFailureDiagnostic`) في قيدِ
 * الرفضِ وحدَه حيثُ يُكتَبُ القيد، والإعلانُ `refusalRecorded: false` حيثُ لا يُكتَب. والنقلُ لا يحدثُ في أيٍّ منها
 * إلّا فشلَ قيدِ الخاتمةِ (‏حدثَ النقلُ قبلَه، فيُعلَنُ `afterAttempt: true`).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { setImmediate } from 'node:timers';

import { loadPolicyBundle } from '../../src/policy/loader.mjs';
import { createPolicyDecisionPoint } from '../../src/policy/engine.mjs';
import { EnforcementPoint } from '../../src/policy/enforcement-point.mjs';
import {
  DECISION_CODE_UNLISTED,
  DECISION_REASON_WITHHELD,
  KNOWN_DECISION_CODES,
  EGRESS_ERRORS,
  EgressError,
  createEgressGate,
  isKnownDecisionCode,
  transportFailureDiagnostic,
  verifyRefusalCode,
} from '../../src/egress/egress-gate.mjs';
import {
  AFTER_ATTEMPT_CODES,
  formatTransportAttempt,
  isAfterAttemptCode,
  isAttemptIdShape,
  transportAttemptOf,
} from '../../src/egress/attempt-facts.mjs';
import { EmailChannel } from '../../src/notifications/channels/email.mjs';
import { TelegramBotChannel } from '../../src/notifications/channels/telegram-bot.mjs';

// قيمةُ اختبارٍ لا سرٌّ حقيقيّ؛ صيغتُها كلمةُ مرورِ قاعدة.
const SECRET = 'pg-pw-0xC0FFEE-wl730'; // secret-scan:allow
const RAW = () => new Error(`connect ECONNREFUSED 10.0.0.7:5432 password=${SECRET}`);
/** وكيلٌ ترمي فخاخُه كلُّها بالسرّ. */
const TRAPPED = () => {
  const boom = () => {
    throw new Error(`trap ${SECRET}`);
  };
  return new Proxy(
    {},
    { has: boom, get: boom, getPrototypeOf: boom, getOwnPropertyDescriptor: boom, ownKeys: boom },
  );
};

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
     */
    append(type, actor, payload) {
      if (opts.failOn === type) throw RAW();
      events.push({ type, actor, payload: /** @type {Record<string, unknown>} */ (payload) });
    },
  };
}

/**
 * @param {{ failOn?: string, log?: any, enforcementPoint?: any, classifier?: any, quarantine?: any }} [deps]
 */
function setup(deps = {}) {
  const log = /** @type {ReturnType<typeof memoryLog>} */ (
    deps.log ?? memoryLog(deps.failOn === undefined ? {} : { failOn: deps.failOn })
  );
  const calls = { count: 0 };
  const point =
    deps.enforcementPoint ??
    new EnforcementPoint({
      decisionPoint: createPolicyDecisionPoint({ bundle }),
      log,
      requireIdentityGate: false,
    });
  const gate = createEgressGate({
    enforcementPoint: point,
    log,
    destinations: DESTINATIONS,
    quarantine: deps.quarantine ?? null,
    classifier: deps.classifier ?? null,
    callsPerWindow: 30,
    maxPayloadBytes: 1024,
    transport: async () => {
      calls.count += 1;
      return { status: 202 };
    },
  });
  return { gate, log, calls };
}

const request = (destination = 'federation:audit-mirror') => ({
  actor: {
    id: 'agent:minister-1',
    role: 'role:minister',
    kind: /** @type {const} */ ('human'),
    state: 'active',
    scope: 'org:interior',
  },
  destination,
  payload: 'سطر تدقيق',
  classification: 'internal',
  resourceId: 'audit:2026-12-19',
});

/** @param {unknown} value */
const flat = (value) => {
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
};

/**
 * يرفضُ `send` برمزٍ مسمّى، ولا سرَّ في الرسالةِ ولا التفاصيلِ ولا المكدّس، ولا `cause`.
 * @param {Promise<unknown>} pending
 * @param {string} code
 * @returns {Promise<any>}
 */
async function rejectsNamed(pending, code) {
  /** @type {any} */
  let caught = null;
  await assert.rejects(pending, (/** @type {any} */ error) => {
    caught = error;
    assert.equal(error.code, code, String(error.message));
    const surface = `${error.message}${flat(error.detail ?? {})}${String(error.stack)}`;
    assert.ok(!surface.includes(SECRET), `سرٌّ في الخطأ: ${surface.slice(0, 300)}`);
    assert.equal(error.cause, undefined, 'لا سببَ خامّاً');
    return true;
  });
  return caught;
}

/** @param {{ events: unknown[] }} log */
const ledgerClean = (log) => assert.ok(!flat(log.events).includes(SECRET), 'سرٌّ في السجلّ');

test('W730-1: المصنِّفُ يرمي بسرّ ⇒ `EGRESS_CLASSIFIER_FAILED` مقيَّد، بلا نقلٍ ولا سرّ', async () => {
  const { gate, log, calls } = setup({
    classifier: {
      classificationOf: () => {
        throw RAW();
      },
    },
  });
  await rejectsNamed(gate.send(request()), EGRESS_ERRORS.CLASSIFIER_FAILED);
  assert.equal(calls.count, 0);
  const refused = log.events.find((e) => e.type === 'egress.refused');
  assert.equal(refused?.payload.code, EGRESS_ERRORS.CLASSIFIER_FAILED);
  assert.ok(refused?.payload.diagnostic, 'تشخيصٌ آمنٌ للسجلِّ وحدَه');
  ledgerClean(log);
});

test('W730-2: قيمةٌ مسجَّلةٌ غيرُ نصّيّةٍ بـ`toString` يرمي بسرّ ⇒ `EGRESS_CLASSIFICATION_UNKNOWN` بلا سرّ', async () => {
  const { gate, log, calls } = setup({
    classifier: {
      classificationOf: () => ({
        toString() {
          throw RAW();
        },
      }),
    },
  });
  await rejectsNamed(gate.send(request()), EGRESS_ERRORS.CLASSIFICATION_UNKNOWN);
  assert.equal(calls.count, 0);
  ledgerClean(log);
});

test('W730-3: `authorize` يرمي بسرّ ⇒ `EGRESS_AUTHORIZATION_FAILED` مقيَّد، بلا نقل', async () => {
  const { gate, log, calls } = setup({
    enforcementPoint: {
      authorize: async () => {
        throw RAW();
      },
      verify: () => undefined,
    },
  });
  await rejectsNamed(gate.send(request()), EGRESS_ERRORS.AUTHORIZATION_FAILED);
  assert.equal(calls.count, 0);
  const refused = log.events.find((e) => e.type === 'egress.refused');
  assert.equal(refused?.payload.code, EGRESS_ERRORS.AUTHORIZATION_FAILED);
  ledgerClean(log);
});

test('W730-4: قرارٌ وكيلٌ يرمي فخُّه بسرّ ⇒ `EGRESS_AUTHORIZATION_FAILED`، بلا نقل', async () => {
  const { gate, log, calls } = setup({
    enforcementPoint: {
      authorize: async () => ({ decision: TRAPPED(), token: null }),
      verify: () => undefined,
    },
  });
  await rejectsNamed(gate.send(request()), EGRESS_ERRORS.AUTHORIZATION_FAILED);
  assert.equal(calls.count, 0);
  ledgerClean(log);
});

test('W730-5: سجلُّ المحاولةِ يرمي بسرّ ⇒ `EGRESS_ATTEMPT_LOG_FAILED`، `refusalRecorded: false`، لا نقل', async () => {
  const { gate, log, calls } = setup({ failOn: 'egress.attempted' });
  const error = await rejectsNamed(gate.send(request()), EGRESS_ERRORS.ATTEMPT_LOG_FAILED);
  assert.equal(error.detail.refusalRecorded, false);
  assert.equal(error.detail.afterAttempt, undefined, 'لم يخرجْ بايتٌ فلا «ربّما وصل»');
  assert.equal(calls.count, 0);
  ledgerClean(log);
});

test('W730-6: قيدُ الخاتمةِ يرمي بسرّ بعدَ نقلٍ ناجح ⇒ `EGRESS_OUTCOME_LOG_FAILED` بـ`afterAttempt`', async () => {
  const { gate, log, calls } = setup({ failOn: 'egress.sent' });
  const error = await rejectsNamed(gate.send(request()), EGRESS_ERRORS.OUTCOME_LOG_FAILED);
  assert.equal(calls.count, 1);
  assert.equal(error.detail.afterAttempt, true);
  const attempted = log.events.find((e) => e.type === 'egress.attempted');
  assert.equal(error.detail.attemptId, attempted?.payload.attemptId);
  ledgerClean(log);
});

test('W730-7: قيدُ الرفضِ نفسُه يرمي بسرّ ⇒ الرفضُ الأصليُّ برمزِه، `refusalRecorded: false`', async () => {
  const { gate, calls } = setup({ failOn: 'egress.refused' });
  const error = await rejectsNamed(
    gate.send(request('federation:unknown')),
    EGRESS_ERRORS.DESTINATION_UNKNOWN,
  );
  assert.equal(error.detail.refusalRecorded, false);
  assert.equal(calls.count, 0);
});

test('W730-8: حاجبُ الحجرِ يرمي بسرّ ⇒ الرفضُ الأصليُّ برمزِه، `quarantineReported: false`', async () => {
  const { gate, log, calls } = setup({
    quarantine: {
      report: () => {
        throw RAW();
      },
    },
  });
  const error = await rejectsNamed(
    gate.send(request('federation:unknown')),
    EGRESS_ERRORS.DESTINATION_UNKNOWN,
  );
  assert.equal(error.detail.quarantineReported, false);
  assert.equal(log.events.filter((e) => e.type === 'egress.refused').length, 1);
  assert.equal(calls.count, 0);
});

test('W730-9: إذنٌ غيرُ `true` حرفاً (‏`1`) لا يُقرأُ إذناً ⇒ `EGRESS_NOT_AUTHORIZED`', async () => {
  const { gate, calls } = setup({
    enforcementPoint: {
      authorize: async () => ({
        decision: { allowed: 1, code: 'X', reason: 'r', policyId: null },
        token: null,
      }),
      verify: () => undefined,
    },
  });
  await rejectsNamed(gate.send(request()), EGRESS_ERRORS.NOT_AUTHORIZED);
  assert.equal(calls.count, 0);
});

test('W730-10 (‏ضابط): المسارُ السليمُ ينقلُ ويُقيِّدُ المحاولةَ والخاتمة', async () => {
  const { gate, log, calls } = setup();
  const result = await gate.send(request());
  assert.equal(calls.count, 1);
  assert.equal(result.destination, 'federation:audit-mirror');
  assert.deepEqual(
    log.events.map((e) => e.type).filter((t) => t.startsWith('egress.')),
    ['egress.attempted', 'egress.sent'],
  );
});

test('W730-11: فشلُ قيدِ الخاتمةِ بعدَ نقلٍ تمَّ تقرؤه قناتا البريدِ وTelegram «ربّما وصل» لا «رُفِض» (‏مراجعةُ `#2` الحاجبة)', async () => {
  /** @type {Array<[string, (gate: any) => { send(m: object, d: string): Promise<any> }, string]>} */
  const channels = [
    [
      'email',
      (egressGate) =>
        EmailChannel({
          getSmtpConfig: () => ({ host: 'smtp.example', port: 587, user: 'u', password: 'p' }),
          egressGate,
        }),
      'owner@example.org',
    ],
    [
      'telegram',
      (egressGate) => TelegramBotChannel({ getToken: () => 't', egressGate }),
      '123456789',
    ],
  ];
  for (const [name, make, destination] of channels) {
    const { gate, log, calls } = setup({ failOn: 'egress.sent' });
    const req = request();
    const forward = {
      send: (/** @type {any} */ r) =>
        gate.send(
          /** @type {any} */ ({
            ...r,
            actor: req.actor,
            destination: req.destination,
            resourceId: req.resourceId,
          }),
        ),
    };
    const result = await make(forward).send(
      { ownerId: 'owner:wl730', channel: name, subject: 's', body: 'b', sentAtMs: 1 },
      destination,
    );
    assert.equal(calls.count, 1, `${name}: النقلُ تمَّ`);
    assert.equal(result.state, 'failed', name);
    const attempted = log.events.find((e) => e.type === 'egress.attempted');
    const reason = String(result.failureReason);
    assert.ok(
      reason.startsWith('EGRESS_TRANSPORT_FAILED (afterAttempt=true'),
      `${name}: ${reason}`,
    );
    assert.ok(!reason.startsWith('EGRESS_REFUSED'), `${name}: لا «لم يخرج»`);
    assert.ok(reason.includes(String(attempted?.payload.attemptId)), `${name}: معرِّفُ المحاولة`);
    assert.ok(!reason.includes(SECRET), `${name}: لا سرّ`);
    ledgerClean(log);
  }
});

/**
 * نقطةُ تفويضٍ ترفضُ بقرارٍ معطى.
 * @param {Record<string, unknown>} decision
 */
const denying = (decision) => ({
  authorize: async () => ({
    decision: { allowed: false, policyId: null, ...decision },
    token: null,
  }),
  verify: () => undefined,
});

/** @param {{ events: Array<{ type: string, payload: Record<string, unknown> }> }} log */
const refusedReason = (log) =>
  String(log.events.find((e) => e.type === 'egress.refused')?.payload.reason ?? '');

test('W730-12: رمزٌ وسببٌ بـ`toString` يرمي بسرّ (‏مراجعةُ `#2` الحاجبة) ⇒ `EGRESS_NOT_AUTHORIZED` بنصٍّ ثابت، بلا رميٍ خامّ', async () => {
  const hostile = {
    toString() {
      throw RAW();
    },
    [Symbol.toPrimitive]() {
      throw RAW();
    },
  };
  const { gate, log, calls } = setup({
    enforcementPoint: denying({ code: hostile, reason: hostile }),
  });
  const error = await rejectsNamed(gate.send(request()), EGRESS_ERRORS.NOT_AUTHORIZED);
  assert.ok(error.message.includes(DECISION_CODE_UNLISTED), error.message);
  assert.ok(error.message.includes(DECISION_REASON_WITHHELD), error.message);
  assert.equal(calls.count, 0);
  ledgerClean(log);
  assert.ok(
    refusedReason(log).includes(DECISION_REASON_WITHHELD),
    'قيدُ الرفضِ مكتوبٌ بالنصِّ الثابت',
  );
});

test('W730-13: رمزٌ وسببٌ بـ`toString` يُعيدُ السرَّ نصّاً عاديّاً ⇒ لا يبلغُ الرسالةَ ولا السجلّ', async () => {
  const leaky = { toString: () => `reason ${SECRET}`, valueOf: () => `value ${SECRET}` };
  const { gate, log, calls } = setup({ enforcementPoint: denying({ code: leaky, reason: leaky }) });
  const error = await rejectsNamed(gate.send(request()), EGRESS_ERRORS.NOT_AUTHORIZED);
  assert.ok(error.message.includes(DECISION_CODE_UNLISTED), error.message);
  assert.ok(error.message.includes(DECISION_REASON_WITHHELD), error.message);
  assert.equal(calls.count, 0);
  ledgerClean(log);
});

test('W730-14 (‏مراجعةُ `#2` الثالثة): رمزٌ **بالشكلِ المقبولِ** خارجَ القائمة، وسببٌ نصّيٌّ يحملُ السرّ ⇒ لا يبلغُ أيٌّ منهما الرسالةَ ولا السجلّ', async () => {
  // رمزٌ يطابقُ `^[A-Z][A-Z0-9_]*$` ويحملُ سرّاً: فحصُ الشكلِ وحدَه كانَ يقبلُه.
  const SHAPED = 'PG_PW_0XC0FFEE_WL730';
  const reason = `الحصّة استُنفدت: connect 10.0.0.7:5432 password=${SECRET}`;
  const { gate, log, calls } = setup({ enforcementPoint: denying({ code: SHAPED, reason }) });
  const error = await rejectsNamed(gate.send(request()), EGRESS_ERRORS.NOT_AUTHORIZED);
  assert.ok(error.message.includes(DECISION_CODE_UNLISTED), error.message);
  assert.ok(error.message.includes(DECISION_REASON_WITHHELD), error.message);
  const surface = `${error.message}${flat(error.detail ?? {})}${String(error.stack)}`;
  for (const canary of [SHAPED, '10.0.0.7', 'استُنفدت']) {
    assert.ok(!surface.includes(canary), `«${canary}» في الخطأ: ${error.message}`);
    assert.ok(!flat(log.events).includes(canary), `«${canary}» في السجلّ`);
  }
  assert.equal(calls.count, 0);
  ledgerClean(log);
});

test('W730-15 (‏ضابط): رمزُ نقطةِ التفويضِ المعروفُ يبقى، وسببُها النصّيُّ لا يُنسَخ', async () => {
  const { gate, calls } = setup({
    enforcementPoint: denying({ code: 'POLICY_DENY', reason: 'سياسةُ منعٍ صريحة' }),
  });
  const error = await rejectsNamed(gate.send(request()), EGRESS_ERRORS.NOT_AUTHORIZED);
  assert.ok(error.message.includes(`POLICY_DENY: ${DECISION_REASON_WITHHELD}`), error.message);
  assert.ok(!error.message.includes('سياسةُ منعٍ صريحة'), error.message);
  assert.equal(calls.count, 0);
});

test('W730-16: القائمةُ المغلقةُ تطابقُ رموزَ الرفضِ المعلنةَ في نقطةِ التفويضِ ومحرّكِ السياسات (‏لا ناقصَ ولا زائد)', () => {
  /** @type {Set<string>} */
  const declared = new Set();
  for (const file of ['src/policy/enforcement-point.mjs', 'src/policy/engine.mjs']) {
    const text = fs.readFileSync(file, 'utf8');
    for (const m of text.matchAll(
      /code: (?:\/\*\* @type \{const\} \*\/ \()?'([A-Z][A-Z0-9_]*)'/gu,
    )) {
      declared.add(/** @type {string} */ (m[1]));
    }
  }
  declared.delete('POLICY_ALLOW');
  assert.ok(declared.size >= 10, `رموزٌ مقروءة: ${declared.size}`);
  assert.deepEqual([...KNOWN_DECISION_CODES].sort(), [...declared].sort());
});

test('W730-17: السببُ لا يُقرأُ أصلاً — مُحصِّلٌ عليه يرمي بالسرِّ لا يُنادى', async () => {
  let reads = 0;
  const decision = {
    allowed: false,
    code: 'POLICY_NO_MATCH',
    policyId: null,
    get reason() {
      reads += 1;
      throw RAW();
    },
  };
  const point = { authorize: async () => ({ decision, token: null }), verify: () => undefined };
  const { gate, log, calls } = setup({ enforcementPoint: point });
  const error = await rejectsNamed(gate.send(request()), EGRESS_ERRORS.NOT_AUTHORIZED);
  assert.ok(error.message.includes('POLICY_NO_MATCH'), error.message);
  assert.equal(reads, 0, 'مُحصِّلُ السببِ نودِيَ');
  assert.equal(calls.count, 0);
  ledgerClean(log);
});

test('W730-18: نقطةُ التفويضِ الحقيقيّة: مخزنُ حصّةٍ يرمي بالسرِّ ⇒ `QUOTA_EXCEEDED` بلا السرِّ في الرفضِ ولا في قيودِ البوابة', async () => {
  const epLog = memoryLog();
  const point = new EnforcementPoint({
    decisionPoint: createPolicyDecisionPoint({ bundle }),
    log: epLog,
    requireIdentityGate: false,
    quotaLedger: {
      debit: async () => {
        throw RAW();
      },
    },
  });
  const { gate, log, calls } = setup({ enforcementPoint: point });
  const error = await rejectsNamed(gate.send(request()), EGRESS_ERRORS.NOT_AUTHORIZED);
  assert.ok(error.message.includes('QUOTA_EXCEEDED'), error.message);
  assert.ok(error.message.includes(DECISION_REASON_WITHHELD), error.message);
  assert.ok(
    log.events.some((e) => e.type === 'egress.refused'),
    'قيدُ الرفضِ مكتوب',
  );
  ledgerClean(log);
  assert.equal(calls.count, 0);
  // حدٌّ معلَنٌ خارجَ هذه البوابة: قيدُ `policy.decision` الذي تكتبُه نقطةُ التفويضِ نفسُها يحملُ السببَ الحرّ.
  assert.ok(flat(epLog.events).includes(SECRET), 'المقياسُ لا يقيس: السرُّ لم يبلغْ نقطةَ التفويض');
});

/**
 * يحاولُ توسيعَ قائمةٍ مصدَّرةٍ بكلِّ طريقٍ متاحٍ لمستهلكٍ خارجيّ، ويُعيدُ عددَ المحاولاتِ التي لم ترمِ.
 * @param {any} exported
 * @param {string} value
 */
function tryExtend(exported, value) {
  let silent = 0;
  for (const attempt of [
    () => exported.add(value),
    () => exported.push(value),
    () => {
      exported[exported.length] = value;
    },
    () => Set.prototype.add.call(exported, value),
    () => Array.prototype.push.call(exported, value),
  ]) {
    try {
      attempt();
      silent += 1;
    } catch {
      // متوقَّع: مصفوفةٌ مجمَّدةٌ ترمي، و`Set#add` على غيرِ مجموعةٍ يرمي.
    }
  }
  return silent;
}

test('W730-19 (‏مراجعةُ `#2` الرابعة): مستهلكٌ خارجيٌّ لا يوسِّعُ قائمةَ رموزِ القرار — لا بالتصديرِ ولا بتعديلِ `Set.prototype.has`', async () => {
  const SHAPED = 'PG_PW_0XC0FFEE_WL730';
  assert.ok(Object.isFrozen(KNOWN_DECISION_CODES), 'التصديرُ مجمَّد');
  assert.ok(!(KNOWN_DECISION_CODES instanceof Set), 'التصديرُ ليس المجموعةَ الداخليّة');
  tryExtend(KNOWN_DECISION_CODES, SHAPED);
  assert.ok(!KNOWN_DECISION_CODES.includes(SHAPED), 'النسخةُ المصدَّرةُ لم تتّسع');
  assert.equal(isKnownDecisionCode(SHAPED), false, 'الفحصُ لم يتّسع');
  const { gate, log } = setup({ enforcementPoint: denying({ code: SHAPED, reason: 'r' }) });
  const error = await rejectsNamed(gate.send(request()), EGRESS_ERRORS.NOT_AUTHORIZED);
  assert.ok(error.message.includes(DECISION_CODE_UNLISTED), error.message);
  assert.ok(!flat(log.events).includes(SHAPED), 'الرمزُ في السجلّ');
  // تعديلُ النموذجِ الأوّليِّ بعدَ التحميلِ لا يقبلُ رمزاً (‏فحصٌ متزامنٌ لا يتركُ النموذجَ معدَّلاً لغيرِه).
  const original = Set.prototype.has;
  Reflect.set(Set.prototype, 'has', () => true);
  let poisoned;
  try {
    poisoned = isKnownDecisionCode(SHAPED);
  } finally {
    Reflect.set(Set.prototype, 'has', original);
  }
  assert.equal(poisoned, false, '`Set.prototype.has` المعدَّلُ وسَّعَ القائمة');
  assert.equal(isKnownDecisionCode('POLICY_DENY'), true, 'ضابط: الرمزُ المعروفُ مقبول');
});

test('W730-20 (‏مراجعةُ `#2` الرابعة): مستهلكٌ خارجيٌّ لا يوسِّعُ رموزَ «بعدَ المحاولة» فيُقرأُ رفضٌ قبلَ النقلِ «ربّما وصل»', () => {
  const refused = new EgressError(EGRESS_ERRORS.NOT_AUTHORIZED, 'رُفِض', { afterAttempt: true });
  assert.ok(Object.isFrozen(AFTER_ATTEMPT_CODES), 'التصديرُ مجمَّد');
  assert.ok(!(AFTER_ATTEMPT_CODES instanceof Set), 'التصديرُ ليس المجموعةَ الداخليّة');
  tryExtend(AFTER_ATTEMPT_CODES, EGRESS_ERRORS.NOT_AUTHORIZED);
  assert.equal(isAfterAttemptCode(EGRESS_ERRORS.NOT_AUTHORIZED), false);
  assert.equal(transportAttemptOf(refused), null, 'رفضٌ قبلَ النقلِ قُرِئَ «بعدَ المحاولة»');
  const original = Set.prototype.has;
  Reflect.set(Set.prototype, 'has', () => true);
  let poisoned;
  try {
    poisoned = isAfterAttemptCode(EGRESS_ERRORS.NOT_AUTHORIZED);
  } finally {
    Reflect.set(Set.prototype, 'has', original);
  }
  assert.equal(poisoned, false, '`Set.prototype.has` المعدَّلُ وسَّعَ القائمة');
  assert.equal(isAfterAttemptCode(EGRESS_ERRORS.TRANSPORT_FAILED), true, 'ضابط');
});

test('W730-21 (‏مراجعةُ `#2` الخامسة): `policyId` يُقرأُ مرّةً واحدة — مُحصِّلٌ يُعيدُ نصّاً ثمّ كائناً لا يُدخِلُ الكائنَ السجلَّ ولا الإرجاع', async () => {
  let reads = 0;
  const decision = {
    allowed: true,
    code: null,
    reason: null,
    get policyId() {
      reads += 1;
      return reads === 1 ? 'pol:allow-audit-mirror' : { leak: SECRET };
    },
  };
  const point = { authorize: async () => ({ decision, token: 't' }), verify: () => undefined };
  const { gate, log, calls } = setup({ enforcementPoint: point });
  const result = await gate.send(request());
  assert.equal(reads, 1, 'مُحصِّلُ `policyId` قُرِئَ أكثرَ من مرّة');
  assert.equal(result.policyId, 'pol:allow-audit-mirror');
  assert.ok(!flat(result).includes(SECRET), 'الكائنُ في قيمةِ الإرجاع');
  assert.equal(calls.count, 1);
  ledgerClean(log);
});

test('W730-22 (‏مراجعةُ `#6` الحاجبة): `attemptId` بغيرِ شكلِ UUID لا يُنسخُ إلى حقائقِ المحاولةِ ولا إلى وسمِها', () => {
  const UUID = '0f8e2c4a-1b3d-4e5f-8a9b-0c1d2e3f4a5b';
  for (const bad of [
    `${UUID}\nlevel=error ${SECRET}`,
    SECRET,
    `${UUID} `,
    UUID.toUpperCase(),
    '',
  ]) {
    const error = new EgressError(EGRESS_ERRORS.TRANSPORT_FAILED, 'فشل', {
      afterAttempt: true,
      attemptId: bad,
    });
    const attempt = transportAttemptOf(error);
    assert.ok(attempt !== null);
    assert.equal(attempt.attemptId, null, `قُبِلَ «${bad}»`);
    assert.equal(isAttemptIdShape(bad), false);
    assert.ok(!formatTransportAttempt(attempt).includes(SECRET));
    assert.ok(!formatTransportAttempt(attempt).includes('\n'));
  }
  const good = new EgressError(EGRESS_ERRORS.TRANSPORT_FAILED, 'فشل', {
    afterAttempt: true,
    attemptId: UUID,
  });
  assert.equal(transportAttemptOf(good)?.attemptId, UUID, 'ضابط: المعرِّفُ الصحيحُ يبقى');
});

test('W730-23 (‏مراجعةُ `#2` الخامسة): ترقيعُ `Reflect.apply` بعدَ التحميلِ لا يوسِّعُ القائمتين', () => {
  const original = Reflect.apply;
  /** @type {boolean[]} */
  let seen;
  Reflect.set(Reflect, 'apply', () => true);
  try {
    seen = [
      isKnownDecisionCode('PG_PW_0XC0FFEE_WL730'),
      isAfterAttemptCode(EGRESS_ERRORS.NOT_AUTHORIZED),
      isAttemptIdShape(SECRET),
    ];
  } finally {
    Reflect.set(Reflect, 'apply', original);
  }
  assert.deepEqual(seen, [false, false, false]);
});

/**
 * سجلٌّ يُعيدُ لنوعٍ بعينِه **وعداً مرفوضاً** بالسرّ (‏لا رمياً متزامناً).
 * @param {string} rejectOn
 */
function rejectingLog(rejectOn) {
  /** @type {Array<{ type: string, actor: string, payload: Record<string, unknown> }>} */
  const events = [];
  return {
    events,
    /**
     * @param {string} type
     * @param {string} actor
     * @param {object} payload
     */
    append(type, actor, payload) {
      if (type === rejectOn) return Promise.reject(RAW());
      events.push({ type, actor, payload: /** @type {Record<string, unknown>} */ (payload) });
      return undefined;
    },
  };
}

/**
 * يُشغِّلُ `fn` ويجمعُ ما ظهرَ من رفضٍ غيرِ معالَجٍ حتّى دورةٍ تالية.
 * @param {() => Promise<unknown>} fn
 */
async function collectUnhandled(fn) {
  /** @type {unknown[]} */
  const seen = [];
  const onUnhandled = (/** @type {unknown} */ reason) => seen.push(reason);
  process.on('unhandledRejection', onUnhandled);
  try {
    const outcome = await fn().then(
      (value) => ({ value, error: null }),
      (error) => ({ value: null, error }),
    );
    await new Promise((resolve) => setImmediate(resolve));
    await new Promise((resolve) => setImmediate(resolve));
    return { ...outcome, seen };
  } finally {
    process.off('unhandledRejection', onUnhandled);
  }
}

test('W730-24 (‏مراجعةُ `#2` الخامسة): قيدُ `egress.sent` بوعدٍ مرفوضٍ ⇒ `EGRESS_OUTCOME_LOG_FAILED` لا نجاحٌ بلا قيد، ولا رفضَ غيرَ معالَج', async () => {
  const log = rejectingLog('egress.sent');
  const { gate, calls } = setup({ log });
  const { value, error, seen } = await collectUnhandled(() => gate.send(request()));
  assert.equal(value, null, 'نجحَ الإرسالُ وقيدُ خاتمتِه مرفوض');
  assert.ok(error instanceof EgressError, String(error));
  assert.equal(/** @type {EgressError} */ (error).code, EGRESS_ERRORS.OUTCOME_LOG_FAILED);
  assert.equal(/** @type {any} */ (error).detail.afterAttempt, true);
  assert.ok(!String(/** @type {Error} */ (error).message).includes(SECRET));
  assert.equal(seen.length, 0, `رفضٌ غيرُ معالَج: ${seen.map(String).join(' | ')}`);
  assert.equal(calls.count, 1);
  ledgerClean(log);
});

test('W730-25 (‏مراجعةُ `#2` الخامسة): قيدُ `egress.refused` بوعدٍ مرفوضٍ ⇒ الرفضُ المسمّى يبقى بـ`refusalRecorded: false`، ولا رفضَ غيرَ معالَج', async () => {
  const log = rejectingLog('egress.refused');
  const { gate, calls } = setup({
    log,
    enforcementPoint: denying({ code: 'POLICY_DENY', reason: 'r' }),
  });
  const { error, seen } = await collectUnhandled(() => gate.send(request()));
  assert.ok(error instanceof EgressError, String(error));
  assert.equal(/** @type {EgressError} */ (error).code, EGRESS_ERRORS.NOT_AUTHORIZED);
  assert.equal(
    /** @type {any} */ (error).detail.refusalRecorded,
    false,
    'لم يُعلَن أنّ القيدَ لم يُكتَب',
  );
  assert.ok(!String(/** @type {Error} */ (error).message).includes(SECRET));
  assert.equal(seen.length, 0, `رفضٌ غيرُ معالَج: ${seen.map(String).join(' | ')}`);
  assert.equal(calls.count, 0);
});

/**
 * مراجعةُ `#2` (‏الدورةُ الثالثة، البند 3؛ أمرُ الدورةِ الخامسة 4): الكتلتانِ `catch` في `#refuse` لا تبتلعانِ أثرَ العطل —
 * تشخيصٌ آمنٌ من `transportFailureDiagnostic` (‏صنفٌ ورمزٌ من قائمتَين مغلقتَين وبصمةُ `HMAC` للنصّ) **لا يحملُ
 * `error.message` الخامَّ ولا السرّ**.
 * @param {unknown} diagnostic
 */
function assertSafeDiagnostic(diagnostic) {
  assert.ok(diagnostic && typeof diagnostic === 'object', 'التشخيصُ حاضر');
  assert.deepEqual(Object.keys(/** @type {object} */ (diagnostic)).sort(), [
    'errorClass',
    'errorCode',
    'messageHmac',
  ]);
  const d = /** @type {{ errorClass: unknown, errorCode: unknown, messageHmac: unknown }} */ (
    diagnostic
  );
  assert.equal(d.errorClass, 'Error');
  assert.equal(d.errorCode, null);
  assert.match(String(d.messageHmac), /^[0-9a-f]{16}$/u);
  const text = JSON.stringify(diagnostic);
  assert.ok(!text.includes(SECRET), 'لا سرَّ في التشخيص');
  assert.ok(!text.includes('ECONNREFUSED'), 'لا نصَّ خامّاً في التشخيص');
}

test('W730-26: قيدُ الرفضِ يرمي بسرّ ⇒ `refusalRecordDiagnostic` آمنٌ بلا الرسالةِ الخامّة ولا السرّ', async () => {
  const { gate, calls } = setup({ failOn: 'egress.refused' });
  const error = await rejectsNamed(
    gate.send(request('federation:unknown')),
    EGRESS_ERRORS.DESTINATION_UNKNOWN,
  );
  assert.equal(error.detail.refusalRecorded, false);
  assertSafeDiagnostic(error.detail.refusalRecordDiagnostic);
  const all = `${String(error.message)} ${JSON.stringify(error.detail)}`;
  assert.ok(!all.includes(SECRET) && !all.includes('ECONNREFUSED'));
  assert.equal(calls.count, 0);
});

test('W730-27: حاجبُ الحجرِ يرمي بسرّ ⇒ `quarantineReportDiagnostic` آمنٌ بلا الرسالةِ الخامّة ولا السرّ', async () => {
  const { gate, calls } = setup({
    quarantine: {
      report: () => {
        throw RAW();
      },
    },
  });
  const error = await rejectsNamed(
    gate.send(request('federation:unknown')),
    EGRESS_ERRORS.DESTINATION_UNKNOWN,
  );
  assert.equal(error.detail.quarantineReported, false);
  assertSafeDiagnostic(error.detail.quarantineReportDiagnostic);
  const all = `${String(error.message)} ${JSON.stringify(error.detail)}`;
  assert.ok(!all.includes(SECRET) && !all.includes('ECONNREFUSED'));
  assert.equal(calls.count, 0);
});

/**
 * XV-16 (‏مراجعةُ `#2` على `26114fe8`، Medium): تسميمُ النماذجِ الأوّليّةِ **بعدَ** تحميلِ الوحدة (‏الوحدةُ مستورَدةٌ
 * أعلى هذا الملفّ قبلَ أيِّ تسميم). المُسمِّمُ يقبلُ السرَّ وحدَه ويُحيلُ غيرَه إلى الأصل، فلا يُفسِدُ بقيّةَ العمليّة،
 * ويُعادُ الأصلُ في `finally`.
 * @template T
 * @param {(v: unknown) => boolean | undefined} verdict نتيجةٌ مفروضة، أو `undefined` للأصل
 * @param {() => T} fn
 * @returns {Promise<Awaited<T>>}
 */
async function withPoisonedSetHas(verdict, fn) {
  const original = Set.prototype.has;
  Reflect.set(
    Set.prototype,
    'has',
    /** @this {Set<unknown>} @param {unknown} v */ function poisoned(v) {
      const forced = verdict(v);
      return forced === undefined ? Reflect.apply(original, this, [v]) : forced;
    },
  );
  try {
    return await fn();
  } finally {
    Reflect.set(Set.prototype, 'has', original);
  }
}
const ACCEPT_SECRET = (/** @type {unknown} */ v) => (v === SECRET ? true : undefined);
/** خطأٌ رمزُه ونصُّه السرّ. */
const CODED = () => Object.assign(new Error(SECRET), { code: SECRET });

test('W730-28 (‏XV-16): `transportFailureDiagnostic` — `code = SECRET` بعدَ تسميمِ `Set.prototype.has` ⇒ `errorCode = OTHER` بلا سرّ', async () => {
  assert.equal(Set.prototype.has.call(new Set(), SECRET), false, 'ضابط: الأصلُ قبلَ التسميم');
  const d = await withPoisonedSetHas(ACCEPT_SECRET, () => {
    assert.equal(new Set().has(SECRET), true, 'التسميمُ فعّالٌ وقتَ الاستدعاء');
    return transportFailureDiagnostic(CODED());
  });
  assert.equal(d.errorCode, 'OTHER');
  assert.ok(!JSON.stringify(d).includes(SECRET), JSON.stringify(d));
});

test('W730-29 (‏XV-16، ضابطُ الاتّجاهِ المعاكس): `Set.prototype.has` مسمومٌ يرفضُ كلَّ شيء ⇒ الرمزُ المعروفُ `ECONNRESET` يبقى', async () => {
  const d = await withPoisonedSetHas(
    () => false,
    () => transportFailureDiagnostic(Object.assign(new Error('x'), { code: 'ECONNRESET' })),
  );
  assert.equal(
    d.errorCode,
    'ECONNRESET',
    'العضويّةُ من الفحصِ المأسورِ لا من النموذجِ وقتَ الاستدعاء',
  );
});

test('W730-30 (‏XV-16): `verifyRefusalCode` — رسالةٌ هي السرُّ بعدَ التسميم ⇒ `UNRECOGNIZED`؛ والرمزُ المعروفُ يبقى تحتَ تسميمٍ معاكس', async () => {
  const code = await withPoisonedSetHas(ACCEPT_SECRET, () => verifyRefusalCode(new Error(SECRET)));
  assert.equal(code, 'UNRECOGNIZED');
  const known = await withPoisonedSetHas(
    () => false,
    () => verifyRefusalCode(new Error('AUTHORIZATION_DECISION_FORGED')),
  );
  assert.equal(known, 'AUTHORIZATION_DECISION_FORGED');
});

test('W730-31 (‏XV-16، مسارُ W730-26): قيدُ الرفضِ يرمي `code = SECRET` بعدَ التسميم ⇒ لا سرَّ في `error.detail`', async () => {
  const { gate, calls } = setup({
    log: {
      events: [],
      append(/** @type {string} */ type) {
        if (type === 'egress.refused') throw CODED();
      },
    },
  });
  const error = await withPoisonedSetHas(ACCEPT_SECRET, () =>
    rejectsNamed(gate.send(request('federation:unknown')), EGRESS_ERRORS.DESTINATION_UNKNOWN),
  );
  assert.equal(error.detail.refusalRecorded, false);
  assert.equal(error.detail.refusalRecordDiagnostic.errorCode, 'OTHER');
  assert.ok(!JSON.stringify(error.detail).includes(SECRET), JSON.stringify(error.detail));
  assert.equal(calls.count, 0);
});

test('W730-32 (‏XV-16، مسارُ W730-27): حاجبُ الحجرِ يرمي `code = SECRET` بعدَ التسميم ⇒ لا سرَّ في `error.detail`', async () => {
  const { gate, calls } = setup({
    quarantine: {
      report: () => {
        throw CODED();
      },
    },
  });
  const error = await withPoisonedSetHas(ACCEPT_SECRET, () =>
    rejectsNamed(gate.send(request('federation:unknown')), EGRESS_ERRORS.DESTINATION_UNKNOWN),
  );
  assert.equal(error.detail.quarantineReported, false);
  assert.equal(error.detail.quarantineReportDiagnostic.errorCode, 'OTHER');
  assert.ok(!JSON.stringify(error.detail).includes(SECRET), JSON.stringify(error.detail));
  assert.equal(calls.count, 0);
});

test('W730-33 (‏XV-16، `ENVELOPE_FIELDS`): حقلُ ظرفٍ مجهولٌ لا يُقبَلُ بتسميمِ `has`، والحقلُ المعروفُ لا يُرفَضُ بتسميمٍ معاكس', async () => {
  const SMUGGLED = 'smuggledField';
  const { gate, calls } = setup();
  await withPoisonedSetHas(
    (v) => (v === SMUGGLED ? true : undefined),
    () =>
      rejectsNamed(
        gate.send({ ...request(), envelope: { [SMUGGLED]: SECRET } }),
        EGRESS_ERRORS.REQUEST_INVALID,
      ),
  );
  assert.equal(calls.count, 0, 'الحقلُ المهرَّبُ لم يُنقَل');
  await withPoisonedSetHas(
    (v) => (v === 'headers' ? false : undefined),
    () => gate.send({ ...request(), envelope: { headers: { 'x-trace': 't' } } }),
  );
  assert.equal(calls.count, 1, 'ضابط: الحقلُ المعروفُ يُنقَل');
});

test('W730-34 (‏XV-16، القائمةُ المغلقةُ لأصنافِ الخطأ): تسميمُ `Array.prototype.find` بعدَ التحميلِ لا يختارُ `errorClass`', () => {
  const original = Array.prototype.find;
  Reflect.set(Array.prototype, 'find', () => [Error.prototype, SECRET]);
  /** @type {ReturnType<typeof transportFailureDiagnostic>} */
  let d;
  try {
    d = transportFailureDiagnostic(new Error('x'));
  } finally {
    Reflect.set(Array.prototype, 'find', original);
  }
  assert.equal(d.errorClass, 'Error');
  assert.ok(!JSON.stringify(d).includes(SECRET));
});

test('W730-35 (‏XR-05): تسميمُ `RegExp.prototype.exec`/`test` و`String.prototype.charCodeAt`/`charAt` بعدَ التحميلِ لا يُمرِّرُ `attemptId` غيرَ UUID', () => {
  const poisoned = 'CANARY-SECRET-0001\nInjected: line';
  const error = new EgressError(EGRESS_ERRORS.TRANSPORT_FAILED, 'x', {
    afterAttempt: true,
    attemptId: poisoned,
  });
  const goodId = '0f8fad5b-d9cb-469f-a165-70867728950e';
  const good = new EgressError(EGRESS_ERRORS.TRANSPORT_FAILED, 'x', {
    afterAttempt: true,
    attemptId: goodId,
  });
  const targets = /** @type {Array<[object, string, unknown]>} */ ([
    [RegExp.prototype, 'exec', () => []],
    [RegExp.prototype, 'test', () => true],
    [String.prototype, 'charCodeAt', () => 48],
    [String.prototype, 'charAt', () => '0'],
  ]);
  for (const [proto, key, fake] of targets) {
    const original = Reflect.get(proto, key);
    /** @type {ReturnType<typeof transportAttemptOf>} */
    let facts;
    /** @type {ReturnType<typeof transportAttemptOf>} */
    let goodFacts;
    /** @type {boolean} */
    let shape;
    try {
      Reflect.set(proto, key, fake);
      facts = transportAttemptOf(error);
      goodFacts = transportAttemptOf(good);
      shape = isAttemptIdShape(poisoned);
    } finally {
      Reflect.set(proto, key, original);
    }
    assert.ok(facts !== null, key);
    assert.equal(facts.attemptId, null, `${key}: المعرِّفُ المسمومُ يُقرأُ null`);
    assert.equal(shape, false, `${key}: isAttemptIdShape`);
    assert.ok(!JSON.stringify(facts).includes('CANARY-SECRET'), key);
    assert.ok(
      goodFacts !== null && goodFacts.attemptId === goodId,
      `${key}: ضابط — UUID صحيحٌ يبقى`,
    );
  }
});

test('W730-36 (‏XR-05، ضابطُ الشكلِ بلا تسميم): الحلقةُ الفهرسيّةُ تقبلُ UUID بأحرفٍ صغيرةٍ وحدَه', () => {
  assert.equal(isAttemptIdShape('0f8fad5b-d9cb-469f-a165-70867728950e'), true);
  for (const bad of [
    '0F8FAD5B-D9CB-469F-A165-70867728950E',
    '0f8fad5b-d9cb-469f-a165-70867728950',
    '0f8fad5b-d9cb-469f-a165-70867728950e0',
    '0f8fad5bxd9cb-469f-a165-70867728950e',
    '0f8fad5b-d9cb-469f-a165x70867728950e',
    '0f8fad5b-d9cb-469f-a165-7086772895g0',
    '0f8fad5b-d9cb-469f-a165-7086772895\n0',
    '',
    null,
    42,
    new String('0f8fad5b-d9cb-469f-a165-70867728950e'),
  ]) {
    assert.equal(isAttemptIdShape(bad), false, String(bad));
  }
});

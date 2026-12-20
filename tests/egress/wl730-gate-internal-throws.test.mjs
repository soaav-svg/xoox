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
} from '../../src/egress/egress-gate.mjs';
import {
  AFTER_ATTEMPT_CODES,
  isAfterAttemptCode,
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
 * @param {{ failOn?: string, enforcementPoint?: any, classifier?: any, quarantine?: any }} [deps]
 */
function setup(deps = {}) {
  const log = memoryLog(deps.failOn === undefined ? {} : { failOn: deps.failOn });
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

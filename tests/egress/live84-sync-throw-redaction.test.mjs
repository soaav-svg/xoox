// `LIVE-84` (‏`WL-699`): رميٌ متزامنٌ من `requestFn` برسالةٍ تحملُ سرّاً لا يبلغُ نصَّ الرفضِ ولا قيدَه ولا سببَه.
//
// مسبارُ p08-ج في `docs/reviews/WL-692/probes/` قاسَ على `5715c8fe`: `msgHasSecret: true`. والحدُّ هنا حدُّ
// البوابة (‏`EgressGate.send`): خطأُ ناقلٍ **غيرُ مسمّى** (‏ليس `EgressError`) لا يُنسَخُ نصُّه؛ ويبقى في القيدِ
// تشخيصٌ آمنٌ (‏الصنفُ والرمزُ وبصمةُ النصّ) لا يُعادُ إلى المُنادي. والأسبابُ المسمّاةُ (‏`HEADER_FORBIDDEN`،
// `DESTINATION_MISMATCH`) باقيةٌ كما هي.

import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

import { EGRESS_ERRORS } from '../../src/egress/egress-gate.mjs';
import { EGRESS_HTTPS_ERRORS } from '../../src/egress/https-transport.mjs';
import { egressBindingFor, TEST_EGRESS_DESTINATION } from '../helpers/inference-egress.mjs';

const SECRET = 'sk-LIVE84-SECRET-7f3a9c';
const URI = 'https://127.0.0.1:1/x';

/**
 * @param {ReturnType<typeof egressBindingFor>} egress
 * @param {Record<string, unknown>} [envelope]
 */
async function sendCatching(egress, envelope) {
  try {
    await egress.gate.send({
      actor: egress.binding.actor,
      destination: TEST_EGRESS_DESTINATION,
      payload: 'x',
      ...(envelope === undefined ? {} : { envelope }),
    });
  } catch (error) {
    return /** @type {Error & { code?: string, cause?: any, detail?: any }} */ (error);
  }
  assert.fail('الإرسالُ كانَ يجبُ أن يُرفَض');
}

/** كلُّ ما يبلغُ المُنادي من الخطأ: الرسالةُ والمكدّسُ والتفاصيلُ والسبب. */
function clientView(/** @type {any} */ error) {
  return [
    String(error.message),
    String(error.stack),
    JSON.stringify(error.detail ?? {}),
    error.cause === undefined ? '' : `${error.cause?.message} ${JSON.stringify(error.cause)}`,
    JSON.stringify(error),
  ].join('\n');
}

const sha = (/** @type {string} */ s) => createHash('sha256').update(s, 'utf8').digest('hex');

/** @type {Array<[string, () => never]>} */
const THROWERS = [
  [
    'Error برسالةٍ فيها السرّ',
    () => {
      throw new Error(`Bearer ${SECRET}`);
    },
  ],
  [
    'TypeError برمزٍ فيه السرّ',
    () => {
      const e = /** @type {Error & { code?: string }} */ (new TypeError(`token=${SECRET}`));
      e.code = `X_${SECRET}`;
      throw e;
    },
  ],
  [
    'نصٌّ خامٌّ يُرمى',
    () => {
      const raw = `raw ${SECRET}`; // نصٌّ لا `Error`: الشكلُ المقيسُ نفسُه
      throw raw;
    },
  ],
  [
    'كائنٌ بـtoString',
    () => {
      const thrown = { toString: () => `obj ${SECRET}` };
      throw thrown;
    },
  ],
  [
    'كائنٌ عدائيٌّ (‏getter يرمي بالسرّ)',
    () => {
      throw Object.create(null, {
        constructor: {
          get() {
            throw new Error(`getter ${SECRET}`);
          },
        },
        code: {
          get() {
            throw new Error(`code ${SECRET}`);
          },
        },
        toString: {
          value() {
            throw new Error(`toString ${SECRET}`);
          },
        },
      });
    },
  ],
];

for (const [label, thrower] of THROWERS) {
  test(`L84-1 — رميٌ متزامنٌ (${label}): لا سرَّ في الرفضِ ولا قيدِه ولا سببِه، والتشخيصُ في القيدِ وحدَه`, async () => {
    const egress = egressBindingFor({
      uri: URI,
      requestFn: /** @type {any} */ (thrower),
    });
    const error = await sendCatching(egress);
    assert.equal(error.code, EGRESS_ERRORS.TRANSPORT_FAILED);
    assert.equal(error.cause, undefined, 'لا سببَ خامٌّ للمُنادي');
    assert.ok(
      !clientView(error).includes(SECRET),
      `السرُّ في ما يبلغُ المُنادي: ${clientView(error)}`,
    );
    assert.ok(!clientView(error).includes('diagnostic'), 'التشخيصُ لا يُعادُ إلى المُنادي');

    const refused = egress.log.events.filter((e) => e.type === 'egress.refused');
    assert.equal(refused.length, 1, 'قيدُ رفضٍ واحد');
    const first = /** @type {{ payload: Record<string, unknown> }} */ (refused[0]);
    const entry = JSON.stringify(egress.log.events);
    assert.ok(!entry.includes(SECRET), `السرُّ في السجلّ: ${entry}`);
    assert.equal(first.payload.code, EGRESS_ERRORS.TRANSPORT_FAILED);
    assert.equal(first.payload.afterAttempt, true);

    // تشخيصٌ آمنٌ داخليّ: صنفٌ ورمزٌ آمنٌ وبصمةٌ، لا النصّ.
    const diagnostic = /** @type {any} */ (first.payload.diagnostic);
    assert.equal(typeof diagnostic, 'object', 'تشخيصٌ في القيد');
    assert.equal(typeof diagnostic.errorClass, 'string');
    assert.match(diagnostic.messageSha256, /^[0-9a-f]{16}$/u);
    assert.ok(
      diagnostic.errorCode === null || /^[A-Z][A-Z0-9_]{0,63}$/u.test(diagnostic.errorCode),
    );
  });
}

test('L84-1ب — البصمةُ بصمةُ النصِّ الخامّ (‏تُطابَقُ داخليّاً)، والصنفُ اسمُ البنّاء، والرمزُ الذي يحملُ السرَّ يُسقَط', async () => {
  const egress = egressBindingFor({
    uri: URI,
    requestFn: /** @type {any} */ (/** @type {any} */ (THROWERS[1])[1]),
  });
  await sendCatching(egress);
  const refused = egress.log.events.find((e) => e.type === 'egress.refused');
  const diagnostic = /** @type {any} */ (refused?.payload.diagnostic);
  assert.equal(diagnostic.errorClass, 'TypeError');
  assert.equal(diagnostic.errorCode, null, 'رمزٌ ليس بصيغةِ الرموزِ المسمّاةِ لا يُنسَخ');
  assert.equal(diagnostic.messageSha256, sha(`token=${SECRET}`).slice(0, 16));
});

test('L84-1ج — رمزٌ مسمّىً آمنٌ (‏ECONNRESET) يبقى في التشخيص', async () => {
  const egress = egressBindingFor({
    uri: URI,
    requestFn: /** @type {any} */ (
      () => {
        const e = /** @type {Error & { code?: string }} */ (new Error(`reset ${SECRET}`));
        e.code = 'ECONNRESET';
        throw e;
      }
    ),
  });
  const error = await sendCatching(egress);
  assert.ok(!clientView(error).includes(SECRET));
  const refused = egress.log.events.find((e) => e.type === 'egress.refused');
  assert.ok(refused);
  assert.equal(/** @type {any} */ (refused.payload.diagnostic).errorCode, 'ECONNRESET');
});

test('L84-2 — ناقلٌ خامٌّ (‏غيرُ مختومٍ، خارجَ الإنتاج) يرمي متزامناً بسرّ: الحدُّ حدُّ البوابة لا الناقل', async () => {
  const egress = egressBindingFor({
    uri: URI,
    transport: () => {
      throw new Error(`inner ${SECRET}`);
    },
  });
  const error = await sendCatching(egress);
  assert.equal(error.code, EGRESS_ERRORS.TRANSPORT_FAILED);
  assert.equal(error.cause, undefined);
  assert.ok(!clientView(error).includes(SECRET), clientView(error));
  assert.ok(!JSON.stringify(egress.log.events).includes(SECRET));
});

test('L84-3 — الأسبابُ المسمّاةُ باقية: HEADER_FORBIDDEN وDESTINATION_MISMATCH سبباً ورسالةً، بلا تشخيص', async () => {
  const egress = egressBindingFor({ uri: URI });
  const forbidden = await sendCatching(egress, { headers: { host: 'tenant-b.example' } });
  assert.equal(forbidden.code, EGRESS_ERRORS.TRANSPORT_FAILED);
  assert.equal(forbidden.cause?.code, EGRESS_HTTPS_ERRORS.HEADER_FORBIDDEN);
  assert.ok(forbidden.message.includes(EGRESS_HTTPS_ERRORS.HEADER_FORBIDDEN), forbidden.message);
  const mismatch = await sendCatching(egress, { expectedUri: 'https://127.0.0.1:1/other' });
  assert.equal(mismatch.cause?.code, EGRESS_HTTPS_ERRORS.DESTINATION_MISMATCH);
  assert.ok(mismatch.message.includes(EGRESS_HTTPS_ERRORS.DESTINATION_MISMATCH), mismatch.message);
  const refused = egress.log.events.filter((e) => e.type === 'egress.refused');
  assert.equal(refused.length, 2);
  for (const r of refused) {
    assert.equal(r.payload.diagnostic, undefined, 'السببُ المسمّى لا يحتاجُ تشخيصاً');
    assert.match(String(r.payload.reason), /EGRESS_HTTPS_/u);
  }
  assert.equal(egress.transported.length, 0);
});

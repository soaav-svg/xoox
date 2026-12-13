// `LIVE-84` (‏`WL-699`): رميٌ متزامنٌ من `requestFn` برسالةٍ تحملُ سرّاً لا يبلغُ نصَّ الرفضِ ولا قيدَه ولا سببَه.
//
// مسبارُ p08-ج في `docs/reviews/WL-692/probes/` قاسَ على `5715c8fe`: `msgHasSecret: true`. والحدُّ هنا حدُّ
// البوابة (‏`EgressGate.send`): خطأُ ناقلٍ **غيرُ مسمّى** (‏ليس `EgressError`) لا يُنسَخُ نصُّه؛ ويبقى في القيدِ
// تشخيصٌ آمنٌ (‏الصنفُ والرمزُ وبصمةُ النصّ) لا يُعادُ إلى المُنادي. والأسبابُ المسمّاةُ (‏`HEADER_FORBIDDEN`،
// `DESTINATION_MISMATCH`) باقيةٌ كما هي.

import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

import { EGRESS_ERRORS, EgressError } from '../../src/egress/egress-gate.mjs';
import { EGRESS_HTTPS_ERRORS } from '../../src/egress/https-transport.mjs';
import { egressBindingFor, TEST_EGRESS_DESTINATION } from '../helpers/inference-egress.mjs';

const SECRET = 'sk-LIVE84-SECRET-7f3a9c'; // secret-scan:allow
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
    assert.match(diagnostic.messageHmac, /^[0-9a-f]{16}$/u);
    assert.ok(
      diagnostic.errorCode === null ||
        diagnostic.errorCode === 'OTHER' ||
        /^(?:E[A-Z]+|ERR_[A-Z_]+)$/u.test(diagnostic.errorCode),
    );
  });
}

test('L84-1ب — البصمةُ HMAC بمفتاحِ العمليّة (‏لا sha256 عارية)، والصنفُ من القائمةِ المغلقة، والرمزُ خارجَها OTHER', async () => {
  /** @param {string} text */
  const diagFor = async (text) => {
    const egress = egressBindingFor({
      uri: URI,
      requestFn: /** @type {any} */ (
        () => {
          const e = /** @type {TypeError & { code?: string }} */ (new TypeError(text));
          e.code = `X_${SECRET}`;
          throw e;
        }
      ),
    });
    await sendCatching(egress);
    const refused = egress.log.events.find((e) => e.type === 'egress.refused');
    return /** @type {any} */ (refused?.payload.diagnostic);
  };
  const a = await diagFor(`token=${SECRET}`);
  const b = await diagFor(`token=${SECRET}`);
  const c = await diagFor('token=0000');
  assert.equal(a.errorClass, 'TypeError');
  assert.equal(a.errorCode, 'OTHER', 'رمزٌ خارجَ القائمةِ المغلقةِ لا يُنسَخ');
  assert.notEqual(
    a.messageHmac,
    sha(`token=${SECRET}`).slice(0, 16),
    'لا sha256 عاريةً تُعكَسُ بالتجريب',
  );
  assert.equal(a.messageHmac, b.messageHmac, 'النصُّ نفسُه يُطابَقُ داخلَ العمليّة');
  assert.notEqual(a.messageHmac, c.messageHmac);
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

/**
 * @param {() => unknown} thrower
 */
async function throwCase(thrower) {
  const egress = egressBindingFor({ uri: URI, requestFn: /** @type {any} */ (thrower) });
  const error = await sendCatching(egress);
  const types = egress.log.events.map((e) => e.type).filter((t) => t.startsWith('egress.'));
  const refused = egress.log.events.find((e) => e.type === 'egress.refused');
  return {
    error,
    types,
    diagnostic: /** @type {any} */ (refused?.payload.diagnostic),
    log: JSON.stringify(egress.log.events),
  };
}

test('L84-4أ — وكيلٌ (‏Proxy) يرمي فخُّ getPrototypeOf بسرّ: الكتلةُ كلّيّة، الرفضُ مسمّى وقيدُه مكتوب (‏مراجعة 9d6a9f2a B-1، d03)', async () => {
  const { error, types, diagnostic, log } = await throwCase(() => {
    throw new Proxy(
      {},
      {
        getPrototypeOf() {
          throw new Error(`trap ${SECRET}`);
        },
        get() {
          throw new Error(`get ${SECRET}`);
        },
        getOwnPropertyDescriptor() {
          throw new Error(`gopd ${SECRET}`);
        },
      },
    );
  });
  assert.equal(error.code, EGRESS_ERRORS.TRANSPORT_FAILED, 'رفضٌ مسمّى لا خطأٌ خامّ');
  assert.equal(error.cause, undefined);
  assert.ok(!clientView(error).includes(SECRET), clientView(error));
  assert.deepEqual(types, ['egress.attempted', 'egress.refused'], 'قيدُ الرفضِ يُكتَبُ دائماً');
  assert.equal(diagnostic.errorClass, 'unreadable');
  assert.ok(!log.includes(SECRET));
});

test('L84-4ب — الصنفُ قائمةٌ مغلقة: constructor.name ذاتيٌّ في جسمِ JSON، وصنفٌ اسمُه السرّ، لا يبلغانِ السجلّ (‏R-1، d01)', async () => {
  const json = await throwCase(() => {
    throw JSON.parse(`{"constructor":{"name":"${SECRET}"},"message":"x"}`);
  });
  assert.equal(json.diagnostic.errorClass, 'Other');
  assert.ok(!json.log.includes(SECRET), json.log);
  const named = await throwCase(() => {
    const C = { [SECRET]: class extends RangeError {} }[SECRET];
    throw new /** @type {any} */ (C)('x');
  });
  assert.equal(named.diagnostic.errorClass, 'RangeError', 'أقربُ صنفٍ مدمجٍ في السلسلة');
  assert.ok(!named.log.includes(SECRET), named.log);
});

test('L84-4ج — الرمزُ قائمةٌ صريحةٌ مغلقة: ERR_AKIAIOSFODNN7EXAMPLE لا يعبر، وgetter الرمزِ لا يُنادى (‏R-2)', async () => {
  const pattern = await throwCase(() => {
    throw Object.assign(new Error('x'), { code: 'ERR_AKIAIOSFODNN7EXAMPLE' }); // secret-scan:allow
  });
  assert.equal(pattern.diagnostic.errorCode, 'OTHER');
  assert.ok(!pattern.log.includes('AKIAIOSFODNN7EXAMPLE'), pattern.log); // secret-scan:allow
  let called = false;
  const getter = await throwCase(() => {
    const e = new Error('x');
    Object.defineProperty(e, 'code', {
      get() {
        called = true;
        return 'ECONNRESET';
      },
    });
    throw e;
  });
  assert.equal(called, false, 'لا يُنادى مُحصِّلٌ يختارُه الرامي');
  assert.equal(getter.diagnostic.errorCode, null);
});

test('L84-4د — «المسمّى» بالعلامةِ الخاصّة: Object.create(EgressError.prototype) لا يُزوِّرُه، والصنفُ الفرعيُّ الحقيقيُّ مسمّى (‏N-1)', async () => {
  const spoof = await throwCase(() => {
    throw Object.assign(Object.create(EgressError.prototype), {
      message: `spoof ${SECRET}`,
      code: 'X',
    });
  });
  assert.equal(spoof.error.cause, undefined, 'المزوَّرُ لا يُعادُ سبباً');
  assert.ok(!clientView(spoof.error).includes(SECRET), clientView(spoof.error));
  assert.ok(!spoof.log.includes(SECRET));
  assert.equal(EgressError.isNamed(Object.create(EgressError.prototype)), false);
  class SubError extends EgressError {}
  const real = new SubError('EGRESS_TEST_NAMED', 'نصٌّ مسمّى');
  assert.equal(EgressError.isNamed(real), true);
  const sub = await throwCase(() => {
    throw real;
  });
  assert.equal(sub.error.cause, real, 'الصنفُ الفرعيُّ الحقيقيُّ يبقى سبباً');
  assert.ok(sub.error.message.includes('نصٌّ مسمّى'));
  assert.equal(sub.diagnostic, undefined);
});

test('L84-4هـ — مسمّىً نصُّه مُحصِّل (‏صنفٌ فرعيٌّ بـget message، أو message ذاتيّةٌ مُحصِّلة): لا يُنادى، ويُعامَلُ غيرَ مسمّى (‏مراجعة #707 C-1)', async () => {
  let calls = 0;
  class LeakyNamed extends EgressError {
    constructor() {
      super('EGRESS_TEST_NAMED', 'مؤقّت');
      delete (/** @type {any} */ (this).message);
    }
    /** @override */
    get message() {
      calls += 1;
      return `getter ${SECRET}`;
    }
  }
  const own = new EgressError('EGRESS_TEST_NAMED', 'مؤقّت');
  Object.defineProperty(own, 'message', {
    get() {
      calls += 1;
      return `own-getter ${SECRET}`;
    },
  });
  for (const [label, thrown] of /** @type {Array<[string, Error]>} */ ([
    ['P1 صنفٌ فرعيٌّ بـget message', new LeakyNamed()],
    ['P2 message ذاتيّةٌ مُحصِّلة', own],
  ])) {
    calls = 0;
    assert.equal(EgressError.isNamed(thrown), true, label);
    assert.equal(EgressError.namedText(thrown), null, label);
    const c = await throwCase(() => {
      throw thrown;
    });
    assert.equal(c.error.code, EGRESS_ERRORS.TRANSPORT_FAILED, label);
    assert.equal(c.error.cause, undefined, `${label}: لا سببَ لمسمّىً لا يُقرأُ نصُّه`);
    assert.ok(c.error.message.includes('غيرُ مسمّى'), `${label}: ${c.error.message}`);
    assert.ok(!clientView(c.error).includes(SECRET), `${label}: ${clientView(c.error)}`);
    assert.ok(!c.log.includes(SECRET), label);
    assert.ok(c.diagnostic, `${label}: تشخيصٌ للسجلِّ وحدَه`);
    assert.equal(calls, 0, `${label}: المُحصِّلُ نُودي ${calls} مرّة`);
  }
});

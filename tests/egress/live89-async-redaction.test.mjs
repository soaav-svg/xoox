/**
 * `LIVE-89` (‏`WL-707`) — بندان من مراجعةِ `WL-699` الأمنيّة (‏N-3/N-4):
 *
 *   (١) خطأُ `https` **غيرُ المتزامن** (‏حدثُ `error` على الطلبِ أو الردّ) برسالةٍ تحملُ سرّاً **ليس قيمةَ ترويسة**
 *       كانَ `fail()` في `src/egress/https-transport.mjs` يلفُّه `EgressError` مسمّىً بنصِّه بعدَ حجبِ الترويساتِ
 *       وحدَها، فتنسخُه البوابةُ إلى رسالةِ الرفضِ وسببِه وقيدِ `egress.refused` (‏مقيسٌ بالمسبار
 *       `docs/decisions/WL-699-probes/live89-measure.mjs.txt`: `clientHasSecret=true, ledgerHasSecret=true`).
 *   (٢) رفضُ `EGRESS_TICKET_INVALID` كانَ ينسخُ نصَّ خطأِ `verify` حرفاً؛ صارَ رمزاً من قائمةٍ مغلقة (‏وإلّا
 *       `UNRECOGNIZED`) يُقرأُ من وصفِ الخاصّيّةِ الذاتيّة.
 *
 * والأسبابُ المسمّاةُ الأخرى (‏`HEADER_FORBIDDEN`، `DESTINATION_MISMATCH`، `INSECURE`، `TIMEOUT`) باقيةٌ برموزِها.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { setImmediate } from 'node:timers';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { EGRESS_ERRORS, createEgressGate } from '../../src/egress/egress-gate.mjs';
import { EGRESS_HTTPS_ERRORS } from '../../src/egress/https-transport.mjs';
import { createPolicyDecisionPoint } from '../../src/policy/engine.mjs';
import { EnforcementPoint } from '../../src/policy/enforcement-point.mjs';
import {
  bundleWithTestDestination,
  egressBindingFor,
  TEST_EGRESS_DESTINATION,
} from '../helpers/inference-egress.mjs';
import { memoryLog, minister } from '../helpers/inference-gate.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SECRET = 'sk-LIVE89-SECRET-4eC39HqLyjWD'; // secret-scan:allow
const URI = 'https://127.0.0.1:1/x';

/**
 * كلُّ ما يراه المُنادي من الخطأ: الرسالةُ والمكدّسُ والتفصيلُ والسبب.
 * @param {any} error
 */
const view = (error) =>
  [
    String(error?.message),
    String(error?.stack),
    JSON.stringify(error?.detail ?? {}),
    String(error?.cause?.message ?? ''),
    String(error?.cause?.stack ?? ''),
    JSON.stringify(error?.cause?.detail ?? {}),
  ].join('|');

/**
 * `requestFn` يُطلِقُ حدثَ `error` **غيرَ متزامن** بالخطأِ المعطى، فيمرُّ بـ`fail()` في الناقل.
 * @param {() => unknown} make
 */
const asyncErroring = (make) => () => {
  const em = /** @type {any} */ (new EventEmitter());
  em.end = () => {};
  em.write = () => {};
  em.destroy = () => {};
  em.setTimeout = () => {};
  setImmediate(() => em.emit('error', make()));
  return em;
};

/**
 * @param {() => unknown} make
 */
async function sendWithAsyncError(make) {
  const egress = egressBindingFor({
    uri: URI,
    requestFn: /** @type {any} */ (asyncErroring(make)),
  });
  /** @type {any} */
  let caught;
  try {
    await egress.gate.send({
      actor: egress.binding.actor,
      destination: TEST_EGRESS_DESTINATION,
      payload: 'x',
    });
  } catch (error) {
    caught = error;
  }
  return { caught, egress };
}

test('L89-1: `error` غيرُ متزامنٍ برسالةٍ فيها سرٌّ ليس ترويسةً — لا سرَّ في الرفضِ ولا سببِه ولا قيدِه', async () => {
  const { caught, egress } = await sendWithAsyncError(() => new Error(`proxy auth ${SECRET}`));
  assert.ok(caught, 'الإرسالُ رُفض');
  assert.equal(caught.code, EGRESS_ERRORS.TRANSPORT_FAILED);
  assert.equal(
    caught.cause?.code,
    EGRESS_HTTPS_ERRORS.REQUEST_FAILED,
    'السببُ المسمّى باقٍ برمزِه',
  );
  assert.ok(!view(caught).includes(SECRET), `لا سرَّ عندَ المُنادي: ${caught.message}`);
  assert.ok(!JSON.stringify(egress.log.events).includes(SECRET), 'لا سرَّ في السجلّ');
  const refused = egress.log.events.filter((event) => event.type === 'egress.refused');
  assert.equal(refused.length, 1, 'الرفضُ مقيَّدٌ مرّةً');
  assert.match(caught.message, /\[محجوب\]/u, 'الحجبُ ظاهرٌ لا صامت');
});

test('L89-2: رمزُ Node المعروفُ يبقى للتشخيص، والرمزُ الذي يحملُ السرَّ يصيرُ `OTHER`', async () => {
  const known = await sendWithAsyncError(() =>
    Object.assign(new Error(`connect ECONNRESET via ${SECRET}`), { code: 'ECONNRESET' }),
  );
  assert.match(known.caught.message, /ECONNRESET/u, 'الرمزُ المعروفُ ظاهر');
  assert.ok(!view(known.caught).includes(SECRET));
  assert.equal(known.caught.cause?.detail?.errorCode, 'ECONNRESET');
  // N-1 (‏مراجعةُ `#716`): لا بصمةَ ولا صنفَ في التفصيلِ الذي يبلغُ المُنادي — الرمزُ وحدَه.
  assert.deepEqual(Object.keys(known.caught.cause?.detail ?? {}).sort(), [
    'destination',
    'errorCode',
  ]);

  const forged = await sendWithAsyncError(() =>
    Object.assign(new Error('x'), { code: `ERR_${SECRET}` }),
  );
  assert.ok(!view(forged.caught).includes(SECRET), 'رمزٌ يختارُه الرامي لا يعبر');
  assert.ok(!JSON.stringify(forged.egress.log.events).includes(SECRET));
  assert.equal(forged.caught.cause?.detail?.errorCode, 'OTHER');
});

test('L89-3: خطأٌ عدائيٌّ (‏`get message` يرمي أو يُعيدُ السرّ، ووكيلٌ يرمي) — لا سرَّ، والرفضُ مقيَّد، والمُحصِّلُ لا يُنادى', async () => {
  let calls = 0;
  const shapes = [
    () =>
      Object.defineProperty(new Error('x'), 'message', {
        get() {
          calls += 1;
          return SECRET;
        },
      }),
    () =>
      new Proxy(new Error('x'), {
        get() {
          throw new Error(SECRET);
        },
        getOwnPropertyDescriptor() {
          throw new Error(SECRET);
        },
        getPrototypeOf() {
          throw new Error(SECRET);
        },
      }),
    () => SECRET,
  ];
  for (const make of shapes) {
    const { caught, egress } = await sendWithAsyncError(make);
    assert.equal(caught?.code, EGRESS_ERRORS.TRANSPORT_FAILED);
    assert.ok(!view(caught).includes(SECRET), 'لا سرَّ عندَ المُنادي');
    assert.ok(!JSON.stringify(egress.log.events).includes(SECRET), 'لا سرَّ في السجلّ');
    assert.equal(egress.log.events.filter((e) => e.type === 'egress.refused').length, 1);
  }
  assert.equal(calls, 0, 'مُحصِّلُ `message` لم يُنادَ');
});

test('L89-4: الأسبابُ المسمّاةُ للناقلِ باقيةٌ برموزِها (‏المهلة)', async () => {
  const egress = egressBindingFor({
    uri: URI,
    timeoutMs: 30,
    requestFn: /** @type {any} */ (
      () => {
        const em = /** @type {any} */ (new EventEmitter());
        em.end = () => {};
        em.write = () => {};
        em.setTimeout = () => {};
        em.destroy = (/** @type {unknown} */ error) => setImmediate(() => em.emit('error', error));
        return em;
      }
    ),
  });
  // مُهلةُ الناقلِ `unref`؛ مؤقِّتٌ مربوطٌ يُبقي الحلقةَ حيّةً حتّى تنطلق (‏لا يُغيِّرُ ما يُقاس).
  const keepAlive = setTimeout(() => {}, 5000);
  await assert.rejects(
    egress.gate.send({
      actor: egress.binding.actor,
      destination: TEST_EGRESS_DESTINATION,
      payload: 'x',
    }),
    (/** @type {any} */ error) =>
      error.code === EGRESS_ERRORS.TRANSPORT_FAILED &&
      error.cause?.code === EGRESS_HTTPS_ERRORS.TIMEOUT &&
      error.message.includes(EGRESS_HTTPS_ERRORS.TIMEOUT),
  );
  clearTimeout(keepAlive);
});

/**
 * بوابةٌ بنقطةِ تفويضٍ حقيقيّةٍ يُقرِّرُ `authorize` فيها، و`verify` يرمي ما يُعطى (‏بديلُ اختبار: `send` لا يأخذُ
 * تذكرةً من المُنادي، فلا مسلكَ خارجيٌّ يُفشِلُ `verify` بنصٍّ حرّ — وهذا حدُّ القياس).
 * @param {() => never} verify
 */
function gateWithVerify(verify) {
  const log = memoryLog();
  const real = new EnforcementPoint({
    decisionPoint: createPolicyDecisionPoint({ bundle: bundleWithTestDestination() }),
    log: /** @type {any} */ (log),
    requireIdentityGate: false,
  });
  let transported = 0;
  const gate = createEgressGate({
    enforcementPoint: /** @type {any} */ ({
      authorize: (/** @type {any[]} */ ...args) => /** @type {any} */ (real.authorize)(...args),
      verify,
    }),
    log,
    destinations: [{ id: TEST_EGRESS_DESTINATION, uri: URI, purpose: 'اختبارُ LIVE-89' }],
    transport: async () => {
      transported += 1;
      return { status: 200 };
    },
  });
  return { gate, log, transported: () => transported };
}

test('L89-5: خطأُ `verify` بنصٍّ حرٍّ يحملُ سرّاً ⇒ `TICKET_INVALID` بنصٍّ ثابت، ولا نقل', async () => {
  for (const thrown of [
    () => {
      throw new Error(`token ${SECRET}`);
    },
    () => {
      throw SECRET;
    },
    // N-2 (‏مراجعةُ `#716`): نصٌّ حرٌّ بشكلِ الرمز (‏أحرفٌ كبيرةٌ وبادئةٌ معروفة) ليسَ في القائمة.
    () => {
      throw new Error(`AUTHORIZATION_DECISION_${SECRET.toUpperCase().replace(/[^A-Z0-9]/gu, '_')}`);
    },
    () => {
      throw new Proxy(new Error('x'), {
        getOwnPropertyDescriptor() {
          throw new Error(SECRET);
        },
      });
    },
  ]) {
    const { gate, log, transported } = gateWithVerify(/** @type {any} */ (thrown));
    await assert.rejects(
      gate.send({ actor: minister(), destination: TEST_EGRESS_DESTINATION, payload: 'x' }),
      (/** @type {any} */ error) =>
        error.code === EGRESS_ERRORS.TICKET_INVALID &&
        error.message.includes('UNRECOGNIZED') &&
        !view(error).includes(SECRET) &&
        !view(error).includes(SECRET.toUpperCase().replace(/[^A-Z0-9]/gu, '_')),
    );
    assert.ok(!JSON.stringify(log.events).includes(SECRET), 'لا سرَّ في السجلّ');
    assert.equal(transported(), 0, 'لا نقلَ بعدَ رفضِ التذكرة');
  }
});

test('L89-6: رمزُ `verify` المعروفُ يبقى في نصِّ `TICKET_INVALID`', async () => {
  const { gate } = gateWithVerify(() => {
    throw new Error('AUTHORIZATION_DECISION_EXPIRED');
  });
  await assert.rejects(
    gate.send({ actor: minister(), destination: TEST_EGRESS_DESTINATION, payload: 'x' }),
    (/** @type {any} */ error) =>
      error.code === EGRESS_ERRORS.TICKET_INVALID &&
      error.message.includes('AUTHORIZATION_DECISION_EXPIRED'),
  );
});

test('L89-8: رمزُ `verify` يُقرأُ بوصفِ الخاصّيّةِ الذاتيّة — `get message` لا يُنادى ولو أعادَ رمزاً معروفاً (‏N-3 من مراجعةِ `#716`)', async () => {
  let called = 0;
  const thrown = Object.defineProperty(new Error('x'), 'message', {
    get() {
      called += 1;
      return 'AUTHORIZATION_DECISION_EXPIRED';
    },
  });
  const { gate } = gateWithVerify(() => {
    throw thrown;
  });
  await assert.rejects(
    gate.send({ actor: minister(), destination: TEST_EGRESS_DESTINATION, payload: 'x' }),
    (/** @type {any} */ error) =>
      error.code === EGRESS_ERRORS.TICKET_INVALID && error.message.includes('UNRECOGNIZED'),
  );
  assert.equal(called, 0, 'المُحصِّلُ نُودي');
});

test('L89-7: القائمةُ المغلقةُ تطابقُ رموزَ الرميِ في `EnforcementPoint.verify` بالقياس (‏لا تنجرف)', () => {
  const ep = fs.readFileSync(path.join(ROOT, 'src/policy/enforcement-point.mjs'), 'utf8');
  const start = ep.indexOf('  verify(token, binding) {');
  assert.ok(start > 0, 'مرساةُ `verify` موجودة');
  const end = ep.indexOf('\n  }\n', start);
  const thrown = new Set(
    [...ep.slice(start, end).matchAll(/throw new Error\('([A-Z_]+)'\)/gu)].map((m) => m[1]),
  );
  const gate = fs.readFileSync(path.join(ROOT, 'src/egress/egress-gate.mjs'), 'utf8');
  const listStart = gate.indexOf('const KNOWN_VERIFY_CODES = new Set([');
  assert.ok(listStart > 0, 'القائمةُ موجودة');
  const listed = new Set(
    [...gate.slice(listStart, gate.indexOf(']);', listStart)).matchAll(/'([A-Z_]+)'/gu)].map(
      (m) => m[1],
    ),
  );
  assert.ok(thrown.size >= 5, `رموزُ verify مقروءة: ${[...thrown].join(',')}`);
  assert.deepEqual([...listed].sort(), [...thrown].sort());
});

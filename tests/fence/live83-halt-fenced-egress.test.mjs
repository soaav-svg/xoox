/**
 * `LIVE-83` (‏`WL-704`) — ضابطُ الإيقافِ يُجهِضُ خروجَ `https` الجاريَ عبرَ `EgressGate` الحقيقيّة.
 *
 * **العيوبُ المقيسةُ قبلَ الإصلاح** (‏`e6aac23a`، مسبارٌ على مِقبسٍ محلّيّ):
 *  (١) الإشارةُ في `record.signal` وناقلُ `https` يقرأُ `envelope.signal`، فناقلٌ يقرأُ الظرفَ يُكمِلُ بعدَ
 *      `close()` و`close()` يُعلِنُ `aborted: 1` كذباً؛
 *  (٢) لفُّ المقبضِ المختومِ (‏`EGRESS-R8`) يرسبُ بـ`EGRESS_TRANSPORT_FAILED` لكلِّ نقل، فلا يُركَّبُ الضابطُ على `https`؛
 *  (٣) `inner` و`transport` دالّتانِ عامّتانِ نقلتا مرّتين بلا بوابة.
 *
 * والمقيسُ هنا سلوكٌ على مِقبسِ `https` حقيقيٍّ محلّيّ (‏`127.0.0.1`، شهادةُ اختبارٍ من `tls-material`):
 * الطلبُ يبلغُ الخادمَ ثمّ يُقطَعُ بالإغلاق، ولا مِقبسَ جديدَ بعدَه، ولا دالّةَ نقلٍ مكشوفة.
 * والطفراتُ في `live83-mutations.test.mjs`.
 */
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createServer } from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

// فضاءٌ لا أسماء: على الشجرةِ قبلَ الإصلاحِ (‏بلا `runHaltFenced`/`isHaltFencedTransport`) يرسبُ كلُّ اختبارٍ
// بعيبِه لا الملفُّ كلُّه بخطأِ تحميل — فالقياسُ قبلَ الإصلاحِ قياسُ سلوك.
import * as effects from '../../src/fence/effects.mjs';
import {
  EGRESS_ERRORS,
  createEgressGate,
  isSealedEgressTransport,
  sealEgressTransport,
} from '../../src/egress/egress-gate.mjs';
import { createHttpsEgressTransport } from '../../src/egress/https-transport.mjs';
import { createPolicyDecisionPoint } from '../../src/policy/engine.mjs';
import { EnforcementPoint } from '../../src/policy/enforcement-point.mjs';
import { loadPolicyBundle } from '../../src/policy/loader.mjs';
import { issueMaterial } from '../helpers/tls-material.mjs';
import { registerTmpRoot } from '../helpers/tmp-roots.mjs';

const { EFFECTS_ERRORS, HaltFencedTransport, buildEffectsStopper } = effects;
/** @type {(c: unknown) => boolean} */
const isHaltFencedTransport = (c) =>
  /** @type {any} */ (effects).isHaltFencedTransport?.(c) ??
  assert.fail('isHaltFencedTransport غيرُ مصدَّر');
/** @type {(f: unknown, impl: any, record: any) => Promise<unknown>} */
const runHaltFenced = (f, impl, record) =>
  /** @type {any} */ (effects).runHaltFenced?.(f, impl, record) ??
  Promise.reject(new Error('runHaltFenced غيرُ مصدَّر'));

/** يختمُ دالّةً يملكُها الاختبارُ ملفوفةً بالضابط — الختمُ في طبقةِ الخروجِ لا في الضابط (‏`WL-704`). */
const sealFenced = (/** @type {any} */ fence, /** @type {any} */ impl, label = 'halt-fenced') =>
  sealEgressTransport((record) => runHaltFenced(fence, impl, record), label);

const TLS = issueMaterial(
  registerTmpRoot(fs.mkdtempSync(path.join(os.tmpdir(), 'xuux-live83-'))),
  'live83',
);

/** خادمٌ يستلمُ الطلبَ ولا يردُّ إلا على `fast`؛ ويُحصي الاتّصالاتِ وقطعَ العميل. */
const server = {
  /** @type {import('node:https').Server | null} */ srv: null,
  port: 0,
  connections: 0,
  requests: 0,
  clientClosed: 0,
};

before(async () => {
  const srv = createServer(
    { key: fs.readFileSync(TLS.keyFile), cert: fs.readFileSync(TLS.certFile) },
    (req, res) => {
      server.requests++;
      /** @type {Buffer[]} */
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        if (Buffer.concat(chunks).toString('utf8') === 'fast') res.end('ok');
      });
      res.on('close', () => {
        if (!res.writableEnded) server.clientClosed++;
      });
    },
  );
  srv.on('secureConnection', () => server.connections++);
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', () => resolve(undefined)));
  server.srv = srv;
  server.port = /** @type {import('node:net').AddressInfo} */ (srv.address()).port;
});

after(async () => {
  server.srv?.closeAllConnections();
  await new Promise((resolve) => server.srv?.close(() => resolve(undefined)));
});

const actor = {
  id: 'agent:minister-1',
  role: 'role:minister',
  kind: /** @type {const} */ ('human'),
  state: 'active',
  scope: 'org:interior',
};
const request = (/** @type {string} */ payload) => ({
  actor,
  destination: 'federation:audit-mirror',
  payload,
  classification: 'internal',
  resourceId: `audit:${payload}`,
});

/** بوابةٌ حقيقيّةٌ (‏نقطةُ تفويضٍ وسياساتُ الحزمة) بناقلٍ مختوم. @param {unknown} transport */
function realGate(transport) {
  /** @type {Array<{ type: string, payload: Record<string, unknown> }>} */
  const events = [];
  const log = {
    append: (/** @type {string} */ type, /** @type {string} */ _a, /** @type {any} */ payload) =>
      void events.push({ type, payload }),
  };
  const gate = createEgressGate({
    enforcementPoint: new EnforcementPoint({
      decisionPoint: createPolicyDecisionPoint({ bundle: loadPolicyBundle() }),
      log,
      requireIdentityGate: false,
    }),
    log,
    destinations: [
      {
        id: 'federation:audit-mirror',
        uri: `https://127.0.0.1:${server.port}/ingest`,
        purpose: 'مرآة تدقيق (‏اختبار LIVE-83)',
        caFile: TLS.caFile,
      },
    ],
    classifier: null,
    callsPerWindow: 50,
    maxPayloadBytes: 1024,
    transport: /** @type {any} */ (transport),
  });
  return { gate, events };
}

function guardOf() {
  const state = { halted: false };
  return {
    state,
    guard: {
      assertOperational() {
        if (state.halted)
          throw Object.assign(new Error('SOVEREIGN_HALT'), { code: 'SOVEREIGN_HALT' });
      },
    },
  };
}

/**
 * يلتقطُ استقرارَ الوعدِ فوراً (‏رفضٌ قبلَ الانتظارِ لا يُعَدُّ غيرَ معالَج).
 * @param {Promise<unknown>} p
 * @returns {Promise<{ ok: true, value: unknown } | { ok: false, error: any }>}
 */
const settle = (p) =>
  p.then(
    (value) => ({ ok: /** @type {const} */ (true), value }),
    (error) => ({ ok: /** @type {const} */ (false), error }),
  );

/** @param {() => boolean} cond */
async function until(cond, ms = 3_000) {
  const end = Date.now() + ms;
  while (!cond() && Date.now() < end) await delay(10);
  return cond();
}

test('L83-1: الإغلاقُ يُجهِضُ طلبَ `https` جارياً على مِقبسٍ محلّيٍّ عبرَ EgressGate، والدليلُ بعدَ الاستقرار', async () => {
  const { guard } = guardOf();
  const fence = new HaltFencedTransport(guard);
  const { gate, events } = realGate(createHttpsEgressTransport({ timeoutMs: 10_000, fence }));
  // ضبطُ الطريق: طلبٌ يُردُّ عليه ينجح.
  const ok = await gate.send(request('fast'));
  assert.equal(/** @type {any} */ (ok.result).status, 200);
  const requestsBefore = server.requests;
  const closedBefore = server.clientClosed;
  const started = Date.now();
  const slow = settle(gate.send(request('slow')));
  assert.ok(await until(() => server.requests === requestsBefore + 1), 'الطلبُ بلغَ الخادم');
  assert.equal(fence.stats().inflight, 1, 'نقلٌ جارٍ');
  const closed = await fence.close();
  const outcome = await slow;
  assert.equal(outcome.ok, false, 'الجاري لم يكتمل');
  const error = /** @type {{ ok: false, error: any }} */ (outcome).error;
  assert.equal(error.code, EGRESS_ERRORS.TRANSPORT_FAILED);
  assert.equal(error.cause?.detail?.errorCode, 'ABORT_ERR', 'سببُه إجهاضُ المِقبس');
  assert.ok(Date.now() - started < 5_000, 'أُجهِضَ قبلَ مُهلةِ الناقل (‏10 ث)');
  assert.ok(
    await until(() => server.clientClosed === closedBefore + 1),
    'الخادمُ رأى العميلَ يقطع',
  );
  assert.deepEqual(closed, { ok: true, inflight: 0, aborted: 1, refused: 0, lateCompleted: 0 });
  const types = events.map((e) => e.type).filter((t) => t.startsWith('egress.'));
  assert.deepEqual(types.slice(-2), ['egress.attempted', 'egress.refused']);
  assert.equal(events.at(-1)?.payload['afterAttempt'], true, 'الرفضُ بعدَ المحاولةِ مُعلَن');
  assert.equal(types.filter((t) => t === 'egress.sent').length, 1, 'لا قيدَ إرسالٍ للمُجهَض');
});

test('L83-2: بعدَ الإغلاقِ يُرفَضُ الجديدُ بلا مِقبس، والحارسُ وحدَه يمنعُ قبلَ الإغلاق', async () => {
  const { guard, state } = guardOf();
  const fence = new HaltFencedTransport(guard);
  const { gate } = realGate(createHttpsEgressTransport({ timeoutMs: 2_000, fence }));
  const conns = server.connections;
  state.halted = true;
  await assert.rejects(gate.send(request('fast')), { code: EGRESS_ERRORS.TRANSPORT_FAILED });
  state.halted = false;
  await fence.close();
  await assert.rejects(gate.send(request('fast')), { code: EGRESS_ERRORS.TRANSPORT_FAILED });
  await delay(50);
  assert.equal(server.connections, conns, 'لا مِقبسَ فُتِحَ للمرفوض');
  assert.equal(fence.stats().refused, 2);
});

test('L83-3: لا دالّةَ نقلٍ مكشوفةً على الضابط، ولا ناقلَ داخليّاً في البناء', () => {
  const fence = new HaltFencedTransport(guardOf().guard);
  assert.deepEqual(Reflect.ownKeys(fence), [], 'لا حقلَ عامّاً (‏لا inner ولا transport)');
  assert.ok(Object.isFrozen(fence) && Object.isFrozen(HaltFencedTransport.prototype));
  const methods = Reflect.ownKeys(HaltFencedTransport.prototype).sort();
  assert.deepEqual(methods, ['close', 'constructor', 'stats']);
  assert.equal(/** @type {any} */ (fence).inner, undefined);
  assert.equal(/** @type {any} */ (fence).transport, undefined);
  assert.throws(
    () => new /** @type {any} */ (HaltFencedTransport)(guardOf().guard, async () => ({})),
    TypeError,
    'الصيغةُ القديمةُ (‏ناقلٌ داخليّ) مرفوضة',
  );
  assert.throws(() => new /** @type {any} */ (HaltFencedTransport)({}), TypeError);
  const handle = sealFenced(fence, async () => ({ status: 202 }));
  assert.notEqual(typeof handle, 'function', 'المختومُ لا يُنادى');
  assert.equal(isSealedEgressTransport(handle), true);
});

test('L83-4: إشارةُ الضابطِ في `envelope.signal` (‏لا `record.signal`)، وإشارةُ المُنادي تبقى نافذة', async () => {
  /** @type {any[]} */
  const seen = [];
  const fence = new HaltFencedTransport(guardOf().guard);
  const impl = (/** @type {any} */ record) =>
    new Promise((resolve, reject) => {
      seen.push(record);
      const signal = /** @type {AbortSignal} */ (record.envelope.signal);
      const t = setTimeout(() => resolve({ status: 202 }), 2_000);
      signal.addEventListener('abort', () => {
        clearTimeout(t);
        reject(new Error('aborted'));
      });
    });
  const { gate } = realGate(sealFenced(fence, impl));
  const caller = new AbortController();
  const first = gate.send({ ...request('caller'), envelope: { signal: caller.signal } });
  await until(() => seen.length === 1);
  assert.equal(seen[0].signal, undefined, 'لا إشارةَ خارجَ الظرف');
  assert.ok(seen[0].envelope.signal instanceof globalThis.AbortSignal);
  assert.notEqual(seen[0].envelope.signal, caller.signal, 'مدموجةٌ لا إشارةُ المُنادي وحدَها');
  caller.abort();
  await assert.rejects(first, { code: EGRESS_ERRORS.TRANSPORT_FAILED });
  assert.equal(fence.stats().open, true, 'إجهاضُ المُنادي لا يُغلِقُ الضابط');
  const second = settle(gate.send(request('fence')));
  await until(() => seen.length === 2);
  const closed = await fence.close();
  const r2 = await second;
  assert.equal(r2.ok, false);
  assert.equal(/** @type {any} */ (r2).error.code, EGRESS_ERRORS.TRANSPORT_FAILED);
  assert.equal(closed.ok, true);
  assert.equal(closed.aborted, 1);
});

test('L83-5: ناقلٌ يتجاهلُ الإشارة — لا نجاحَ بعدَ الإجهاض، والدليلُ يُعلِنُ الإخفاق', async () => {
  const fence = new HaltFencedTransport(guardOf().guard);
  let started = 0;
  const { gate } = realGate(
    sealFenced(fence, async () => {
      started++;
      await delay(150);
      return { status: 202 };
    }),
  );
  const late = settle(gate.send(request('late')));
  await until(() => started === 1);
  const closed = await fence.close();
  const lr = await late;
  assert.equal(lr.ok, false, 'لا يُعادُ نجاحاً');
  assert.equal(/** @type {any} */ (lr).error.code, EGRESS_ERRORS.TRANSPORT_FAILED);
  assert.equal(closed.ok, false, 'لا يُعلَنُ الإيقافُ وقد اكتملَ نقلٌ بعدَ إجهاضِه');
  assert.equal(closed.lateCompleted, 1);

  const stuck = new HaltFencedTransport(guardOf().guard);
  let entered = false;
  const { gate: g2 } = realGate(
    sealFenced(stuck, () => {
      entered = true;
      return new Promise(() => {});
    }),
  );
  void g2.send(request('stuck')).catch(() => {});
  await until(() => entered);
  const r = await stuck.close({ timeoutMs: 100 });
  assert.equal(r.ok, false, 'جارٍ لم يستقرَّ ⇒ لا إيقافَ مُعلَن');
  assert.equal(r.inflight, 1);
});

test('L83-6: ضابطٌ مزيَّفٌ يُرفَضُ عندَ بناءِ الناقلِ ولا يُعطى دالّتَه', async () => {
  let captured = 0;
  const fake = {
    close() {},
    stats() {},
    assertOperational() {},
    /** @param {unknown} fn */
    wrap(fn) {
      captured++;
      return fn;
    },
  };
  assert.throws(() => createHttpsEgressTransport({ fence: /** @type {any} */ (fake) }), {
    code: EGRESS_ERRORS.DEPENDENCY_MISSING,
  });
  assert.throws(
    () =>
      createHttpsEgressTransport({
        fence: /** @type {any} */ (Object.create(HaltFencedTransport.prototype)),
      }),
    { code: EGRESS_ERRORS.DEPENDENCY_MISSING },
  );
  assert.equal(isHaltFencedTransport(fake), false);
  await assert.rejects(
    runHaltFenced(fake, async () => ({}), {}),
    TypeError,
  );
  assert.equal(captured, 0);
});

test('L83-13: حارسٌ يُعيدُ قيمةً أو وعداً بدلَ `undefined` يُرفَضُ رفضاً مغلقاً قبلَ أيِّ نقل (‏F-06)', async () => {
  const rejection = Promise.reject(new Error('وعدٌ مرفوضٌ من الحارس'));
  rejection.catch(() => {});
  const verdicts = [Promise.resolve(), rejection, /** @type {any} */ ({ ok: true }), 0, ''];
  for (const verdict of verdicts) {
    let calls = 0;
    let ran = 0;
    const fence = new HaltFencedTransport({
      assertOperational() {
        calls++;
        return /** @type {any} */ (verdict);
      },
    });
    const outcome = await settle(
      runHaltFenced(
        fence,
        () => {
          ran++;
          return 'nقلٌ تمّ';
        },
        {},
      ),
    );
    assert.equal(outcome.ok, false, `قيمةُ الحارسِ (${String(verdict)}) يجبُ أن تُرفَض.`);
    if (outcome.ok) throw new Error('unreachable');
    assert.equal(outcome.error?.code, EFFECTS_ERRORS.GUARD_INVALID);
    assert.equal(calls, 1, 'الحارسُ يُنادى مرّةً واحدة.');
    assert.equal(ran, 0, 'لا تنفيذَ للنقلِ بعدَ حارسٍ لم يُقَرِّرْ.');
  }
});

test('L83-12: (‏F-06) وعدٌ مرفوضٌ من الحارسِ لا يُنتِجُ رفضاً غيرَ معالَج — بلا `rejection.catch` (‏لا `then` غيرَ موثوق)', async () => {
  /** @type {unknown[]} */
  const unhandled = [];
  /** @param {unknown} reason */
  const onUnhandled = (reason) => {
    unhandled.push(reason);
  };
  process.on('unhandledRejection', onUnhandled);
  try {
    const fence = new HaltFencedTransport({
      assertOperational() {
        // ‏لا `.catch` هنا عمداً: المعالجةُ يجبُ أن تأتي من `runFence` نفسِه.
        return /** @type {any} */ (Promise.reject(new Error('رفضٌ من الحارس')));
      },
    });
    let ran = 0;
    const outcome = await settle(
      runHaltFenced(
        fence,
        () => {
          ran++;
          return 'نقلٌ تمّ';
        },
        {},
      ),
    );
    assert.equal(outcome.ok, false);
    if (outcome.ok) throw new Error('unreachable');
    assert.equal(outcome.error?.code, EFFECTS_ERRORS.GUARD_INVALID);
    assert.equal(ran, 0, 'لا تنفيذَ للنقل.');
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.deepEqual(
      unhandled,
      [],
      'الرفضُ العائدُ من الحارسِ يُعالَج ولا يصيرُ رفضاً غيرَ معالَج.',
    );
  } finally {
    process.off('unhandledRejection', onUnhandled);
  }
});

test('L83-7: الخطوة 11 (‏buildEffectsStopper) تنتظرُ الإجهاض، والمقبضُ يُربَطُ مرّةً واحدة (‏EGRESS-R8)', async () => {
  const fence = new HaltFencedTransport(guardOf().guard);
  const handle = createHttpsEgressTransport({ timeoutMs: 10_000, fence });
  const { gate } = realGate(handle);
  assert.throws(() => realGate(handle), { code: EGRESS_ERRORS.TRANSPORT_ALREADY_BOUND });
  const before = server.requests;
  const slow = settle(gate.send(request('slow')));
  assert.ok(await until(() => server.requests === before + 1));
  const stopped = await buildEffectsStopper({ egress: [fence] }).stop();
  assert.equal(stopped.ok, true, JSON.stringify(stopped));
  const [evidence] = /** @type {any} */ (stopped.detail['egress']);
  assert.equal(evidence.inflight, 0);
  assert.equal(evidence.aborted, 1, 'الجاري أُجهِضَ بالخطوة 11 لا بمُهلةِ الناقل');
  const outcome = await slow;
  assert.equal(outcome.ok, false);
  assert.equal(/** @type {any} */ (outcome).error.cause?.detail?.errorCode, 'ABORT_ERR');
  const err = /** @type {any} */ (
    await runHaltFenced(fence, async () => ({}), {}).catch((/** @type {any} */ e) => e)
  );
  assert.equal(err.code, EFFECTS_ERRORS.EGRESS_CLOSED);
});

test('L83-8: (‏مراجعةُ `#4` N-1) إغلاقٌ مكرَّرٌ لا يعدُّ الإجهاضَ مرّتين', async () => {
  const fence = new HaltFencedTransport(guardOf().guard);
  let entered = false;
  const { gate } = realGate(
    sealFenced(fence, () => {
      entered = true;
      return new Promise(() => {});
    }),
  );
  void gate.send(request('hung')).catch(() => {});
  await until(() => entered);
  const [a, b] = await Promise.all([
    fence.close({ timeoutMs: 50 }),
    fence.close({ timeoutMs: 50 }),
  ]);
  const c = await fence.close({ timeoutMs: 50 });
  for (const r of [a, b, c]) {
    assert.equal(r.aborted, 1, 'طلبٌ واحدٌ مُجهَضٌ مرّةً واحدة');
    assert.equal(r.ok, false);
    assert.equal(r.inflight, 1);
  }
});

test('L83-9: (‏مراجعةُ `#4` N-2) إغلاقٌ متزامنٌ من داخلِ النقلِ يرى الجاريَ ولا يُعادُ نجاحاً', async () => {
  const fence = new HaltFencedTransport(guardOf().guard);
  /** @type {Promise<any> | undefined} */
  let closing;
  const { gate } = realGate(
    sealFenced(fence, async () => {
      closing = fence.close({ timeoutMs: 200 });
      return { status: 202 };
    }),
  );
  const r = await settle(gate.send(request('reentrant')));
  assert.equal(r.ok, false, 'لا نجاحَ بعدَ إغلاقٍ وقعَ أثناءَ النقل');
  const closed = await closing;
  assert.equal(closed.aborted, 1, 'الإغلاقُ رأى الجاري');
  assert.equal(closed.inflight, 0);
});

/**
 * يُشغِّلُ `body` و`AbortSignal.any` محذوفةٌ كما في Node ‏20.0–20.2، ثمّ يُعيدُها.
 * @param {() => Promise<void>} body
 */
async function withoutAbortSignalAny(body) {
  const ctor = /** @type {any} */ (globalThis.AbortSignal);
  const own = Object.getOwnPropertyDescriptor(ctor, 'any');
  delete ctor.any;
  try {
    assert.equal(typeof ctor.any, 'undefined', 'المحاكاةُ حذفت `AbortSignal.any`');
    await body();
  } finally {
    if (own !== undefined) Object.defineProperty(ctor, 'any', own);
  }
}

test('L83-10: (‏مراجعةُ `#4` — Node ‏20.0–20.2) بلا `AbortSignal.any` تُدمَجُ الإشارتانِ ولا يبقى مستمع', async () => {
  await withoutAbortSignalAny(async () => {
    /** @type {any[]} */
    const seen = [];
    const fence = new HaltFencedTransport(guardOf().guard);
    const impl = (/** @type {any} */ record) =>
      new Promise((resolve, reject) => {
        seen.push(record);
        const signal = /** @type {AbortSignal} */ (record.envelope.signal);
        const t = setTimeout(() => resolve({ status: 202 }), 2_000);
        signal.addEventListener('abort', () => {
          clearTimeout(t);
          reject(new Error('aborted'));
        });
      });
    const { gate } = realGate(sealFenced(fence, impl));
    // إشارةُ مُنادٍ تُحصي مستمعاتِها، لتُثبِتَ أنّ البديلَ يُزيلُ ما أضاف.
    const caller = new AbortController();
    let listeners = 0;
    const add = caller.signal.addEventListener.bind(caller.signal);
    const remove = caller.signal.removeEventListener.bind(caller.signal);
    caller.signal.addEventListener = (/** @type {any[]} */ ...args) => {
      listeners++;
      return add(.../** @type {[any, any, any]} */ (args));
    };
    caller.signal.removeEventListener = (/** @type {any[]} */ ...args) => {
      listeners--;
      return remove(.../** @type {[any, any, any]} */ (args));
    };
    // (١) إجهاضُ المُنادي يبلغُ الناقل.
    const first = gate.send({ ...request('caller'), envelope: { signal: caller.signal } });
    await until(() => seen.length === 1);
    assert.ok(seen[0].envelope.signal instanceof globalThis.AbortSignal);
    assert.notEqual(seen[0].envelope.signal, caller.signal, 'مدموجةٌ لا إشارةُ المُنادي وحدَها');
    caller.abort();
    await assert.rejects(first, { code: EGRESS_ERRORS.TRANSPORT_FAILED });
    assert.equal(fence.stats().open, true, 'إجهاضُ المُنادي لا يُغلِقُ الضابط');
    // (٢) طلبٌ بإشارةِ مُنادٍ لم تُجهَض يكتملُ، ولا يبقى له مستمعٌ على إشارةِ المُنادي.
    const caller2 = new AbortController();
    let listeners2 = 0;
    const add2 = caller2.signal.addEventListener.bind(caller2.signal);
    const remove2 = caller2.signal.removeEventListener.bind(caller2.signal);
    caller2.signal.addEventListener = (/** @type {any[]} */ ...args) => {
      listeners2++;
      return add2(.../** @type {[any, any, any]} */ (args));
    };
    caller2.signal.removeEventListener = (/** @type {any[]} */ ...args) => {
      listeners2--;
      return remove2(.../** @type {[any, any, any]} */ (args));
    };
    const second = settle(gate.send({ ...request('fence'), envelope: { signal: caller2.signal } }));
    await until(() => seen.length === 2);
    assert.ok(listeners2 > 0, 'البديلُ يستمعُ لإشارةِ المُنادي');
    // (٣) إغلاقُ الضابطِ يبلغُ الناقلَ عبرَ الإشارةِ المدموجة.
    const closed = await fence.close();
    const r2 = await second;
    assert.equal(r2.ok, false);
    assert.equal(/** @type {any} */ (r2).error.code, EGRESS_ERRORS.TRANSPORT_FAILED);
    assert.equal(closed.ok, true);
    assert.equal(closed.aborted, 1);
    assert.equal(listeners2, 0, 'لا مستمعَ باقٍ على إشارةِ المُنادي بعدَ الاستقرار');
    assert.ok(listeners <= 0, 'ولا على الأولى');
  });
});

test('L83-11: (‏مراجعةُ `#4`) `runHaltFenced` ليست مسارَ خروج: لا وحدةَ شبكةٍ ولا بوابةَ في الضابط، ولا نداءَ إلا لدالّةِ المُنادي', async () => {
  // (١) ساكن: وحدةُ الضابطِ لا تستوردُ وحدةَ شبكةٍ ولا `egress-gate` ولا تنادي `fetch`.
  const source = fs.readFileSync(path.join('src', 'fence', 'effects.mjs'), 'utf8');
  for (const banned of [
    /from\s+['"](?:node:)?(?:https?|net|tls|dgram|http2)['"]/u,
    /import\(\s*['"](?:node:)?(?:https?|net|tls|dgram|http2)['"]/u,
    /from\s+['"][^'"]*egress-gate(?:\.mjs)?['"]/u,
    /\bfetch\s*\(/u,
  ]) {
    assert.doesNotMatch(source, banned, `وحدةُ الضابطِ تبلغُ الشبكةَ: ${banned}`);
  }
  // (٢) ساكن: في `src/` لا يستوردُ `runHaltFenced` إلا ناقلُ `https` الذي يختمُ دالّتَه بعدَ لفِّها.
  /** @type {string[]} */
  const importers = [];
  /** @param {string} dir */
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (
        /\.(?:mjs|mts|js)$/u.test(entry.name) &&
        full !== path.join('src', 'fence', 'effects.mjs')
      ) {
        if (/\brunHaltFenced\b/u.test(fs.readFileSync(full, 'utf8'))) importers.push(full);
      }
    }
  };
  walk('src');
  assert.deepEqual(importers, [path.join('src', 'egress', 'https-transport.mjs')]);
  // (٣) سلوك: ما ليس دالّةً يُرفَضُ بلا جارٍ؛ والدالّةُ تُنادى مرّةً بالسجلِّ نفسِه ونتيجتُها تُعاد.
  const fence = new HaltFencedTransport(guardOf().guard);
  await assert.rejects(runHaltFenced(fence, /** @type {any} */ ({}), {}), TypeError);
  assert.equal(fence.stats().inflight, 0);
  /** @type {any[]} */
  const calls = [];
  const record = { destination: { id: 'x' }, bytes: 1, payload: 'p' };
  const result = await runHaltFenced(
    fence,
    async (/** @type {any} */ r) => {
      calls.push(r);
      return { status: 202 };
    },
    record,
  );
  assert.deepEqual(result, { status: 202 });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].destination, record.destination);
  assert.equal(calls[0].payload, 'p');
  assert.ok(calls[0].envelope.signal instanceof globalThis.AbortSignal);
});

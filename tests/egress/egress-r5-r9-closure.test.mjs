// ‏`EGRESS-R5` / `EGRESS-R9` — قياسُ معيارِ الإغلاقِ على رأسِ التكامل (‏`WL-700`).
//
// ما يقيسُه `tests/egress/egress-write-ahead.test.mjs` (‏`WL-691`) بديلٌ لكلِّ طرف: ناقلٌ يرمي خطأً مصنوعاً
// (‏P7/P15/P17 أسماءً لا مِقبساً)، وسجلٌّ مختومٌ مزيَّفٌ في الذاكرة. وهنا الطرفانِ حقيقيّان:
//
// - **الناقلُ** `createHttpsEgressTransport` الحقيقيُّ المختوم إلى خادمِ `https` محلّيٍّ (‏`127.0.0.1`) — فـ«خرجَ»
//   تعني أنّ الخادمَ **استلمَ الجسمَ كاملاً**، وتُقاسُ عندَه لا بادّعاءِ البوابة؛
// - **السجلُّ** `PersistentEventLog` الحقيقيُّ (‏ملفٌّ على القرصِ بـ`fsync` وسلسلةِ تجزئة) بخاتمٍ، ملفوفاً
//   بالمحوِّلِ الحقيقيِّ `sealedAudit` (‏ما تقترحُه رسالةُ رفضِ البناء). والخاتمُ **بديلُ اختبارٍ صريحٌ لا يختمُ
//   شيئاً** (‏`TEST_ONLY_PLAINTEXT_SEALER`): الموضوعُ الترتيبُ والدوامُ لا السرّيّة، ولا مفتاحَ إنتاجٍ هنا.
//
// ولكلِّ حالةٍ ثلاثةُ أسئلةٍ منفصلة: (١) **المحاولة** — أعلى القرصِ `egress.attempted` واحدٌ؟ (٢) **الخروجُ
// الفعليّ** — هل استلمَ الخادمُ الجسم، وهل كانَ قيدُ المحاولةِ **على القرصِ لحظةَ الاستلام**؟ (٣) **حصيلةُ
// الردّ** — `egress.sent` أم `egress.refused` بـ`afterAttempt: true` وبالمعرِّفِ نفسِه؟ ثمّ فشلُ السجلِّ بعدَ
// النقل، وإعادةُ فتحِ الملفِّ والتحقّقُ من سلسلتِه وترتيبِه.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createServer } from 'node:https';
import os from 'node:os';
import path from 'node:path';

import { EGRESS_ERRORS, createEgressGate } from '../../src/egress/egress-gate.mjs';
import {
  EGRESS_HTTPS_ERRORS,
  createHttpsEgressTransport,
} from '../../src/egress/https-transport.mjs';
import { createPolicyDecisionPoint } from '../../src/policy/engine.mjs';
import { EnforcementPoint } from '../../src/policy/enforcement-point.mjs';
import { PersistentEventLog } from '../../src/root-of-trust/persistent-log.mjs';
import { sealedAudit } from '../../src/root-of-trust/sealed-audit.mjs';
import {
  bundleWithTestDestination,
  TEST_EGRESS_DESTINATION,
} from '../helpers/inference-egress.mjs';
import { minister } from '../helpers/inference-gate.mjs';
import { issueMaterial } from '../helpers/tls-material.mjs';
import { registerTmpRoot } from '../helpers/tmp-roots.mjs';

const TMP = registerTmpRoot(fs.mkdtempSync(path.join(os.tmpdir(), 'egress-r5-r9-')));
const TLS = issueMaterial(TMP, 'r5r9');
const PAYLOAD = 'سطرُ تدقيقٍ للاختبار — r5r9';
const PAYLOAD_BYTES = Buffer.byteLength(PAYLOAD);
const SEAL_DELAY_MS = 60;

/**
 * **بديلُ اختبارٍ لا خاتم:** يكتبُ الجسمَ نصّاً صريحاً تحتَ مفتاحٍ يُعلِنُ ذلك. لا يُستعمَلُ خارجَ هذا الملفّ،
 * واسمُه ومعرِّفُ مفتاحِه يمنعانِ خلطَه بخاتمِ التوكن (‏F05). ومفتاحُ `failFromNow` يُسقِطُ كلَّ ختمٍ تالٍ
 * — توكنٌ توقّفَ عن الإجابة.
 */
function testOnlyPlaintextSealer() {
  const state = { failFromNow: false, failAttempted: false };
  return {
    state,
    sealer: {
      keyId: 'TEST-ONLY-NOT-A-SEAL',
      seal: async (/** @type {unknown} */ data) => {
        // ‏تأخيرٌ مقصودٌ يزيدُ على زمنِ الاتّصالِ المحلّيّ: قيدٌ لا يُنتظَرُ قبلَ النقلِ لا يبلغُ القرصَ قبلَ أن
        // يستلمَ الخادمُ الجسم — فالترتيبُ يُقاسُ بالقرصِ لا بتوقيتٍ محظوظ.
        await new Promise((resolve) => setTimeout(resolve, SEAL_DELAY_MS));
        if (state.failFromNow) throw new Error('TEST_ONLY_SEALER_UNAVAILABLE');
        const body = /** @type {Record<string, unknown>} */ (data);
        // ‏قيدُ المحاولةِ وحدَه (‏معرِّفٌ بلا حقلِ خاتمة): توكنٌ يسقطُ عندَه بالضبط.
        if (
          state.failAttempted &&
          typeof body.attemptId === 'string' &&
          !('attemptsInWindow' in body) &&
          !('code' in body)
        )
          throw new Error('TEST_ONLY_SEALER_FAILED_AT_ATTEMPT');
        return { testOnlyPlaintext: JSON.stringify(data) };
      },
      open: async (/** @type {unknown} */ sealed) =>
        JSON.parse(/** @type {{ testOnlyPlaintext: string }} */ (sealed).testOnlyPlaintext),
    },
  };
}

/**
 * يقرأُ ملفَّ السجلِّ من القرصِ مباشرةً (‏لا من ذاكرةِ الكائن): ما لم يُكتَبْ إلى الملفِّ لا يُرى هنا.
 * @param {string} file
 * @returns {Array<{ seq: number, type: string, data: Record<string, unknown> }>}
 */
function onDisk(file) {
  if (!fs.existsSync(file)) return [];
  return fs
    .readFileSync(file, 'utf8')
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => {
      const event = JSON.parse(line);
      const sealed = /** @type {{ testOnlyPlaintext?: string }} */ (event.data ?? {});
      return {
        seq: event.seq,
        type: event.type,
        data:
          typeof sealed.testOnlyPlaintext === 'string' ? JSON.parse(sealed.testOnlyPlaintext) : {},
      };
    });
}

/** @param {Array<{ type: string }>} events */
const egressTypes = (events) => events.map((e) => e.type).filter((t) => t.startsWith('egress.'));

/**
 * خادمُ `https` محلّيٌّ بسلوكٍ بعدَ استلامِ الجسم:
 * `reply` يردُّ 200، و`stall` لا يردُّ أبداً (‏P7: مُهلةٌ بعدَ الجسم)، و`destroy` يقطعُ المِقبسَ بعدَ قراءتِه
 * (‏P15)، و`abort` يُجهِضُ المُنادي بعدَ الإرسال (‏P17). وعندَ استلامِ الجسمِ **يقرأُ ملفَّ السجلِّ من القرص**.
 * @param {{ mode: 'reply' | 'stall' | 'destroy' | 'abort', logFile: () => string, onBody?: () => void }} options
 */
async function provider(options) {
  /** @type {Array<{ body: string, diskAtReceipt: ReturnType<typeof onDisk> }>} */
  const received = [];
  /** @type {Set<import('node:net').Socket>} */
  const sockets = new Set();
  const server = createServer(
    { cert: fs.readFileSync(TLS.certFile), key: fs.readFileSync(TLS.keyFile) },
    (request, response) => {
      /** @type {Buffer[]} */
      const chunks = [];
      request.on('data', (/** @type {Buffer} */ chunk) => chunks.push(chunk));
      request.on('end', () => {
        received.push({
          body: Buffer.concat(chunks).toString('utf8'),
          diskAtReceipt: onDisk(options.logFile()),
        });
        options.onBody?.();
        if (options.mode === 'reply') {
          response.writeHead(200, { 'content-type': 'application/json' });
          response.end('{"ok":true}');
        } else if (options.mode === 'destroy') {
          request.socket.destroy();
        }
        // ‏`stall` و`abort`: لا ردّ — المُهلةُ أو إشارةُ المُنادي تُنهي النداء.
      });
    },
  );
  server.on('secureConnection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(undefined)));
  const address = server.address();
  const port = typeof address === 'object' && address !== null ? address.port : 0;
  return {
    uri: `https://127.0.0.1:${port}/ingest`,
    received,
    close: async () => {
      for (const socket of sockets) socket.destroy();
      await new Promise((resolve) => server.close(() => resolve(undefined)));
    },
  };
}

/**
 * بوابةٌ حقيقيّةٌ بنقطةِ تفويضٍ حقيقيّةٍ وناقلِ `https` الحقيقيّ، وسلسلةُ السجلِّ كلُّها (‏نقطةُ التفويضِ والبوابة)
 * على `sealedAudit` فوقَ `PersistentEventLog` حقيقيّ — كما ستُركَّبُ في `LIVE-81`، لا أكثر.
 * @param {{ uri: string, file: string, timeoutMs?: number }} options
 */
function realChain(options) {
  const { sealer, state } = testOnlyPlaintextSealer();
  const persistent = new PersistentEventLog(options.file, { sealer, env: {} });
  const audit = sealedAudit(persistent);
  const point = new EnforcementPoint({
    decisionPoint: createPolicyDecisionPoint({ bundle: bundleWithTestDestination() }),
    log: audit,
    requireIdentityGate: false, // اختبارٌ لا يُمرِّرُ بوابةَ هويّة
  });
  const gate = createEgressGate({
    enforcementPoint: point,
    log: audit,
    destinations: [
      {
        id: TEST_EGRESS_DESTINATION,
        uri: options.uri,
        purpose: 'مزوّدٌ للاختبار (‏مِقبسٌ محلّيّ)',
        caFile: TLS.caFile,
      },
    ],
    quarantine: null,
    classifier: null,
    callsPerWindow: 30,
    maxPayloadBytes: 1024,
    transport: createHttpsEgressTransport({ timeoutMs: options.timeoutMs ?? 2000 }),
  });
  return { gate, audit, persistent, sealerState: state };
}

/**
 * @param {ReturnType<typeof realChain>['gate']} gate
 * @param {{ envelope?: Record<string, unknown>, payload?: string }} [extra]
 */
const send = (gate, extra = {}) =>
  gate.send({
    actor: minister(),
    destination: TEST_EGRESS_DESTINATION,
    payload: extra.payload ?? PAYLOAD,
    classification: 'internal',
    resourceId: 'audit:r5r9',
    ...(extra.envelope === undefined ? {} : { envelope: extra.envelope }),
  });

/**
 * يُعيدُ فتحَ الملفِّ بكائنٍ جديد (‏ما بقيَ على القرصِ بعدَ إغلاقِ الكاتب) ويتحقّقُ من سلسلتِه.
 * @param {string} file
 */
function reopenAndVerify(file) {
  const { sealer } = testOnlyPlaintextSealer();
  const reopened = new PersistentEventLog(file, { sealer, env: {} });
  try {
    assert.equal(reopened.verify(), true, 'سلسلةُ التجزئةِ على القرصِ مكسورة');
  } finally {
    reopened.close();
  }
}

/**
 * التوكيداتُ المشتركةُ لكلِّ حالةٍ خرجَ فيها الجسم.
 * @param {{ received: Array<{ body: string, diskAtReceipt: ReturnType<typeof onDisk> }> }} server
 * @param {string} file
 * @param {'egress.sent' | 'egress.refused'} closure
 */
function assertAttemptEgressOutcome(server, file, closure) {
  // (٢) الخروجُ الفعليّ: الخادمُ استلمَ الجسمَ كاملاً مرّةً واحدة.
  assert.equal(server.received.length, 1, 'الخادمُ لم يستلمِ الطلبَ مرّةً واحدة');
  assert.equal(server.received[0]?.body, PAYLOAD);
  // (١) المحاولةُ **على القرصِ لحظةَ الاستلام**، ولا خاتمةَ بعدُ.
  const atReceipt = server.received[0]?.diskAtReceipt ?? [];
  assert.deepEqual(
    egressTypes(atReceipt),
    ['egress.attempted'],
    'لحظةَ استلامِ الخادمِ الجسمَ لم يكن قيدُ المحاولةِ وحدَه على القرص',
  );
  const attempted = atReceipt.find((e) => e.type === 'egress.attempted');
  assert.equal(attempted?.data.bytes, PAYLOAD_BYTES);
  assert.equal(attempted?.data.destination, TEST_EGRESS_DESTINATION);
  assert.equal(typeof attempted?.data.attemptId, 'string');
  // ولا حمولةَ في القيد (‏M2 من مراجعةِ WL-691، على القرصِ هذه المرّة).
  assert.ok(!JSON.stringify(atReceipt).includes(PAYLOAD), 'الحمولةُ كُتِبَت في السجلّ');
  // (٣) حصيلةُ الردّ: خاتمةٌ واحدةٌ بعدَ المحاولة، بالمعرِّفِ نفسِه.
  const after = onDisk(file);
  assert.deepEqual(egressTypes(after), ['egress.attempted', closure]);
  const closed = after.find((e) => e.type === closure);
  assert.equal(closed?.data.attemptId, attempted?.data.attemptId);
  const attemptSeq = after.find((e) => e.type === 'egress.attempted')?.seq ?? -1;
  assert.ok((closed?.seq ?? -1) > attemptSeq, 'الخاتمةُ ليست بعدَ المحاولةِ في السلسلة');
  // وقرارُ السياسةِ قبلَ المحاولةِ في السلسلةِ نفسِها.
  const decisionSeq = after.find((e) => e.type === 'policy.decision')?.seq ?? Infinity;
  assert.ok(decisionSeq < attemptSeq, 'قرارُ السياسةِ ليس قبلَ المحاولةِ على القرص');
  return { attempted, closed };
}

test('R5R9-1 النجاح: المحاولةُ على القرصِ قبلَ أن يستلمَ الخادمُ الجسم، وخاتمتُها `egress.sent` بالمعرِّفِ نفسِه', async () => {
  const file = path.join(registerTmpRoot(fs.mkdtempSync(path.join(TMP, 'ok-'))), 'events.jsonl');
  const server = await provider({ mode: 'reply', logFile: () => file });
  const chain = realChain({ uri: server.uri, file });
  try {
    const out = await send(chain.gate);
    await chain.audit.flush();
    assert.equal(out.bytes, PAYLOAD_BYTES);
    const { closed } = assertAttemptEgressOutcome(server, file, 'egress.sent');
    assert.equal(closed?.data.bytes, PAYLOAD_BYTES);
  } finally {
    chain.persistent.close();
    await server.close();
  }
  reopenAndVerify(file);
});

/** @type {Array<['stall' | 'destroy' | 'abort', string, RegExp]>} */
const AFTER_BODY = [
  ['stall', 'P7 مُهلةٌ بعدَ استلامِ الجسم', new RegExp(EGRESS_HTTPS_ERRORS.TIMEOUT)],
  [
    'destroy',
    'P15 قطعُ المِقبسِ بعدَ قراءةِ الجسم',
    new RegExp(EGRESS_HTTPS_ERRORS.REQUEST_FAILED),
  ],
  ['abort', 'P17 إجهاضُ المُنادي بعدَ الإرسال', new RegExp(EGRESS_HTTPS_ERRORS.REQUEST_FAILED)],
];
for (const [mode, label, causeCode] of AFTER_BODY) {
  test(`R5R9-2 ${label}: الجسمُ خرجَ فعلاً، والمحاولةُ على القرصِ قبلَه، وخاتمتُها \`egress.refused\` بـ\`afterAttempt: true\``, async () => {
    const file = path.join(
      registerTmpRoot(fs.mkdtempSync(path.join(TMP, `${mode}-`))),
      'events.jsonl',
    );
    const controller = new AbortController();
    const server = await provider({
      mode,
      logFile: () => file,
      ...(mode === 'abort' ? { onBody: () => controller.abort() } : {}),
    });
    const chain = realChain({ uri: server.uri, file, timeoutMs: mode === 'stall' ? 400 : 5000 });
    try {
      await assert.rejects(
        send(chain.gate, mode === 'abort' ? { envelope: { signal: controller.signal } } : {}),
        (/** @type {any} */ error) => {
          assert.equal(error.code, EGRESS_ERRORS.TRANSPORT_FAILED);
          assert.equal(error.detail?.afterAttempt, true);
          assert.match(String(error.cause?.code ?? ''), causeCode);
          return true;
        },
      );
      await chain.audit.flush();
      const { closed } = assertAttemptEgressOutcome(server, file, 'egress.refused');
      assert.equal(closed?.data.afterAttempt, true);
      assert.equal(closed?.data.code, EGRESS_ERRORS.TRANSPORT_FAILED);
      // تدقيقٌ يعدُّ ما خرجَ بـ`egress.attempted` (‏لا بـ`egress.sent` وحدَه) يعدُّه: هذا عيبُ R5 الأصليّ.
      const disk = onDisk(file);
      assert.equal(disk.filter((e) => e.type === 'egress.sent').length, 0);
      assert.equal(
        disk.filter((e) => e.type === 'egress.attempted').length,
        server.received.length,
      );
    } finally {
      chain.persistent.close();
      await server.close();
    }
    reopenAndVerify(file);
  });
}

test('R5R9-3 الرفضُ قبلَ النقل: لا قيدَ محاولةٍ على القرص، ولا اتّصالَ بالخادم، والرفضُ بلا `afterAttempt`', async () => {
  const file = path.join(
    registerTmpRoot(fs.mkdtempSync(path.join(TMP, 'refused-'))),
    'events.jsonl',
  );
  const server = await provider({ mode: 'reply', logFile: () => file });
  const chain = realChain({ uri: server.uri, file });
  try {
    await assert.rejects(
      send(chain.gate, { payload: 'x'.repeat(2048) }),
      (/** @type {any} */ error) => {
        assert.equal(error.code, EGRESS_ERRORS.PAYLOAD_TOO_LARGE);
        assert.notEqual(error.detail?.afterAttempt, true);
        return true;
      },
    );
    await chain.audit.flush();
    assert.equal(server.received.length, 0);
    assert.deepEqual(egressTypes(onDisk(file)), ['egress.refused']);
    assert.equal(onDisk(file)[0]?.data.afterAttempt, undefined);
  } finally {
    chain.persistent.close();
    await server.close();
  }
  reopenAndVerify(file);
});

test('R5R9-4 فشلُ الختمِ بعدَ النقل: قيدُ المحاولةِ باقٍ على القرصِ شاهداً، و`flush` يرفعُ الفشل، والمحاولةُ التاليةُ لا تخرج', async () => {
  const file = path.join(
    registerTmpRoot(fs.mkdtempSync(path.join(TMP, 'seal-after-'))),
    'events.jsonl',
  );
  /** @type {ReturnType<typeof realChain> | null} */
  let chain = null;
  const server = await provider({
    mode: 'reply',
    logFile: () => file,
    // التوكنُ يتوقّفُ بعدَ أن استلمَ الخادمُ الجسم: كلُّ ختمٍ بعدَه يسقط، ومنه ختمُ `egress.sent`.
    onBody: () => {
      if (chain !== null) chain.sealerState.failFromNow = true;
    },
  });
  chain = realChain({ uri: server.uri, file });
  try {
    // الخاتمةُ عبرَ `append` (‏حدٌّ معلَنٌ في صفِّ `EGRESS-R9`): `send` يعودُ بنجاحِ النقلِ لأنّ النقلَ نجح.
    await send(chain.gate);
    await assert.rejects(chain.audit.flush(), /TEST_ONLY_SEALER_UNAVAILABLE/);
    assert.equal(server.received.length, 1);
    const disk = onDisk(file);
    assert.deepEqual(
      egressTypes(disk),
      ['egress.attempted'],
      'المحاولةُ وحدَها شاهدةٌ: لا خاتمةَ مختومة',
    );
    // الفشلُ مُلزِمٌ (‏WL-316): المحاولةُ التاليةُ تُرفَضُ قبلَ النقل — لا بايتَ بلا قيد.
    await assert.rejects(send(chain.gate));
    assert.equal(server.received.length, 1, 'خرجَ طلبٌ ثانٍ بعدَ أن سقطَ السجلّ');
    assert.deepEqual(egressTypes(onDisk(file)), ['egress.attempted']);
  } finally {
    chain.persistent.close();
    await server.close();
  }
  reopenAndVerify(file);
});

test('R5R9-5 ختمُ قيدِ المحاولةِ يسقطُ وحدَه (‏بعدَ قرارِ السياسة): لا اتّصالَ بالخادمِ ولا قيدَ محاولة، و`send` يرفض', async () => {
  const file = path.join(
    registerTmpRoot(fs.mkdtempSync(path.join(TMP, 'seal-before-'))),
    'events.jsonl',
  );
  const server = await provider({ mode: 'reply', logFile: () => file });
  const chain = realChain({ uri: server.uri, file });
  try {
    chain.sealerState.failAttempted = true;
    // ‏`LIVE-90` ④ (‏`WL-730`): الرفضُ مسمّىً بنصٍّ ثابت — كانَ هذا السطرُ يُثبِّتُ مرورَ نصِّ الخطأِ الخامّ.
    await assert.rejects(send(chain.gate), (/** @type {any} */ error) => {
      assert.equal(error.code, EGRESS_ERRORS.ATTEMPT_LOG_FAILED);
      assert.ok(
        !String(error.message).includes('TEST_ONLY_SEALER_FAILED_AT_ATTEMPT'),
        error.message,
      );
      assert.equal(error.detail?.refusalRecorded, false);
      return true;
    });
    assert.equal(server.received.length, 0, 'خرجَ الجسمُ وقيدُ محاولتِه لم يُختَم');
    const disk = onDisk(file);
    assert.ok(
      disk.some((e) => e.type === 'policy.decision'),
      'قرارُ السياسةِ لم يُختَم — الحالةُ لم تبلغْ قيدَ المحاولة',
    );
    assert.equal(disk.filter((e) => e.type === 'egress.attempted').length, 0);
  } finally {
    chain.persistent.close();
    await server.close();
  }
});

test('R5R9-6 P16 حرفاً — سجلٌّ متزامنٌ غيرُ مختومٍ يرمي عندَ `egress.sent` بعدَ نقلٍ ناجح: قيدُ المحاولةِ على القرصِ قبلَ الاستلامِ شاهدٌ على الخروج', async () => {
  const file = path.join(registerTmpRoot(fs.mkdtempSync(path.join(TMP, 'p16-'))), 'events.jsonl');
  const server = await provider({ mode: 'reply', logFile: () => file });
  // ‏`PersistentEventLog` حقيقيٌّ بلا خاتم (‏`append` متزامنٌ يكتبُ ويُزامِنُ قبلَ أن يعود) — شكلُ P16 في إعادةِ
  // مراجعةِ `#692`: السجلُّ يرمي عندَ الخاتمةِ وحدَها.
  const persistent = new PersistentEventLog(file, { env: {} });
  const log = {
    append: (
      /** @type {string} */ type,
      /** @type {string} */ actor,
      /** @type {object} */ data,
    ) => {
      if (type === 'egress.sent') throw new Error('TEST_LOG_DOWN_AT_SENT');
      return persistent.append(type, actor, data);
    },
  };
  const gate = createEgressGate({
    enforcementPoint: new EnforcementPoint({
      decisionPoint: createPolicyDecisionPoint({ bundle: bundleWithTestDestination() }),
      log,
      requireIdentityGate: false,
    }),
    log,
    destinations: [
      {
        id: TEST_EGRESS_DESTINATION,
        uri: server.uri,
        purpose: 'مزوّدٌ للاختبار',
        caFile: TLS.caFile,
      },
    ],
    quarantine: null,
    classifier: null,
    callsPerWindow: 30,
    maxPayloadBytes: 1024,
    transport: createHttpsEgressTransport({ timeoutMs: 2000 }),
  });
  try {
    // ‏حدٌّ معلَن: المُنادي يتلقّى خطأً لا نجاحَ النقل — والسجلُّ لا يكذبُ لأنّ المحاولةَ قائمة. ‏`WL-730` (‏`LIVE-90` ④):
    // الخطأُ مسمّىً `EGRESS_OUTCOME_LOG_FAILED` بـ`afterAttempt` ومعرِّفِ المحاولة، لا نصُّ السجلِّ الخامّ.
    await assert.rejects(send(/** @type {any} */ (gate)), (/** @type {any} */ error) => {
      assert.equal(error.code, EGRESS_ERRORS.OUTCOME_LOG_FAILED);
      assert.equal(error.detail?.afterAttempt, true);
      assert.match(String(error.detail?.attemptId), /^[0-9a-f-]{36}$/u);
      assert.ok(!String(error.message).includes('TEST_LOG_DOWN_AT_SENT'), error.message);
      return true;
    });
    assert.equal(server.received.length, 1);
    assert.deepEqual(egressTypes(server.received[0]?.diskAtReceipt ?? []), ['egress.attempted']);
    assert.deepEqual(egressTypes(onDisk(file)), ['egress.attempted']);
  } finally {
    persistent.close();
    await server.close();
  }
});

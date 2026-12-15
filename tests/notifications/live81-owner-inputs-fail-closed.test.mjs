// ‏`LIVE-81` (‏`WL-701`) — عقدُ التركيبِ حينَ **يغيبُ مدخلُ المالك**: الغيابُ رفضٌ صريحٌ مسمّى لا قيمةٌ وهميّة.
//
// لكلِّ فئةٍ من الوحداتِ الأربعِ غيرِ المركَّبة (‏`egress` و`inference` و`notifications` و`owner-identity`) مدخلٌ
// يملكُه المالكُ وحدَه (‏م1–م9 في `docs/decisions/WL-673-live-81-vision-and-inputs.md`). وهذا الملفُّ يقيسُ — على
// الوحداتِ الحقيقيّةِ وبالإعدادِ الحقيقيِّ في `config/` بلا تعديل — أنّ تركيباً يُبنى **قبلَ** أن يُعطى المدخلُ
// يرفضُ برمزٍ مسمّى ولا يُخرِجُ بايتاً: خادمُ `https` محلّيٌّ يعدُّ الاتّصالاتِ فلا يُستدَلُّ على «لم يخرج» بقولِ
// الوحدةِ وحدَه، والسجلُّ يُقرأُ فلا قيدَ `egress.attempted`.
//
// **لا مدخلَ مالكٍ هنا ولا بديلٌ له:** لا مزوِّدُ استدلالٍ ولا مفتاحُه، ولا رمزُ بوتٍ ولا معرِّفُ محادثة، ولا مضيفُ
// SMTP، ولا جهةُ خروجٍ مأذونة. حيثُ يلزمُ شكلٌ لا قيمةٌ (‏معرِّفُ المالكِ في الرسالة) فهو `owner:test-only`.
//
// و`FC-9` **حدٌّ مقيسٌ لا ضمان** (‏سابقةُ `TG-5`): المُرسِلُ يُبنى بلا سجلٍّ ويُرسِلُ بلا أثر — صفُّ `LIVE-91`.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createServer } from 'node:https';
import os from 'node:os';
import path from 'node:path';

import { EGRESS_ERRORS, createEgressGate } from '../../src/egress/egress-gate.mjs';
import { createHttpsEgressTransport } from '../../src/egress/https-transport.mjs';
import { ADAPTER_ERRORS } from '../../src/inference/adapters/contract.mjs';
import {
  createDeclaredHttpsAdapter,
  describeInferenceProviders,
} from '../../src/inference/providers.mjs';
import { NotificationDispatcher } from '../../src/notifications/dispatcher.mjs';
import { EmailChannel } from '../../src/notifications/channels/email.mjs';
import { TelegramBotChannel } from '../../src/notifications/channels/telegram-bot.mjs';
import { OWNER_IDENTITY_ERRORS } from '../../src/owner-identity/errors.mjs';
import {
  createOwnerIdentity,
  isDeliverable,
  isValidIdentityValue,
} from '../../src/owner-identity/owner-identity.mjs';
import { createPolicyDecisionPoint } from '../../src/policy/engine.mjs';
import { EnforcementPoint } from '../../src/policy/enforcement-point.mjs';
import { loadPolicyBundle } from '../../src/policy/loader.mjs';
import { memoryLog, minister } from '../helpers/inference-gate.mjs';
import { issueMaterial } from '../helpers/tls-material.mjs';
import { registerTmpRoot } from '../helpers/tmp-roots.mjs';

const TMP = registerTmpRoot(fs.mkdtempSync(path.join(os.tmpdir(), 'live81-fail-closed-')));
const TLS = issueMaterial(TMP, 'live81-fail-closed');
const OWNER = 'owner:test-only';

/** خادمُ `https` محلّيٌّ يعدُّ الاتّصالاتِ المؤمَّنةَ والطلبات — شاهدُ «لم يخرج» من خارجِ الوحدة. */
async function countingServer() {
  const seen = { connections: 0, requests: 0 };
  /** @type {Set<import('node:net').Socket>} */
  const sockets = new Set();
  const server = createServer(
    { cert: fs.readFileSync(TLS.certFile), key: fs.readFileSync(TLS.keyFile) },
    (request, response) => {
      seen.requests += 1;
      request.resume();
      request.on('end', () => {
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end('{"ok":true,"result":{"message_id":1}}');
      });
    },
  );
  server.on('secureConnection', (socket) => {
    seen.connections += 1;
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(undefined)));
  const address = server.address();
  const port = typeof address === 'object' && address !== null ? address.port : 0;
  return {
    uri: `https://127.0.0.1:${port}/`,
    seen,
    close: async () => {
      for (const socket of sockets) socket.destroy();
      await new Promise((resolve) => server.close(() => resolve(undefined)));
    },
  };
}

/**
 * بوابةٌ حقيقيّةٌ بحزمةِ السياساتِ الحقيقيّةِ (‏`config/` بلا تعديل) وناقلِ `https` الحقيقيّ.
 * @param {{ destinations: Array<{ id: string, uri: string, purpose: string, caFile?: string }> }} options
 */
function realGate({ destinations }) {
  const log = memoryLog();
  const gate = createEgressGate({
    enforcementPoint: new EnforcementPoint({
      decisionPoint: createPolicyDecisionPoint({ bundle: loadPolicyBundle() }),
      log,
      requireIdentityGate: false, // اختبارٌ لا يُمرِّرُ بوابةَ هويّة
    }),
    log,
    destinations,
    classifier: null,
    callsPerWindow: 30,
    maxPayloadBytes: 4096,
    transport: createHttpsEgressTransport({ timeoutMs: 2000 }),
  });
  return { gate, log };
}

/** @param {{ events: Array<{ type: string }> }} log */
const egressEvents = (log) => log.events.map((e) => e.type).filter((t) => t.startsWith('egress.'));

/** بوابةٌ جاسوسةٌ تعدُّ النداءاتِ ولا تُخرِج — لقياسِ أنّ القناةَ ترفضُ **قبلَ** البوابة. */
function spyGate() {
  const spy = { calls: 0 };
  return {
    spy,
    gate: {
      send: async () => {
        spy.calls += 1;
        return { bytes: 1, destination: 'x', policyId: null, result: { status: 200, text: '{}' } };
      },
    },
  };
}

/** @param {string} channel */
const message = (channel) => ({
  ownerId: OWNER,
  channel,
  subject: 'تمرين',
  body: 'رسالةُ عقدٍ للاختبار',
  sentAtMs: 1_700_000_000_000,
});

test('FC-1 (‏م1/م2، inference): المزوِّدُ المعلَنُ في `config/inference-providers.yaml` بلا مفتاحٍ في البيئة ⇒ `INFERENCE_ADAPTER_KEY_ABSENT`، ولا قيدَ خروج', async () => {
  const [declared] = describeInferenceProviders();
  assert.ok(declared, 'لا مزوِّدَ معلَنٌ في الإعداد');
  assert.equal(
    declared.keyPresent,
    false,
    'البيئةُ تحملُ مفتاحَ المزوِّد — لا يُقاسُ الغيابُ عليها',
  );
  // ‏م7: وجهةُ المزوِّدِ ليست مسجَّلةً في البوابة — ولو حضرَ المفتاحُ لما خرجَ بايت.
  const { gate, log } = realGate({ destinations: [] });
  const adapter = createDeclaredHttpsAdapter({
    id: declared.id,
    env: {},
    egress: { gate, actor: minister() },
  });
  await assert.rejects(
    async () =>
      adapter.invoke({
        model: { id: 'model:test-only', purpose: 'عقد' },
        purpose: 'عقد',
        input: 'سؤال',
        signal: new AbortController().signal,
      }),
    (/** @type {any} */ error) => error.code === ADAPTER_ERRORS.KEY_ABSENT,
  );
  assert.deepEqual(egressEvents(log), []);
});

test('FC-2 (‏inference): مُوائمُ المزوِّدِ المعلَنِ بلا بوابةِ خروجٍ حقيقيّة ⇒ `INFERENCE_ADAPTER_EGRESS_GATE_REQUIRED` عندَ البناء', () => {
  const [declared] = describeInferenceProviders();
  assert.ok(declared);
  for (const egress of [undefined, null, { gate: { send: async () => ({}) }, actor: minister() }]) {
    assert.throws(
      () =>
        createDeclaredHttpsAdapter({
          id: declared.id,
          env: {},
          egress: /** @type {any} */ (egress),
        }),
      (/** @type {any} */ error) => error.code === ADAPTER_ERRORS.EGRESS_GATE_REQUIRED,
    );
  }
});

test('FC-3 (‏م7، egress): سجلُّ الجهاتِ غائب ⇒ `EGRESS_DESTINATION_UNKNOWN` قبلَ النقل، ولا اتّصال', async () => {
  const server = await countingServer();
  try {
    const { gate, log } = realGate({ destinations: [] });
    await assert.rejects(
      gate.send({
        actor: minister(),
        destination: 'telegram-api',
        payload: '{}',
        classification: 'internal',
      }),
      (/** @type {any} */ error) =>
        error.code === EGRESS_ERRORS.DESTINATION_UNKNOWN && error.details?.afterAttempt !== true,
    );
    assert.deepEqual(server.seen, { connections: 0, requests: 0 });
    assert.equal(egressEvents(log).includes('egress.attempted'), false);
  } finally {
    await server.close();
  }
});

test('FC-4 (‏م7، egress): جهةٌ مسجَّلةٌ في البوابةِ غيرُ معتمدةٍ في `config/policies.yaml` (‏قرارُ المالك) ⇒ رفضٌ قبلَ النقل، ولا اتّصال', async () => {
  const server = await countingServer();
  try {
    const { gate, log } = realGate({
      destinations: [
        { id: 'telegram-api', uri: server.uri, purpose: 'جهةٌ بلا إذنِ مالك', caFile: TLS.caFile },
      ],
    });
    await assert.rejects(
      gate.send({
        actor: minister(),
        destination: 'telegram-api',
        payload: '{}',
        classification: 'internal',
      }),
      (/** @type {any} */ error) =>
        typeof error.code === 'string' &&
        error.code.startsWith('EGRESS_') &&
        error.code !== EGRESS_ERRORS.TRANSPORT_FAILED &&
        error.details?.afterAttempt !== true,
    );
    assert.deepEqual(server.seen, { connections: 0, requests: 0 });
    assert.equal(egressEvents(log).includes('egress.attempted'), false);
  } finally {
    await server.close();
  }
});

test('FC-5 (‏egress): بوابةٌ في الإنتاجِ بلا مُصنِّف ⇒ `EGRESS_CLASSIFIER_REQUIRED_IN_PRODUCTION` عندَ البناء', () => {
  for (const env of [{ NODE_ENV: 'production' }, { STATE_ENV: 'production' }]) {
    assert.throws(
      () =>
        createEgressGate({
          enforcementPoint: /** @type {any} */ ({}),
          log: memoryLog(),
          transport: async () => ({}),
          classifier: null,
          env,
        }),
      (/** @type {any} */ error) => error.code === EGRESS_ERRORS.CLASSIFIER_REQUIRED_IN_PRODUCTION,
    );
  }
});

test('FC-6 (‏م5، notifications): رمزُ البوتِ غائب ⇒ `not_configured` ولا نداءَ للبوابة', async () => {
  for (const token of [undefined, '']) {
    const { gate, spy } = spyGate();
    const channel = TelegramBotChannel({ getToken: () => token, egressGate: gate });
    const result = await channel.send(message('telegram_bot'), '123456789');
    assert.equal(result.state, 'not_configured');
    assert.equal(spy.calls, 0);
  }
});

test('FC-7 (‏م6، LIVE-92): معرِّفُ المحادثةِ غائبٌ أو فاسد ⇒ `not_configured` برمزِ `TELEGRAM_CHAT_ID_INVALID` قبلَ قراءةِ الرمزِ والبوابة', async () => {
  for (const chat of ['', '   ', 'abc', '@channel', '12a', '١٢٣', ' 123 ', '123\n']) {
    const { gate, spy } = spyGate();
    let tokenReads = 0;
    const channel = TelegramBotChannel({
      getToken: () => {
        tokenReads += 1;
        return 'TEST-ONLY-NOT-A-BOT-TOKEN';
      },
      egressGate: gate,
    });
    const result = await channel.send(message('telegram_bot'), chat);
    assert.equal(result.state, 'not_configured', JSON.stringify(chat));
    assert.match(String(result.failureReason), /^TELEGRAM_CHAT_ID_INVALID/u, JSON.stringify(chat));
    assert.equal(spy.calls, 0, JSON.stringify(chat));
    assert.equal(tokenReads, 0, JSON.stringify(chat));
  }
  // غيرُ نصّيٍّ (‏مُركِّبٌ يُمرِّرُ `undefined` حينَ لا هويّة) — رفضٌ لا رمي.
  const { gate, spy } = spyGate();
  const channel = TelegramBotChannel({
    getToken: () => 'TEST-ONLY-NOT-A-BOT-TOKEN',
    egressGate: gate,
  });
  const result = await channel.send(message('telegram_bot'), /** @type {any} */ (undefined));
  assert.equal(result.state, 'not_configured');
  assert.equal(spy.calls, 0);
});

test('FC-7b (‏ع-١٠): صيغةُ القناةِ تطابقُ `owner-identity` — كلُّ قيمةٍ تقبلُها الهويّةُ بعدَ تطبيعِها تقبلُها القناة، وما ترفضُه الهويّةُ ترفضُه القناة', async () => {
  for (const raw of ['', '  ', 'abc', '@chan', ' 123 ', '-100123', '123', '١٢٣', '12a', '-', '0']) {
    /** @type {string | null} */
    let normalized;
    try {
      normalized = createOwnerIdentity({
        ownerId: OWNER,
        identityType: 'telegram_chat',
        identityValue: raw,
        provider: 'telegram',
        createdAtMs: 1,
      }).identityValue;
    } catch {
      normalized = null;
    }
    const { gate, spy } = spyGate();
    const channel = TelegramBotChannel({
      getToken: () => 'TEST-ONLY-NOT-A-BOT-TOKEN',
      egressGate: gate,
    });
    if (normalized === null) {
      assert.equal(isValidIdentityValue('telegram_chat', raw), false, JSON.stringify(raw));
      const result = await channel.send(message('telegram_bot'), raw);
      assert.equal(result.state, 'not_configured', JSON.stringify(raw));
      assert.equal(spy.calls, 0, JSON.stringify(raw));
    } else {
      const result = await channel.send(message('telegram_bot'), normalized);
      assert.equal(spy.calls, 1, JSON.stringify(raw));
      assert.notEqual(result.state, 'not_configured', JSON.stringify(raw));
    }
  }
});

test('FC-8 (‏م4، notifications): إعدادُ SMTP غائب ⇒ `not_configured` ولا نداءَ للبوابة؛ وقناةٌ غيرُ مسجَّلةٍ في المُرسِل ⇒ `not_configured`', async () => {
  const { gate, spy } = spyGate();
  const email = EmailChannel({ getSmtpConfig: () => null, egressGate: /** @type {any} */ (gate) });
  const result = await email.send(message('email'), 'owner@example.invalid');
  assert.equal(result.state, 'not_configured');
  assert.equal(spy.calls, 0);

  /** @type {Array<{ type: string }>} */
  const audit = [];
  const dispatcher = new NotificationDispatcher({
    channels: [],
    audit: {
      /** @param {string} type */
      appendSealed: async (type) => {
        audit.push({ type });
      },
    },
  });
  const unregistered = await dispatcher.dispatch(message('telegram_bot'), '123456789');
  assert.equal(unregistered.state, 'not_configured');
  assert.deepEqual(audit, [{ type: 'notification.dispatched' }]);
});

test('FC-8b (‏م6، owner-identity): هويّةٌ بلا قيمةٍ تُرفَضُ عندَ الإنشاء، وهويّةٌ بلا موافقةٍ أو ملغاةٌ غيرُ قابلةٍ للتسليم', () => {
  assert.throws(
    () =>
      createOwnerIdentity({
        ownerId: OWNER,
        identityType: 'telegram_chat',
        identityValue: '',
        provider: 'telegram',
        createdAtMs: 1,
      }),
    (/** @type {any} */ error) => error.code === OWNER_IDENTITY_ERRORS.IDENTITY_VALUE_INVALID,
  );
  const base = {
    ownerId: OWNER,
    identityType: /** @type {const} */ ('telegram_chat'),
    identityValue: '123456789',
    provider: 'telegram',
    createdAtMs: 1,
  };
  assert.equal(
    isDeliverable(createOwnerIdentity(base)),
    false,
    'الموافقةُ الافتراضيّةُ ليست موافقة',
  );
  assert.equal(
    isDeliverable(
      createOwnerIdentity({ ...base, consentStatus: 'consented', verificationStatus: 'revoked' }),
    ),
    false,
  );
  assert.equal(
    isDeliverable(
      createOwnerIdentity({ ...base, consentStatus: 'consented', activity: 'cancelled' }),
    ),
    false,
  );
});

test('FC-9 (‏LIVE-91 مُغلَقُ الحدِّ في WL-714): المُرسِلُ لا يُبنى بلا سجلٍّ منتظَر — فلا إرسالَ بلا أثر', async () => {
  const { gate, spy } = spyGate();
  const channels = [
    TelegramBotChannel({ getToken: () => 'TEST-ONLY-NOT-A-BOT-TOKEN', egressGate: gate }),
  ];
  // بلا سجلّ، وبسجلٍّ متزامنِ الإلحاقِ وحدَه (‏`append` الذي لا يُنتظَر)، وبقيمةٍ فارغة: كلُّها رفضٌ عندَ البناء.
  for (const audit of [undefined, null, {}, { append: () => undefined }]) {
    assert.throws(
      () => new NotificationDispatcher(/** @type {any} */ ({ channels, audit })),
      (/** @type {any} */ e) => e?.code === 'NOTIFICATION_DISPATCHER_AUDIT_REQUIRED',
      JSON.stringify(audit),
    );
  }
  assert.throws(
    () => new NotificationDispatcher(/** @type {any} */ (undefined)),
    (/** @type {any} */ e) => e?.code === 'NOTIFICATION_DISPATCHER_AUDIT_REQUIRED',
  );
  assert.equal(spy.calls, 0, 'لا بناءَ ⇒ لا نداءَ للبوابة');

  /** @type {string[]} */
  const types = [];
  const dispatcher = new NotificationDispatcher({
    channels,
    audit: {
      /** @param {string} type */
      appendSealed: async (type) => {
        types.push(type);
      },
    },
  });
  await dispatcher.dispatch(message('telegram_bot'), '123456789');
  assert.equal(spy.calls, 1);
  assert.deepEqual(types, ['notification.attempted', 'notification.dispatched']);
});

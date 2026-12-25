// ‏`LIVE-81` (‏`WL-701`) — تركيبُ قناةِ Telegram على السلسلةِ الحقيقيّةِ كما ستُركَّب، **ببدائلِ اختبارٍ صريحة**.
//
// ما تقيسُه `tests/notifications/r5-b-04-telegram-egress.test.mjs` بوابةٌ مزيَّفةٌ تُرجِعُ ما تتوقّعُه القناة
// (‏`{ ok: true, result: { message_id } }`). وهنا كلُّ حلقةٍ حقيقيّةٌ إلا ما لا يُختلَق:
//
// - `EgressGate` الحقيقيّةُ بنقطةِ تفويضٍ حقيقيّةٍ وحزمةِ السياساتِ الحقيقيّة؛
// - الناقلُ الوحيدُ في `src/` ‏`createHttpsEgressTransport` المختوم (‏`EGRESS-R8`)؛
// - السجلُّ `PersistentEventLog` على القرصِ ملفوفاً بـ`sealedAudit` (‏حدُّ `WL-700` لتركيبِ `LIVE-81`)؛
// - `NotificationDispatcher` و`TelegramBotChannel` و`createOwnerIdentity` كما هي.
//
// **بدائلُ الاختبارِ — كلُّها غيرُ إنتاجيّةٍ بالاسم، ولا مدخلَ مالكٍ مختلَق:**
//
// - جهةُ Telegram خادمُ `https` محلّيٌّ على `127.0.0.1` بشهادةِ اختبار — لا `api.telegram.org`؛
// - رمزُ البوت `TEST-ONLY-NOT-A-BOT-TOKEN` ومعرِّفُ المحادثة `000000000000` (‏لا يوجد) — لا معرِّفاتُ المالك (‏م5/م6)؛
// - الجهةُ `telegram-api` تُضافُ إلى قائمةِ الجهاتِ المعتمدةِ **في نسخةٍ مؤقّتةٍ** من مجلّدِ الإعداد، لا في
//   `config/policies.yaml` — فالجهاتُ المأذونةُ قرارُ المالك (‏م7)؛
// - الخاتمُ `TEST_ONLY_PLAINTEXT_SEALER` (‏`TEST-ONLY-NOT-A-SEAL`) لا يختمُ شيئاً — الموضوعُ الترتيبُ لا السرّيّة؛
// - الفاعلُ `minister()` من مِسنَدِ الاختبار: أيُّ فاعلٍ يخرجُ باسمِ الإشعاراتِ في الإنتاجِ قرارُ سياسةٍ للمالك.
//
// **العيبانِ المقيسانِ قبلَ الإصلاح (‏أحمرُ على `5715c8fe`):**
//
// - `TG-1`: الناقلُ الحقيقيُّ يُرجِعُ `{ status, text, overflow }`، والقناةُ تنتظرُ `{ ok }` كائناً — فكلُّ إرسالٍ
//   ناجحٍ (‏الخادمُ استلمَ وردَّ `ok: true`) يُقيَّدُ `failed` «نتيجة غير متوقعة»، والسجلُّ يقولُ `egress.sent`.
// - `TG-3`: فشلُ النقلِ **بعدَ** قيدِ المحاولةِ (‏`afterAttempt: true` — ربّما وصلت الرسالة) يُقيَّدُ
//   `EGRESS_REFUSED`، أي «رُفِضَ فلم يخرج» — عكسُ ما في سجلِّ الخروج. (‏قناةُ البريدِ تُفرِّقُ منذُ جولةِ 2026-10-17.)

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createServer } from 'node:https';
import os from 'node:os';
import path from 'node:path';

import { createEgressGate, EgressError } from '../../src/egress/egress-gate.mjs';
import { createHttpsEgressTransport } from '../../src/egress/https-transport.mjs';
import { NotificationDispatcher } from '../../src/notifications/dispatcher.mjs';
import { TelegramBotChannel } from '../../src/notifications/channels/telegram-bot.mjs';
import { createOwnerIdentity, isDeliverable } from '../../src/owner-identity/owner-identity.mjs';
import { createPolicyDecisionPoint } from '../../src/policy/engine.mjs';
import { EnforcementPoint } from '../../src/policy/enforcement-point.mjs';
import { loadPolicyBundle } from '../../src/policy/loader.mjs';
import { PersistentEventLog } from '../../src/root-of-trust/persistent-log.mjs';
import { sealedAudit } from '../../src/root-of-trust/sealed-audit.mjs';
import { minister } from '../helpers/inference-gate.mjs';
import { issueMaterial } from '../helpers/tls-material.mjs';
import { registerTmpRoot } from '../helpers/tmp-roots.mjs';

const TMP = registerTmpRoot(fs.mkdtempSync(path.join(os.tmpdir(), 'live81-telegram-')));
const TLS = issueMaterial(TMP, 'live81-telegram');
const TEST_ONLY_TOKEN = 'TEST-ONLY-NOT-A-BOT-TOKEN';
// أصفارٌ: معرِّفٌ لا يوجدُ في Telegram، وشكلُه يجتازُ `TELEGRAM_CHAT_RE` (‏أرقامٌ وحدَها).
const TEST_ONLY_CHAT = '000000000000';
const TELEGRAM_DESTINATION = 'telegram-api';
const APPROVED_LINE = "value: ['federation:audit-mirror', 'federation:archive']";

/** حزمةُ السياساتِ الحقيقيّةُ بـ`telegram-api` معتمدةً **في نسخةٍ مؤقّتة** (‏م7 للمالك). */
function bundleWithTelegramTestDestination() {
  const source = path.join(process.cwd(), 'config');
  const dir = registerTmpRoot(fs.mkdtempSync(path.join(TMP, 'policy-')));
  for (const file of ['roles.yaml', 'royal-authority.yaml', 'quotas.yaml']) {
    fs.copyFileSync(path.join(source, file), path.join(dir, file));
  }
  const policies = fs.readFileSync(path.join(source, 'policies.yaml'), 'utf8');
  assert.ok(
    policies.includes(APPROVED_LINE),
    'سطرُ الجهاتِ المعتمدةِ تغيّر؛ حدِّثِ الاختبارَ ولا تُخمِّن',
  );
  fs.writeFileSync(
    path.join(dir, 'policies.yaml'),
    policies.replace(
      APPROVED_LINE,
      `value: ['federation:audit-mirror', 'federation:archive', '${TELEGRAM_DESTINATION}']`,
    ),
  );
  return loadPolicyBundle({ dir });
}

/** **بديلُ اختبارٍ لا خاتم** (‏كما في `tests/egress/egress-r5-r9-closure.test.mjs`). */
const TEST_ONLY_PLAINTEXT_SEALER = Object.freeze({
  keyId: 'TEST-ONLY-NOT-A-SEAL',
  seal: async (/** @type {unknown} */ data) => ({ testOnlyPlaintext: JSON.stringify(data) }),
  open: async (/** @type {unknown} */ sealed) =>
    JSON.parse(/** @type {{ testOnlyPlaintext: string }} */ (sealed).testOnlyPlaintext),
});

/** @param {string} file */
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
        type: /** @type {string} */ (event.type),
        data: /** @type {Record<string, unknown>} */ (
          typeof sealed.testOnlyPlaintext === 'string' ? JSON.parse(sealed.testOnlyPlaintext) : {}
        ),
      };
    });
}

/**
 * خادمٌ محلّيٌّ يتظاهرُ بشكلِ ردِّ Bot API (‏لا Telegram): `ok` يردُّ `{ok:true,result:{message_id:42}}`،
 * و`not-ok` يردُّ 400 بـ`{ok:false,description}`، و`destroy` يقطعُ المِقبسَ بعدَ استلامِ الجسم.
 * و`ok-5xx` يردُّ 502 بجسمِ `ok: true` (‏وسيطٌ يُعيدُ جسماً قديماً): الحالةُ لا الجسمُ وحدَه.
 * و`ok-4xx` يردُّ 403 بجسمِ `ok: true`، و`not-ok-200` يردُّ 200 بجسمِ `ok: false` (‏مراجعةُ `#705`، C-5): كلٌّ من
 * الشرطَين وحدَه لا يكفي.
 * @param {'ok' | 'not-ok' | 'destroy' | 'ok-5xx' | 'ok-4xx' | 'not-ok-200'} mode
 */
async function botApiDouble(mode) {
  /** @type {Array<{ url: string, headers: import('node:http').IncomingHttpHeaders, body: string }>} */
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
          url: request.url ?? '',
          headers: request.headers,
          body: Buffer.concat(chunks).toString('utf8'),
        });
        if (mode === 'ok') {
          response.writeHead(200, { 'content-type': 'application/json' });
          response.end('{"ok":true,"result":{"message_id":42}}');
        } else if (mode === 'ok-5xx') {
          response.writeHead(502, { 'content-type': 'application/json' });
          response.end('{"ok":true,"result":{"message_id":43}}');
        } else if (mode === 'ok-4xx') {
          response.writeHead(403, { 'content-type': 'application/json' });
          response.end('{"ok":true,"result":{"message_id":44}}');
        } else if (mode === 'not-ok-200') {
          response.writeHead(200, { 'content-type': 'application/json' });
          response.end(
            '{"ok":false,"error_code":400,"description":"Bad Request: TEST-ONLY body says not ok"}',
          );
        } else if (mode === 'not-ok') {
          response.writeHead(400, { 'content-type': 'application/json' });
          response.end('{"ok":false,"error_code":400,"description":"Bad Request: chat not found"}');
        } else {
          request.socket.destroy();
        }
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
    uri: `https://127.0.0.1:${port}/sendMessage`,
    /** شكلُ Bot API الحقيقيّ (‏`/bot<token>/METHOD`) برمزِ اختبار — لقياسِ `LIVE-93`. @param {string} token */
    uriWithToken: (token) => `https://127.0.0.1:${port}/bot${token}/sendMessage`,
    received,
    close: async () => {
      for (const socket of sockets) socket.destroy();
      await new Promise((resolve) => server.close(() => resolve(undefined)));
    },
  };
}

/**
 * السلسلةُ كلُّها: هويّةُ المالكِ ⇒ المُرسِل ⇒ القناة ⇒ البوابة ⇒ الناقل، والسجلُّ الواحدُ على القرص.
 * @param {string} uri
 */
function compose(uri) {
  const file = path.join(registerTmpRoot(fs.mkdtempSync(path.join(TMP, 'log-'))), 'events.jsonl');
  const persistent = new PersistentEventLog(file, { sealer: TEST_ONLY_PLAINTEXT_SEALER, env: {} });
  const audit = sealedAudit(persistent);
  const gate = createEgressGate({
    enforcementPoint: new EnforcementPoint({
      decisionPoint: createPolicyDecisionPoint({ bundle: bundleWithTelegramTestDestination() }),
      log: audit,
      requireIdentityGate: false, // اختبارٌ لا يُمرِّرُ بوابةَ هويّة
    }),
    log: audit,
    destinations: [
      { id: TELEGRAM_DESTINATION, uri, purpose: 'بديلُ اختبارٍ لـBot API', caFile: TLS.caFile },
    ],
    classifier: null,
    callsPerWindow: 30,
    maxPayloadBytes: 4096,
    transport: createHttpsEgressTransport({ timeoutMs: 2000 }),
  });
  const dispatcher = new NotificationDispatcher({
    channels: [
      TelegramBotChannel({
        getToken: () => TEST_ONLY_TOKEN,
        // ع-٥: نوعُ القناةِ يصفُ الفاعلَ `{ id }` وحدَه، والبوابةُ الحقيقيّةُ تطلبُ `PolicyActor` كاملاً؛
        // فالتحويلُ هنا يُعلِنُ الفجوةَ ولا يُخفيها (‏الفاعلُ الإنتاجيُّ قرارُ المالك).
        egressGate: /** @type {any} */ (gate),
        actor: minister(),
      }),
    ],
    audit,
    clock: () => 1_700_000_000_000,
  });
  const identity = createOwnerIdentity({
    ownerId: 'owner:test-only',
    identityType: 'telegram_chat',
    identityValue: TEST_ONLY_CHAT,
    provider: 'telegram',
    consentStatus: 'consented',
    createdAtMs: 1_700_000_000_000,
  });
  return { file, persistent, audit, dispatcher, identity };
}

/** @param {ReturnType<typeof compose>} chain */
async function dispatch(chain) {
  assert.equal(isDeliverable(chain.identity), true, 'هويّةُ الاختبارِ غيرُ قابلةٍ للتسليم');
  return chain.dispatcher.dispatch(
    {
      ownerId: chain.identity.ownerId,
      channel: 'telegram_bot',
      subject: 'تمرين',
      body: 'رسالةُ تركيبٍ للاختبار',
      sentAtMs: 1_700_000_000_000,
    },
    chain.identity.identityValue,
  );
}

/** @param {ReturnType<typeof compose>} chain */
async function settle(chain) {
  await chain.audit.flush();
  chain.persistent.close();
  return onDisk(chain.file);
}

test('TG-1: إرسالٌ ناجحٌ عبرَ الناقلِ الحقيقيّ يُقيَّدُ `sent` بمعرِّفِ الرسالة — لا «نتيجة غير متوقعة»', async () => {
  const server = await botApiDouble('ok');
  try {
    const chain = compose(server.uri);
    const result = await dispatch(chain);
    const events = await settle(chain);
    assert.equal(server.received.length, 1, 'البديلُ لم يستلمِ الطلب');
    assert.equal(JSON.parse(server.received[0]?.body ?? '{}').chat_id, TEST_ONLY_CHAT);
    // ‏C-4: Bot API لا يقبلُ جسمَ JSON إلا بـ`application/json`؛ والبديلُ لا يفحصُ، فالتأكيدُ هنا على السلك.
    assert.match(
      String(server.received[0]?.headers['content-type'] ?? ''),
      /^application\/json\b/u,
      'الطلبُ خرجَ بلا `Content-Type: application/json`',
    );
    assert.deepEqual(
      events.map((e) => e.type).filter((t) => t.startsWith('egress.')),
      ['egress.attempted', 'egress.sent'],
    );
    assert.equal(result.state, 'sent', `القناةُ قيّدت ${result.state}: ${result.failureReason}`);
    assert.equal(result.providerMessageId, '42');
    assert.equal(typeof result.egressBytes, 'number');
    const notified = events.find((e) => e.type === 'notification.dispatched');
    assert.equal(notified?.data.state, 'sent', 'قيدُ الإشعارِ يناقضُ `egress.sent`');
  } finally {
    await server.close();
  }
});

test('TG-2: ردُّ `ok: false` من المزوِّدِ `failed` بوصفِه، والخروجُ مقيَّدٌ `egress.sent`', async () => {
  const server = await botApiDouble('not-ok');
  try {
    const chain = compose(server.uri);
    const result = await dispatch(chain);
    const events = await settle(chain);
    assert.equal(server.received.length, 1);
    assert.equal(result.state, 'failed');
    assert.match(String(result.failureReason), /chat not found/u);
    assert.ok(events.some((e) => e.type === 'egress.sent'));
  } finally {
    await server.close();
  }
});

test('TG-3: فشلُ النقلِ بعدَ قيدِ المحاولةِ `EGRESS_TRANSPORT_FAILED` بـ«ربّما وصل» — لا `EGRESS_REFUSED`', async () => {
  const server = await botApiDouble('destroy');
  try {
    const chain = compose(server.uri);
    const result = await dispatch(chain);
    const events = await settle(chain);
    assert.equal(server.received.length, 1, 'الجسمُ لم يصل — الحالةُ ليست «بعدَ المحاولة»');
    const refused = events.find((e) => e.type === 'egress.refused');
    assert.equal(refused?.data.afterAttempt, true);
    assert.equal(result.state, 'failed');
    assert.match(String(result.failureReason), /^EGRESS_TRANSPORT_FAILED/u);
    assert.doesNotMatch(String(result.failureReason), /^EGRESS_REFUSED/u);
    assert.match(
      String(result.failureReason),
      /afterAttempt=true/u,
      'لا يُعلَنُ أنّ الرسالةَ ربّما وصلت',
    );
    // ‏`WL-715` (‏ط-٢): العبارةُ نفسُها في الوسمِ المشترَكِ لا العلامةُ وحدَها.
    assert.match(String(result.failureReason), /ربّما وصلت الرسالة/u);
    // ‏C-5: معرِّفُ المحادثةِ في السببِ هو معرِّفُ قيدِ `egress.attempted` نفسُه — الربطُ بينَ القيدَين وعدٌ في الوثيقة.
    const attempted = events.find((e) => e.type === 'egress.attempted');
    assert.equal(typeof attempted?.data.attemptId, 'string');
    assert.ok(
      String(result.failureReason).includes(`attemptId=${attempted?.data.attemptId}`),
      `معرِّفُ المحاولةِ في السببِ لا يطابقُ قيدَ الخروج: ${result.failureReason}`,
    );
  } finally {
    await server.close();
  }
});

test('TG-4: رفضُ البوابةِ قبلَ النقلِ يبقى `EGRESS_REFUSED` برمزِه، ولا اتّصال', async () => {
  const server = await botApiDouble('ok');
  try {
    const chain = compose(server.uri);
    const result = await chain.dispatcher.dispatch(
      {
        ownerId: chain.identity.ownerId,
        channel: 'telegram_bot',
        subject: 'تمرين',
        body: 'x'.repeat(8192), // فوقَ `maxPayloadBytes`
        sentAtMs: 1_700_000_000_000,
      },
      chain.identity.identityValue,
    );
    const events = await settle(chain);
    assert.equal(server.received.length, 0);
    assert.equal(result.state, 'failed');
    assert.match(String(result.failureReason), /^EGRESS_REFUSED \(EGRESS_PAYLOAD_TOO_LARGE\)/u);
    assert.ok(!events.some((e) => e.type === 'egress.attempted'));
  } finally {
    await server.close();
  }
});

test('TG-5 (حدٌّ مقيس): القناةُ لا تبلغُ Telegram الحقيقيّ — لا تضعُ الرمزَ في الطلبِ أصلاً، فلا تملكُ أن تُوثِّقَ نفسَها (‏`LIVE-93`) — ومعرِّفُ المحادثةِ مُقنَّع', async () => {
  // Bot API يطلبُ الرمزَ في مسارِ العنوان (‏`/bot<token>/sendMessage`)، والبوابةُ تكتبُ `uri` الجهةِ في
  // `egress.attempted`/`egress.sent`. فلا موضعَ للرمزِ اليومَ إلا عنوانُ الجهة — أي السجلّ. هذا عقدُ ربطٍ
  // مفتوحٌ (‏`docs/decisions/WL-701-live-81-composition-contracts.md`، ع-٤) لا يُحَلُّ بتخمين.
  const server = await botApiDouble('ok');
  try {
    const chain = compose(server.uri);
    await dispatch(chain);
    const events = await settle(chain);
    const wire = JSON.stringify(server.received);
    assert.ok(!wire.includes(TEST_ONLY_TOKEN), 'الرمزُ خرجَ في الطلب');
    assert.ok(!JSON.stringify(events).includes(TEST_ONLY_TOKEN), 'الرمزُ كُتِبَ في السجلّ');
    assert.ok(!fs.readFileSync(chain.file, 'utf8').includes(TEST_ONLY_TOKEN));
    // ومعرِّفُ المحادثةِ (‏بياناتُ المالكِ الشخصيّة، م6) لا يُكتَبُ خاماً في أيِّ قيد — قناعُه وحدَه.
    assert.ok(!JSON.stringify(events).includes(TEST_ONLY_CHAT), 'معرِّفُ المحادثةِ كُتِبَ خاماً');
    const notified = events.find((e) => e.type === 'notification.dispatched');
    assert.equal(notified?.data.maskedDestination, '00***00');
  } finally {
    await server.close();
  }
});

test('TG-6: حالةُ 5xx بجسمِ `ok: true` لا تُقرأُ `sent` — النجاحُ حالةٌ 2xx وجسمٌ معاً', async () => {
  const server = await botApiDouble('ok-5xx');
  try {
    const chain = compose(server.uri);
    const result = await dispatch(chain);
    await settle(chain);
    assert.equal(server.received.length, 1);
    assert.equal(result.state, 'failed');
    assert.equal(result.providerMessageId, null);
  } finally {
    await server.close();
  }
});

test('TG-7: ردُّ 200 بجسمِ `ok: false` لا يُقرأُ `sent` — الجسمُ شرطٌ مع الحالة (‏C-5)', async () => {
  const server = await botApiDouble('not-ok-200');
  try {
    const chain = compose(server.uri);
    const result = await dispatch(chain);
    await settle(chain);
    assert.equal(server.received.length, 1);
    assert.equal(result.state, 'failed');
    assert.equal(result.providerMessageId, null);
    assert.match(String(result.failureReason), /not ok/u);
  } finally {
    await server.close();
  }
});

test('TG-8: ردُّ 4xx بجسمِ `ok: true` لا يُقرأُ `sent` — النجاحُ 2xx لا «ما دونَ 500» (‏C-5)', async () => {
  const server = await botApiDouble('ok-4xx');
  try {
    const chain = compose(server.uri);
    const result = await dispatch(chain);
    await settle(chain);
    assert.equal(server.received.length, 1);
    assert.equal(result.state, 'failed');
    assert.equal(result.providerMessageId, null);
  } finally {
    await server.close();
  }
});

/**
 * ‏`LIVE-93` (‏حدٌّ مقيس، مراجعةُ `#705` C-3): Bot API يطلبُ الرمزَ في مسارِ العنوان، ولا موضعَ له اليومَ إلا `uri` الجهة،
 * والبوابةُ تكتبُ `uri` في قيودِ `egress.*` في السجلِّ الإلحاقيِّ المختوم. **هذا الاختبارُ يُثبِتُ العيبَ كما هو** (‏الرمزُ
 * يصلُ السلكَ **ويُكتَبُ** في `egress.attempted`/`egress.sent`)، ولا يُثبِتُ إصلاحاً. ومعيارُ الإغلاقِ في صفِّ `LIVE-93`
 * عكسُه: الرمزُ على السلكِ وغائبٌ عن كلِّ قيدٍ وعن بايتاتِ الملفِّ وعن `failureReason` في مساراتِ النجاحِ والرفضِ و`afterAttempt`.
 * فإن أُصلِحَ العيبُ رسبَ هذا الاختبارُ فيُقلَبُ تأكيدُه ويُغلَقُ الصفّ — لا يُحذَف.
 */
test('TG-9 (حدٌّ مقيس، LIVE-93): الرمزُ في مسارِ `uri` يصلُ السلكَ ويُكتَبُ في `egress.attempted`/`egress.sent` — لا في قيدِ الإشعارِ ولا في النتيجة', async () => {
  // شكلُ رمزِ بوتٍ (‏أرقامٌ ثمّ `:`) بقيمةِ اختبارٍ صريحة — لا رمزٌ حقيقيّ.
  const TOKEN_IN_PATH = '000000:TEST-ONLY-NOT-A-BOT-TOKEN';
  /** @type {Array<{ mode: 'ok' | 'destroy', body: string, wire: number, carrying: string[] }>} */
  const paths = [
    // نجاح: الرمزُ في قيدَي المحاولةِ والإرسال.
    { mode: 'ok', body: 'تمرين', wire: 1, carrying: ['egress.attempted', 'egress.sent'] },
    // ‏`afterAttempt`: في قيدِ المحاولة؛ و`egress.refused` اليومَ بلا `uri`.
    { mode: 'destroy', body: 'تمرين', wire: 1, carrying: ['egress.attempted'] },
    // رفضٌ قبلَ النقل (‏حمولةٌ فوقَ الحدّ): لا سلكَ ولا قيدَ يحملُه.
    { mode: 'ok', body: 'x'.repeat(8192), wire: 0, carrying: [] },
  ];
  for (const { mode, body, wire, carrying: expected } of paths) {
    const server = await botApiDouble(mode);
    try {
      const chain = compose(server.uriWithToken(TOKEN_IN_PATH));
      const result = await chain.dispatcher.dispatch(
        {
          ownerId: chain.identity.ownerId,
          channel: 'telegram_bot',
          subject: 'تمرين',
          body,
          sentAtMs: 1_700_000_000_000,
        },
        chain.identity.identityValue,
      );
      const events = await settle(chain);
      const label = `${mode}/${wire}`;
      assert.equal(server.received.length, wire, label);
      if (wire > 0) {
        assert.equal(
          server.received[0]?.url,
          `/bot${TOKEN_IN_PATH}/sendMessage`,
          `${label}: الرمزُ لم يصلْ في المسار`,
        );
      }
      const carrying = events
        .filter((e) => JSON.stringify(e.data).includes(TOKEN_IN_PATH))
        .map((e) => e.type);
      assert.deepEqual(carrying, expected, `${label}: القيودُ الحاملةُ للرمز`);
      assert.equal(
        fs.readFileSync(chain.file, 'utf8').includes(TOKEN_IN_PATH),
        expected.length > 0,
        `${label}: بايتاتُ الملفّ`,
      );
      assert.ok(
        !JSON.stringify(result).includes(TOKEN_IN_PATH),
        `${label}: الرمزُ في نتيجةِ القناة`,
      );
      assert.ok(
        !String(result.failureReason ?? '').includes(TOKEN_IN_PATH),
        `${label}: الرمزُ في السبب`,
      );
    } finally {
      await server.close();
    }
  }
});

/**
 * ‏`TG-10` (‏الملاحظةُ غيرُ الحاجبةِ في مراجعةِ `#705`، التعليق 7669101866): قراءةُ `detail` و`afterAttempt` و`attemptId`
 * في سببِ فشلِ النقلِ **لا تنادي مُحصِّلاً** — لا على الخطأ، ولا على `detail`، ولا فخَّ `get` في وكيل. قبلَه كانت دعوى
 * «لا مُحصِّل» في `ownValue` غيرَ مقيسة: استبدالُ قراءةِ الوصفِ بـ`target[key]` (‏بـtry/catch أو بدونه) نجا.
 * البوابةُ هنا بديلُ اختبارٍ يرمي `EgressError` حقيقيّاً — الموضوعُ مسارُ `catch` في القناةِ لا البوابة.
 */
test('TG-10: سببُ فشلِ النقلِ يُقرأُ أوصافاً ذاتيّةً — لا مُحصِّلَ يُنادى على الخطأِ ولا على `detail` ولا فخَّ وكيل', async () => {
  let calls = 0;
  const spy = (/** @type {unknown} */ value) => () => {
    calls += 1;
    return value;
  };
  const transportFailed = () =>
    new EgressError('EGRESS_TRANSPORT_FAILED', 'EGRESS_TRANSPORT_FAILED: انقطعَ الردّ', {});

  // (أ) `detail` مُحصِّلٌ ذاتيٌّ على الخطأ؛ (ب) `afterAttempt`/`attemptId` مُحصِّلانِ ذاتيّانِ على `detail`؛
  // (ج) `detail` وكيلٌ فخُّه `get` يُحصي ويرمي؛ (د) صنفٌ فرعيٌّ يُعرِّفُ `get detail` على نموذجِه.
  const accessorDetail = transportFailed();
  Object.defineProperty(accessorDetail, 'detail', {
    get: spy({ afterAttempt: true, attemptId: 'att-from-getter' }),
    configurable: true,
  });
  const accessorFields = transportFailed();
  Object.defineProperty(accessorFields, 'detail', {
    value: Object.defineProperties(
      {},
      {
        afterAttempt: { get: spy(true), enumerable: true },
        attemptId: { get: spy('att-from-getter'), enumerable: true },
      },
    ),
  });
  const proxied = transportFailed();
  Object.defineProperty(proxied, 'detail', {
    value: new Proxy(
      { afterAttempt: true, attemptId: '5d2c6f1a-8b3e-4c7d-9a1f-2e4b6c8d0a13' },
      {
        get() {
          calls += 1;
          throw new Error('فخُّ get نُودي');
        },
      },
    ),
  });
  // المُنشئُ يُسنِدُ `detail`؛ فالمُحصِّلُ والمُعيِّنُ على النموذجِ ولا تُنشأُ خاصّيّةٌ ذاتيّة.
  class GetterDetailError extends EgressError {}
  Object.defineProperty(/** @type {object} */ (GetterDetailError.prototype), 'detail', {
    get() {
      calls += 1;
      return { afterAttempt: true, attemptId: 'att-from-subclass' };
    },
    set(/** @type {unknown} */ _value) {},
  });
  const subclassed = new GetterDetailError(
    'EGRESS_TRANSPORT_FAILED',
    'EGRESS_TRANSPORT_FAILED: انقطعَ الردّ',
    {},
  );

  // الوكيلُ بلا فخِّ `getOwnPropertyDescriptor` يُمرِّرُ وصفَ البياناتِ من هدفِه، فيُقرأُ — والمقيسُ أنّ فخَّ `get` لا يُنادى.
  const PLAIN =
    'EGRESS_TRANSPORT_FAILED (afterAttempt=false): EGRESS_TRANSPORT_FAILED: انقطعَ الردّ';
  for (const [label, error, expected] of /** @type {Array<[string, unknown, string]>} */ ([
    ['مُحصِّلُ detail', accessorDetail, PLAIN],
    ['مُحصِّلا الحقلَين', accessorFields, PLAIN],
    [
      'فخُّ وكيل',
      proxied,
      'EGRESS_TRANSPORT_FAILED (afterAttempt=true, attemptId=5d2c6f1a-8b3e-4c7d-9a1f-2e4b6c8d0a13؛ ربّما وصلت الرسالة): EGRESS_TRANSPORT_FAILED: انقطعَ الردّ',
    ],
    ['صنفٌ فرعيّ', subclassed, PLAIN],
  ])) {
    calls = 0;
    const channel = TelegramBotChannel({
      getToken: () => TEST_ONLY_TOKEN,
      egressGate: /** @type {any} */ ({
        async send() {
          throw error;
        },
      }),
      actor: minister(),
    });
    const result = await channel.send(
      {
        ownerId: 'owner:test-only',
        channel: 'telegram_bot',
        subject: 'تمرين',
        body: 'رسالةُ تركيبٍ للاختبار',
        sentAtMs: 1_700_000_000_000,
      },
      TEST_ONLY_CHAT,
    );
    assert.equal(calls, 0, `${label}: نُودي مُحصِّلٌ ${calls} مرّة`);
    assert.equal(result.state, 'failed', label);
    assert.equal(result.failureReason, expected, label);
  }
});

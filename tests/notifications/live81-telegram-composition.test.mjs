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
import { createHash } from 'node:crypto';

/**
 * ‏`WL-751` (‏XV-08): الصيغةُ المتوقَّعةُ للعنوانِ في القيد — الأصلُ وبصمةُ SHA-256 مقتطَعةٌ لما بعدَه —
 * تُحسَبُ هنا مستقلّةً عن البوابة.
 * @param {string} raw
 */
function expectedLoggedUri(raw) {
  const parsed = new URL(raw);
  const rest = `${parsed.pathname}${parsed.search}${parsed.hash}`;
  return `${parsed.origin}/…#sha256:${createHash('sha256').update(rest, 'utf8').digest('hex').slice(0, 16)}`;
}

const TMP = registerTmpRoot(fs.mkdtempSync(path.join(os.tmpdir(), 'live81-telegram-')));
const TLS = issueMaterial(TMP, 'live81-telegram');
const TEST_ONLY_TOKEN = 'TEST-ONLY-NOT-A-BOT-TOKEN';
// ‏`LIVE-93`: شكلُ رمزِ Bot API بقيمةِ اختبارٍ صريحة — لا رمزَ حقيقيّاً. والاسمُ يطابقُ صيغةَ العلامة.
const TEST_ONLY_BOT_TOKEN = '000000:TEST-ONLY-NOT-A-BOT-TOKEN';
const TEST_ONLY_SECRET_NAME = 'TELEGRAM_BOT_TOKEN';
const TEST_ONLY_SECRET_REF = `__XUUX-SECRET_${TEST_ONLY_SECRET_NAME}__`;
// أصفارٌ: معرِّفٌ لا يوجدُ في Telegram، وشكلُه يجتازُ `TELEGRAM_CHAT_RE` (‏أرقامٌ وحدَها).
const TEST_ONLY_CHAT = '000000000000';
const TELEGRAM_DESTINATION = 'telegram-api';
const APPROVED_LINE = "value: ['federation:audit-mirror', 'federation:archive']";

/**
 * مزوِّدُ سرٍّ بديلُ اختبار: يُعيدُ القيمةَ للاسمِ المتوقَّعِ وحدَه، ولا يقرأُ شيئاً من البيئة.
 * @param {unknown} value
 */
function testSecretResolver(value) {
  return {
    /** @param {string} name */
    read: (name) => (name === TEST_ONLY_SECRET_NAME ? value : null),
  };
}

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
 * و`echo-path` يردُّ 400 بوصفٍ يحملُ المسارَ المطلوبَ كما وصل (صدى صفحةِ خطأٍ)، و`echo-path-encoded`
 * يردُّ الوصفَ مُرمَّزاً بـ`encodeURIComponent` — لقياسِ حجبِ القيمةِ المحلولةِ من نصِّ الردِّ (‏`LIVE-93`/م-١).
 * @param {'ok' | 'not-ok' | 'destroy' | 'ok-5xx' | 'ok-4xx' | 'not-ok-200' | 'echo-path' | 'echo-path-encoded' | 'echo-path-lower' | 'echo-path-json' | 'echo-path-json-upper' | 'echo-path-html' | 'echo-path-colon' | 'echo-path-html-hex' | 'echo-path-html-hex-upper' | 'echo-path-html-padded' | 'echo-path-double' | 'echo-path-jshex' | 'echo-path-tail' | 'echo-path-head'} mode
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
        } else if (mode.startsWith('echo-path')) {
          const raw = String(request.url ?? '');
          const echoes = {
            'echo-path': raw,
            'echo-path-encoded': encodeURIComponent(raw),
            // ‏`F-04`: ترميزٌ بحروفٍ صغيرةٍ — `encodeURIComponent` يُخرِجُ كبيرةً وحدَها.
            'echo-path-lower': encodeURIComponent(raw).replace(/%[0-9A-F]{2}/gu, (h) =>
              h.toLowerCase(),
            ),
            // ‏`F-04`: تهريبُ JSON لمحرفِ `:` بحروفٍ صغيرةٍ وكبيرة.
            'echo-path-json': raw.replace(/:/gu, '\u003a'),
            'echo-path-json-upper': raw.replace(/:/gu, '\u003A'),
            // ‏`F-04`: مرجعُ HTML رقميٌّ ومسمّى.
            'echo-path-html': raw.replace(/:/gu, '&#58;'),
            'echo-path-colon': raw.replace(/:/gu, '&colon;'),
            // ‏`F-04`: مرجعُ HTML ستَّ عشريٌّ بحالتَيه، وعشريٌّ محشوٌّ.
            'echo-path-html-hex': raw.replace(/:/gu, '&#x3a;'),
            'echo-path-html-hex-upper': raw.replace(/:/gu, '&#x3A;'),
            'echo-path-html-padded': raw.replace(/:/gu, '&#058;'),
            // ‏`F-04`: ترميزٌ مزدوجٌ للفاصل، وتهريبُ JavaScript.
            'echo-path-double': raw.replace(/:/gu, '%253A'),
            'echo-path-jshex': raw.replace(/:/gu, String.fromCharCode(92) + 'x3a'),
            // ‏`F-04`: الخادمُ يُعيدُ ما بعدَ `:` وحدَه — المكوِّنُ الحسّاسُ بلا فاصلٍ يُطابِقُ السرَّ.
            'echo-path-tail': raw.slice(raw.lastIndexOf(':') + 1),
            // ‏`F-04` (‏حدُّ المكوِّن): ما قبلَ `:` وحدَه — المكوِّنُ الأوّلُ بلا فاصل.
            'echo-path-head': raw.slice(0, raw.indexOf(':')),
          };
          const echoed = /** @type {Record<string, string>} */ (echoes)[mode] ?? raw;
          response.writeHead(400, { 'content-type': 'application/json' });
          response.end(
            JSON.stringify({
              ok: false,
              error_code: 400,
              description: `Bad Request: no endpoint ${echoed}`,
            }),
          );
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
    /** علامةُ سرٍّ في المسارِ بدلَ الرمزِ — ما يُسجَّلُ في `egress.*` ولا يحملُ السرّ. @param {string} ref */
    uriWithSecretRef: (ref) => `https://127.0.0.1:${port}/bot${ref}/sendMessage`,
    /** علامةُ سرٍّ خارجَ المسارِ (في الاستعلام) — يجب أن تُرفَضَ لا أن تُحَلَّ. @param {string} ref */
    uriWithSecretInQuery: (ref) => `https://127.0.0.1:${port}/sendMessage?token=${ref}`,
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
 * @param {{ secretResolver?: { read: (name: string) => unknown } | null }} [options]
 */
function compose(uri, options = {}) {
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
    transport: createHttpsEgressTransport({
      timeoutMs: 2000,
      secretResolver: /** @type {any} */ (options.secretResolver ?? null),
    }),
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
  return { file, persistent, audit, gate, dispatcher, identity };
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
 * ‏`LIVE-93` (‏`WL-734`): الرمزُ لا يُوضَعُ في `uri` الجهةِ المسجَّلة — البوابةُ تكتبُ `uri` حرفيّاً في
 * `egress.attempted`/`egress.sent` — بل يُوضَعُ فيها **علامةُ سرٍّ** (`__XUUX-SECRET_<NAME>__`)، ويحلُّها
 * الناقلُ عندَ الإرسالِ من مزوِّدٍ محقونٍ من جذرِ التركيب. فهذه الاختباراتُ تُثبِتُ الضمانَ: الرمزُ يصلُ
 * السلكَ، وغائبٌ عن كلِّ قيدٍ وعن بايتاتِ الملفِّ وعن نتيجةِ القناةِ وسببِها — في النجاحِ والرفضِ و
 * `afterAttempt` وصدى صفحةِ خطأٍ تردُّ المسار.
 */
test('TG-9 (ضمان، LIVE-93): الرمزُ يُحلُّ من علامةِ مسارٍ سرّيّةٍ — يصلُ السلكَ وغائبٌ عن كلِّ قيدٍ وبايتٍ وسبب', async () => {
  /** @type {Array<{ mode: 'ok' | 'destroy' | 'echo-path' | 'echo-path-encoded' | 'echo-path-lower' | 'echo-path-json' | 'echo-path-json-upper' | 'echo-path-html' | 'echo-path-colon' | 'echo-path-html-hex' | 'echo-path-html-hex-upper' | 'echo-path-html-padded' | 'echo-path-double' | 'echo-path-jshex' | 'echo-path-tail', body: string, wire: number, state: 'sent' | 'failed', recorded: string[] }>} */
  const paths = [
    // نجاح: قيدا المحاولة والإرسال يحملان العلامة لا الرمز.
    {
      mode: 'ok',
      body: 'تمرين',
      wire: 1,
      state: 'sent',
      recorded: ['egress.attempted', 'egress.sent'],
    },
    // afterAttempt: قيد المحاولة وحده، والرفض بعدها.
    { mode: 'destroy', body: 'تمرين', wire: 1, state: 'failed', recorded: ['egress.attempted'] },
    // رفض قبل النقل (حمولة فوق الحدّ): لا سلك ولا قيد محاولة.
    { mode: 'ok', body: 'x'.repeat(8192), wire: 0, state: 'failed', recorded: [] },
    // صدى صفحة خطأ تحمل المسار الخام: الحجب في الناقل قبل أن تبلغ القناة.
    {
      mode: 'echo-path',
      body: 'تمرين',
      wire: 1,
      state: 'failed',
      recorded: ['egress.attempted', 'egress.sent'],
    },
    // والصدى المرمَّز بـencodeURIComponent: `:` قد يُرمَّز، فالحجب يشمل الشكلين.
    {
      mode: 'echo-path-encoded',
      body: 'تمرين',
      wire: 1,
      state: 'failed',
      recorded: ['egress.attempted', 'egress.sent'],
    },
    // ‏`F-04`: كلُّ شكلٍ آخرَ يمكنُ أن يظهرَ به `:` في نصٍّ يُعادُ إلينا — والسرُّ غائبٌ عن الكلّ.
    {
      mode: 'echo-path-lower',
      body: 'تمرين',
      wire: 1,
      state: 'failed',
      recorded: ['egress.attempted', 'egress.sent'],
    },
    {
      mode: 'echo-path-json',
      body: 'تمرين',
      wire: 1,
      state: 'failed',
      recorded: ['egress.attempted', 'egress.sent'],
    },
    {
      mode: 'echo-path-json-upper',
      body: 'تمرين',
      wire: 1,
      state: 'failed',
      recorded: ['egress.attempted', 'egress.sent'],
    },
    {
      mode: 'echo-path-html',
      body: 'تمرين',
      wire: 1,
      state: 'failed',
      recorded: ['egress.attempted', 'egress.sent'],
    },
    {
      mode: 'echo-path-colon',
      body: 'تمرين',
      wire: 1,
      state: 'failed',
      recorded: ['egress.attempted', 'egress.sent'],
    },
    .../** @type {const} */ ([
      'echo-path-html-hex',
      'echo-path-html-hex-upper',
      'echo-path-html-padded',
      'echo-path-double',
      'echo-path-jshex',
      'echo-path-tail',
    ]).map((mode) => ({
      mode,
      body: 'تمرين',
      wire: 1,
      state: /** @type {const} */ ('failed'),
      recorded: ['egress.attempted', 'egress.sent'],
    })),
  ];
  for (const { mode, body, wire, state, recorded } of paths) {
    const server = await botApiDouble(mode);
    try {
      const refUri = server.uriWithSecretRef(TEST_ONLY_SECRET_REF);
      const chain = compose(refUri, { secretResolver: testSecretResolver(TEST_ONLY_BOT_TOKEN) });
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
          `/bot${TEST_ONLY_BOT_TOKEN}/sendMessage`,
          `${label}: الرمزُ لم يصلْ في المسار`,
        );
        assert.ok(
          !String(server.received[0]?.url).includes('__XUUX-SECRET_'),
          `${label}: العلامةُ وصلت السلكَ بلا حلّ`,
        );
      }
      const egressTypes = events
        .map((e) => e.type)
        .filter((t) => t === 'egress.attempted' || t === 'egress.sent');
      assert.deepEqual(egressTypes, recorded, `${label}: قيودُ المحاولةِ والإرسال`);
      // الحضور: العنوانُ في القيدِ صيغةُ الشكلِ المسجَّلِ بالعلامة (‏الأصلُ وبصمتُه، `WL-751`) — لا المحلول.
      for (const type of recorded) {
        const event = events.find((e) => e.type === type);
        assert.equal(
          event?.data.uri,
          expectedLoggedUri(refUri),
          `${label}: ${type} لا يحملُ الشكلَ المسجَّلَ بالعلامة`,
        );
      }
      // الغياب: الرمزُ في أيِّ قيدٍ أو بايتِ ملفٍّ أو نتيجةٍ أو سببٍ.
      const surface = [
        JSON.stringify(events),
        fs.readFileSync(chain.file, 'utf8'),
        JSON.stringify(result),
        String(result.failureReason ?? ''),
      ].join('\n');
      assert.ok(
        !surface.includes(TEST_ONLY_BOT_TOKEN),
        `${label}: الرمزُ ظهرَ في قيدٍ أو ملفٍّ أو نتيجة`,
      );
      assert.ok(
        !surface.includes(encodeURIComponent(TEST_ONLY_BOT_TOKEN)),
        `${label}: الرمزُ المرمَّزُ ظهرَ في قيدٍ أو ملفٍّ أو نتيجة`,
      );
      // ‏`F-04`: كلُّ شكلٍ يُعيدُ به الخادمُ السرَّ يجبُ أن يكونَ محجوباً — لا الخامُ
      // و`encodeURIComponent` وحدَهما. والمُولِّدُ هنا مستقلٌّ عن الشيفرةِ المقيسة.
      const secretForms = {
        'ترميزٌ بحروفٍ صغيرة': encodeURIComponent(TEST_ONLY_BOT_TOKEN).replace(
          /%[0-9A-F]{2}/gu,
          (hex) => hex.toLowerCase(),
        ),
        'تهريبُ JSON صغير': TEST_ONLY_BOT_TOKEN.replace(/:/gu, '\\u003a'),
        'تهريبُ JSON كبير': TEST_ONLY_BOT_TOKEN.replace(/:/gu, '\\u003A'),
        'مرجعُ HTML رقميّ': TEST_ONLY_BOT_TOKEN.replace(/:/gu, '&#58;'),
        'مرجعُ HTML مسمّى': TEST_ONLY_BOT_TOKEN.replace(/:/gu, '&colon;'),
        'مرجعُ HTML ستَّ عشريٌّ صغير': TEST_ONLY_BOT_TOKEN.replace(/:/gu, '&#x3a;'),
        'مرجعُ HTML ستَّ عشريٌّ كبير': TEST_ONLY_BOT_TOKEN.replace(/:/gu, '&#x3A;'),
        'مرجعُ HTML عشريٌّ محشوّ': TEST_ONLY_BOT_TOKEN.replace(/:/gu, '&#058;'),
        'ترميزٌ مزدوجٌ للفاصل': TEST_ONLY_BOT_TOKEN.replace(/:/gu, '%253A'),
        'تهريبُ JavaScript': TEST_ONLY_BOT_TOKEN.replace(/:/gu, String.fromCharCode(92) + 'x3a'),
        'المكوِّنُ الحسّاسُ وحدَه': TEST_ONLY_BOT_TOKEN.slice(TEST_ONLY_BOT_TOKEN.indexOf(':') + 1),
      };
      for (const [formName, form] of Object.entries(secretForms)) {
        assert.ok(!surface.includes(form), `${label}: الرمزُ ظهرَ بشكلِ «${formName}»`);
      }
      assert.equal(result.state, state, `${label}: حالةُ القناة`);
    } finally {
      await server.close();
    }
  }
});

/**
 * ‏`F-04` (‏حدُّ المكوِّنِ المستقلّ، مراجعةُ `f627ddbd`): سرٌّ مكوِّناه أقصرُ من 12 محرفاً (‏`svcuser1` ثمانيةٌ
 * و`Pa55word_x1` أحدَ عشر) يُعادُ كلُّ مكوِّنٍ منه وحدَه في صدى الخادم. الحجبُ يعرفُ السرَّ كاملاً بكلِّ صيغِ
 * فاصلِه، لكنّ المكوِّنَ وحدَه لا يُطابقُها؛ فيُحجَبُ مستقلاً من أربعةِ محارف (‏حدُّ `redactHeaderValues`).
 * @param {string} secret
 * @param {'echo-path-tail' | 'echo-path-head' | 'echo-path-html-hex'} mode
 */
async function dispatchWithEcho(secret, mode) {
  const server = await botApiDouble(mode);
  try {
    const chain = compose(server.uriWithSecretRef(TEST_ONLY_SECRET_REF), {
      secretResolver: testSecretResolver(secret),
    });
    const result = await chain.dispatcher.dispatch(
      {
        ownerId: chain.identity.ownerId,
        channel: 'telegram_bot',
        subject: 'تمرين',
        body: 'تمرين',
        sentAtMs: 1_700_000_000_000,
      },
      chain.identity.identityValue,
    );
    const events = await settle(chain);
    assert.equal(server.received.length, 1, `${mode}: لم يصلِ الطلبُ السلك`);
    assert.equal(
      server.received[0]?.url,
      `/bot${secret}/sendMessage`,
      `${mode}: السرُّ لم يصلْ في المسار`,
    );
    assert.equal(result.state, 'failed', `${mode}: حالةُ القناة`);
    const surface = [
      JSON.stringify(events),
      fs.readFileSync(chain.file, 'utf8'),
      JSON.stringify(result),
      String(result.failureReason ?? ''),
    ].join('\n');
    return { surface, result };
  } finally {
    await server.close();
  }
}

for (const mode of /** @type {const} */ ([
  'echo-path-tail',
  'echo-path-head',
  'echo-path-html-hex',
])) {
  test(`TG-9F-1 (F-04): مكوِّنا السرِّ \`svcuser1\` و\`Pa55word_x1\` (‏دونَ 12 محرفاً) محجوبانِ في الصدى — ${mode}`, async () => {
    const secret = 'svcuser1:Pa55word_x1'; // secret-scan:allow
    const { surface } = await dispatchWithEcho(secret, mode);
    for (const part of ['svcuser1', 'Pa55word_x1', secret]) {
      assert.ok(!surface.includes(part), `${mode}: \`${part}\` ظهرَ في قيدٍ أو ملفٍّ أو نتيجة`);
    }
  });
}

test('TG-9F-2 (F-04، الحدّ): مكوِّنٌ من أربعةِ محارفَ يُحجَبُ وحدَه، ومن ثلاثةٍ لا يُحجَبُ وحدَه (‏حدٌّ معلَن)', async () => {
  // أربعةٌ: الحدُّ نفسُه، فالمكوِّنُ الأوّلُ وحدَه محجوب.
  const four = await dispatchWithEcho('wq7z:Pa55word_x1', 'echo-path-head');
  assert.ok(!four.surface.includes('wq7z'), 'مكوِّنٌ من أربعةِ محارفَ ظهرَ في الصدى');
  // ثلاثةٌ: دونَ الحدّ، فالمكوِّنُ الأوّلُ وحدَه يبقى — والسرُّ كاملاً والمكوِّنُ الطويلُ محجوبان.
  // هذا حدٌّ معلَنٌ لا ضمان: مكوِّنٌ دونَ أربعةِ محارفَ لا يُحجَبُ مستقلاً، خشيةَ حجبِ نصٍّ عامّ.
  const three = await dispatchWithEcho('wq7:Pa55word_x1', 'echo-path-head');
  assert.ok(
    three.surface.includes('/botwq7'),
    'المكوِّنُ القصيرُ حُجِبَ (‏الحدُّ تغيَّرَ بلا قياس)',
  );
  assert.ok(!three.surface.includes('Pa55word_x1'), 'المكوِّنُ الطويلُ ظهرَ في الصدى');
});

test('TG-9F-3 (F-04، لا حجبَ غيرَ مقصود): نصُّ الخطأِ العامُّ حولَ المكوِّنِ المحجوبِ يبقى', async () => {
  const { surface } = await dispatchWithEcho('svcuser1:Pa55word_x1', 'echo-path-tail');
  // ما بعدَ `:` محجوب، وما سواه من وصفِ الخادمِ (‏«no endpoint» و`/sendMessage`) يبقى كما هو.
  assert.ok(surface.includes('no endpoint'), 'الحجبُ أكلَ نصّاً عامّاً');
  assert.ok(surface.includes('/sendMessage'), 'الحجبُ أكلَ بقيّةَ المسار');
});

/** ‏`F-04`: ترميزٌ متكرّرٌ `rounds` مرّةً — يقيسُ فكَّ الترميزِ إلى نقطةٍ ثابتة. */
/**
 * @param {string} value
 * @param {number} rounds
 * @returns {string}
 */
function encodeTimes(value, rounds) {
  let out = value;
  for (let index = 0; index < rounds; index += 1) out = encodeURIComponent(out);
  return out;
}

/**
 * ‏`TG-9R` (‏`LIVE-93`، مراجعةُ `f627ddbd`): كلُّ شكلٍ اختبارٌ مسمّىً مستقلّ (‏`TG-9R-NN`)، فيُعرَفُ من
 * اسمِ الراسبِ أيُّ شكلٍ مرَّ، وتستهدفُ الطفرةُ شكلاً بعينِه. ومُشغِّلُ الطفراتِ يطابقُ `TG-9R\b`،
 * فالبادئةُ وحدَها تعني «أيَّ حالةٍ من `TG-9R`».
 * @type {Array<[string, string, (server: { uri: string, uriWithToken: (token: string) => string }) => string]>}
 */
const TG9R_CASES = [
  // عنوانٌ لا يُحلُّه `URL` (‏مخطَّطٌ ناقصٌ أو فراغٌ) يُفحَصُ خامّاً أيضاً (B2).
  ['01', 'عنوانٌ بلا مخطَّط', () => `api.telegram.org/bot${TEST_ONLY_BOT_TOKEN}/sendMessage`],
  [
    '02',
    'مخطَّطٌ بلا نقطتَين',
    () => `https//api.telegram.org/bot${TEST_ONLY_BOT_TOKEN}/sendMessage`,
  ],
  ['03', 'فراغٌ في أوّلِه', () => ` api.telegram.org/bot${TEST_ONLY_BOT_TOKEN}/sendMessage`],
  [
    '04',
    'فراغٌ قبلَ المسار',
    () => `https://api.telegram.org /bot${TEST_ONLY_BOT_TOKEN}/sendMessage`,
  ],
  // الشكلُ المباشر.
  ['05', 'الشكلُ المباشر', (s) => s.uriWithToken(TEST_ONLY_BOT_TOKEN)],
  // حالةُ `bot` لا تُخفي المسارَ.
  [
    '06',
    '`BoT` بحالةٍ مختلطة',
    (s) => s.uri.replace('/sendMessage', `/BoT${TEST_ONLY_BOT_TOKEN}/sendMessage`),
  ],
  // `%3A` هو النقطتانِ نفسُهما وظيفيّاً.
  [
    '07',
    '`%3A` بدلَ النقطتَين',
    (s) =>
      s.uri.replace('/sendMessage', `/bot${encodeURIComponent(TEST_ONLY_BOT_TOKEN)}/sendMessage`),
  ],
  // المسارُ المُطبَّعُ يُخفي `..`، لكنّ `uri` المسجَّلَ يبقى حاملاً الرمز (‏حاجبُ مراجعةِ التنفيذ B1).
  [
    '08',
    '`..` بعدَ الرمز',
    (s) => s.uri.replace('/sendMessage', `/bot${TEST_ONLY_BOT_TOKEN}/../sendMessage`),
  ],
  [
    '09',
    '`%2e%2e` بعدَ الرمز',
    (s) => s.uri.replace('/sendMessage', `/bot${TEST_ONLY_BOT_TOKEN}/%2e%2e/sendMessage`),
  ],
  [
    '10',
    '`.%2e` بعدَ الرمز',
    (s) => s.uri.replace('/sendMessage', `/bot${TEST_ONLY_BOT_TOKEN}/.%2e/sendMessage`),
  ],
  // مقطعٌ مجاورٌ بترميزٍ غيرِ صالحٍ لا يُسقِطُ فحصَ المقاطعِ الأخرى.
  [
    '11',
    'مقطعٌ مجاورٌ `%ZZ`',
    (s) =>
      s.uri.replace(
        '/sendMessage',
        `/bot${encodeURIComponent(TEST_ONLY_BOT_TOKEN)}/%ZZ/sendMessage`,
      ),
  ],
  // ترميزٌ مزدوجٌ للنقطتينِ لا يراه النمطُ الخامُّ؛ يفكُّه فحصُ المسارِ مرّتَين.
  [
    '12',
    'ترميزٌ مزدوج',
    (s) =>
      s.uri.replace(
        '/sendMessage',
        `/bot${encodeURIComponent(encodeURIComponent(TEST_ONLY_BOT_TOKEN))}/sendMessage`,
      ),
  ],
  // ‏`F-04`: ترميزٌ متكرّرٌ أربعاً وستّاً — جولتانِ لا تكفيانِ، والفكُّ إلى نقطةٍ ثابتةٍ يكفي.
  [
    '13',
    'ترميزٌ أربعَ مرّات',
    (s) => s.uri.replace('/sendMessage', `/bot${encodeTimes(TEST_ONLY_BOT_TOKEN, 4)}/sendMessage`),
  ],
  [
    '14',
    'ترميزٌ ستَّ مرّات',
    (s) => s.uri.replace('/sendMessage', `/bot${encodeTimes(TEST_ONLY_BOT_TOKEN, 6)}/sendMessage`),
  ],
  // ‏`F-04`: تسعُ مرّاتٍ تتجاوزُ حدَّ الثمانِ جولاتٍ، فيُرفَضُ احتياطاً (فشلٌ مُغلَق) بدلَ تمريرٍ أعمى.
  [
    '15',
    'ترميزٌ تسعَ مرّات (‏فشلٌ مُغلَق)',
    (s) => s.uri.replace('/sendMessage', `/bot${encodeTimes(TEST_ONLY_BOT_TOKEN, 9)}/sendMessage`),
  ],
  // حدُّ الرمزِ ليس شرطةً فقط: استعلامٌ أو جزءٌ أو معاملُ مسارٍ أو مستخدمٌ أو `%2F` (R5).
  ['16', 'في الاستعلام', (s) => s.uri + `?token=bot${TEST_ONLY_BOT_TOKEN}&y=1`],
  ['17', 'في الجزء', (s) => s.uri + `#bot${TEST_ONLY_BOT_TOKEN}`],
  [
    '18',
    'معاملُ مسار',
    (s) => s.uri.replace('/sendMessage', `/sendMessage;bot${TEST_ONLY_BOT_TOKEN}`),
  ],
  [
    '19',
    'كلمةُ مرورِ المستخدم',
    (s) => s.uri.replace('https://', `https://user:bot${TEST_ONLY_BOT_TOKEN}@`),
  ],
  [
    '20',
    'بعدَ `=` في المسار',
    (s) => s.uri.replace('/sendMessage', `/x=bot${TEST_ONLY_BOT_TOKEN}`),
  ],
  ['21', 'بعدَ `%2F` في الاستعلام', (s) => s.uri + `?x=%2Fbot${TEST_ONLY_BOT_TOKEN}`],
  // فاصلٌ مُرمَّزٌ قبل الرمزِ يفكُّه فحصُ `uri` كاملاً (R6).
  ['22', 'بعدَ `%3D`', (s) => s.uri + `?x%3Dbot${TEST_ONLY_BOT_TOKEN}`],
  ['23', 'بعدَ `%2E`', (s) => s.uri + `?a=%2Ebot${TEST_ONLY_BOT_TOKEN}`],
  // الشرطةُ الخلفيّةُ تفصلُ مساراً عند `URL`، والاستعلامُ والجزءُ والمستخدمُ تُسجَّلُ كما هي (R1/R3).
  [
    '24',
    'شرطةٌ خلفيّة',
    (s) => s.uri.replace('/sendMessage', `\\bot${TEST_ONLY_BOT_TOKEN}\\..\\sendMessage`),
  ],
  ['25', '`/bot` في الاستعلام', (s) => s.uri + `?x=/bot${TEST_ONLY_BOT_TOKEN}`],
  ['26', '`/bot` في الجزء', (s) => s.uri + `#/bot${TEST_ONLY_BOT_TOKEN}`],
  ['27', 'اسمُ المستخدم', (s) => s.uri.replace('https://', `https://bot${TEST_ONLY_BOT_TOKEN}@`)],
  // `%3A` في مقطعٍ يحملُ ترميزاً غيرَ صالحٍ لا يُسقِطُ فحصَ الخامِّ (R2).
  [
    '28',
    '`%3A` ثمّ `%ZZ` في المقطع',
    (s) =>
      s.uri.replace(
        '/sendMessage',
        `/bot${encodeURIComponent(TEST_ONLY_BOT_TOKEN)}%ZZ/sendMessage`,
      ),
  ],
  // ‏`F-001` (مراجعةُ 2026-12-22): ترميزٌ معطوبٌ في المقطعِ نفسه يجب ألّا يُسقِطَ الفحص.
  [
    '29',
    'مزدوجٌ ثمّ `%ZZ`',
    (s) =>
      s.uri.replace('/sendMessage', `/bot${encodeTimes(TEST_ONLY_BOT_TOKEN, 2)}%ZZ/sendMessage`),
  ],
  [
    '30',
    'مزدوجٌ ثمّ `%` منفردة',
    (s) => s.uri.replace('/sendMessage', `/bot${encodeTimes(TEST_ONLY_BOT_TOKEN, 2)}%/sendMessage`),
  ],
  [
    '31',
    'مزدوجٌ ثمّ `%FF`',
    (s) =>
      s.uri.replace('/sendMessage', `/bot${encodeTimes(TEST_ONLY_BOT_TOKEN, 2)}%FF/sendMessage`),
  ],
  [
    '32',
    'مزدوجٌ بلا مخطَّط',
    () => `api.telegram.org/bot${encodeTimes(TEST_ONLY_BOT_TOKEN, 2)}/sendMessage`,
  ],
  // مراجعةُ `f627ddbd` (طفرةُ فرعِ `Buffer` الناجية): `%3A` **ملاصقٌ** لـ`%FF` فيقعانِ في دفعةِ بايتاتٍ واحدة
  // لا يفكُّها `decodeURIComponent`؛ فإن لم يُقرَأْ البايتُ الصالحُ منها بقيَت النقطتانِ مُرمَّزتَين.
  [
    '33',
    '`%3A` ملاصقٌ لـ`%FF` (‏فرعُ `Buffer`)',
    (s) =>
      s.uri.replace(
        '/sendMessage',
        `/${TEST_ONLY_BOT_TOKEN.replace(/^(\d+):/u, 'bot$1%3A%FF')}/sendMessage`,
      ),
  ],
  [
    '34',
    '`%3A` ملاصقٌ لـ`%FF` بلا مخطَّط',
    () => `api.telegram.org/${TEST_ONLY_BOT_TOKEN.replace(/^(\d+):/u, 'bot$1%3A%FF')}/sendMessage`,
  ],
  // مراجعةُ `f627ddbd` (R-1): `URL` يحذفُ الجدولةَ وفواصلَ الأسطرِ قبلَ التحليل، فالمحلولُ يرى الرمزَ متّصلاً؛
  // أمّا العنوانُ غيرُ القابلِ للحلِّ فيُسجَّلُ خامّاً والرمزُ فيه مقطوعٌ بها — فيُفحَصُ بعدَ حذفِها أيضاً.
  [
    '35',
    'جدولةٌ داخلَ الرمزِ بلا مخطَّط (‏R-1)',
    () => `api.telegram.org/${TEST_ONLY_BOT_TOKEN.replace(/^(\d{3})/u, 'bot$1\t')}/sendMessage`,
  ],
  [
    '36',
    'سطرٌ جديدٌ قبلَ النقطتَين بلا مخطَّط (‏R-1)',
    () => `api.telegram.org/bot${TEST_ONLY_BOT_TOKEN.replace(/:/u, '\n:')}/sendMessage`,
  ],
  [
    '37',
    'إرجاعُ عربةٍ قبلَ النقطتَين بلا مخطَّط (‏R-1)',
    () => `api.telegram.org/bot${TEST_ONLY_BOT_TOKEN.replace(/:/u, '\r:')}/sendMessage`,
  ],
  [
    '38',
    'جدولةٌ داخلَ الرمزِ في عنوانٍ محلول (‏R-1)',
    (s) =>
      s.uri.replace(
        '/sendMessage',
        `/${TEST_ONLY_BOT_TOKEN.replace(/^(\d{3})/u, 'bot$1\t')}/sendMessage`,
      ),
  ],
  // ‏`WL-741`: الحروفُ الصغيرةُ في ترميزِ النقطتَين (‏`%3a`) و(‏`%253a`) حالتانِ مستقلّتان — `encodeURIComponent`
  // يُخرِجُ الكبيرةَ وحدَها فلم تكن الصغيرةُ مُختبَرةً في المسارِ (‏بل في الصدى `echo-path-lower` وحدَه).
  [
    '39',
    '`%3a` بحروفٍ صغيرة',
    (s) =>
      s.uri.replace('/sendMessage', `/bot${TEST_ONLY_BOT_TOKEN.replace(':', '%3a')}/sendMessage`),
  ],
  [
    '40',
    '`%253a` مزدوجٌ بحروفٍ صغيرة',
    (s) =>
      s.uri.replace('/sendMessage', `/bot${TEST_ONLY_BOT_TOKEN.replace(':', '%253a')}/sendMessage`),
  ],
  [
    '41',
    '`%3a` صغيرةٌ بلا مخطَّط',
    () => `api.telegram.org/bot${TEST_ONLY_BOT_TOKEN.replace(':', '%3a')}/sendMessage`,
  ],
  // ‏`F-04b` (‏`WL-749`، تقريرُ الاستلام 2026-12-24): أشكالُ النقطتَين غيرُ المئويّةِ كانت تُقبَلُ فيُسجَّلُ ذيلُ
  // الرمزِ في `egress.attempted`/`egress.sent` ويبلغُ `\x3a` السلك. كلُّ شكلٍ في المسارِ وبلا مخطَّط.
  [
    '42',
    '`&#x3a;` مرجعُ كيانٍ سداسيٌّ صغير',
    (s) =>
      s.uri.replace(
        '/sendMessage',
        `/bot${TEST_ONLY_BOT_TOKEN.replace(':', '&#x3a;')}/sendMessage`,
      ),
  ],
  [
    '43',
    '`&#x3A;` مرجعُ كيانٍ سداسيٌّ كبير',
    (s) =>
      s.uri.replace(
        '/sendMessage',
        `/bot${TEST_ONLY_BOT_TOKEN.replace(':', '&#x3A;')}/sendMessage`,
      ),
  ],
  [
    '44',
    '`&#058;` مرجعُ كيانٍ عشريٌّ بصفرٍ بادئ',
    (s) =>
      s.uri.replace(
        '/sendMessage',
        `/bot${TEST_ONLY_BOT_TOKEN.replace(':', '&#058;')}/sendMessage`,
      ),
  ],
  [
    '45',
    '`&#58;` مرجعُ كيانٍ عشريّ',
    (s) =>
      s.uri.replace('/sendMessage', `/bot${TEST_ONLY_BOT_TOKEN.replace(':', '&#58;')}/sendMessage`),
  ],
  [
    '46',
    '`\\x3a` هروبٌ سداسيّ',
    (s) =>
      s.uri.replace('/sendMessage', `/bot${TEST_ONLY_BOT_TOKEN.replace(':', '\\x3a')}/sendMessage`),
  ],
  [
    '47',
    '`\\u003a` هروبُ يونيكود',
    (s) =>
      s.uri.replace(
        '/sendMessage',
        `/bot${TEST_ONLY_BOT_TOKEN.replace(':', '\\u003a')}/sendMessage`,
      ),
  ],
  [
    '48',
    '`&#x3a;` بلا مخطَّط',
    () => `api.telegram.org/bot${TEST_ONLY_BOT_TOKEN.replace(':', '&#x3a;')}/sendMessage`,
  ],
  [
    '49',
    '`%26%23x3a%3B` (‏كيانٌ مرمَّزٌ مئويّاً)',
    (s) =>
      s.uri.replace(
        '/sendMessage',
        `/bot${TEST_ONLY_BOT_TOKEN.replace(':', '%26%23x3a%3B')}/sendMessage`,
      ),
  ],
];

for (const [id, label, build] of TG9R_CASES) {
  test(`TG-9R-${id} (LIVE-93): ${label} — يُرفَضُ برمزٍ مسمّى قبلَ أيِّ قيدٍ أو سلك`, async () => {
    const server = await botApiDouble('ok');
    try {
      const uri = build(server);
      assert.throws(
        () => compose(uri),
        (error) => {
          assert.ok(error instanceof EgressError, 'الرفضُ ليس `EgressError`');
          assert.equal(error.code, 'EGRESS_DESTINATION_SECRET_IN_URI');
          assert.ok(
            !String(error.message).includes(TEST_ONLY_BOT_TOKEN),
            'رسالةُ الرفضِ تحملُ الرمز',
          );
          assert.ok(!String(error.message).includes('/bot'), 'رسالةُ الرفضِ تحملُ المسار');
          return true;
        },
      );
      assert.equal(server.received.length, 0, 'الرفضُ لم يمنعِ السلك');
    } finally {
      await server.close();
    }
  });
}

/**
 * ‏XV-08 (‏`WL-751`، المراجعةُ العدائيّةُ المستقلّةُ، الدورةُ الثانية): عشرةُ عناوينَ كانت تُقبَلُ على رأسِ `#20`
 * ‏(`9566a28c`). الرمزُ يُركَّبُ وقتَ التشغيلِ فلا يقعُ في الشجرةِ حرفيّاً بشكلِ رمزِ Bot API.
 */
const XV08_ID = '123456789';
const XV08_SECRET = 'AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw';
const XV08_TOKEN = [XV08_ID, XV08_SECRET].join(':');
/** @type {Array<[string, string, (server: { uri: string }) => string]>} */
const XV08_CASES = [
  ['01', 'الرمزُ عارياً في الاستعلام', (s) => `${s.uri}?token=${XV08_TOKEN}`],
  [
    '02',
    'الرمزُ في بياناتِ المستخدمِ قبلَ `@`',
    (s) => s.uri.replace('https://', `https://${XV08_TOKEN}@`),
  ],
  [
    '03',
    '`/robot<الرمز>` (‏حرفٌ قبلَ `bot`)',
    (s) => s.uri.replace('/sendMessage', `/robot${XV08_TOKEN}/x`),
  ],
  ['04', 'الرمزُ بعدَ `#`', (s) => `${s.uri}#${XV08_TOKEN}`],
  [
    '05',
    'الرمزُ مقطعاً بلا `bot`',
    (s) => s.uri.replace('/sendMessage', `/${XV08_TOKEN}/sendMessage`),
  ],
  [
    '06',
    'نقطتانِ بـUTF-8 مُطوَّل `%C0%BA`',
    (s) => s.uri.replace('/sendMessage', `/bot${XV08_ID}%C0%BAAAH/sendMessage`),
  ],
  [
    '07',
    'نقطتانِ عريضتان `\\uFF1A`',
    (s) => s.uri.replace('/sendMessage', `/bot${XV08_ID}\uFF1AAAH/sendMessage`),
  ],
  [
    '08',
    'أرقامٌ عربيّةٌ-هنديّة `\\u0661\\u0662\\u0663`',
    (s) => s.uri.replace('/sendMessage', `/bot\u0661\u0662\u0663:AAH/sendMessage`),
  ],
  [
    '09',
    'كيانُ HTML المسمّى `&colon;`',
    (s) => s.uri.replace('/sendMessage', `/bot${XV08_ID}&colon;AAH/sendMessage`),
  ],
  ['10', 'الرمزُ عارياً في استعلامِ مضيفٍ آخر', () => `https://h.example/x?t=${XV08_TOKEN}`],
];

for (const [id, label, build] of XV08_CASES) {
  test(`TG-9X-${id} (XV-08): ${label} — يُرفَضُ برمزٍ مسمّى ولا يبلغُ السلك`, async () => {
    const server = await botApiDouble('ok');
    try {
      const uri = build(server);
      assert.throws(
        () => compose(uri),
        (error) => {
          assert.ok(error instanceof EgressError, 'الرفضُ ليس `EgressError`');
          assert.equal(error.code, 'EGRESS_DESTINATION_SECRET_IN_URI');
          for (const part of [XV08_TOKEN, XV08_ID, XV08_SECRET]) {
            assert.ok(
              !String(error.message).includes(part),
              'رسالةُ الرفضِ تحملُ الرمزَ أو جزءاً منه',
            );
          }
          return true;
        },
      );
      assert.equal(server.received.length, 0, 'الرفضُ لم يمنعِ السلك');
    } finally {
      await server.close();
    }
  });
}

test('TG-9X-B (XV-08): `?id=123456:short` يُقبَلُ، والقيدُ يحملُ الأصلَ وبصمةً لا العنوانَ الخامّ', async () => {
  const server = await botApiDouble('ok');
  try {
    const uri = `${server.uri}?id=123456:short`;
    const chain = compose(uri);
    const result = await dispatch(chain);
    const events = await settle(chain);
    assert.equal(result.state, 'sent', `العنوانُ الحميدُ رُفِض: ${result.failureReason}`);
    assert.equal(server.received.length, 1, 'العنوانُ الحميدُ لم يبلغِ السلك');
    const egressEvents = events.filter(
      (e) => e.type === 'egress.attempted' || e.type === 'egress.sent',
    );
    assert.deepEqual(
      egressEvents.map((e) => e.type),
      ['egress.attempted', 'egress.sent'],
    );
    for (const event of egressEvents) {
      assert.equal(
        event.data.uri,
        expectedLoggedUri(uri),
        `${event.type}: صيغةُ العنوانِ في القيد`,
      );
    }
    // الغياب: المسارُ والاستعلامُ الخامّانِ في أيِّ قيدٍ أو بايتِ ملفّ.
    const bytes = fs.readFileSync(chain.file, 'utf8');
    for (const raw of ['/sendMessage', '123456:short']) {
      assert.ok(!JSON.stringify(events).includes(raw), `«${raw}» في قيد`);
      assert.ok(!bytes.includes(raw), `«${raw}» في ملفِّ السجلّ`);
    }
  } finally {
    await server.close();
  }
});

/**
 * ‏XV-08b (‏Low) وXV-08c (‏Informational) — **حدّانِ مُعلَنانِ في `WL-755` لا إصلاح** (‏المراجعةُ العدائيّةُ المستقلّةُ،
 * ‏الدورةُ الرابعة). الكشفُ نمطيٌّ (‏`BOT_TOKEN_IN_URI` و`BARE_BOT_TOKEN` بعدَ NFKC وفكِّ الترميز)، فأشكالٌ **يُدخَلُ فيها
 * ‏فاصلٌ** بينَ جزأَي الرمزِ أو يُرمَّزُ الرمزُ كلُّه تَعبرُه. هذه الاختباراتُ **توثِّقُ السلوكَ القائم**: الشكلُ يُقبَلُ ويبلغُ
 * ‏السلك، **والقيدُ يحملُ الأصلَ وبصمةً لا العنوانَ الخامّ** (‏`redactedUri`، `WL-751`) — فالحدُّ «يخرجُ إلى الجهةِ المُعلَنة»
 * ‏لا «يُكتَبُ في السجلِّ المختوم». إن صارَ شكلٌ منها مرفوضاً فقد تغيَّرَ السلوك: حدِّثِ الإعلانَ في سجلِّ الدَّينِ واقلِبِ التوكيد.
 */
/** @type {Array<[string, string, (server: { uri: string }) => string, string]>} */
const XV08B_CASES = [
  [
    'B1',
    'فاصلُ `+` قبلَ النقطتَين',
    (s) => `${s.uri}?t=${XV08_ID}+:${XV08_SECRET}`,
    `${XV08_ID}+:${XV08_SECRET}`,
  ],
  [
    'B2',
    'مسافةٌ صفريّةُ العرضِ `\\u200B`',
    (s) => `${s.uri}?t=${XV08_ID}\u200B:${XV08_SECRET}`,
    XV08_SECRET,
  ],
  ['B3', 'شرطةٌ ليّنة `\\u00AD`', (s) => `${s.uri}?t=${XV08_ID}\u00AD:${XV08_SECRET}`, XV08_SECRET],
  [
    'B4',
    '`&colon` بلا فاصلةٍ منقوطة',
    (s) => `${s.uri}?t=${XV08_ID}&colon${XV08_SECRET}`,
    XV08_SECRET,
  ],
  [
    'B5',
    'الرمزُ كلُّه بـbase64',
    (s) => `${s.uri}?t=${Buffer.from(XV08_TOKEN).toString('base64')}`,
    Buffer.from(XV08_TOKEN).toString('base64'),
  ],
  [
    'B6',
    'معرِّفُ بوتٍ بخمسةِ أرقام',
    (s) => `${s.uri}?t=12345:${XV08_SECRET}`,
    `12345:${XV08_SECRET}`,
  ],
];

for (const [id, label, build, raw] of XV08B_CASES) {
  test(`TG-9X-${id} (XV-08b، حدٌّ مُعلَن): ${label} — يُقبَلُ ويبلغُ السلك، والقيدُ بلا العنوانِ الخامّ`, async () => {
    const server = await botApiDouble('ok');
    try {
      const uri = build(server);
      const chain = compose(uri);
      const result = await dispatch(chain);
      const events = await settle(chain);
      assert.equal(result.state, 'sent', `تغيَّرَ الحدُّ المُعلَن: ${result.failureReason}`);
      assert.equal(server.received.length, 1);
      for (const event of events.filter(
        (e) => e.type === 'egress.attempted' || e.type === 'egress.sent',
      )) {
        assert.equal(
          event.data.uri,
          expectedLoggedUri(uri),
          `${event.type}: صيغةُ العنوانِ في القيد`,
        );
      }
      const bytes = fs.readFileSync(chain.file, 'utf8');
      assert.ok(!JSON.stringify(events).includes(raw), 'الشكلُ الخامُّ في قيد');
      assert.ok(!bytes.includes(raw), 'الشكلُ الخامُّ في ملفِّ السجلّ');
    } finally {
      await server.close();
    }
  });
}

test('TG-9X-C (XV-08c، حدٌّ مُعلَن): قيمةٌ مشروعةٌ بشكلِ `\\d{6,}:[A-Za-z0-9_-]{30,}` تُرفَضُ رفضاً مُفرِطاً ولا تبلغُ السلك', async () => {
  // ‏معرِّفُ طلبٍ مشروعٌ لا رمزُ بوت: الكشفُ بالشكلِ لا يميِّزُه. الرفضُ المُفرِطُ ثمنُ الإغلاقِ الافتراضيّ، مُعلَنٌ لا مستور.
  const server = await botApiDouble('ok');
  try {
    const uri = `${server.uri}?ref=20261224:order_reference_abcdefghijklmnop`;
    assert.throws(() => compose(uri), { code: 'EGRESS_DESTINATION_SECRET_IN_URI' });
    assert.equal(server.received.length, 0);
  } finally {
    await server.close();
  }
});

test('TG-9X-F (XV-08): الرمزُ وجزآه غائبةٌ عن كلِّ ملفٍّ كتبَه هذا الملفُّ في دليلِه المؤقّت', () => {
  /** @param {string} dir @returns {string[]} */
  const walk = (dir) =>
    fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const full = path.join(dir, entry.name);
      return entry.isDirectory() ? walk(full) : [full];
    });
  for (const file of walk(TMP)) {
    const text = fs.readFileSync(file, 'latin1');
    for (const part of [XV08_TOKEN, XV08_ID, XV08_SECRET]) {
      assert.ok(!text.includes(part), `${path.relative(TMP, file)} يحملُ الرمزَ أو جزءاً منه`);
    }
  }
});

test('TG-9M (LIVE-93): علامةُ سرٍّ خارجَ المسارِ تُرفَضُ ولا تُحَلُّ — ولا بايتَ يخرج', async () => {
  const server = await botApiDouble('ok');
  try {
    const chain = compose(server.uriWithSecretInQuery(TEST_ONLY_SECRET_REF), {
      secretResolver: testSecretResolver(TEST_ONLY_BOT_TOKEN),
    });
    const result = await dispatch(chain);
    const events = await settle(chain);
    assert.equal(server.received.length, 0, 'علامةٌ خارجَ المسارِ بلغتِ السلك');
    assert.equal(result.state, 'failed');
    assert.match(String(result.failureReason), /EGRESS_HTTPS_SECRET_MISPLACED/u);
    assert.ok(!JSON.stringify(events).includes(TEST_ONLY_BOT_TOKEN), 'الرمزُ ظهرَ في قيد');
    // العلامةُ نفسُها في قيدِ المحاولةِ ليست سرّاً؛ والرفضُ بعدَ المحاولةِ يقول «ربّما وصلت» احتياطاً
    // مع أنّ صفرَ مِقبسٍ فُتح — دلالةٌ معلَنةٌ لا ضمنيّة.
    assert.equal(events.find((e) => e.type === 'egress.refused')?.data.afterAttempt, true);
  } finally {
    await server.close();
  }
});

test('TG-9P (LIVE-93): علامةُ سرٍّ مُرمَّزةٌ في المسارِ تُرفَضُ ولا يفكُّها الخادمُ إلى نصِّها', async () => {
  const server = await botApiDouble('ok');
  try {
    // `encodeURIComponent` لا يرمّز `_`، فنرمّزها نحن لتصير العلامةُ مُرمَّزةً فعلاً في المسار.
    const encodedRef = TEST_ONLY_SECRET_REF.replaceAll('_', '%5F');
    const chain = compose(server.uri.replace('/sendMessage', `/${encodedRef}/sendMessage`), {
      secretResolver: testSecretResolver(TEST_ONLY_BOT_TOKEN),
    });
    const result = await dispatch(chain);
    const events = await settle(chain);
    assert.equal(server.received.length, 0, 'العلامةُ المرمَّزةُ بلغتِ السلك');
    assert.equal(result.state, 'failed');
    assert.match(String(result.failureReason), /EGRESS_HTTPS_SECRET_MISPLACED/u);
    assert.ok(!JSON.stringify(events).includes(TEST_ONLY_BOT_TOKEN), 'الرمزُ ظهرَ في قيد');
    // علامةٌ حرفيّةٌ صالحةٌ مع أخرى مُرمَّزةٍ في المسارِ نفسِه: المُرمَّزةُ تُرفَضُ ولا تُمرَّرُ حرفيّاً (R4).
    const mixed = compose(
      server.uri.replace('/sendMessage', `/${TEST_ONLY_SECRET_REF}/${encodedRef}/sendMessage`),
      { secretResolver: testSecretResolver(TEST_ONLY_BOT_TOKEN) },
    );
    const mixedResult = await dispatch(mixed);
    const mixedEvents = await settle(mixed);
    assert.equal(server.received.length, 0, 'العلامةُ المرمَّزةُ المختلطةُ بلغتِ السلك');
    assert.equal(mixedResult.state, 'failed');
    assert.match(String(mixedResult.failureReason), /EGRESS_HTTPS_SECRET_MISPLACED/u);
    assert.ok(!JSON.stringify(mixedEvents).includes(TEST_ONLY_BOT_TOKEN), 'الرمزُ ظهرَ في قيد');
  } finally {
    await server.close();
  }
});

test('TG-9U (LIVE-93): علامةُ سرٍّ بلا مزوِّدٍ أو بقيمةٍ غيرِ صالحةٍ تُرفَضُ قبلَ السلكِ برمزٍ مسمّى', async () => {
  const cases = [
    { label: 'no-resolver', resolver: null },
    {
      label: 'throw',
      resolver: {
        read: () => {
          throw new Error(`provider failed with ${TEST_ONLY_BOT_TOKEN}`);
        },
      },
    },
    { label: 'reject', resolver: { read: () => Promise.reject(new Error('provider rejected')) } },
    { label: 'null', resolver: testSecretResolver(null) },
    { label: 'empty', resolver: testSecretResolver('') },
    { label: 'invalid', resolver: testSecretResolver('bad value/with-slash') },
    { label: 'non-string', resolver: testSecretResolver(123) },
  ];
  for (const { label, resolver } of cases) {
    const server = await botApiDouble('ok');
    try {
      const chain = compose(server.uriWithSecretRef(TEST_ONLY_SECRET_REF), {
        secretResolver: /** @type {any} */ (resolver),
      });
      const result = await dispatch(chain);
      const events = await settle(chain);
      assert.equal(server.received.length, 0, `${label}: خرجَ طلبٌ بلا سرٍّ محلول`);
      assert.equal(result.state, 'failed', `${label}: الحالةُ ليست فشلاً`);
      assert.match(
        String(result.failureReason),
        /EGRESS_HTTPS_SECRET_UNAVAILABLE/u,
        `${label}: الرمزُ المسمّى غائب`,
      );
      // م-٥: الرفضُ بعدَ قيدِ المحاولةِ وقبلَ أيِّ مِقبس؛ والعبارةُ الاحتياطيّةُ معلَنة.
      assert.match(
        String(result.failureReason),
        /afterAttempt=true/u,
        `${label}: afterAttempt غائب`,
      );
      assert.match(
        String(result.failureReason),
        /ربّما وصلت الرسالة/u,
        `${label}: العبارةُ الاحتياطيّة`,
      );
      assert.ok(
        !JSON.stringify(events).includes(TEST_ONLY_BOT_TOKEN),
        `${label}: نصُّ خطأِ المزوِّدِ أو الرمزُ بلغَ السجلّ`,
      );
    } finally {
      await server.close();
    }
  }
});

test('TG-9E (LIVE-93): عنوانٌ محلولٌ في `expectedUri` لا يؤكِّدُ تخمينَ السرّ — المقارنةُ قبلَ الاستبدال', async () => {
  const server = await botApiDouble('ok');
  try {
    const chain = compose(server.uriWithSecretRef(TEST_ONLY_SECRET_REF), {
      secretResolver: testSecretResolver(TEST_ONLY_BOT_TOKEN),
    });
    await assert.rejects(
      () =>
        chain.gate.send({
          actor: minister(),
          destination: TELEGRAM_DESTINATION,
          payload: '{}',
          classification: 'internal',
          // المُنادي يخمِّنُ الرمزَ ويمرِّرُ العنوانَ المحلول؛ لو قُورِنَ بعدَ الاستبدالِ لقُبِلَ — أوراكلُ تأكيد.
          envelope: { expectedUri: server.uriWithToken(TEST_ONLY_BOT_TOKEN) },
        }),
      (error) => {
        assert.ok(error instanceof EgressError);
        assert.match(String(error.message), /EGRESS_HTTPS_DESTINATION_MISMATCH/u);
        assert.ok(!String(error.message).includes(TEST_ONLY_BOT_TOKEN));
        return true;
      },
    );
    const events = await settle(chain);
    assert.equal(server.received.length, 0, 'المقارنةُ وقعت بعدَ الاستبدالِ فخرجَ الطلب');
    assert.ok(!JSON.stringify(events).includes(TEST_ONLY_BOT_TOKEN));
  } finally {
    await server.close();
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
      { afterAttempt: true, attemptId: 'att-from-proxy' },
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
      'EGRESS_TRANSPORT_FAILED (afterAttempt=true, attemptId=att-from-proxy؛ ربّما وصلت الرسالة): EGRESS_TRANSPORT_FAILED: انقطعَ الردّ',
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

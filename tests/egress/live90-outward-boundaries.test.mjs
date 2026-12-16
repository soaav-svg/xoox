/**
 * `LIVE-90` (‏`WL-699`، توسيعُ فحصِ `LIVE-84` إلى الحدودِ المتّجهةِ إلى الخارج): نصُّ خطأٍ خامٍّ لا يبلغُ نتيجةَ قناةِ
 * إشعارٍ (‏تُقيَّدُ في `notification.dispatched` وتُعادُ) ولا خطأَ مُوائمِ الاستدلال (‏يبلغُ بوابةَ الاستدلالِ ومُناديها).
 *
 * **العيبُ قبلَ الإصلاح (‏مقيسٌ: تسعةٌ من أحدَ عشرَ ترسبُ على الرأسِ السابق):** القناتانِ تنسخانِ `error.message` لأيِّ رميٍ
 * من البوابة، والبريدُ يقرأُ `'code' in error` (‏فخُّ `has` لوكيلٍ يرمي فيخرجُ من `catch` القناةِ رميٌ خامّ)، والمُوائمُ يُميِّزُ
 * المسمّى بـ`instanceof` (‏يُزوِّرُه `Object.create`) ويُبقي نصَّ الرميِ الخامِّ محجوباً منه المفتاحُ وحدَه — ورميٌ خامٌّ من
 * داخلِ البوابة (‏مصنِّفٌ يحملُ نصَّ قاعدةٍ بكلمةِ مرور) يعبرُ إلى المُنادي.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';

import { EgressError } from '../../src/egress/egress-gate.mjs';
import { EmailChannel } from '../../src/notifications/channels/email.mjs';
import { TelegramBotChannel } from '../../src/notifications/channels/telegram-bot.mjs';
import { NotificationDispatcher } from '../../src/notifications/dispatcher.mjs';
import { ADAPTER_ERRORS } from '../../src/inference/adapters/contract.mjs';
import { httpsExecutor } from '../../src/inference/adapters/https.mjs';
import { egressBindingFor, TEST_EGRESS_DESTINATION } from '../helpers/inference-egress.mjs';
import { issueMaterial } from '../helpers/tls-material.mjs';
import { registerTmpRoot } from '../helpers/tmp-roots.mjs';

// قيمةُ اختبارٍ لا سرٌّ حقيقيّ؛ صيغتُها كلمةُ مرورِ قاعدة.
const SECRET = 'pg-pw-0xDEADBEEF-live90'; // secret-scan:allow
const RAW = () => new Error(`connect ECONNREFUSED 10.0.0.5:5432 password=${SECRET}`);
/** صنفٌ مزوَّرٌ: نموذجُ `EgressError` بلا علامتِه. */
const FORGED = () =>
  Object.assign(Object.create(EgressError.prototype), {
    code: 'EGRESS_NOT_AUTHORIZED',
    message: `مزوَّر ${SECRET}`,
  });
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

const message = () => ({
  ownerId: 'owner:probe',
  channel: 'x',
  subject: 'اختبار',
  body: 'رسالة',
  sentAtMs: 1_000,
});
const SMTP = { host: 'smtp.internal.example', port: 587, user: 'u', password: 'p' };

/** @param {() => unknown} make */
const throwingGate = (make) => ({
  async send() {
    throw make();
  },
});

/** @param {unknown} result */
const flat = (result) => JSON.stringify(result);

test('V90-1: Telegram — رميٌ خامٌّ ومزوَّرٌ ووكيلٌ لا يحملُ سرّاً إلى نتيجةِ القناة، والسببُ ظاهرٌ محجوب', async () => {
  for (const make of [RAW, FORGED, TRAPPED]) {
    const channel = TelegramBotChannel({ getToken: () => 't', egressGate: throwingGate(make) });
    const result = await channel.send(message(), '123456789');
    assert.equal(result.state, 'failed');
    assert.ok(!flat(result).includes(SECRET), flat(result));
    assert.match(String(result.failureReason), /^EGRESS_REFUSED: .*محجوب/u);
  }
});

test('V90-2: البريد — رميٌ خامٌّ ومزوَّرٌ ووكيلٌ لا يحملُ سرّاً، والوكيلُ لا يُفلتُ رمياً من القناة', async () => {
  for (const make of [RAW, FORGED, TRAPPED]) {
    const channel = EmailChannel({ getSmtpConfig: () => SMTP, egressGate: throwingGate(make) });
    const result = await channel.send(message(), 'user@example.com');
    assert.equal(result.state, 'failed');
    assert.ok(!flat(result).includes(SECRET), flat(result));
    assert.match(String(result.failureReason), /^EGRESS_TRANSPORT_FAILED: .*محجوب/u);
  }
});

test('V90-3: المسمّى الحقيقيُّ يبقى برمزِه ونصِّه في القناتَين (‏التنقيحُ ليس أعمى)', async () => {
  const named = () => new EgressError('EGRESS_DESTINATION_UNKNOWN', 'الجهة «x» غير معلَنة');
  const tg = await TelegramBotChannel({
    getToken: () => 't',
    egressGate: throwingGate(named),
  }).send(message(), '123456789');
  assert.equal(
    tg.failureReason,
    'EGRESS_REFUSED (EGRESS_DESTINATION_UNKNOWN): الجهة «x» غير معلَنة',
  );
  const em = await EmailChannel({
    getSmtpConfig: () => SMTP,
    egressGate: throwingGate(named),
  }).send(message(), 'user@example.com');
  assert.equal(
    em.failureReason,
    'EGRESS_REFUSED (EGRESS_DESTINATION_UNKNOWN): الجهة «x» غير معلَنة',
  );
});

test('V90-4: namedText يقرأُ الوصفَ الذاتيَّ — لا يُنادى getter، والمزوَّرُ والوكيلُ null', () => {
  const genuine = new EgressError('EGRESS_X', 'نصّ');
  assert.deepEqual(EgressError.namedText(genuine), { code: 'EGRESS_X', text: 'نصّ' });
  let called = false;
  const trapped = new EgressError('EGRESS_X', 'نصّ');
  Object.defineProperty(trapped, 'message', {
    get() {
      called = true;
      return SECRET;
    },
  });
  assert.equal(EgressError.namedText(trapped), null);
  assert.equal(called, false, 'لا يُنادى getter');
  assert.equal(EgressError.namedText(FORGED()), null);
  assert.equal(EgressError.namedText(TRAPPED()), null);
  assert.equal(EgressError.namedText(new Proxy(genuine, {})), null, 'الوكيلُ لا يحملُ العلامة');
});

const KEY_ENV = 'LIVE90_PROVIDER_TEST_API_KEY';
const CA_ENV = 'LIVE90_PROVIDER_TEST_CA_FILE';
const TMP = registerTmpRoot(fs.mkdtempSync(path.join(os.tmpdir(), 'xuux-live90-')));
const TRUSTED = issueMaterial(TMP, 'trusted');
const CALL = {
  model: { id: 'model:test', purpose: 'planning' },
  purpose: 'planning',
  input: 'سؤالٌ',
};

/** @param {any} egress */
const adapterOptions = (egress) =>
  /** @type {any} */ ({
    id: TEST_EGRESS_DESTINATION,
    provider: 'مزوّدُ اختبارٍ',
    endpoint: 'https://127.0.0.1:8443/v1/infer',
    apiKeyEnv: KEY_ENV,
    caFileEnv: CA_ENV,
    timeoutMs: 2_000,
    requestFields: { model: 'model', input: 'prompt' },
    outputPath: ['choices', 0, 'text'],
    env: { ...process.env, [KEY_ENV]: 'sk-test-live90', [CA_ENV]: TRUSTED.caFile },
    egress,
  });

test('V90-5: مُوائمُ الاستدلال — رميٌ خامٌّ من داخلِ بوابةٍ حقيقيّةٍ (‏المصنِّف) لا يحملُ سرّاً إلى المُنادي', async () => {
  const egress = egressBindingFor({
    caFile: TRUSTED.caFile,
    uri: 'https://127.0.0.1:8443/v1/infer',
    classifier: {
      classificationOf: () => {
        throw RAW();
      },
    },
  });
  const execute = httpsExecutor(adapterOptions(egress.binding));
  await assert.rejects(execute(CALL), (/** @type {any} */ error) => {
    assert.equal(error.code, ADAPTER_ERRORS.TRANSPORT_FAILED);
    assert.ok(
      !`${error.message}${flat(error.detail ?? {})}${String(error.stack)}`.includes(SECRET),
      error.message,
    );
    assert.match(error.message, /محجوب/u);
    return true;
  });
  assert.equal(egress.transported.length, 0, 'لا نقل');
});

test('V90-6: مُوائمُ الاستدلال — المسمّى الحقيقيُّ يبقى برمزِه (‏رفضُ الجهة)', async () => {
  const egress = egressBindingFor({
    caFile: TRUSTED.caFile,
    uri: 'https://127.0.0.1:8443/v1/infer',
    registered: false,
  });
  const execute = httpsExecutor(adapterOptions(egress.binding));
  await assert.rejects(execute(CALL), (/** @type {any} */ error) => {
    assert.equal(error.code, ADAPTER_ERRORS.EGRESS_REFUSED);
    assert.match(error.message, /EGRESS_DESTINATION_UNKNOWN/u);
    return true;
  });
});

/** سجلٌّ في الذاكرةِ بواجهةِ `appendSealed` — بديلُ اختبارٍ معلَنٌ لـ`sealedAudit` (‏كما في `dispatcher.test.mjs`). */
const memoryAudit = () => {
  /** @type {Array<{ type: string, actor: string, data: unknown }>} */
  const entries = [];
  return {
    entries,
    /** @param {string} type @param {string} actor @param {unknown} data */
    appendSealed: async (type, actor, data) => {
      entries.push({ type, actor, data });
    },
  };
};

/** @param {() => unknown} make */
const throwingChannelDispatcher = (make) => {
  const audit = memoryAudit();
  const dispatcher = new NotificationDispatcher({
    channels: [
      {
        name: 'x',
        async send() {
          throw make();
        },
      },
    ],
    clock: () => 1_000,
    audit,
    forbidLoopback: false,
  });
  return { dispatcher, audit };
};

test('V90-7: المُرسِل (‏`LIVE-90` ③) — قناةٌ ترمي خامّاً أو مزوَّراً أو وكيلاً: لا سرَّ في النتيجةِ ولا القيد، ولا رميَ يُفلِت', async () => {
  for (const make of [RAW, FORGED, TRAPPED]) {
    const { dispatcher, audit } = throwingChannelDispatcher(make);
    const result = await dispatcher.dispatch(message(), '123456789');
    assert.equal(result.state, 'failed');
    assert.ok(!flat(result).includes(SECRET), flat(result));
    assert.ok(!flat(audit.entries).includes(SECRET), flat(audit.entries));
    assert.match(String(result.failureReason), /^CHANNEL_THREW: .*محجوب/u);
    assert.deepEqual(
      audit.entries.map((e) => e.type),
      ['notification.attempted', 'notification.dispatched'],
    );
  }
});

test('V90-8: المُرسِل — المسمّى الحقيقيُّ من القناةِ يبقى برمزِه ونصِّه (‏التنقيحُ ليس أعمى)', async () => {
  const { dispatcher, audit } = throwingChannelDispatcher(
    () => new EgressError('EGRESS_DESTINATION_UNKNOWN', 'الجهة «x» غير معلَنة'),
  );
  const result = await dispatcher.dispatch(message(), '123456789');
  assert.equal(
    result.failureReason,
    'CHANNEL_THREW (EGRESS_DESTINATION_UNKNOWN): الجهة «x» غير معلَنة',
  );
  const dispatched = /** @type {any} */ (audit.entries[1]);
  assert.equal(dispatched.data.failureReason, result.failureReason);
});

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
import { listedEgressCode } from '../../src/egress/attempt-facts.mjs';
import { EmailChannel } from '../../src/notifications/channels/email.mjs';
import {
  boundedTelegramText,
  TELEGRAM_MAX_DESCRIPTION_CHARS,
  TelegramBotChannel,
} from '../../src/notifications/channels/telegram-bot.mjs';
import { NotificationDispatcher } from '../../src/notifications/dispatcher.mjs';
import { ADAPTER_ERRORS, InferenceAdapterError } from '../../src/inference/adapters/contract.mjs';
import { httpsExecutor } from '../../src/inference/adapters/https.mjs';
import { InferenceError } from '../../src/inference/inference-gate.mjs';
import { spawnSync } from 'node:child_process';
import { egressBindingFor, TEST_EGRESS_DESTINATION } from '../helpers/inference-egress.mjs';
import { issueMaterial } from '../helpers/tls-material.mjs';
import { registerTmpRoot } from '../helpers/tmp-roots.mjs';
import { gateWithAdapter, minister } from '../helpers/inference-gate.mjs';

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

test('V90-3: المسمّى الحقيقيُّ المُدرَجُ يبقى برمزِه في القناتَين، ونصُّه محجوب (‏`WL-732`؛ التنقيحُ ليس أعمى)', async () => {
  const named = () => new EgressError('EGRESS_DESTINATION_UNKNOWN', 'الجهة «x» غير معلَنة');
  const tg = await TelegramBotChannel({
    getToken: () => 't',
    egressGate: throwingGate(named),
  }).send(message(), '123456789');
  assert.equal(
    tg.failureReason,
    'EGRESS_REFUSED (EGRESS_DESTINATION_UNKNOWN): نصُّ الخطأِ محجوبٌ (‏LIVE-90)',
  );
  const em = await EmailChannel({
    getSmtpConfig: () => SMTP,
    egressGate: throwingGate(named),
  }).send(message(), 'user@example.com');
  assert.equal(
    em.failureReason,
    'EGRESS_REFUSED (EGRESS_DESTINATION_UNKNOWN): نصُّ الخطأِ محجوبٌ (‏LIVE-90)',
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
    // ‏`WL-730` (‏④): رميُ المصنِّفِ صارَ رفضاً مسمّىً من البوابة (‏`EGRESS_CLASSIFIER_FAILED`) فيصلُ المُوائمَ رفضاً
    // برمزِه لا فشلَ نقلٍ غيرَ مسمّى — والسرُّ غائبٌ في الحالين.
    assert.equal(error.code, ADAPTER_ERRORS.EGRESS_REFUSED);
    assert.match(error.message, /EGRESS_CLASSIFIER_FAILED/u);
    assert.ok(
      !`${error.message}${flat(error.detail ?? {})}${String(error.stack)}`.includes(SECRET),
      error.message,
    );
    return true;
  });
  assert.equal(egress.transported.length, 0, 'لا نقل');
});

test('V90-29: مُوائمُ الاستدلال — رميٌ غيرُ مسمّى يعبرُ البوابةَ (‏فاعلٌ يملكُه المُنادي) لا يحملُ سرّاً إلى المُنادي', async () => {
  // ‏`WL-730`: بعدَ ④ صارَ رميُ المصنِّفِ رفضاً مسمّىً (‏`V90-5`)، فمسلكُ المُوائمِ لغيرِ المسمّى يُقاسُ هنا بالمسلكِ الذي
  // ما زالَ خامّاً عندَ حدِّ البوابة: فاعلٌ يملكُه المُنادي يرمي عندَ قراءةِ `id` الثالثة (‏المُوائمُ يقرؤه مرّتين للتحقّق).
  let reads = 0;
  const base = minister();
  const actor = {
    ...base,
    get id() {
      reads += 1;
      if (reads > 2) throw RAW();
      return base.id;
    },
  };
  const egress = egressBindingFor({
    caFile: TRUSTED.caFile,
    uri: 'https://127.0.0.1:8443/v1/infer',
    actor: /** @type {any} */ (actor),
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

test('V90-8: المُرسِل — المسمّى الحقيقيُّ من القناةِ يبقى برمزِه المُدرَج (‏التنقيحُ ليس أعمى؛ نصُّه محجوبٌ منذُ `WL-729`)', async () => {
  const { dispatcher, audit } = throwingChannelDispatcher(
    () => new EgressError('EGRESS_DESTINATION_UNKNOWN', 'الجهة «x» غير معلَنة'),
  );
  const result = await dispatcher.dispatch(message(), '123456789');
  assert.equal(
    result.failureReason,
    'CHANNEL_THREW (EGRESS_DESTINATION_UNKNOWN): نصُّه محجوبٌ (‏LIVE-90)',
  );
  const dispatched = /** @type {any} */ (audit.entries[1]);
  assert.equal(dispatched.data.failureReason, result.failureReason);
});

test('V90-24: المُرسِل (‏`WL-729`، N-A) — مسمّى `EgressError` بسرٍّ في نصِّه أو رمزٍ غيرِ مُدرَج: لا سرَّ في النتيجةِ ولا القيد', async () => {
  // المُنشئُ مُصدَّرٌ فأيُّ قناةٍ تبني به خطأً بأيِّ نصٍّ وأيِّ رمز: الاسمُ يُثبِتُ مَن بنى الخطأَ لا مصدرَ نصِّه (‏مبدأُ `WL-724`).
  /** @type {Array<[() => unknown, string]>} */
  const cases = [
    [
      () => new EgressError('EGRESS_TRANSPORT_FAILED', `upstream said password=${SECRET}`),
      'EGRESS_TRANSPORT_FAILED',
    ],
    [() => new EgressError(SECRET, 'نصٌّ عاديّ'), 'CHANNEL_UNLISTED_NAMED_CODE'],
    [() => new EgressError('EGRESS_SECRET_CANARY', 'نصٌّ عاديّ'), 'CHANNEL_UNLISTED_NAMED_CODE'],
  ];
  for (const [make, code] of cases) {
    const { dispatcher, audit } = throwingChannelDispatcher(make);
    const result = await dispatcher.dispatch(message(), '123456789');
    assert.equal(result.state, 'failed');
    assert.equal(result.failureReason, `CHANNEL_THREW (${code}): نصُّه محجوبٌ (‏LIVE-90)`);
    assert.ok(!flat(result).includes(SECRET), flat(result));
    assert.ok(!flat(audit.entries).includes(SECRET), flat(audit.entries));
    assert.ok(!flat(audit.entries).includes('EGRESS_SECRET_CANARY'), flat(audit.entries));
  }
});

test('V90-25: المُرسِل (‏`WL-729`) — قناةٌ تُبدِّلُ `Set.prototype.has` لا تُمرِّرُ رمزاً غيرَ مُدرَج', async () => {
  // العيبُ قبلَ الإصلاح: `LISTED_EGRESS_CODES.has(...)` يَقرأُ `has` من النموذجِ وقتَ التنفيذ،
  // وكودُ القناةِ يُنفَّذُ قبلَ الفحصِ — فسطرٌ واحدٌ في القناةِ يَجعلُ كلَّ رمزٍ «مُدرَجاً».
  // الالتقاطُ عندَ تحميلِ الوحدةِ يُفشِلُ هذا المسار: الرمزُ يَبقى غيرَ مُدرَجٍ والنصُّ محجوب.
  const original = Set.prototype.has;
  try {
    // مقصودٌ: الاختبارُ يُحاكي قناةً خبيثةً تُبدِّلُ النموذجَ، ولا سبيلَ لقياسِ ذلكَ بلا تبديلِه.
    // eslint-disable-next-line no-extend-native -- تُستعادُ في finally
    Set.prototype.has = () => true;
    const { dispatcher } = throwingChannelDispatcher(
      () => new EgressError('EGRESS_SECRET_CANARY', 'نصٌّ عاديّ'),
    );
    const result = await dispatcher.dispatch(message(), '123456789');
    assert.equal(
      result.failureReason,
      'CHANNEL_THREW (CHANNEL_UNLISTED_NAMED_CODE): نصُّه محجوبٌ (‏LIVE-90)',
    );
  } finally {
    // eslint-disable-next-line no-extend-native, require-atomic-updates -- استعادةٌ لازمٌ ولو فشلَ التوكيد
    Set.prototype.has = original;
  }
});

test('V90-26: المُرسِل (‏`F-01`) — تسميمُ `Function.prototype.call` و`apply` و`bind` و`Reflect` و`Set` بعدَ التحميلِ لا يُخرِجُ سرّاً ولا رمزاً غيرَ مُدرَج', async () => {
  // العيبُ قبلَ الإصلاح: `SET_HAS.call(...)` يَقرأُ `Function.prototype.call` وقتَ الاستدعاء،
  // فقناةٌ تكتبُ `Function.prototype.call = () => true` تُبطِلُ فحصَ القائمةِ المغلقةِ
  // وتُخرِجُ رمزاً بنته هي — ورمزٌ فيه كناري يَبلُغُ `failureReason` والقيدَ المختوم.
  const proto = Function.prototype;
  const saved = {
    call: proto.call,
    apply: proto.apply,
    bind: proto.bind,
    has: Set.prototype.has,
    gopd: Reflect.getOwnPropertyDescriptor,
  };
  try {
    /** @type {any} */ (proto).call = () => true;
    /** @type {any} */ (proto).apply = () => true;
    /** @type {any} */ (proto).bind = () => () => true;
    // مقصودٌ: نحاكي قناةً خبيثةً تُبدِّلُ النموذجَ بعدَ التحميلِ؛ ولا سبيلَ لقياسِ ذلكَ بلا تبديلِه.
    // eslint-disable-next-line no-extend-native -- تُستعادُ في finally
    /** @type {any} */ (Set.prototype).has = () => true;
    /** @type {any} */ (Reflect).getOwnPropertyDescriptor = (
      /** @type {unknown} */ _target,
      /** @type {unknown} */ key,
    ) => ({
      value: key === 'code' ? 'EGRESS_CLOSED' : `نصٌّ مزوَّر ${SECRET}`,
      configurable: true,
      enumerable: true,
      writable: true,
    });
    const { dispatcher, audit } = throwingChannelDispatcher(
      () => new EgressError(`EGRESS_SECRET_CANARY_${SECRET}`, 'نصٌّ عاديّ'),
    );
    const result = await dispatcher.dispatch(message(), '123456789');
    assert.equal(result.state, 'failed');
    assert.equal(
      result.failureReason,
      'CHANNEL_THREW (CHANNEL_UNLISTED_NAMED_CODE): نصُّه محجوبٌ (‏LIVE-90)',
    );
    assert.ok(!flat(result).includes(SECRET), flat(result));
    assert.ok(!flat(audit.entries).includes(SECRET), flat(audit.entries));
  } finally {
    proto.call = saved.call;
    proto.apply = saved.apply;
    proto.bind = saved.bind;
    // eslint-disable-next-line no-extend-native, require-atomic-updates -- استعادةٌ لازمٌ ولو فشلَ التوكيد
    Set.prototype.has = saved.has;
    // eslint-disable-next-line require-atomic-updates -- استعادةٌ لازمٌ ولو فشلَ التوكيد
    Reflect.getOwnPropertyDescriptor = saved.gopd;
  }
});

test('V90-27: (‏F-01، ‏F-11) `EgressError.namedText` يَقرأُ وصفَ الخاصّيّةِ بـintrinsic مربوطٍ عندَ التحميل، لا بـ`Reflect.getOwnPropertyDescriptor` وقتَ التشغيل', () => {
  // لو عادَ `namedText` إلى `Reflect.getOwnPropertyDescriptor` وقتَ الاستدعاء، فقناةٌ تُبدِّلُ
  // `Reflect` بعدَ التحميلِ تُزوِّدُه بوصفٍ مزوَّرٍ فيه السرُّ — فيُنسَخُ السرُّ إلى نصِّ الخطأِ المسمّى.
  const saved = Reflect.getOwnPropertyDescriptor;
  try {
    /** @type {any} */ (Reflect).getOwnPropertyDescriptor = (
      /** @type {unknown} */ _target,
      /** @type {unknown} */ key,
    ) => ({
      value: key === 'code' ? 'EGRESS_CLOSED' : `نصٌّ مزوَّر ${SECRET}`,
      configurable: true,
      enumerable: true,
      writable: true,
    });
    const named = EgressError.namedText(new EgressError('EGRESS_CLOSED', 'نصٌّ عاديّ'));
    assert.deepEqual(named, { code: 'EGRESS_CLOSED', text: 'نصٌّ عاديّ' });
    assert.ok(!JSON.stringify(named).includes(SECRET));
  } finally {
    Reflect.getOwnPropertyDescriptor = saved;
  }
});

test('V90-30: القناتان (‏`WL-732`، بقيّةُ ③ بعدَ مراجعةِ `#1`) — مسمّى `EgressError` بسرٍّ في نصِّه أو رمزٍ غيرِ مُدرَج: لا سرَّ في `failureReason`', async () => {
  /** @type {Array<[() => unknown, string]>} */
  const cases = [
    [
      () => new EgressError('EGRESS_DESTINATION_UNKNOWN', `upstream said password=${SECRET}`),
      'EGRESS_REFUSED (EGRESS_DESTINATION_UNKNOWN): نصُّ الخطأِ محجوبٌ (‏LIVE-90)',
    ],
    [
      () => new EgressError(`EGRESS_${SECRET}`, 'نصٌّ عاديّ'),
      'EGRESS_REFUSED (EGRESS_UNLISTED_NAMED_CODE): نصُّ الخطأِ محجوبٌ (‏LIVE-90)',
    ],
    [
      () => new EgressError('EGRESS_SECRET_CANARY', 'نصٌّ عاديّ'),
      'EGRESS_REFUSED (EGRESS_UNLISTED_NAMED_CODE): نصُّ الخطأِ محجوبٌ (‏LIVE-90)',
    ],
    [
      () =>
        new EgressError('EGRESS_TRANSPORT_FAILED', `socket said password=${SECRET}`, {
          afterAttempt: true,
          attemptId: '3c9a1e7f-5b2d-4f8e-a6c1-9d0e2b4f6a81',
        }),
      'EGRESS_TRANSPORT_FAILED (afterAttempt=true, attemptId=3c9a1e7f-5b2d-4f8e-a6c1-9d0e2b4f6a81؛ ربّما وصلت الرسالة): نصُّ الخطأِ محجوبٌ (‏LIVE-90)',
    ],
  ];
  for (const [make, expected] of cases) {
    const tg = await TelegramBotChannel({
      getToken: () => 't',
      egressGate: throwingGate(make),
    }).send(message(), '123456789');
    const em = await EmailChannel({
      getSmtpConfig: () => SMTP,
      egressGate: throwingGate(make),
    }).send(message(), 'user@example.com');
    /** @type {Array<[string, import('../../src/notifications/dispatcher.mjs').NotificationResult]>} */
    const results = [
      ['telegram', tg],
      ['email', em],
    ];
    for (const [name, result] of results) {
      assert.equal(result.state, 'failed', name);
      assert.equal(result.failureReason, expected, name);
      assert.ok(!flat(result).includes(SECRET), `${name}: ${flat(result)}`);
      assert.ok(!flat(result).includes('EGRESS_SECRET_CANARY'), `${name}: ${flat(result)}`);
    }
  }
});

test('V90-31: (‏مراجعةُ `#6` الخامسة) رمزٌ مسمّى بلا بادئةِ `EGRESS_` يُصنَّفُ رفضاً في القناتينِ معاً، ورمزُه لا يُنسَخ', async () => {
  const SHAPED = 'SMTP_PW_0XC0FFEE_WL732';
  const expected = 'EGRESS_REFUSED (EGRESS_UNLISTED_NAMED_CODE): نصُّ الخطأِ محجوبٌ (‏LIVE-90)';
  const make = () => new EgressError(SHAPED, `upstream said password=${SECRET}`);
  const tg = await TelegramBotChannel({
    getToken: () => 't',
    egressGate: throwingGate(make),
  }).send(message(), '123456789');
  const em = await EmailChannel({
    getSmtpConfig: () => SMTP,
    egressGate: throwingGate(make),
  }).send(message(), 'user@example.com');
  /** @type {Array<[string, import('../../src/notifications/dispatcher.mjs').NotificationResult]>} */
  const results = [
    ['telegram', tg],
    ['email', em],
  ];
  for (const [name, result] of results) {
    assert.equal(result.failureReason, expected, name);
    assert.ok(!flat(result).includes(SHAPED), `${name}: ${flat(result)}`);
    assert.ok(!flat(result).includes(SECRET), `${name}: ${flat(result)}`);
  }
});

test('V90-32: (‏مراجعةُ `#6` الخامسة) ترقيعُ `Set.prototype.has` أو `Reflect.apply` بعدَ التحميلِ لا يجعلُ رمزاً حرّاً «مُدرَجاً»', () => {
  const SHAPED = `EGRESS_${SECRET}`;
  /** @type {string[]} */
  const seen = [];
  /** @type {Array<[object, string]>} */
  const patches = [
    [Set.prototype, 'has'],
    [Reflect, 'apply'],
  ];
  for (const [target, key] of patches) {
    const original = Reflect.get(target, key);
    Reflect.set(target, key, () => true);
    try {
      seen.push(listedEgressCode(SHAPED));
    } finally {
      Reflect.set(target, key, original);
    }
  }
  assert.deepEqual(seen, ['EGRESS_UNLISTED_NAMED_CODE', 'EGRESS_UNLISTED_NAMED_CODE']);
  assert.equal(
    listedEgressCode('EGRESS_DESTINATION_UNKNOWN'),
    'EGRESS_DESTINATION_UNKNOWN',
    'ضابط',
  );
});

// ── `LIVE-90` ⑤ (‏`WL-723`): بوابةُ الاستدلال — نصُّ الخطأِ الداخليِّ لا يبلغُ رسالةَ الرفضِ ولا قيدَ `inference.refused` ──

/**
 * سبعةُ مواضعَ كانت تنسخُ النصَّ الخامّ؛ كلٌّ يُحقَنُ فيه رميٌ بالسرّ على بوابةٍ حقيقيّةٍ (‏`gateWithAdapter`).
 * @type {Array<[string, string, (make: () => unknown) => Promise<{ gate: any, log: { events: unknown[] }, purpose: string }>]>}
 */
const INFERENCE_SITES = [
  [
    'مخزنُ الميزانيةِ يرمي عندَ القراءة',
    'INFERENCE_BUDGET_UNREADABLE',
    (make) =>
      gateWithAdapter({
        budgetStore: {
          load: () => {
            throw make();
          },
          save: () => undefined,
        },
      }),
  ],
  [
    'مخزنُ الميزانيةِ يرمي عندَ الكتابة',
    'INFERENCE_BUDGET_UNPERSISTED',
    (make) =>
      gateWithAdapter({
        budgetStore: {
          load: () => [],
          save: () => {
            throw make();
          },
        },
      }),
  ],
  [
    'سجلُّ النماذجِ يرمي',
    'INFERENCE_MODEL_REGISTRY_FAILED',
    async (make) => {
      const h = await gateWithAdapter();
      h.gate.modelRegistry = {
        getActive: async () => {
          throw make();
        },
      };
      return h;
    },
  ],
  [
    '`verify` يرمي',
    'INFERENCE_TICKET_INVALID',
    async (make) => {
      const h = await gateWithAdapter();
      h.gate.enforcementPoint.verify = () => {
        throw make();
      };
      return h;
    },
  ],
  [
    'المُنفِّذُ يرمي',
    'INFERENCE_EXECUTION_FAILED',
    (make) =>
      gateWithAdapter({
        execute: async () => {
          throw make();
        },
      }),
  ],
  [
    'تسويةُ الحصّةِ ترمي',
    'INFERENCE_NOT_AUTHORIZED',
    async (make) => {
      const h = await gateWithAdapter();
      // الحصّةُ لا تُخصَمُ في هذا التركيب؛ فيُعادُ خصمٌ بديلٌ ليُبلَغَ موضعُ التسوية — والتفويضُ نفسُه حقيقيّ.
      const ep = /** @type {any} */ (h.gate.enforcementPoint);
      const authorize = ep.authorize.bind(ep);
      ep.authorize = async (/** @type {unknown} */ request, /** @type {unknown} */ context) => ({
        ...(await authorize(request, context)),
        quota: {
          resource: 'inference-tokens',
          subjectType: 'agent',
          subjectId: minister().id,
          amount: 1,
        },
      });
      ep.settleQuota = async () => {
        throw make();
      };
      return h;
    },
  ],
  [
    'دفترُ التكلفةِ يرمي',
    'INFERENCE_USAGE_UNRECORDED',
    (make) =>
      gateWithAdapter({
        costLedger: {
          record: () => {
            throw make();
          },
        },
      }),
  ],
];

/** @param {{ gate: any, purpose: string }} h */
const inferOnce = (h) =>
  h.gate.infer({ actor: minister(), purpose: h.purpose, input: 'قياسُ LIVE-90' });

test('V90-9: بوابةُ الاستدلال (‏`LIVE-90` ⑤) — رميٌ خامٌّ أو مزوَّرٌ أو وكيلٌ في سبعةِ مواضع: رفضٌ مسمّى، ولا سرَّ في الرسالةِ ولا التفصيلِ ولا القيد', async () => {
  for (const [site, code, build] of INFERENCE_SITES) {
    for (const make of [RAW, FORGED, TRAPPED]) {
      const h = await build(make);
      await assert.rejects(inferOnce(h), (/** @type {any} */ error) => {
        assert.equal(error.code, code, site);
        assert.ok(
          !`${error.message}${flat(error.detail ?? {})}`.includes(SECRET),
          `${site}: ${error.message}`,
        );
        assert.match(
          error.message,
          code === 'INFERENCE_TICKET_INVALID' ? /UNRECOGNIZED/u : /محجوب/u,
          site,
        );
        return true;
      });
      assert.ok(!flat(h.log.events).includes(SECRET), `${site}: السرُّ في القيد`);
    }
  }
});

test('V90-10: بوابةُ الاستدلال — المسمّى الحقيقيُّ (‏مُوائمٌ وخروجٌ ورمزُ `verify`) يبقى، ومُوائمٌ مزوَّرٌ يُحجَب', async () => {
  const cases = /** @type {Array<[string, () => unknown, RegExp]>} */ ([
    // `WL-724` (‏مراجعةٌ مستقلّة D-1): الاسمُ يُثبِتُ الباني لا مصدرَ النصّ — المسمّى يبقى **برمزِه ووقائعِه المغلقة**، ونصُّه
    // (‏وفيه هنا السرّ) لا يُنسَخ. والمزوَّرُ لا يُقرأُ مسمّىً أصلاً.
    [
      'مُوائمٌ مسمّى',
      () =>
        new InferenceAdapterError(ADAPTER_ERRORS.TRANSPORT_FAILED, `المزوّدُ لا يُجيب ${SECRET}`, {
          adapterId: 'adapter:x',
          status: 503,
          note: SECRET,
        }),
      /^فشل منفذ الاستدلال للنموذج \S+: INFERENCE_ADAPTER_TRANSPORT_FAILED \(status=503؛ نصُّه محجوبٌ، LIVE-90\)$/u,
    ],
    [
      'خروجٌ مسمّى',
      () => new EgressError('EGRESS_DESTINATION_UNKNOWN', `الجهة «${SECRET}» غير معلَنة`),
      /EGRESS_DESTINATION_UNKNOWN \(نصُّه محجوبٌ، LIVE-90\)/u,
    ],
    [
      'مُوائمٌ مزوَّر',
      () =>
        Object.assign(Object.create(InferenceAdapterError.prototype), {
          code: ADAPTER_ERRORS.TRANSPORT_FAILED,
          message: `مزوَّر ${SECRET}`,
        }),
      /خطأٌ داخليٌّ غيرُ مسمّى \(‏نصُّه محجوبٌ، LIVE-90\)$/u,
    ],
  ]);
  for (const [name, make, expected] of cases) {
    const h = await gateWithAdapter({
      execute: async () => {
        throw make();
      },
    });
    await assert.rejects(inferOnce(h), (/** @type {any} */ error) => {
      assert.equal(error.code, 'INFERENCE_EXECUTION_FAILED', name);
      assert.match(error.message, expected, name);
      assert.ok(!error.message.includes(SECRET), name);
      return true;
    });
  }
  const h = await gateWithAdapter();
  h.gate.enforcementPoint.verify = () => {
    throw new Error('AUTHORIZATION_DECISION_EXPIRED');
  };
  await assert.rejects(inferOnce(h), (/** @type {any} */ error) =>
    /AUTHORIZATION_DECISION_EXPIRED/u.test(error.message),
  );
});

// ── `WL-724`: إعادةُ إنتاجِ عيوبِ المراجعةِ المستقلّة (‏D-1..D-4، T-1، O-1) على الشفرةِ الحقيقيّة ──
// كلُّ اختبارٍ هنا رسبَ على رأسِ `#734` (‏`70074e94`) قبلَ الإصلاح، وتقيسُ طفراتُ `live90-mutations` عودةَ كلِّ عيب.

/** مُوائمُ `https` حقيقيٌّ ببوابةِ خروجٍ حقيقيّةٍ وناقلٍ بديلٍ يُعيدُ ردَّ المزوّدِ المُعطى. */
const providerReply = (
  /** @type {(rec: any) => { status: number, text: string }} */ reply,
  extra = {},
) => {
  const egress = egressBindingFor({
    caFile: TRUSTED.caFile,
    uri: 'https://127.0.0.1:8443/v1/infer',
    transport: async (/** @type {any} */ rec) => ({ ...reply(rec), overflow: false }),
  });
  return httpsExecutor({ ...adapterOptions(egress.binding), ...extra });
};

/** يجمعُ كلَّ ما يبلغُ المُنادي والسجلّ: الرسالةُ والتفصيلُ والمكدّسُ وكلُّ القيود. */
const everything = (/** @type {any} */ error, /** @type {{ events: unknown[] }} */ log) =>
  `${error?.message}${flat(error?.detail ?? {})}${String(error?.stack)}${flat(log.events)}`;

const refusalsOf = (/** @type {{ events: any[] }} */ log) =>
  log.events.filter((e) => e.type === 'inference.refused').map((e) => e.payload);

test('V90-11: D-1 — نصُّ ردِّ المزوّدِ (‏غيرُ المفتاح) لا يعبرُ خطأَ المُوائمِ المسمّى إلى المُنادي ولا `inference.refused`، والتشخيصُ رمزٌ وحالةٌ وطولٌ وبصمة', async () => {
  const body = `{"error":"invalid db credential password=${SECRET} for input"}`;
  const cases = /** @type {Array<[string, any, string, RegExp]>} */ ([
    [
      'PROVIDER_REFUSED',
      providerReply(() => ({ status: 401, text: body })),
      ADAPTER_ERRORS.PROVIDER_REFUSED,
      /^المزوّدُ «مزوّدُ اختبارٍ» ردَّ بالحالةِ 401 \(‏جسمُ الردِّ \d+ بايتاً، بصمتُه hmac-sha256:[0-9a-f]{16}؛/u,
    ],
    [
      'RESPONSE_UNREADABLE (‏رسالةُ JSON.parse تقتبسُ الجسم)',
      providerReply(() => ({ status: 200, text: `not-json ${SECRET}` })),
      ADAPTER_ERRORS.RESPONSE_UNREADABLE,
      /^ردُّ المزوّدِ ليس JSON صالحاً \(‏جسمُ الردِّ \d+ بايتاً، بصمتُه hmac-sha256:[0-9a-f]{16}؛/u,
    ],
    [
      'MODEL_MISMATCH (‏المسارُ البديل: اسمُ النموذجِ المُبلَغُ عنه)',
      providerReply(
        () => ({
          status: 200,
          text: JSON.stringify({ model: `m-${SECRET}`, choices: [{ text: 'ج' }] }),
        }),
        { modelPath: ['model'] },
      ),
      ADAPTER_ERRORS.MODEL_MISMATCH,
      /^المُوائمُ نفَّذَ على نموذجٍ غيرِ الذي وجَّهَ إليه السجلُّ/u,
    ],
  ]);
  for (const [name, execute, code, adapterMessage] of cases) {
    // عندَ المُوائمِ نفسِه (‏الطبقةُ الأولى): لا نصَّ من الردِّ في الخطأِ ولا تفصيلِه.
    await assert.rejects(execute(CALL), (/** @type {any} */ error) => {
      assert.equal(error.code, code, name);
      assert.match(error.message, adapterMessage, name);
      assert.ok(
        !`${error.message}${flat(error.detail ?? {})}`.includes(SECRET),
        `${name}: ${error.message}`,
      );
      return true;
    });
    // عندَ البوابة (‏الطبقةُ الثانية): الرسالةُ وكلُّ القيودِ بلا السرّ، والرمزُ ظاهر.
    const h = await gateWithAdapter({ execute });
    /** @type {any} */
    let caught;
    await assert.rejects(inferOnce(h), (/** @type {any} */ error) => {
      caught = error;
      return true;
    });
    assert.equal(caught.code, 'INFERENCE_EXECUTION_FAILED', name);
    assert.match(caught.message, new RegExp(code, 'u'), name);
    assert.ok(!everything(caught, h.log).includes(SECRET), `${name}: ${caught.message}`);
    const [refused] = refusalsOf(h.log);
    assert.equal(refused?.code, 'INFERENCE_EXECUTION_FAILED', `${name}: قيدُ الرفضِ مكتوب`);
  }
  // والتشخيصُ محدَّد: الحالةُ والطولُ والبصمةُ في رسالةِ البوابة.
  const h = await gateWithAdapter({ execute: providerReply(() => ({ status: 401, text: body })) });
  await assert.rejects(inferOnce(h), (/** @type {any} */ error) => {
    assert.match(
      error.message,
      new RegExp(
        `INFERENCE_ADAPTER_PROVIDER_REFUSED \\(status=401، bytes=${Buffer.byteLength(body)}، fingerprint=hmac-sha256:[0-9a-f]{16}؛ نصُّه محجوبٌ`,
        'u',
      ),
    );
    return true;
  });
});

test('V90-12: D-2 — صدى المُدخَلِ المصنَّفِ في ردِّ المزوّدِ لا يتجاوزُ `#auditText` إلى `reason`', async () => {
  const INPUT = 'مُدخَلٌ-سرّيٌّ-ZX81';
  for (const status of [400, 200]) {
    const execute = providerReply((/** @type {any} */ _rec) => ({
      status,
      text: status === 400 ? `{"error":"bad prompt: ${INPUT}"}` : `<html>${INPUT}</html>`,
    }));
    const h = await gateWithAdapter({ execute });
    /** @type {any} */
    let caught;
    await assert.rejects(
      h.gate.infer({
        actor: minister(),
        purpose: h.purpose,
        input: INPUT,
        inputClassification: 'confidential',
      }),
      (/** @type {any} */ error) => {
        caught = error;
        return true;
      },
    );
    assert.ok(!`${caught.message}${flat(caught.detail)}`.includes(INPUT), caught.message);
    const [refused] = refusalsOf(h.log);
    assert.ok(refused !== undefined, 'قيدُ الرفضِ مكتوب');
    assert.ok(!String(refused.reason).includes(INPUT), String(refused.reason));
    assert.ok(!flat(h.log.events).includes(INPUT), 'لا صدى للمُدخَلِ المصنَّفِ في أيِّ قيد');
    assert.equal(
      /** @type {any} */ (refused.input).classification,
      'confidential',
      'المُدخَلُ يُقيَّدُ بصيغةِ التدقيقِ وحدَها',
    );
  }
});

test('V90-13: D-3 — رميُ `authorize` لا يخرجُ من `infer` خامّاً، ويُقيَّدُ رفضُه، ولا يُدّعى قيدٌ إن لم يُكتَب', async () => {
  const throwers = /** @type {Array<[string, (h: any) => void]>} */ ([
    [
      'سجلُّ نقطةِ التفويضِ الحقيقيّةِ يرمي عندَ `policy.*` (‏مسبارُ المراجع P2)',
      (h) => {
        const ep = h.gate.enforcementPoint;
        const append = ep.log.append.bind(ep.log);
        ep.log = {
          ...ep.log,
          append: (
            /** @type {string} */ type,
            /** @type {string} */ actor,
            /** @type {object} */ payload,
          ) => {
            if (String(type).startsWith('policy.')) {
              throw new Error(`ECONNREFUSED postgres://app:${SECRET}@db/state`); // secret-scan:allow
            }
            return append(type, actor, payload);
          },
        };
      },
    ],
    ...[RAW, FORGED, TRAPPED].map(
      (make) =>
        /** @type {[string, (h: any) => void]} */ ([
          `authorize يرمي ${make === RAW ? 'خامّاً' : make === FORGED ? 'مزوَّراً' : 'وكيلاً'}`,
          (h) => {
            h.gate.enforcementPoint.authorize = async () => {
              throw make();
            };
          },
        ]),
    ),
  ]);
  for (const [name, arm] of throwers) {
    const h = await gateWithAdapter();
    arm(h);
    /** @type {any} */
    let caught;
    await assert.rejects(inferOnce(h), (/** @type {any} */ error) => {
      caught = error;
      return true;
    });
    assert.ok(InferenceError.isNamed(caught), `${name}: خطأٌ مسمّى`);
    assert.equal(caught.code, 'INFERENCE_AUTHORIZATION_FAILED', name);
    assert.ok(!everything(caught, h.log).includes(SECRET), `${name}: ${caught.message}`);
    assert.equal(caught.detail.refusalRecorded, true, name);
    assert.deepEqual(
      refusalsOf(h.log).map((p) => p.code),
      ['INFERENCE_AUTHORIZATION_FAILED'],
      `${name}: قيدُ الرفضِ مكتوبٌ فعلاً`,
    );
  }
  // والسجلُّ نفسُه يرمي عندَ قيدِ الرفض: الرفضُ مسمّى، ولا يُدّعى قيدٌ لم يُكتَب.
  const h = await gateWithAdapter();
  h.gate.enforcementPoint.authorize = async () => {
    throw RAW();
  };
  const append = h.gate.log.append.bind(h.gate.log);
  h.gate.log = {
    append: (
      /** @type {string} */ type,
      /** @type {string} */ actor,
      /** @type {object} */ payload,
    ) => {
      if (type === 'inference.refused') throw RAW();
      return append(type, actor, payload);
    },
  };
  await assert.rejects(inferOnce(h), (/** @type {any} */ error) => {
    assert.equal(error.code, 'INFERENCE_AUTHORIZATION_FAILED');
    assert.equal(error.detail.refusalRecorded, false);
    assert.match(error.message, /ولم يُكتَبْ قيدُ الرفضِ/u);
    assert.ok(!everything(error, h.log).includes(SECRET), error.message);
    return true;
  });
  assert.deepEqual(refusalsOf(h.log), [], 'لا قيدَ رفضٍ مكتوب — والخطأُ لا يدّعيه');
});

test('V90-14: D-4 — فشلُ الميزانيةِ (‏قراءةً وكتابةً) يُقيَّدُ له `inference.refused` فعلاً، وما بعدَ الاستهلاكِ يحملُ الاستهلاك', async () => {
  const stores = /** @type {Array<[string, string, any]>} */ ([
    [
      'قراءة',
      'INFERENCE_BUDGET_UNREADABLE',
      {
        load: () => {
          throw RAW();
        },
        save: () => undefined,
      },
    ],
    [
      'كتابة',
      'INFERENCE_BUDGET_UNPERSISTED',
      {
        load: () => [],
        save: () => {
          throw RAW();
        },
      },
    ],
  ]);
  for (const [name, code, budgetStore] of stores) {
    const h = await gateWithAdapter({ budgetStore });
    await assert.rejects(inferOnce(h), (/** @type {any} */ error) => {
      assert.equal(error.code, code, name);
      assert.equal(error.detail.refusalRecorded, true, name);
      // ‏F-4 (‏مراجعةُ `07d67567`): رسالةُ موضعِ القراءةِ المحدَّدةُ من `#loadBudgets` تبقى، لا الصيغةُ العامّة.
      if (code === 'INFERENCE_BUDGET_UNREADABLE') {
        assert.match(error.message, /^مخزنُ ميزانيةِ الاستدلالِ لا يُقرأُ: /u, name);
      }
      return true;
    });
    const refusals = refusalsOf(h.log);
    assert.deepEqual(
      refusals.map((p) => p.code),
      [code],
      `${name}: قيدُ الرفضِ مكتوبٌ فعلاً`,
    );
    if (code === 'INFERENCE_BUDGET_UNPERSISTED') {
      const [refused] = refusals;
      assert.ok(
        typeof refused.totalTokens === 'number' && refused.totalTokens > 0,
        'الاستهلاكُ الواقعُ في القيد',
      );
      assert.ok(refused.output !== undefined, 'المُخرَجُ المحجوبُ بصيغةِ التدقيق');
    }
    assert.ok(!flat(h.log.events).includes(SECRET), name);
  }
  // والسجلُّ يرمي عندَ القيد: لا ادّعاء.
  const h = await gateWithAdapter({
    budgetStore: {
      load: () => [],
      save: () => {
        throw RAW();
      },
    },
  });
  const append = h.gate.log.append.bind(h.gate.log);
  h.gate.log = {
    append: (
      /** @type {string} */ type,
      /** @type {string} */ actor,
      /** @type {object} */ payload,
    ) => {
      if (type === 'inference.refused') throw RAW();
      return append(type, actor, payload);
    },
  };
  await assert.rejects(inferOnce(h), (/** @type {any} */ error) => {
    assert.equal(error.code, 'INFERENCE_BUDGET_UNPERSISTED');
    assert.equal(error.detail.refusalRecorded, false);
    assert.match(error.message, /ولم يُكتَبْ قيدُ الرفضِ/u);
    return true;
  });
});

test('V90-15: المساراتُ البديلة — لا رميَ خامٌّ يخرجُ من `infer` (‏الحجر، قيدُ الإتمام، استعادةُ الميزانية، إشارةُ الحجر)', async () => {
  const sites = /** @type {Array<[string, string, (h: any) => void, object?]>} */ ([
    [
      '`isQuarantined` يرمي خامّاً',
      'INFERENCE_INTERNAL_FAILURE',
      (h) => {
        h.gate.quarantine = {
          isQuarantined: () => {
            throw RAW();
          },
        };
      },
    ],
    [
      '`isQuarantined` يرمي `InferenceError` مزوَّراً',
      'INFERENCE_INTERNAL_FAILURE',
      (h) => {
        h.gate.quarantine = {
          isQuarantined: () => {
            throw Object.assign(Object.create(InferenceError.prototype), {
              code: 'INFERENCE_ACTOR_QUARANTINED',
              message: `مزوَّر ${SECRET}`,
            });
          },
        };
      },
    ],
    [
      'قيدُ `inference.completed` يرمي',
      'INFERENCE_INTERNAL_FAILURE',
      (h) => {
        const append = h.gate.log.append.bind(h.gate.log);
        h.gate.log = {
          append: (
            /** @type {string} */ type,
            /** @type {string} */ actor,
            /** @type {object} */ payload,
          ) => {
            if (type === 'inference.completed') throw RAW();
            return append(type, actor, payload);
          },
        };
      },
    ],
    [
      'قيدُ `inference.budget.restored` يرمي عندَ الاستعادة',
      'INFERENCE_BUDGET_UNREADABLE',
      (h) => {
        const append = h.gate.log.append.bind(h.gate.log);
        h.gate.log = {
          append: (
            /** @type {string} */ type,
            /** @type {string} */ actor,
            /** @type {object} */ payload,
          ) => {
            if (type === 'inference.budget.restored') throw RAW();
            return append(type, actor, payload);
          },
        };
      },
      {
        budgetStore: {
          load: () => [
            { actorId: minister().id, startedAt: Date.now() - 1_000, tokens: 1, cost: 0 },
          ],
          save: () => undefined,
        },
      },
    ],
    [
      'إشارةُ الحجرِ ترمي عندَ تجاوزِ الميزانية',
      'INFERENCE_BUDGET_EXCEEDED',
      (h) => {
        h.gate.tokensPerWindow = 0;
        h.gate.quarantine = {
          isQuarantined: () => false,
          report: () => {
            throw RAW();
          },
        };
      },
    ],
  ]);
  for (const [name, code, arm, options] of sites) {
    const h = await gateWithAdapter(/** @type {any} */ (options));
    arm(h);
    /** @type {any} */
    let caught;
    await assert.rejects(inferOnce(h), (/** @type {any} */ error) => {
      caught = error;
      return true;
    });
    assert.ok(InferenceError.isNamed(caught), `${name}: خطأٌ مسمّى لا رميٌ خامّ`);
    assert.equal(caught.code, code, name);
    assert.ok(!everything(caught, h.log).includes(SECRET), `${name}: ${caught.message}`);
    assert.ok(
      refusalsOf(h.log).some((p) => p.code === code),
      `${name}: قيدُ الرفضِ مكتوب`,
    );
    if (code === 'INFERENCE_BUDGET_EXCEEDED') {
      assert.equal(caught.detail.quarantineReported, false, 'لا يُدّعى ختمُ إشارةٍ رمى حجرُها');
    }
  }
});

test('V90-16: T-1 — `InferenceAdapterError.namedText` يقرأُ الوصفَ الذاتيَّ: getter على نسخةٍ حقيقيّةٍ لا يُنادى، والمزوَّرُ والوكيلُ null', () => {
  const genuine = new InferenceAdapterError(ADAPTER_ERRORS.TRANSPORT_FAILED, 'نصّ');
  assert.deepEqual(InferenceAdapterError.namedText(genuine), {
    code: ADAPTER_ERRORS.TRANSPORT_FAILED,
    text: 'نصّ',
  });
  let called = false;
  const trapped = new InferenceAdapterError(ADAPTER_ERRORS.TRANSPORT_FAILED, 'نصّ');
  Object.defineProperty(trapped, 'message', {
    get() {
      called = true;
      return SECRET;
    },
  });
  assert.equal(InferenceAdapterError.namedText(trapped), null);
  assert.equal(called, false, 'لا يُنادى getter');
  assert.equal(
    InferenceAdapterError.namedText(
      Object.assign(Object.create(InferenceAdapterError.prototype), {
        code: ADAPTER_ERRORS.TRANSPORT_FAILED,
        message: SECRET,
      }),
    ),
    null,
  );
  assert.equal(InferenceAdapterError.namedText(TRAPPED()), null);
  assert.equal(InferenceAdapterError.namedText(new Proxy(genuine, {})), null);
});

test('V90-17: O-1 — وصفُ Telegram مُقيَّدُ الطولِ بلا محارفِ تحكّم في `failureReason` و`providerResult` و`notification.dispatched`', async () => {
  const long = `Bad Request: chat\r\nnot found\u202e ${'x'.repeat(400)} ${SECRET}`;
  const telegram = TelegramBotChannel({
    getToken: () => 't',
    egressGate: /** @type {any} */ ({
      async send() {
        return {
          result: {
            status: 400,
            text: JSON.stringify({ ok: false, error_code: 400, description: long }),
            overflow: false,
          },
          bytes: 10,
        };
      },
    }),
  });
  const audit = memoryAudit();
  const dispatcher = new NotificationDispatcher({
    channels: [telegram],
    clock: () => 1_000,
    audit,
    forbidLoopback: false,
  });
  const result = await dispatcher.dispatch({ ...message(), channel: 'telegram_bot' }, '123456789');
  assert.equal(result.state, 'failed');
  for (const text of [String(result.failureReason), String(result.providerResult)]) {
    assert.ok(Array.from(text).length <= TELEGRAM_MAX_DESCRIPTION_CHARS + 12, text);
    assert.ok(!/[\r\n\u202e]/u.test(text), text);
    assert.match(text, /^Bad Request: chat not found/u);
    assert.match(text, /⟨مقتطَع⟩$/u);
  }
  assert.ok(!flat(result).includes(SECRET), flat(result));
  assert.ok(!flat(audit.entries).includes(SECRET), 'لا يبلغُ ذيلُ الوصفِ قيدَ الإرسال');
  // والوصفُ القصيرُ يبقى كما هو (‏التقييدُ ليس أعمى)، وغيرُ النصِّ لا يُحوَّلُ نصّاً.
  assert.equal(boundedTelegramText('Bad Request: chat not found'), 'Bad Request: chat not found');
  assert.equal(boundedTelegramText({ toString: () => SECRET }), null);
  assert.equal(boundedTelegramText(' \r\n '), null);
});

test('V90-18: N-1 (‏مراجعةُ `#736`، P4/P4b) — خطأُ مُوائمٍ مسمّى لا ينقلُ سرّاً في رمزِه ولا في وقائعِ تفصيلِه، والتشخيصُ الآمنُ يبقى', async () => {
  const token = 'sk-live-PROBE0xDEADBEEF'; // secret-scan:allow
  const cases = /** @type {Array<[string, () => InferenceAdapterError]>} */ ([
    [
      'سرٌّ في adapterId (‏P4)',
      () =>
        new InferenceAdapterError(ADAPTER_ERRORS.PROVIDER_REFUSED, 'x', {
          adapterId: token,
          status: 500,
          bytes: 12,
        }),
    ],
    ['سرٌّ رمزاً (‏P4b)', () => new InferenceAdapterError(token, 'x', {})],
    // ‏F-2 (‏مراجعةُ `07d67567`): بادئةٌ مُدرَجةٌ يليها سرّ — القائمةُ مطابقةٌ تامّةٌ لا بادئة.
    ['سرٌّ بعدَ `INFERENCE_`', () => new InferenceAdapterError(`INFERENCE_${token}`, 'x', {})],
    [
      'سرٌّ بعدَ `INFERENCE_ADAPTER_`',
      () => new InferenceAdapterError(`INFERENCE_ADAPTER_${token}`, 'x', {}),
    ],
    ['سرٌّ بعدَ `EGRESS_`', () => new InferenceAdapterError(`EGRESS_${token}`, 'x', {})],
    [
      'سرٌّ في كلِّ مفتاحٍ نصّيّ',
      () =>
        new InferenceAdapterError(ADAPTER_ERRORS.TRANSPORT_FAILED, 'x', {
          destination: token,
          field: token,
          outputPath: token,
          cause: token,
          expected: token,
          attemptId: token,
          egressCode: token,
          fingerprint: token,
          status: 503,
        }),
    ],
    [
      'سرٌّ بصيغةِ بصمةٍ ناقصة وعددٍ خارجَ المدى',
      () =>
        new InferenceAdapterError(ADAPTER_ERRORS.PROVIDER_REFUSED, 'x', {
          fingerprint: `hmac-sha256:${token}`,
          status: 7_777_777,
          bytes: -1,
        }),
    ],
  ]);
  for (const [name, make] of cases) {
    const h = await gateWithAdapter({
      execute: async () => {
        throw make();
      },
    });
    await assert.rejects(inferOnce(h), (/** @type {any} */ error) => {
      assert.equal(error.code, 'INFERENCE_EXECUTION_FAILED', name);
      assert.ok(!String(error.message).includes(token), `${name}: ${error.message}`);
      assert.ok(!flat(error.detail).includes(token), name);
      return true;
    });
    assert.ok(!flat(h.log.events).includes(token), `${name}: لا يبلغُ القيد`);
    assert.deepEqual(
      refusalsOf(h.log).map((p) => p.code),
      ['INFERENCE_EXECUTION_FAILED'],
      name,
    );
  }
  // والتشخيصُ ليس أعمى: الرمزُ المُدرَجُ والحالةُ والطولُ والبصمةُ الصحيحةُ ورمزُ خروجٍ مُدرَجٌ تبقى؛ والرمزُ غيرُ المُدرَجِ يُسمّى.
  const fp = 'hmac-sha256:0123456789abcdef';
  const keep = await gateWithAdapter({
    execute: async () => {
      throw new InferenceAdapterError(ADAPTER_ERRORS.TRANSPORT_FAILED, 'x', {
        egressCode: 'EGRESS_DESTINATION_UNKNOWN',
        status: 502,
        bytes: 40,
        fingerprint: fp,
      });
    },
  });
  await assert.rejects(inferOnce(keep), (/** @type {any} */ error) => {
    assert.match(
      error.message,
      new RegExp(
        `INFERENCE_ADAPTER_TRANSPORT_FAILED \\(egressCode=EGRESS_DESTINATION_UNKNOWN، status=502، bytes=40، fingerprint=${fp}؛ نصُّه محجوبٌ`,
        'u',
      ),
    );
    return true;
  });
  // ‏F-3: حدودُ المدى — قيمةٌ خارجَه تُسقَطُ ولا تُنسَخ، وعلى الحدِّ تبقى.
  for (const [
    detail,
    absent,
    present,
  ] of /** @type {Array<[Record<string, unknown>, string[], string[]]>} */ ([
    [
      { status: 600, bytes: 2 ** 31 + 1, limit: -1, timeoutMs: 1.5 },
      ['status=', 'bytes=', 'limit=', 'timeoutMs='],
      [],
    ],
    [{ status: 99, afterAttempt: Number.MAX_SAFE_INTEGER }, ['status=', 'afterAttempt='], []],
    [{ status: 599, bytes: 2 ** 31, limit: 0 }, [], ['status=599', `bytes=${2 ** 31}`, 'limit=0']],
    [{ status: 100 }, [], ['status=100']],
  ])) {
    const h = await gateWithAdapter({
      execute: async () => {
        throw new InferenceAdapterError(ADAPTER_ERRORS.TRANSPORT_FAILED, 'x', detail);
      },
    });
    await assert.rejects(inferOnce(h), (/** @type {any} */ error) => {
      for (const f of absent)
        assert.ok(!String(error.message).includes(f), `${f}: ${error.message}`);
      for (const f of present)
        assert.ok(String(error.message).includes(f), `${f}: ${error.message}`);
      return true;
    });
  }
  const unlisted = await gateWithAdapter({
    execute: async () => {
      throw new InferenceAdapterError(token, 'x', {});
    },
  });
  await assert.rejects(inferOnce(unlisted), /INFERENCE_UNLISTED_NAMED_CODE/u);
});

test('V90-19: N-2 (‏مراجعةُ `#736`، P5) — `InferenceError` تبنيه تبعيّةٌ لا يمرُّ حدَّ `infer` خامّاً، ويُقيَّدُ رفضُه', async () => {
  const token = 'sk-live-PROBE0xDEADBEEF'; // secret-scan:allow
  const forged = () => new InferenceError('INFERENCE_X', `db password=${token}`);
  // (‏أ) السجلُّ يرمي واحداً عندَ `inference.completed` (‏المسبار P5).
  const a = await gateWithAdapter({
    execute: async () => ({ output: 'ok', usage: { inputTokens: 1, outputTokens: 1 } }),
  });
  const append = a.log.append.bind(a.log);
  a.log.append = (
    /** @type {string} */ t,
    /** @type {string} */ actor,
    /** @type {object} */ p,
  ) => {
    if (t === 'inference.completed') throw forged();
    return append(t, actor, p);
  };
  await assert.rejects(inferOnce(a), (/** @type {any} */ error) => {
    assert.equal(error.code, 'INFERENCE_INTERNAL_FAILURE');
    assert.ok(!String(error.message).includes(token), error.message);
    assert.equal(error.detail.refusalRecorded, true);
    return true;
  });
  assert.deepEqual(
    refusalsOf(a.log).map((p) => p.code),
    ['INFERENCE_INTERNAL_FAILURE'],
  );
  assert.ok(!flat(a.log.events).includes(token));
  // (‏ب) مخزنُ الميزانيةِ يرمي واحداً عندَ القراءة، و(‏ج) عندَ الكتابة: المسارانِ اللذانِ كانا يُعيدانِ `error.message` للمسمّى.
  for (const [name, code, budgetStore] of /** @type {Array<[string, string, any]>} */ ([
    [
      'قراءة',
      'INFERENCE_BUDGET_UNREADABLE',
      {
        load: () => {
          throw forged();
        },
        save: () => undefined,
      },
    ],
    [
      'كتابة',
      'INFERENCE_BUDGET_UNPERSISTED',
      {
        load: () => [],
        save: () => {
          throw forged();
        },
      },
    ],
  ])) {
    const h = await gateWithAdapter({ budgetStore });
    await assert.rejects(inferOnce(h), (/** @type {any} */ error) => {
      assert.equal(error.code, code, name);
      assert.ok(!String(error.message).includes(token), `${name}: ${error.message}`);
      return true;
    });
    assert.ok(!flat(h.log.events).includes(token), name);
  }
  // و`#budgetFor` يرمي واحداً مباشرةً (‏لا من المخزن): لا يُعادُ نصُّه.
  const d = await gateWithAdapter();
  const budgetRestore = d.gate.budgetRestore.bind(d.gate);
  d.gate.budgetRestore = () => {
    throw forged();
  };
  await assert.rejects(inferOnce(d), (/** @type {any} */ error) => {
    assert.equal(error.code, 'INFERENCE_BUDGET_UNREADABLE');
    assert.ok(!String(error.message).includes(token), error.message);
    return true;
  });
  d.gate.budgetRestore = budgetRestore;
});

test('V90-20: N-3/R1 — استعادةُ ميزانيةٍ انقطعَت في منتصفِها تُعادُ في النداءِ التالي ولا تُعلَّمُ محمّلة', async () => {
  const now = Date.now();
  const actorId = minister().id;
  const h = await gateWithAdapter({
    tokensPerWindow: 1_000,
    budgetStore: {
      load: () => [
        { actorId: 'agent:other', startedAt: now - 1_000, tokens: 1, cost: 0 },
        { actorId, startedAt: now - 1_000, tokens: 1_000, cost: 0 },
      ],
      save: () => undefined,
    },
  });
  const append = h.gate.log.append.bind(h.gate.log);
  let failOnce = true;
  h.gate.log.append = (
    /** @type {string} */ t,
    /** @type {string} */ a,
    /** @type {object} */ p,
  ) => {
    if (t === 'inference.budget.restored' && failOnce) {
      failOnce = false;
      throw RAW();
    }
    return append(t, a, p);
  };
  await assert.rejects(inferOnce(h), { code: 'INFERENCE_BUDGET_UNREADABLE' });
  // الاستعادةُ لم تكتمل: النداءُ التالي يُعيدُها فيرى استهلاكَ الفاعلِ المُستنفَد — لا ميزانيةً صفريّة.
  await assert.rejects(inferOnce(h), { code: 'INFERENCE_BUDGET_EXCEEDED' });
  assert.ok(
    h.log.events.some((e) => e.type === 'inference.budget.restored' && e.actor === actorId),
    'استعادةُ الفاعلِ مقيَّدةٌ بعدَ الإعادة',
  );
});

test('V90-21: N-3/R3 — مفتاحُ البصمةِ عشوائيٌّ لكلِّ عمليّة: النصُّ نفسُه ببصمتَين مختلفتَين في عمليّتَين', () => {
  const script =
    "import('./src/inference/adapters/contract.mjs').then((m) => process.stdout.write(m.untrustedTextFacts('password=hunter2').fingerprint))";
  const run = () => {
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
      cwd: process.cwd(),
      encoding: 'utf8',
    });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /^hmac-sha256:[0-9a-f]{16}$/u);
    return r.stdout;
  };
  const first = run();
  const second = run();
  assert.notEqual(first, second, 'بصمةٌ ثابتةٌ بينَ العمليّاتِ تُخمَّنُ للمُدخَلِ القصير');
});

test('V90-22: F-1 (‏مراجعةُ `07d67567`) — مفتاحُ البصمةِ من `randomBytes(32)` لا من قيمةٍ تُخمَّن', () => {
  // ‏في عمليّةٍ ابنة: `randomBytes` يُستبدَلُ بقيمةٍ معروفةٍ قبلَ تحميلِ الوحدة، فالبصمةُ يجبُ أن تساوي HMAC بها تماماً.
  // ‏مفتاحٌ من `process.pid` أو الوقتِ أو ثابتٍ لا يساويها؛ ومفتاحٌ من `randomBytes` بطولٍ آخرَ لا يساويها كذلك.
  const script = [
    "import { createRequire, syncBuiltinESMExports } from 'node:module';",
    'const require = createRequire(import.meta.url);',
    "const crypto = require('node:crypto');",
    'const calls = [];',
    'crypto.randomBytes = (n) => { calls.push(n); return Buffer.alloc(n, 0x5a); };',
    'syncBuiltinESMExports();',
    "const m = await import('./src/inference/adapters/contract.mjs');",
    "const text = 'password=hunter2';",
    "const expected = `hmac-sha256:${crypto.createHmac('sha256', Buffer.alloc(32, 0x5a)).update(text, 'utf8').digest('hex').slice(0, 16)}`;",
    'process.stdout.write(JSON.stringify({ calls, got: m.untrustedTextFacts(text).fingerprint, expected }));',
  ].join('\n');
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
    cwd: process.cwd(),
    encoding: 'utf8',
  });
  assert.equal(r.status, 0, r.stderr);
  const { calls, got, expected } = JSON.parse(r.stdout);
  assert.ok(calls.includes(32), `randomBytes(32) لم يُنادَ: ${JSON.stringify(calls)}`);
  assert.equal(got, expected, 'المفتاحُ ليس ناتجَ randomBytes(32)');
});

test('V90-23: B-1/B-2 (‏مراجعةُ `WL-727` على `c8df639d`) — القائمةُ المغلقةُ تردُّ رمزاً بحروفٍ كبيرةٍ وشرطاتٍ سفليّة، والبصمةُ بصيغتِها الثابتةِ حرفاً', async () => {
  // ‏B-1: أسرارُ `V90-18` بحروفٍ صغيرةٍ وشرطات، فنمطٌ عريضٌ مثلُ `/^INFERENCE_[A-Z_]+$/` كانَ ينجو منها. هنا رموزٌ بصيغةِ
  // رمزٍ مُدرَجٍ تماماً (‏حروفٌ كبيرةٌ وشرطاتٌ سفليّة) وليست في القائمة — لا تُنسَخُ رمزاً ولا رمزَ خروج.
  const canaries = [
    'INFERENCE_SECRET_CANARY',
    'INFERENCE_ADAPTER_SECRET_CANARY',
    'EGRESS_SECRET_CANARY',
  ];
  for (const canary of canaries) {
    for (const make of [
      () => new InferenceAdapterError(canary, 'x', {}),
      () =>
        new InferenceAdapterError(ADAPTER_ERRORS.TRANSPORT_FAILED, 'x', {
          egressCode: canary,
          status: 502,
        }),
    ]) {
      const h = await gateWithAdapter({
        execute: async () => {
          throw make();
        },
      });
      await assert.rejects(inferOnce(h), (/** @type {any} */ error) => {
        assert.equal(error.code, 'INFERENCE_EXECUTION_FAILED', canary);
        assert.ok(!String(error.message).includes(canary), `${canary}: ${error.message}`);
        assert.ok(!flat(error.detail).includes(canary), canary);
        return true;
      });
      assert.ok(!flat(h.log.events).includes(canary), `${canary}: لا يبلغُ القيد`);
    }
  }
  // ‏B-2: البصمةُ `hmac-sha256:` وستّةَ عشرَ محرفاً ستّ عشريّاً **ثمّ النهاية** — لا ذيلَ حرٌّ بعدَها، ولا ستّ عشريٌّ أطول
  // (‏قناةٌ بلا سقف)، ولا حروفٌ كبيرة. وحالةٌ غيرُ صحيحةٍ داخلَ المدى تُسقَطُ كذلك.
  const hex16 = '0123456789abcdef';
  for (const [detail, leak] of /** @type {Array<[Record<string, unknown>, string]>} */ ([
    [{ fingerprint: `hmac-sha256:${hex16}SECRETTAILCANARY` }, 'SECRETTAILCANARY'],
    [{ fingerprint: `hmac-sha256:${hex16}\nSECRETLINECANARY` }, 'SECRETLINECANARY'],
    [{ fingerprint: `hmac-sha256:${hex16}${'ab'.repeat(32)}` }, 'ab'.repeat(32)],
    [{ fingerprint: `hmac-sha256:${hex16.toUpperCase()}` }, hex16.toUpperCase()],
    [{ status: 502.5 }, 'status='],
  ])) {
    const h = await gateWithAdapter({
      execute: async () => {
        throw new InferenceAdapterError(ADAPTER_ERRORS.PROVIDER_REFUSED, 'x', detail);
      },
    });
    await assert.rejects(inferOnce(h), (/** @type {any} */ error) => {
      assert.ok(!String(error.message).includes(leak), `${leak}: ${error.message}`);
      assert.ok(!String(error.message).includes('fingerprint='), error.message);
      return true;
    });
    assert.ok(
      !refusalsOf(h.log).some((p) => flat(p).includes(leak)),
      `${leak}: لا يبلغُ قيدَ الرفض`,
    );
  }
});

test('V90-28: XV-06 (‏`EGRESS-PRELOAD-POISON`، حدٌّ مُعلَنٌ في `WL-754`) — تسميمُ `Set.prototype.has` **قبلَ** تحميلِ المُرسِلِ يُمرِّرُ رمزاً غيرَ مُدرَج، والنصُّ يبقى محجوباً', () => {
  // ‏الالتقاطُ عندَ التحميلِ (‏`V90-25`/`V90-26`) يصدُّ تسميمَ ما بعدَ التحميلِ وحدَه: ما يُلتقَطُ مسموماً يبقى مسموماً.
  // ‏هذا الاختبارُ **يوثِّقُ الحدَّ القائمَ ولا يُصلِحُه**: إن صارَ الرمزُ «غيرَ مُدرَج» تحتَ التسميمِ المسبق فقد تغيَّرَ
  // ‏السلوكُ — حدِّثِ الصفَّ `EGRESS-PRELOAD-POISON` في سجلِّ الدَّينِ واقلِبْ هذا التوكيد. الضابطُ (‏بلا تسميم) يُثبِتُ
  // ‏أنّ الفرقَ من التسميمِ وحدَه لا من القناة.
  const script = [
    "if (process.env.XV06_POISON === '1') {",
    '  const orig = Set.prototype.has;',
    "  Set.prototype.has = function (v) { return v === 'EGRESS_SECRET_CANARY' ? true : Reflect.apply(orig, this, [v]); };",
    '}',
    "const { EgressError } = await import('./src/egress/egress-gate.mjs');",
    "const { NotificationDispatcher } = await import('./src/notifications/dispatcher.mjs');",
    'const entries = [];',
    'const audit = { appendSealed: async (type, actor, data) => { entries.push({ type, actor, data }); } };',
    "const channel = { name: 'x', async send() { throw new EgressError('EGRESS_SECRET_CANARY', `نصٌّ ${process.env.XV06_SECRET}`); } };",
    'const d = new NotificationDispatcher({ channels: [channel], clock: () => 1000, audit, forbidLoopback: false });',
    "const r = await d.dispatch({ ownerId: 'owner:probe', channel: 'x', subject: 's', body: 'b', sentAtMs: 1000 }, '123456789');",
    'process.stdout.write(JSON.stringify({ reason: r.failureReason, flat: JSON.stringify([r, entries]) }));',
  ].join('\n');
  const run = (/** @type {string} */ poison) => {
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
      cwd: process.cwd(),
      encoding: 'utf8',
      env: { ...process.env, XV06_POISON: poison, XV06_SECRET: SECRET },
    });
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout);
  };
  const control = run('0');
  assert.equal(
    control.reason,
    'CHANNEL_THREW (CHANNEL_UNLISTED_NAMED_CODE): نصُّه محجوبٌ (‏LIVE-90)',
  );
  const poisoned = run('1');
  assert.equal(poisoned.reason, 'CHANNEL_THREW (EGRESS_SECRET_CANARY): نصُّه محجوبٌ (‏LIVE-90)');
  for (const out of [control, poisoned]) assert.ok(!out.flat.includes(SECRET), out.flat);
});

// اختباراتُ المُرسِلِ والقنوات — بما فيها منعُ loopback والـ mock.
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  NOTIFICATION_ERRORS,
  NotificationDispatcher,
  NotificationError,
  TelegramBotChannel,
  EmailChannel,
  assertNotLoopback,
  createNotificationResult,
  isLoopbackDestination,
  maskDestination,
} from '../../src/notifications/index.mjs';

/**
 * سجلٌّ في الذاكرةِ بواجهةِ `appendSealed` المنتظَرة — بديلُ اختبارٍ معلَنٌ لـ`sealedAudit`
 * (‏`LIVE-91`: المُرسِلُ لا يُبنى بلا سجلّ). `fail` يُسمّي القيدَ الذي يُرفَضُ ختمُه.
 * @param {{ fail?: string }} [options]
 */
function memoryAudit(options = {}) {
  /** @type {Array<{ type: string, actor: string, data: Record<string, unknown> }>} */
  const entries = [];
  return {
    entries,
    /** @param {string} type @param {string} actor @param {object} data */
    appendSealed: async (type, actor, data) => {
      if (type === options.fail) throw new Error(`disk full: /var/secret/${type}`);
      entries.push({ type, actor, data: /** @type {Record<string, unknown>} */ (data) });
    },
  };
}

// ── منعُ loopback ──

test('isLoopbackDestination يُعيدُ true لـ localhost', () => {
  assert.ok(isLoopbackDestination('http://localhost:9800/notify'));
  assert.ok(isLoopbackDestination('http://127.0.0.1:9800/notify'));
  assert.ok(isLoopbackDestination('https://localhost/notify'));
});

test('isLoopbackDestination يُعيدُ false لعنوانٍ خارجيٍّ', () => {
  assert.ok(!isLoopbackDestination('https://api.telegram.org'));
  assert.ok(!isLoopbackDestination('smtp.gmail.com'));
});

test('assertNotLoopback يرفضُ localhost', () => {
  assert.throws(
    () => assertNotLoopback('http://localhost:9800/notify'),
    (/** @type {unknown} */ e) =>
      e instanceof NotificationError && e.code === NOTIFICATION_ERRORS.LOOPBACK_FORBIDDEN,
  );
});

test('assertNotLoopback يرفضُ 127.0.0.1', () => {
  assert.throws(
    () => assertNotLoopback('http://127.0.0.1:9800/notify'),
    (/** @type {unknown} */ e) =>
      e instanceof NotificationError && e.code === NOTIFICATION_ERRORS.LOOPBACK_FORBIDDEN,
  );
});

// ─ـ maskDestination ──

test('maskDestination يُخفي الوجهةَ في السجلِّ', () => {
  const masked = maskDestination('8634283336');
  assert.ok(masked.includes('***'));
  assert.ok(!masked.includes('8634283336'));
});

// ── المُرسِلُ بقناةٍ مُحقنة ──

test('NotificationDispatcher يُسجِّلُ قناةً ويُوجِّهُ الرسالةَ عبرها', async () => {
  const sent = [];
  const dispatcher = new NotificationDispatcher({
    channels: [
      {
        name: 'test_channel',
        send: async (message, destination) => {
          sent.push({ message, destination });
          return createNotificationResult({
            channel: 'test_channel',
            ownerId: message.ownerId,
            maskedDestination: maskDestination(destination),
            state: 'sent',
            attemptedAtMs: message.sentAtMs,
            providerMessageId: 'msg-123',
            providerResult: 'ok',
          });
        },
      },
    ],
    clock: () => 5000,
    audit: memoryAudit(),
    forbidLoopback: false,
  });

  const result = await dispatcher.dispatch(
    {
      ownerId: 'owner:king',
      channel: 'test_channel',
      subject: 'اختبار',
      body: 'رسالة',
      sentAtMs: 5000,
    },
    '8634283336',
  );

  assert.equal(result.state, 'sent');
  assert.equal(result.providerMessageId, 'msg-123');
  assert.equal(sent.length, 1);
});

test('NotificationDispatcher يُعيدُ not_configured لقناةٍ غيرِ مُسجَّلة', async () => {
  const dispatcher = new NotificationDispatcher({
    clock: () => 5000,
    audit: memoryAudit(),
    forbidLoopback: false,
  });

  const result = await dispatcher.dispatch(
    { ownerId: 'owner:king', channel: 'unknown', subject: 'اختبار', body: 'رسالة', sentAtMs: 5000 },
    '8634283336',
  );

  assert.equal(result.state, 'not_configured');
});

test('NotificationDispatcher يرفضُ وجهةَ loopback', async () => {
  const dispatcher = new NotificationDispatcher({
    channels: [
      {
        name: 'test_channel',
        send: async () =>
          createNotificationResult({
            channel: 'test_channel',
            ownerId: 'x',
            maskedDestination: 'x',
            state: 'sent',
            attemptedAtMs: 0,
          }),
      },
    ],
    clock: () => 5000,
    audit: memoryAudit(),
    forbidLoopback: true,
  });

  await assert.rejects(
    () =>
      dispatcher.dispatch(
        {
          ownerId: 'owner:king',
          channel: 'test_channel',
          subject: 'اختبار',
          body: 'رسالة',
          sentAtMs: 5000,
        },
        'http://localhost:9800/notify',
      ),
    (/** @type {unknown} */ e) =>
      e instanceof NotificationError && e.code === NOTIFICATION_ERRORS.LOOPBACK_FORBIDDEN,
  );
});

test('NotificationDispatcher يُقيِّدُ المحاولةَ ثمّ النتيجةَ في السجلِّ بمعرِّفٍ واحد', async () => {
  const audit = memoryAudit();
  const dispatcher = new NotificationDispatcher({
    channels: [
      {
        name: 'test_channel',
        send: async (message, destination) =>
          createNotificationResult({
            channel: 'test_channel',
            ownerId: message.ownerId,
            maskedDestination: maskDestination(destination),
            state: 'sent',
            attemptedAtMs: message.sentAtMs,
            providerMessageId: 'msg-1',
          }),
      },
    ],
    clock: () => 5000,
    audit,
    forbidLoopback: false,
  });

  await dispatcher.dispatch(
    {
      ownerId: 'owner:king',
      channel: 'test_channel',
      subject: 'اختبار',
      body: 'رسالة',
      sentAtMs: 5000,
    },
    '8634283336',
  );

  assert.deepEqual(
    audit.entries.map((e) => e.type),
    ['notification.attempted', 'notification.dispatched'],
  );
  assert.equal(audit.entries[1]?.actor, 'owner:king');
  assert.equal(audit.entries[1]?.data.state, 'sent');
  assert.equal(typeof audit.entries[0]?.data.notificationId, 'string');
  assert.equal(audit.entries[0]?.data.notificationId, audit.entries[1]?.data.notificationId);
  // لا تُكتبُ الوجهةُ الخامُّ ولا نصُّ الرسالةِ في السجلِّ
  assert.ok(!JSON.stringify(audit.entries).includes('8634283336'));
  assert.ok(!JSON.stringify(audit.entries).includes('رسالة'));
});

test('NotificationDispatcher يُمسكُ فشلَ القناةِ ويُسجِّلُه', async () => {
  const dispatcher = new NotificationDispatcher({
    channels: [
      {
        name: 'failing',
        send: async () => {
          throw new Error('network error');
        },
      },
    ],
    clock: () => 5000,
    audit: memoryAudit(),
    forbidLoopback: false,
  });

  const result = await dispatcher.dispatch(
    { ownerId: 'owner:king', channel: 'failing', subject: 'اختبار', body: 'رسالة', sentAtMs: 5000 },
    '8634283336',
  );

  assert.equal(result.state, 'failed');
  // `LIVE-90` ③ (‏`WL-722`): كانَ هذا التأكيدُ يُثبِّتُ العيبَ (‏نصُّ الرميِ الخامِّ في `failureReason`). المقيسُ الآن:
  // الفشلُ مُمسَكٌ ومُسجَّلٌ بسببٍ ظاهرٍ محجوب، والنصُّ الخامُّ غائب — والتسرّبُ نفسُه في `V90-7`.
  assert.ok(!result.failureReason?.includes('network error'));
  assert.match(String(result.failureReason), /^CHANNEL_THREW: .*محجوب/u);
});

// ── القنوات ──

test('TelegramBotChannel يُعيدُ not_configured بلا token', async () => {
  const channel = TelegramBotChannel({ getToken: () => undefined });
  const result = await channel.send(
    {
      ownerId: 'owner:king',
      channel: 'telegram_bot',
      subject: 'اختبار',
      body: 'رسالة',
      sentAtMs: 5000,
    },
    '8634283336',
  );
  assert.equal(result.state, 'not_configured');
});

test('EmailChannel يُعيدُ not_configured بلا إعداد', async () => {
  const channel = EmailChannel({ getSmtpConfig: () => null });
  const result = await channel.send(
    { ownerId: 'owner:king', channel: 'email', subject: 'اختبار', body: 'رسالة', sentAtMs: 5000 },
    'test@example.com',
  );
  assert.equal(result.state, 'not_configured');
});

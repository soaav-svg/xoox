// `WL-714` — `LIVE-91` وط-٣ (‏`docs/decisions/WL-701-live-81-composition-contracts.md`):
// المُرسِلُ لا يُبنى بلا سجلٍّ ذي `appendSealed` منتظَر، وكلُّ إرسالٍ يُسبَقُ بقيدِ محاولةٍ مختوم
// ويُتبَعُ بقيدِ نتيجةٍ مختوم بالمعرِّفِ نفسِه. فشلُ الختمِ قبلَ القناةِ ⇒ لا نداءَ لها؛ وبعدَها ⇒
// رفضٌ مسمّى `afterSend: true` («ربّما خرجت الرسالة») لا نجاحٌ يُعادُ بلا خاتمة.
//
// - `L91-1` البناء: بلا سجلٍّ أو بسجلٍّ متزامنٍ وحدَه ⇒ `DISPATCHER_AUDIT_REQUIRED`.
// - `L91-2` الترتيب: `notification.attempted` ⇒ القناة ⇒ `notification.dispatched`.
// - `L91-3` الانتظار: القناةُ لا تُنادى قبلَ أن يُحَلَّ ختمُ المحاولة.
// - `L91-4` فشلُ ختمِ المحاولة ⇒ لا نداءَ للقناة، `afterSend: false`، ولا نصَّ خطأٍ خامّ.
// - `L91-5` فشلُ ختمِ النتيجة ⇒ رفضٌ `afterSend: true` بمعرِّفِ المحاولةِ المكتوب.
// - `L91-6` على السلسلةِ الحقيقيّة: `sealedAudit(PersistentEventLog)` بخاتمٍ يفشل ⇒ لا نداءَ وقرصٌ فارغ.
// - `L91-7` الساعةُ غيرُ العدديّةِ رمزُها `DISPATCHER_CLOCK_INVALID` لا رمزُ السجلّ.
// - `L91-8` حملا القيدَين يوافقانِ عقدَيهما في `config/events.yaml` (‏`assertPayloadValid`) لكلِّ مسار.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  NOTIFICATION_ERRORS,
  NotificationDispatcher,
  NotificationError,
  createNotificationResult,
} from '../../src/notifications/index.mjs';
import { assertPayloadValid, loadEventsPolicy } from '../../src/events/index.mjs';
import { PersistentEventLog } from '../../src/root-of-trust/persistent-log.mjs';
import { sealedAudit } from '../../src/root-of-trust/sealed-audit.mjs';
import { registerTmpRoot } from '../helpers/tmp-roots.mjs';

const TMP = registerTmpRoot(fs.mkdtempSync(path.join(os.tmpdir(), 'live91-dispatcher-')));

const MESSAGE = Object.freeze({
  ownerId: 'owner:test-only',
  channel: 'test_channel',
  subject: 'اختبار',
  body: 'نصٌّ لا يُكتَبُ في السجلّ',
  sentAtMs: 5000,
});

/** قناةٌ تعدُّ نداءاتِها وتُعيدُ `sent`. */
function countingChannel() {
  const spy = { calls: 0 };
  return {
    spy,
    channel: {
      name: 'test_channel',
      /** @param {import('../../src/notifications/dispatcher.mjs').NotificationMessage} message */
      send: async (message) => {
        spy.calls += 1;
        return createNotificationResult({
          channel: 'test_channel',
          ownerId: message.ownerId,
          maskedDestination: '86***36',
          state: 'sent',
          attemptedAtMs: message.sentAtMs,
          providerMessageId: 'msg-1',
        });
      },
    },
  };
}

/** @param {{ fail?: string }} [options] */
function memoryAudit(options = {}) {
  /** @type {Array<{ type: string, data: Record<string, unknown> }>} */
  const entries = [];
  return {
    entries,
    /** @param {string} type @param {string} _actor @param {object} data */
    appendSealed: async (type, _actor, data) => {
      if (type === options.fail) throw new Error(`EIO: /var/secret/${type} token=TEST-ONLY`);
      entries.push({ type, data: /** @type {Record<string, unknown>} */ (data) });
    },
  };
}

/** @param {unknown} e @param {boolean} afterSend */
function isAuditFailed(e, afterSend) {
  return (
    e instanceof NotificationError &&
    e.code === NOTIFICATION_ERRORS.DISPATCHER_AUDIT_FAILED &&
    /** @type {any} */ (e.detail).afterSend === afterSend &&
    !e.message.includes('/var/secret') &&
    !e.message.includes('TEST-ONLY')
  );
}

test('L91-1: لا يُبنى المُرسِلُ بلا سجلٍّ ذي appendSealed', () => {
  const { channel } = countingChannel();
  for (const audit of [undefined, null, 0, 'log', {}, { append: () => undefined }]) {
    assert.throws(
      () => new NotificationDispatcher(/** @type {any} */ ({ channels: [channel], audit })),
      (/** @type {unknown} */ e) =>
        e instanceof NotificationError && e.code === NOTIFICATION_ERRORS.DISPATCHER_AUDIT_REQUIRED,
      String(audit),
    );
  }
  assert.throws(
    () => new NotificationDispatcher(/** @type {any} */ (undefined)),
    (/** @type {unknown} */ e) =>
      e instanceof NotificationError && e.code === NOTIFICATION_ERRORS.DISPATCHER_AUDIT_REQUIRED,
  );
});

test('L91-2: المحاولةُ ثمّ القناةُ ثمّ النتيجة، بمعرِّفٍ واحد', async () => {
  /** @type {string[]} */
  const order = [];
  const dispatcher = new NotificationDispatcher({
    channels: [
      {
        name: 'test_channel',
        send: async (message) => {
          order.push('channel');
          return createNotificationResult({
            channel: 'test_channel',
            ownerId: message.ownerId,
            maskedDestination: 'x',
            state: 'sent',
            attemptedAtMs: 5000,
          });
        },
      },
    ],
    clock: () => 5000,
    forbidLoopback: false,
    audit: {
      /** @param {string} type @param {string} _a @param {any} data */
      appendSealed: async (type, _a, data) => {
        order.push(`${type}#${data.notificationId}`);
      },
    },
  });
  await dispatcher.dispatch(MESSAGE, '8634283336');
  await dispatcher.dispatch(MESSAGE, '8634283336');
  assert.deepEqual(order, [
    'notification.attempted#ntf-5000-1',
    'channel',
    'notification.dispatched#ntf-5000-1',
    'notification.attempted#ntf-5000-2',
    'channel',
    'notification.dispatched#ntf-5000-2',
  ]);
});

test('L91-3: القناةُ لا تُنادى قبلَ أن يُحَلَّ ختمُ المحاولة', async () => {
  const { spy, channel } = countingChannel();
  /** @type {() => void} */
  let release = () => undefined;
  const gate = new Promise((resolve) => {
    release = () => resolve(undefined);
  });
  const dispatcher = new NotificationDispatcher({
    channels: [channel],
    clock: () => 5000,
    forbidLoopback: false,
    audit: {
      /** @param {string} type */
      appendSealed: async (type) => {
        if (type === 'notification.attempted') await gate;
      },
    },
  });
  const pending = dispatcher.dispatch(MESSAGE, '8634283336');
  for (let i = 0; i < 20; i += 1) await new Promise((r) => setTimeout(r, 0));
  assert.equal(spy.calls, 0, 'نادت القناةُ قبلَ ختمِ قيدِ المحاولة');
  release();
  const result = await pending;
  assert.equal(spy.calls, 1);
  assert.equal(result.state, 'sent');
});

test('L91-4: فشلُ ختمِ المحاولةِ ⇒ لا نداءَ للقناة، ورفضٌ مسمّى بلا نصِّ خطأٍ خامّ', async () => {
  const { spy, channel } = countingChannel();
  const audit = memoryAudit({ fail: 'notification.attempted' });
  const dispatcher = new NotificationDispatcher({
    channels: [channel],
    clock: () => 5000,
    forbidLoopback: false,
    audit,
  });
  await assert.rejects(dispatcher.dispatch(MESSAGE, '8634283336'), (e) => isAuditFailed(e, false));
  assert.equal(spy.calls, 0);
  assert.deepEqual(audit.entries, []);
});

test('L91-5: فشلُ ختمِ النتيجةِ ⇒ رفضٌ afterSend=true، وقيدُ المحاولةِ مكتوبٌ بمعرِّفِه', async () => {
  const { spy, channel } = countingChannel();
  const audit = memoryAudit({ fail: 'notification.dispatched' });
  const dispatcher = new NotificationDispatcher({
    channels: [channel],
    clock: () => 5000,
    forbidLoopback: false,
    audit,
  });
  /** @type {any} */
  let caught = null;
  await assert.rejects(dispatcher.dispatch(MESSAGE, '8634283336'), (e) => {
    caught = e;
    return isAuditFailed(e, true);
  });
  assert.equal(spy.calls, 1, 'القناةُ نوديت — والرفضُ يقولُ ذلك');
  assert.deepEqual(
    audit.entries.map((e) => e.type),
    ['notification.attempted'],
  );
  assert.equal(caught.detail.notificationId, audit.entries[0]?.data.notificationId);
  assert.ok(!JSON.stringify(audit.entries).includes(MESSAGE.body));
  assert.ok(!JSON.stringify(audit.entries).includes('8634283336'));
});

test('L91-5b: قناةٌ غيرُ مسجَّلةٍ لا تُنادى، وفشلُ ختمِ نتيجتِها afterSend=false', async () => {
  const audit = memoryAudit({ fail: 'notification.dispatched' });
  const dispatcher = new NotificationDispatcher({ channels: [], audit, forbidLoopback: false });
  await assert.rejects(dispatcher.dispatch({ ...MESSAGE, channel: 'unknown' }, '8634283336'), (e) =>
    isAuditFailed(e, false),
  );
});

test('L91-6: على sealedAudit(PersistentEventLog) بخاتمٍ يفشل ⇒ لا نداءَ للقناة ولا قيدَ على القرص', async () => {
  const file = path.join(registerTmpRoot(fs.mkdtempSync(path.join(TMP, 'log-'))), 'events.jsonl');
  const failingSealer = Object.freeze({
    keyId: 'TEST-ONLY-FAILING-SEAL',
    seal: async () => {
      throw new Error('TEST-ONLY seal failure');
    },
    open: async () => {
      throw new Error('unreachable');
    },
  });
  const persistent = new PersistentEventLog(file, { sealer: failingSealer, env: {} });
  const { spy, channel } = countingChannel();
  const dispatcher = new NotificationDispatcher({
    channels: [channel],
    audit: sealedAudit(persistent),
    forbidLoopback: false,
  });
  await assert.rejects(dispatcher.dispatch(MESSAGE, '8634283336'), (e) => isAuditFailed(e, false));
  assert.equal(spy.calls, 0);
  const onDisk = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim() : '';
  assert.equal(onDisk, '');
});

test('L91-7: الساعةُ غيرُ العدديّةِ تُرفَضُ برمزِها لا برمزِ السجلّ', () => {
  assert.throws(
    () =>
      new NotificationDispatcher({
        audit: memoryAudit(),
        clock: /** @type {any} */ (() => 'now'),
      }),
    (/** @type {unknown} */ e) =>
      e instanceof NotificationError && e.code === NOTIFICATION_ERRORS.DISPATCHER_CLOCK_INVALID,
  );
});

test('L91-8: حملا notification.attempted وnotification.dispatched يوافقانِ عقدَيهما في كلِّ مسار', async () => {
  const policy = loadEventsPolicy();
  const audit = memoryAudit();
  const { channel } = countingChannel();
  const dispatcher = new NotificationDispatcher({
    channels: [
      channel,
      {
        name: 'throwing',
        send: async () => {
          throw new Error('network');
        },
      },
    ],
    clock: () => 5000,
    forbidLoopback: false,
    audit,
  });
  await dispatcher.dispatch(MESSAGE, '8634283336');
  await dispatcher.dispatch({ ...MESSAGE, channel: 'throwing' }, '8634283336');
  await dispatcher.dispatch({ ...MESSAGE, channel: 'unknown' }, '8634283336');
  assert.deepEqual(
    audit.entries.map((e) => e.type),
    [
      'notification.attempted',
      'notification.dispatched',
      'notification.attempted',
      'notification.dispatched',
      'notification.dispatched',
    ],
  );
  for (const entry of audit.entries) {
    assert.doesNotThrow(() => assertPayloadValid(policy, entry.type, entry.data), entry.type);
  }
});

// ‏`WL-718` — ط-٤ (‏ع-٩): مُوائمُ `Notifier` (‏`src/incident-response/notifier.mjs`) ⇒ `NotificationDispatcher`.
//
// **الحقيقيّ:** `Notifier` و`buildNotification` ونقاطُ التسليمِ من `config/incident-response.yaml` بالمحمِّلِ نفسِه،
// و`NotificationDispatcher` بقيدَيه المنتظَرَين (‏ط-٣)، والمُوائم.
// **بدائلُ الاختبارِ الصريحة — غيرُ إنتاجيّةٍ بالاسم، ولا مدخلَ مالكٍ مختلَق:** قناةٌ اسمُها `test_only_channel`
// تعدُّ نداءاتِها وتُعيدُ الحالةَ المطلوبة؛ وسجلٌّ ذو `appendSealed` يحفظُ القيودَ في مصفوفة؛ والمالكُ
// `TEST-ONLY-OWNER` ووجهتُه `TEST-ONLY-DESTINATION-0000` — لا معرِّفاتُ المالكِ ولا المناوبين (‏م6/م8).

import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import process from 'node:process';

import {
  buildNotification,
  loadIncidentResponsePolicy,
  Notifier,
} from '../../src/incident-response/index.mjs';
import {
  NotificationDispatcher,
  createNotificationResult,
} from '../../src/notifications/dispatcher.mjs';
import { NOTIFICATION_ERRORS } from '../../src/notifications/errors.mjs';
import { createIncidentDispatchSender } from '../../src/notifications/incident-sender.mjs';

const POLICY = loadIncidentResponsePolicy({ dir: path.join(process.cwd(), 'config') });
const CHANNEL_IDS = [...new Set(POLICY.rules.map((r) => r.channel))];
const OWNER = 'TEST-ONLY-OWNER';
const DESTINATION = 'TEST-ONLY-DESTINATION-0000';

/** @param {{ state?: import('../../src/notifications/dispatcher.mjs').NotificationState, failAudit?: 'attempted' | 'dispatched' | null }} [opts] */
function rig(opts = {}) {
  /** @type {Array<{ type: string, actor: string, data: any }>} */
  const audit = [];
  /** @type {Array<{ message: any, destination: string }>} */
  const sends = [];
  const channel = {
    name: 'test_only_channel',
    /** @param {any} message @param {string} destination */
    send: async (message, destination) => {
      sends.push({ message, destination });
      return createNotificationResult({
        channel: 'test_only_channel',
        ownerId: message.ownerId,
        maskedDestination: 'TE***00',
        state: opts.state ?? 'sent',
        attemptedAtMs: message.sentAtMs,
      });
    },
  };
  const dispatcher = new NotificationDispatcher({
    channels: [channel],
    clock: () => 9_000,
    audit: {
      /** @param {string} type @param {string} actor @param {object} data */
      appendSealed: async (type, actor, data) => {
        if (opts.failAudit && type === `notification.${opts.failAudit}`)
          throw new Error('seal failed');
        audit.push({ type, actor, data });
        return { type };
      },
    },
  });
  const routes = CHANNEL_IDS.map((channelId) => ({
    channelId,
    ownerId: OWNER,
    channel: 'test_only_channel',
    destination: DESTINATION,
  }));
  const sender = createIncidentDispatchSender({ dispatcher, routes, clock: () => 7_777 });
  const notifier = new Notifier({ endpoints: POLICY.delivery.endpoints, sender });
  return { audit, sends, dispatcher, sender, notifier };
}

/** @param {string} channel */
const alertOn = (channel) =>
  buildNotification({
    rule: POLICY.rules.find((r) => r.channel === channel)?.id ?? 'rule',
    severity: 'critical',
    channel,
    incident: 'inc-1',
    raisedAtMs: 1_000,
  });

test('IA-1: كلُّ قناةِ تنبيهٍ في الوثيقةِ لها نقطةُ تسليمٍ، والمُوائمُ يُسلِّمُ عبرَها إلى المُرسِلِ بقيدَين ومعرِّفٍ واحد', async () => {
  assert.ok(CHANNEL_IDS.length >= 2, 'قناتا تنبيهٍ على الأقلّ في الوثيقة');
  for (const id of CHANNEL_IDS) {
    const { audit, sends, notifier } = rig();
    assert.ok(notifier.endpointFor(id), `نقطةُ تسليمٍ لـ${id}`);
    const notification = alertOn(id);
    const result = await notifier.deliver(notification, 2_000);
    assert.equal(sends.length, 1);
    assert.equal(sends[0]?.destination, DESTINATION, 'الوجهةُ من المسارِ لا من url نقطةِ التسليم');
    assert.equal(sends[0]?.message.ownerId, OWNER);
    assert.equal(sends[0]?.message.body, notification.message);
    assert.equal(sends[0]?.message.sentAtMs, 7_777, 'الساعةُ المحقونةُ لا raisedAtMs');
    assert.match(sends[0]?.message.subject, /critical/);
    assert.deepEqual(
      audit.map((e) => e.type),
      ['notification.attempted', 'notification.dispatched'],
    );
    assert.equal(audit[0]?.data.notificationId, audit[1]?.data.notificationId);
    assert.ok(!JSON.stringify(audit).includes(DESTINATION), 'الوجهةُ الخامّةُ لا تُقيَّد');
    // ‏`sent` قبولٌ لا تسليم، ورمزُ HTTP لم يُقَسْ في هذا المسار.
    assert.equal(result.delivered, false);
    assert.equal(result.status, 0);
  }
});

test('IA-2: القبولُ ليس التسليم — delivered صحيحٌ لـstate=delivered وحدَه', async () => {
  for (const [state, want] of /** @type {const} */ ([
    ['delivered', true],
    ['sent', false],
    ['accepted', false],
    ['failed', false],
  ])) {
    const { sender } = rig({ state });
    const out = await sender.send('ignored', 'POST', alertOn(String(CHANNEL_IDS[0])));
    assert.equal(out.delivered, want, state);
    assert.equal(out.state, state);
    assert.equal(out.status, 0);
  }
});

test('IA-3: قناةُ تنبيهٍ بلا مسارٍ رفضٌ مسمّى قبلَ أيِّ نداءٍ للمُرسِل — لا قيدَ ولا إرسال', async () => {
  const { audit, sends, sender } = rig();
  await assert.rejects(
    sender.send('http://localhost:9800/x', 'POST', {
      ...alertOn(String(CHANNEL_IDS[0])),
      channel: 'channel:unrouted',
    }),
    (/** @type {any} */ e) => e.code === NOTIFICATION_ERRORS.INCIDENT_ROUTE_MISSING,
  );
  assert.equal(sends.length, 0);
  assert.equal(audit.length, 0);
  // وعبرَ `Notifier`: نقطةُ تسليمٍ بلا مسار ⇒ غيرُ مُسلَّمٍ والرمزُ في النصّ.
  const { notifier } = (() => {
    const r = rig();
    const lone = createIncidentDispatchSender({
      dispatcher: r.dispatcher,
      routes: [],
      clock: () => 1,
    });
    return { notifier: new Notifier({ endpoints: POLICY.delivery.endpoints, sender: lone }) };
  })();
  const res = await notifier.deliver(alertOn(String(CHANNEL_IDS[0])), 2_000);
  assert.equal(res.delivered, false);
  assert.match(String(/** @type {any} */ (res).error), /NOTIFICATION_INCIDENT_ROUTE_MISSING/);
});

test('IA-4: البناءُ يرفضُ بالرمز — مُرسِلٌ غائب، ساعةٌ غائبة، ومسارٌ ناقصٌ أو مكرَّرٌ أو إلى قناةٍ غيرِ مسجَّلة', () => {
  const { dispatcher } = rig();
  const route = {
    channelId: 'channel:audit-desk',
    ownerId: OWNER,
    channel: 'test_only_channel',
    destination: DESTINATION,
  };
  /** @param {any} deps @param {string} code */
  const refuses = (deps, code) =>
    assert.throws(
      () => createIncidentDispatchSender(deps),
      (/** @type {any} */ e) => e.code === code,
    );
  refuses({ routes: [route], clock: () => 1 }, NOTIFICATION_ERRORS.INCIDENT_DISPATCHER_REQUIRED);
  refuses(
    { dispatcher: { dispatch: async () => ({}) }, routes: [route], clock: () => 1 },
    NOTIFICATION_ERRORS.INCIDENT_DISPATCHER_REQUIRED,
  );
  refuses({ dispatcher, routes: [route] }, NOTIFICATION_ERRORS.INCIDENT_CLOCK_INVALID);
  refuses(
    { dispatcher, routes: [route], clock: () => Number.NaN },
    NOTIFICATION_ERRORS.INCIDENT_CLOCK_INVALID,
  );
  refuses({ dispatcher, clock: () => 1 }, NOTIFICATION_ERRORS.INCIDENT_ROUTE_INVALID);
  for (const field of ['channelId', 'ownerId', 'channel', 'destination']) {
    refuses(
      { dispatcher, routes: [{ ...route, [field]: '  ' }], clock: () => 1 },
      NOTIFICATION_ERRORS.INCIDENT_ROUTE_INVALID,
    );
  }
  refuses(
    { dispatcher, routes: [route, route], clock: () => 1 },
    NOTIFICATION_ERRORS.INCIDENT_ROUTE_INVALID,
  );
  refuses(
    { dispatcher, routes: [{ ...route, channel: 'telegram_bot' }], clock: () => 1 },
    NOTIFICATION_ERRORS.INCIDENT_ROUTE_INVALID,
  );
});

test('IA-5: فشلُ قيدِ المحاولةِ لا يُنادي القناة، وفشلُ قيدِ النتيجةِ يبقى رمزاً مسمّى — وكلاهما غيرُ مُسلَّمٍ عندَ المُبلِّغ', async () => {
  {
    const { sends, sender, notifier } = rig({ failAudit: 'attempted' });
    await assert.rejects(
      sender.send('u', 'POST', alertOn(String(CHANNEL_IDS[0]))),
      (/** @type {any} */ e) =>
        e.code === NOTIFICATION_ERRORS.DISPATCHER_AUDIT_FAILED && e.detail.afterSend === false,
    );
    assert.equal(sends.length, 0);
    const res = await notifier.deliver(alertOn(String(CHANNEL_IDS[0])), 2_000);
    assert.equal(res.delivered, false);
  }
  {
    const { sends, sender } = rig({ failAudit: 'dispatched', state: 'delivered' });
    await assert.rejects(
      sender.send('u', 'POST', alertOn(String(CHANNEL_IDS[0]))),
      (/** @type {any} */ e) =>
        e.code === NOTIFICATION_ERRORS.DISPATCHER_AUDIT_FAILED && e.detail.afterSend === true,
    );
    assert.equal(sends.length, 1, 'القناةُ نُوديَت — «ربّما خرجت»، لا نجاحٌ يُعاد');
  }
});

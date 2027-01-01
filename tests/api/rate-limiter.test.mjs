/**
 * XVA-004 — اختباراتٌ سلوكيّةٌ لضماناتِ حدِّ المعدَّل (`src/api/rate-limiter.mjs`).
 *
 * سببُ الملفّ: المراجعُ المستقلُّ أثبتَ على `main@7cddfe42` أنّ أربعَ طفراتٍ في
 * `RateLimiter` تنجو من كلِّ الاختباراتِ القائمة (M2 مضاعفةُ النافذة، M3 المفتاحُ
 * يتجاهلُ الفاعل، M4 المفتاحُ يتجاهلُ المسار، M5 الرفضُ يمدِّدُ النافذة). هذا
 * الملفُّ يُثبِّتُ كلَّ ضمانٍ بسلوكٍ مقيسٍ بساعةٍ مُحقَنةٍ، فلا يعتمدُ على زمنِ
 * الجهاز. ولا يمسُّ الشيفرةَ المحميّة.
 *
 * خارجَ النطاقِ عمداً: سلوكُ رجوعِ الساعةِ للخلف (XVA-003) عيبٌ سلوكيٌّ مفتوحٌ
 * يحتاجُ إصلاحاً في ملفٍّ محميٍّ بـ`WL-429`؛ فلا يُختبَرُ هنا كي لا يُكتَبَ اختبارٌ
 * يُثبِّتُ السلوكَ المعيبَ أو يسقطُ على `main`.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { RATE_LIMIT_ERRORS, RateLimitError, RateLimiter } from '../../src/api/index.mjs';

const T0 = Date.parse('2026-12-31T00:00:00.000Z');

/**
 * ساعةٌ مُحقَنةٌ يتحكّمُ بها الاختبار.
 * @param {number} [startMs]
 */
function clock(startMs = T0) {
  let nowMs = startMs;
  return {
    now: () => new Date(nowMs),
    advance: (/** @type {number} */ ms) => {
      nowMs += ms;
    },
  };
}

/**
 * @param {{ windowSeconds?: number, maxCalls?: number, rules?: Map<string, { windowSeconds: number, maxCalls: number }> | null }} [opts]
 */
function limiter({ windowSeconds = 60, maxCalls = 3, rules = null } = {}) {
  const c = clock();
  const rl = new RateLimiter({ fallback: { windowSeconds, maxCalls }, rules, now: c.now });
  return { rl, c };
}

/**
 * @param {() => unknown} fn
 * @returns {RateLimitError}
 */
function expectLimited(fn) {
  let caught = null;
  try {
    fn();
  } catch (e) {
    caught = e;
  }
  assert.ok(caught instanceof RateLimitError, 'المتوقَّعُ رفضُ حدِّ المعدَّل');
  assert.equal(caught.code, RATE_LIMIT_ERRORS.RATE_LIMITED);
  return /** @type {RateLimitError} */ (caught);
}

test('XVA-004/M1: الحدُّ maxCalls نداءً بالضبط — والنداءُ التالي مرفوض', () => {
  const { rl } = limiter({ maxCalls: 3 });
  const r = { routeId: 'state.agents.list', actorId: 'agent:a' };
  assert.equal(rl.consume(r).remaining, 2);
  assert.equal(rl.consume(r).remaining, 1);
  assert.equal(rl.consume(r).remaining, 0);
  expectLimited(() => rl.consume(r));
});

test('XVA-004/M2: النافذةُ تنتهي عند windowSeconds بالضبط لا بعدَها', () => {
  const { rl, c } = limiter({ windowSeconds: 60, maxCalls: 1 });
  const r = { routeId: 'state.agents.list', actorId: 'agent:a' };
  const first = rl.consume(r);
  assert.equal(first.resetAt, new Date(T0 + 60_000).toISOString());
  const refused = expectLimited(() => rl.consume(r));
  assert.equal(refused.retryAfterSeconds, 60);
  assert.equal(refused.windowSeconds, 60);
  c.advance(59_999);
  expectLimited(() => rl.consume(r));
  c.advance(1);
  assert.equal(rl.consume(r).remaining, 0, 'بعدَ windowSeconds بالضبط تبدأُ نافذةٌ جديدة');
});

test('XIR-009: resetAt ثابتٌ على بدايةِ النافذةِ في كلِّ نداءٍ داخلَها لا على لحظةِ النداء', () => {
  const { rl, c } = limiter({ windowSeconds: 60, maxCalls: 3 });
  const r = { routeId: 'state.agents.list', actorId: 'agent:a' };
  const expected = new Date(T0 + 60_000).toISOString();
  assert.equal(rl.consume(r).resetAt, expected);
  c.advance(25_000);
  assert.equal(rl.consume(r).resetAt, expected, 'النداءُ الثاني داخلَ النافذةِ لا يُزيحُ resetAt');
  c.advance(34_999);
  assert.equal(rl.consume(r).resetAt, expected, 'والثالثُ قبيلَ نهايتِها كذلك');
  c.advance(1);
  assert.equal(
    rl.consume(r).resetAt,
    new Date(T0 + 120_000).toISOString(),
    'النافذةُ الجديدةُ تبدأُ عند T0+60s فينتهي resetAt عند T0+120s',
  );
});

test('XVA-004/M3: المفتاحُ يشملُ الفاعل — استنفادُ فاعلٍ لا يحجبُ غيرَه على المسارِ نفسِه', () => {
  const { rl } = limiter({ maxCalls: 2 });
  const a = { routeId: 'state.agents.list', actorId: 'agent:a' };
  const b = { routeId: 'state.agents.list', actorId: 'agent:b' };
  rl.consume(a);
  rl.consume(a);
  expectLimited(() => rl.consume(a));
  assert.equal(rl.consume(b).remaining, 1);
  assert.equal(rl.consume(b).remaining, 0);
  expectLimited(() => rl.consume(b));
});

test('XVA-004/M4: المفتاحُ يشملُ المسار — استنفادُ مسارٍ لا يُنفِقُ حدَّ مسارٍ آخرَ للفاعلِ نفسِه', () => {
  const { rl } = limiter({ maxCalls: 2 });
  const r1 = { routeId: 'state.agents.list', actorId: 'agent:a' };
  const r2 = { routeId: 'state.agents.get', actorId: 'agent:a' };
  rl.consume(r1);
  rl.consume(r1);
  expectLimited(() => rl.consume(r1));
  assert.equal(rl.consume(r2).remaining, 1);
});

test('XVA-004/M5: النداءُ المرفوضُ بالحدِّ لا يمدِّدُ النافذةَ ولا يُزادُ به العدّاد', () => {
  const { rl, c } = limiter({ windowSeconds: 60, maxCalls: 1 });
  const r = { routeId: 'state.agents.list', actorId: 'agent:a' };
  rl.consume(r);
  c.advance(30_000);
  const mid = expectLimited(() => rl.consume(r));
  assert.equal(mid.retryAfterSeconds, 30, 'المهلةُ تُحسَبُ من بدايةِ النافذةِ الأصليّة');
  c.advance(20_000);
  for (let i = 0; i < 5; i += 1) expectLimited(() => rl.consume(r));
  c.advance(10_000);
  assert.equal(rl.consume(r).remaining, 0, 'الإلحاحُ بالمرفوضِ لا يحوّلُ الحدَّ حظراً دائماً');
});

test('XVA-004: القاعدةُ المُعلَنةُ لمسارٍ تغلبُ الافتراض، والافتراضُ يحكمُ غيرَه', () => {
  const rules = new Map([['state.audit.list', { windowSeconds: 10, maxCalls: 1 }]]);
  const { rl, c } = limiter({ windowSeconds: 60, maxCalls: 3, rules });
  const special = { routeId: 'state.audit.list', actorId: 'agent:a' };
  const other = { routeId: 'state.agents.list', actorId: 'agent:a' };
  assert.equal(rl.consume(special).limit, 1);
  expectLimited(() => rl.consume(special));
  assert.equal(rl.consume(other).limit, 3);
  c.advance(10_000);
  assert.equal(rl.consume(special).remaining, 0);
});

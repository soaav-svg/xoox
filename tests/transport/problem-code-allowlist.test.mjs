/**
 * حاجزُ القائمةِ المغلقةِ لرموزِ الرفضِ على السلكِ — إغلاقُ تسرُّبِ `code` الخامِّ.
 *
 * **العيبُ الذي تُقيسُه هذه الحالاتُ، وقد قِيسَ في المصدرِ لا افتُرِض:** كانَ
 * `codeOf` يُعيدُ `error.code` الخامَ متى كانَ نصّاً غيرَ فارغٍ، وكانَ `problemFor`
 * يضعُ الرمزَ نفسَه في جسمِ `HTTP` ولو لم يكنْ له ترجمةٌ مُعلَنةٌ. فأيُّ قيمةٍ
 * يضعُها مصدرٌ غيرُ موثوقٍ في `code` — رمزٌ داخليٌّ غيرُ مُعلَنٍ، أو قيمةٌ تشبهُ
 * سرّاً، أو نصٌّ يحملُ سطراً جديداً — كانت تبلغُ السلكَ **حرفاً بحرفٍ**.
 *
 * **وطفراتُ العَودةِ هنا حالاتُ اختبارٍ لا تعليقات:** كلُّ حالةٍ تُعيدُ العيبَ
 * القديمَ صريحاً (رمزٌ خامٌّ غيرُ مُدرَجٍ، أو `getter` يرمي، أو `Proxy` يفخُّ)
 * وتُثبِتُ أنّ الردَّ الآنَ `TRANSPORT_INTERNAL` وحدَه. فمن أعادَ النسخَ الخامَّ
 * سقطَتْ حالتُه، ولم يمرَّ العيبُ صامتاً.
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { TRANSPORT_ERRORS } from '../../src/transport/index.mjs';
import { STATUS_BY_CODE, codeOf, problemFor } from '../../src/transport/problem.mjs';

const INTERNAL = TRANSPORT_ERRORS.INTERNAL;

test('رمزٌ مُعلَنٌ يمرُّ كما هو — القائمةُ المغلقةُ لا تُغلقِ الصحيحَ', () => {
  for (const code of Object.keys(STATUS_BY_CODE)) {
    assert.equal(codeOf({ code }), code, `رمزٌ مُعلَنٌ رُدَّ خطأً: ${code}`);
    const { status, body } = problemFor(code);
    assert.equal(body.code, code, `رمزٌ مُعلَنٌ استُبدِلَ في الجسمِ: ${code}`);
    assert.equal(status, STATUS_BY_CODE[code]);
  }
});

test('رمزٌ خامٌّ غيرُ مُدرَجٍ لا يبلغُ الجسمَ — يُستبدَلُ بـ`TRANSPORT_INTERNAL`', () => {
  // طفرةُ العَودةِ الأولى: النصُّ الخامُّ كما كانَ يُنسَخُ قبلَ الإصلاح.
  const raw = 'INTERNAL_DB_DSN_POSTGRES://user:pa55w0rd@db/xuux';
  assert.equal(codeOf({ code: raw }), INTERNAL, 'الرمزُ الخامُّ عبرَ من `codeOf`');
  const { status, body } = problemFor(raw);
  assert.equal(status, 500);
  assert.equal(body.code, INTERNAL);
  assert.ok(!JSON.stringify(body).includes('pa55w0rd'), 'السرُّ بلغَ جسمَ الردِّ');
});

test('`problemFor` وحدَها لا تنسخُ رمزاً غيرَ مُدرَجٍ — البابُ الثاني مُغلَقٌ', () => {
  // `problemFor` مُصدَّرةٌ وتُنادَى من مواضعَ أُخرى؛ فحرسُ `codeOf` وحدَه لا يكفي.
  for (const raw of [
    'NOT_A_CODE',
    'TRANSPORT_INTERNAL_FAKE',
    '__proto__',
    'constructor',
    'toString',
    'TRANSPORT_ROUTE_UNKNOWN ',
  ]) {
    const { status, body } = problemFor(raw);
    assert.equal(status, 500, `حالةٌ غيرُ متوقَّعةٍ للرمزِ: ${raw}`);
    assert.equal(body.code, INTERNAL, `رمزٌ غيرُ مُدرَجٍ بلغَ الجسمَ: ${raw}`);
  }
});

test('أنواعٌ غيرُ نصّيّةٍ لا تُقرأُ رموزاً', () => {
  const nonStrings = [
    42,
    0,
    true,
    false,
    null,
    undefined,
    Symbol('code'),
    123n,
    [],
    ['TRANSPORT_ROUTE_UNKNOWN'],
    {},
    { toString: () => 'TRANSPORT_ROUTE_UNKNOWN' },
    () => 'TRANSPORT_ROUTE_UNKNOWN',
  ];
  for (const value of nonStrings) {
    assert.equal(
      codeOf({ code: value }),
      INTERNAL,
      `نوعٌ غيرُ نصٍّ قُرِئَ رمزاً: ${String(value)}`,
    );
  }
});

test('نصٌّ فارغٌ أو مسافاتٌ وحدَها ليستْ رمزاً', () => {
  for (const value of ['', ' ', '\t', '\n', '\r\n', '   \u00a0 ']) {
    assert.equal(codeOf({ code: value }), INTERNAL);
  }
});

test('`getter` يرمي لا يُسقِطُ الردَّ ولا يُسرِبُ قيمتَه', () => {
  const error = {
    get code() {
      throw new Error('secret-inside-getter');
    },
  };
  assert.equal(codeOf(error), INTERNAL);
  const { status, body } = problemFor(codeOf(error));
  assert.equal(status, 500);
  assert.ok(!JSON.stringify(body).includes('secret-inside-getter'));
});

test('`Proxy` يفخُّ فحصَ الملكيّةِ أو `get` لا يُفلِتُ استثناءً إلى السلكِ', () => {
  const ownTrap = new Proxy(
    {},
    {
      getOwnPropertyDescriptor() {
        throw new Error('own-trap-secret');
      },
    },
  );
  assert.equal(codeOf(ownTrap), INTERNAL);

  const getTrap = new Proxy(
    { code: 'TRANSPORT_ROUTE_UNKNOWN' },
    {
      get() {
        throw new Error('get-trap-secret');
      },
    },
  );
  assert.equal(codeOf(getTrap), INTERNAL);

  // وكيلٌ يُعلِنُ رمزاً مُدرَجاً كخاصيّةٍ ذاتيّةٍ يُقبَلُ لأنّه مُدرَجٌ — القائمةُ
  // هي الحكمُ لا شكلُ الحاملِ.
  const listed = new Proxy({ code: TRANSPORT_ERRORS.ROUTE_UNKNOWN }, {});
  assert.equal(codeOf(listed), TRANSPORT_ERRORS.ROUTE_UNKNOWN);
});

test('سطرٌ جديدٌ أو حقنُ ترويسةٍ في الرمزِ لا يُنسَخُ', () => {
  for (const raw of [
    'TRANSPORT_INTERNAL\r\nX-Injected: 1',
    'TRANSPORT_INTERNAL\nX-Injected: 1',
    'Bearer sk-live-0123456789',
  ]) {
    const { body } = problemFor(codeOf({ code: raw }));
    assert.equal(body.code, INTERNAL);
    assert.ok(!JSON.stringify(body).includes('X-Injected'));
    assert.ok(!JSON.stringify(body).includes('sk-live'));
  }
});

test('الخطأُ غيرُ الكائنِ والخطأُ المُفرَّغُ يُردّانِ `TRANSPORT_INTERNAL`', () => {
  for (const error of [null, undefined, 'boom', 7, true, Symbol('x')]) {
    assert.equal(codeOf(error), INTERNAL);
  }
  assert.equal(codeOf({}), INTERNAL);
  assert.equal(codeOf(Object.create({ code: TRANSPORT_ERRORS.ROUTE_UNKNOWN })), INTERNAL);
});

test('الرمزُ المُدرَجُ لا يُبحَثُ في سلسلةِ النموذجِ الأوليِّ', () => {
  // نموذجٌ أوليٌّ مُلوَّثٌ يُعلِنُ رمزاً مُدرَجاً؛ ولا يُقبَلُ إلا المفتاحُ الذاتيُّ.
  const polluted = Object.create({ code: TRANSPORT_ERRORS.ROUTE_UNKNOWN });
  assert.equal(codeOf(polluted), INTERNAL);
});

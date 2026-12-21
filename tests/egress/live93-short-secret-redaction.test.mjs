/**
 * ‏`#9`/`I-2`: تنقيحُ المكوّناتِ السرّيّةِ **القصيرة** (‏`WL-734`).
 *
 * **العيبُ المقيس:** `MIN_INDEPENDENT_SECRET_PART = 12` كانَ يُبقي مكوّناتِ سرٍّ حقيقيّةً قصيرةً
 * (‏`svcuser1` بطولِ 8، `Pa55word_x1` بطولِ 11) ظاهرةً في نصِّ خطأٍ يُعادُ إلى المُنادي؛ والحدُّ نفسُه
 * لم يكن قرارَ تصميمٍ موثَّقاً بل تقليلَ تنقيحٍ زائد. خُفِّضَ إلى 4 مع تغطيةٍ سياقيّةٍ للمكوّناتِ 1–3.
 *
 * هذا الملفُّ يختبرُ السياسةَ **مباشرةً** على دالّةِ التنقيحِ لا عبرَ سلكٍ مُصطنَع: كلُّ صفٍّ مدخلٌ
 * ومخرجٌ متوقَّع، والطفراتُ في `live93-mutations.test.mjs` تُثبتُ أنّ إزالةَ الحمايةِ تُرسبُ الاختبار.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { redactSecretValues } from '../../src/egress/https-transport.mjs';

const SHORT = 'svcuser1:Pa55word_x1';

/**
 * يؤكِّدُ غيابَ كلِّ شكلٍ من أشكالِ السرِّ عن النصِّ، ووجودَ علامةِ الحجبِ إن طُلب.
 * @param {string} text
 * @param {readonly string[]} secrets
 * @param {readonly string[]} forbidden
 */
const assertRedacted = (text, secrets, forbidden) => {
  const out = redactSecretValues(text, secrets);
  for (const form of forbidden) {
    assert.ok(!out.includes(form), `تسرَّبَ «${form}» في «${out}»`);
  }
  assert.ok(out.includes('[محجوب]'), `لا حجبَ في «${out}»`);
  return out;
};

test('S-1: المكوّنُ القصيرُ وحدَه (‏8 و11 محرفاً) يُحجَبُ مستقلاً — الخامُّ والنصُّ المحيط', () => {
  assertRedacted(`user=svcuser1 ok`, [SHORT], ['svcuser1']);
  assertRedacted(`pass=Pa55word_x1 ok`, [SHORT], ['Pa55word_x1']);
  assertRedacted(`x svcuser1:Pa55word_x1 y`, [SHORT], ['svcuser1', 'Pa55word_x1']);
});

test('S-2: البادئةُ واللاحقةُ لا تُخفيان المكوّنَ (المطابقةُ الجزئيّةُ لا تحتاجُ حدّاً)', () => {
  assertRedacted(`pre-svcuser1:Pa55word_x1-post`, [SHORT], ['svcuser1', 'Pa55word_x1']);
  assertRedacted(`token=xxxPa55word_x1yyy`, [SHORT], ['Pa55word_x1']);
});

test('S-3: كلُّ صيغِ الفاصلِ المرمَّزةِ تُحجَبُ (‏%3A/%3a/%253A/HTML/JSON)', () => {
  const forms = [
    'svcuser1%3APa55word_x1',
    'svcuser1%3aPa55word_x1',
    'svcuser1%253APa55word_x1',
    'svcuser1&#58;Pa55word_x1',
    'svcuser1&colon;Pa55word_x1',
    'svcuser1\\u003aPa55word_x1',
  ];
  for (const form of forms) {
    assertRedacted(`echo ${form} end`, [SHORT], ['svcuser1', 'Pa55word_x1']);
  }
});

test('S-4: المكوّنُ في path وquery وعلى حدودِ المقطعِ يُحجَب', () => {
  assertRedacted(`https://h/bot1:svcuser1:Pa55word_x1/send`, [SHORT], ['svcuser1', 'Pa55word_x1']);
  assertRedacted(
    `https://h/x?cred=svcuser1%3aPa55word_x1&y=1`,
    [SHORT],
    ['svcuser1', 'Pa55word_x1'],
  );
  assertRedacted(`https://h/svcuser1:Pa55word_x1#frag`, [SHORT], ['svcuser1', 'Pa55word_x1']);
});

test('S-5: مكوّنٌ مقسومٌ بعلاماتِ HTML أو فاصلٍ مُرمَّزٍ لا يُهرَب من الحجب', () => {
  assertRedacted(`a svcuser1&#58;Pa55word_x1 b`, [SHORT], ['svcuser1', 'Pa55word_x1']);
  assertRedacted(`a svcuser1&colon;Pa55word_x1 b`, [SHORT], ['svcuser1', 'Pa55word_x1']);
});

test('S-6: أطوالُ 4..11 محرفاً تُحجَبُ مستقلاً — كلُّ طولٍ على حِدة', () => {
  for (let length = 4; length <= 11; length += 1) {
    const part = 'a'.repeat(length - 1) + 'Z';
    const secret = `${part}:TailValue_9`;
    assertRedacted(`echo ${part} end`, [secret], [part]);
    assertRedacted(`echo ${secret} end`, [secret], [part]);
  }
});

test('S-7: المكوّنُ 1–3 محارفَ يُحجَبُ سياقياً مع الفاصلِ قبلَه وبعدَه (الحدُّ الموثَّق)', () => {
  const secret = 'ab:CD9x';
  assertRedacted(`a ab:CD9x b`, [secret], ['CD9x']);
  // سياقيٌّ: المكوّنُ القصيرُ ملتصقٌ بفاصلٍ يُحجَب، وكذلك مع الفاصلِ المرمَّز.
  assertRedacted(`ab%3aCD9x`, [secret], ['CD9x']);
  // الخطرُ المتبقِّي الموثَّق: مكوّنٌ بطولِ 1–3 **وحدَه** بعدَ حذفِ الفاصلِ لا يُحجَب بلا إفسادِ نصٍّ عامّ.
  const alone = redactSecretValues('ab', [secret]);
  assert.equal(alone, 'ab', 'تغيَّرَ سلوكُ الحدِّ الموثَّق دون تحديثِ DocumentedDecision');
});

test('S-8: لا تنقيحَ مفرطٌ لنصٍّ لا يحملُ السرَّ (الكلماتُ العاديّةُ تبقى)', () => {
  const text = 'the user service password is incorrect and the request failed';
  assert.equal(redactSecretValues(text, [SHORT]), text);
  // ومكوّنٌ بطولِ أربعةٍ لا يُحجَبُ إن لم يكن مكوّناً من مكوّناتِ هذا السرّ.
  assert.equal(redactSecretValues('pass and word', [SHORT]), 'pass and word');
});

test('S-9: ترميزُ المكوّنِ نفسِه (‏encodeURIComponent) يُحجَب إن اختلفَ عن الخام', () => {
  const secret = 'pa:ss word/9';
  assertRedacted(`echo ${encodeURIComponent(secret)} end`, [secret], [encodeURIComponent(secret)]);
});

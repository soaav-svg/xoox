// اختبارُ مولِّدِ السجلِّ الموحَّد — `WL-648` (‏`scripts/gen-unified-register.mjs`).
//
// **ما يُثبَت:** (١) كلُّ صفٍّ بلا علامةِ إغلاقٍ في السجلِّ الحقيقيِّ يظهرُ مرّةً واحدةً، ومعه الصفّانِ المُضافانِ
// وحدَهما؛ (٢) الصفُّ المُعلَّمُ بالإغلاقِ لا يظهر؛ (٣) `|` داخلَ الكودِ يُهرَّبُ فلا تنكسرُ الخليّة (‏`DOC-31`)؛
// (٤) تصنيفُ «سيادة المالك» من القائمةِ الصريحةِ وحدَها، وصفُّ المجلسِ يُعلِنُ أنّ الإغلاقَ لا يُفوَّض؛
// (٥) لا سطرَ يبدأُ بـ«الحالة: » (‏حاجزُ القوالب). قراءةٌ فقط: لا قاعدةَ ولا جذرَ مؤقّت.

import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { parseDebtRows } from '../../scripts/lib/project-state.mjs';
import {
  OUTPUT,
  REGISTER,
  SOVEREIGN,
  SUPPLEMENTS,
  renderUnifiedRegister,
  lastDated,
  READY_FOR_REVIEW,
  unifiedStatus,
} from '../../scripts/gen-unified-register.mjs';

/** @param {string} md */
function tableIds(md) {
  return md
    .split('\n')
    .filter((l) => /^\| `/u.test(l))
    .map((l) => String((/^\| `([^`]+)`/u.exec(l) ?? ['', ''])[1]));
}

const FIXTURE = [
  '## 4 — الجدول',
  '',
  '### 4.6 ديون',
  '',
  '| المعرِّفُ | الدَينُ | معيارُ الإغلاقِ | مَن |',
  '| --- | --- | --- | --- |',
  '| ~~`LIVE-1`~~ 🟢 | مغلق | — | منفذ |',
  '| `LIVE-2` | مفتوح `a|b` في `WL-123` و#77 | معيار | منفذ |',
  '| `EXT-1` | حماية | — | مالك |',
  '',
  '## 8 — مصفوفة',
  '',
  '| الدَّين | العيب | دليل | الأثر | السبب | المالك | قرار | الإصلاح | اختبار | دليل الإغلاق | CI | التبعيات | الصنف |',
  '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
  '| `LIVE-2` | ع | §4.6 | — | — | المجلس | مجلس | لا `x|y` شيء | اختبار | حكم المجلس | — | — | D |',
  '| `EXT-1` | ع | §6 | — | — | المالك | مالك | تسجيل | — | قرار المالك | — | — | C |',
  '',
].join('\n');

test('WL-648: السجلُّ الحقيقيّ — كلُّ صفٍّ بلا علامةٍ مرّةً واحدةً ومعه المُضافانِ وحدَهما', () => {
  const text = readFileSync(REGISTER, 'utf8');
  const open = parseDebtRows(text)
    .filter((r) => !r.closed)
    .map((r) => r.id);
  const ids = tableIds(renderUnifiedRegister(text));
  assert.deepEqual(ids, [...open, ...SUPPLEMENTS.map((s) => s.id)]);
  assert.equal(new Set(ids).size, ids.length, 'معرِّفٌ مكرَّر');
});

test('WL-648: العيّنة — المُغلَقُ يغيب، و`|` في الكودِ مهرَّب، والتصنيفُ من القائمة', () => {
  const md = renderUnifiedRegister(FIXTURE);
  const ids = tableIds(md);
  assert.ok(!ids.includes('LIVE-1'), 'صفٌّ مُعلَّمٌ بالإغلاقِ ظهر');
  const live2 = md.split('\n').find((l) => l.startsWith('| `LIVE-2`')) ?? '';
  const ext1 = md.split('\n').find((l) => l.startsWith('| `EXT-1`')) ?? '';
  // اثنتا عشرةَ خليّة (‏`WL-720`: الحالةُ الموحَّدةُ وآخرُ تحقّق) ⇒ ثلاثةَ عشرَ فاصلاً غيرَ مهرَّب.
  for (const row of [live2, ext1]) {
    assert.equal(row.split(/(?<!\\)\|/u).length - 2, 12, row);
  }
  assert.match(live2, /^\| `LIVE-2` \| `BLOCKED_COUNCIL` \|/u);
  assert.match(ext1, /^\| `EXT-1` \| `BLOCKED_OWNER` \|/u);
  assert.match(live2, /`WL-123`/u);
  assert.match(live2, /#77/u);
  assert.match(live2, /لا يُفوَّض/u);
  assert.ok(SOVEREIGN['EXT-1'] !== undefined);
  assert.match(ext1, /سيادة المالك/u);
  assert.ok(!/^الحالة: /mu.test(md), 'سطرٌ يبدأُ بـ«الحالة: »');
});

// `WL-673`: انزاحَت الوثيقةُ المولَّدةُ عن مصدرِها على رأسِ التكاملِ `2e683021` دونَ أن يرسبَ شيء — فبقيَ
// `LIVE-79`/`LIVE-81` صنفَ A بعدَ أن صارا C، وغابَ `LIVE-82` كلُّه. فصارَ التطابقُ البايتيُّ (‏`--check`) شرطاً
// في الاختبار: أيُّ تعديلٍ في السجلِّ بلا إعادةِ توليدٍ يُرسِبُه.
test('WL-673: الوثيقةُ المولَّدةُ الملتزَمةُ تطابقُ مصدرَها بايتاً ببايت', () => {
  const expected = renderUnifiedRegister(readFileSync(REGISTER, 'utf8'));
  const actual = readFileSync(OUTPUT, 'utf8');
  assert.ok(
    actual === expected,
    `\`${OUTPUT}\` منزاحٌ عن \`${REGISTER}\` — أعِدْ توليدَه بـ\`node scripts/gen-unified-register.mjs --write\``,
  );
});

test('WL-720: الحالةُ الموحَّدةُ مشتقّةٌ آليّاً — السيادةُ قبلَ كلِّ شيء، ولا CLOSED_VERIFIED، والتاريخُ آخرُ المكتوب', () => {
  const sov = '**سيادة المالك** — x';
  const council = 'منفّذ (مفوَّض) — **والإغلاقُ حكمُ المجلسِ أو المراجعِ المستقلّ** (‏لا يُفوَّض)';
  const del = 'منفّذ (مفوَّض)';
  assert.equal(unifiedStatus('X', sov, 'B'), 'BLOCKED_OWNER');
  assert.equal(unifiedStatus('X', council, 'D'), 'BLOCKED_COUNCIL');
  assert.equal(unifiedStatus('X', del, 'C'), 'BLOCKED_OWNER');
  assert.equal(unifiedStatus('X', del, 'E'), 'BLOCKED_OWNER');
  assert.equal(unifiedStatus('X', del, 'B'), 'IN_PROGRESS');
  assert.equal(unifiedStatus('X', del, 'A'), 'OPEN');
  assert.equal(unifiedStatus('X', del, 'F'), 'OPEN');
  assert.equal(lastDated('[`WL-1`، 2026-12-12] ثمّ (2026-12-15) و2026-01-30'), '2026-12-15');
  assert.equal(lastDated('بلا تاريخ'), '—');
  // على السجلِّ الحقيقيّ: كلُّ صفٍّ بحالةٍ من الخمس، ولا `CLOSED_VERIFIED`، والسياديُّ كلُّه `BLOCKED_OWNER`.
  const md = renderUnifiedRegister(readFileSync(REGISTER, 'utf8'));
  const rows = md.split('\n').filter((l) => l.startsWith('| `'));
  const allowed = new Set([
    'OPEN',
    'IN_PROGRESS',
    'READY_FOR_REVIEW',
    'BLOCKED_OWNER',
    'BLOCKED_COUNCIL',
  ]);
  for (const row of rows) {
    const status = /^\| `[^`]+` \| `([A-Z_]+)`/u.exec(row)?.[1] ?? '';
    assert.ok(allowed.has(status), row.slice(0, 80));
    if (/سيادة المالك/u.test(row)) assert.equal(status, 'BLOCKED_OWNER', row.slice(0, 80));
  }
  assert.ok(!md.includes('| `CLOSED_VERIFIED`'), 'حالةُ إغلاقٍ في وثيقةِ غيرِ المُغلَق');
  for (const id of Object.keys(READY_FOR_REVIEW)) {
    assert.ok(
      rows.some((r) => r.startsWith(`| \`${id}\` | \`READY_FOR_REVIEW\``)),
      id,
    );
  }
});

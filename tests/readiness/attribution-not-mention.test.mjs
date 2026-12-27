// اختبارُ إغلاقِ الدَّينِ `LIVE-4`: **الإسنادُ يُقرأ من حقلِه والسياقُ يُسمّى سياقاً**.
//
// الدَّينُ (مُكتشَفٌ في `WL-169`) أنّ مولِّدَ `docs/READINESS_REPORT.md` كان يقرأ
// **كلَّ ذِكرٍ** لمعرِّفِ بندٍ داخلَ مُدخلةِ سجلٍّ **دليلَ تنفيذٍ له** — فذِكرُ خطوةٍ
// في سياقِ «هذه الوثيقةُ قديمةٌ» أو «هذه الخطوةُ محجوبةٌ» **يُصيِّرُها ذاتَ دليلٍ**،
// **وذِكرُ الحَجبِ ليس إنجازاً.**
//
// ويُقاس الإغلاقُ **بالرفضِ لا بالقبولِ وحدَه**: لكلِّ قاعدةٍ اختبارٌ يُثبِتُ أنّها
// **تَرفُضُ** ما كان يمرُّ قبلَها، ومُطفَرةٌ (mutation) تُصطنَع في الشفرةِ نفسِها
// فيُشغَّل الحاجزُ فيها ويُشترَط رمزُ خروجٍ غيرُ الصفرِ — **فقاعدةٌ لم تُرَ رافضةً
// مرّةً واحدةً قاعدةٌ لا يُعرَف أتعملُ أصلاً.** والأصلُ يُردُّ في `finally` بايتاً
// ببايتٍ ويُثبَت ردُّه. (‏`WL-759`، XR-12: صارت الطفرةُ على نسخةٍ مؤقّتةٍ من الشجرةِ لا على `src/` — انظرْ
// `runGuardOnMutatedCopy` أدناه.)

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { loadReadinessContract } from '../../src/readiness/contract.mjs';
import {
  ATTRIBUTION_FIELD_TITLE,
  attributionTextOf,
  evidenceFor,
  NEUTRAL_REFERENCE_PREFIX,
  readWorkLogEntries,
} from '../../src/readiness/evidence.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const EVIDENCE = path.join(ROOT, 'src/readiness/evidence.mjs');

/** @param {string} body @returns {string[]} */
function kindsFor(body) {
  const entries = readWorkLogEntries(`### [2026-01-01] — WL-000 — مُدخلةُ قياسٍ\n${body}\n`);
  return evidenceFor('M4.03', {
    entries,
    roadmapRows: new Map(),
    workLogPath: 'probe',
    roadmapPath: 'probe',
  }).map((ref) => ref.kind);
}

/** @param {string} root @returns {{ status: number | null, stderr: string }} */
function runGuardAt(root) {
  const result = spawnSync(process.execPath, [path.join(root, 'scripts/guard-readiness.mjs')], {
    cwd: root,
    encoding: 'utf8',
    timeout: 180_000,
  });
  return { status: result.status, stderr: `${result.stdout}\n${result.stderr}` };
}

// ── `WL-759` (‏XR-12): الطفرةُ على نسخةٍ مؤقّتةٍ لا على `src/` ──
//
// كانت الطفرتانِ تكتبانِ في `src/readiness/evidence.mjs` الحقيقيِّ ثمّ تُعيدانِه في `finally`؛ فتشغيلٌ متزامنٌ لاختبارٍ آخرَ
// يقرأُ الشفرةَ مطفَّرةً فيسقطُ سقوطاً غيرَ حتميّ (‏مقيسٌ في المراجعةِ الجنائيّة: `attribution-not-mention.test.mjs:111`)، وقطعُ
// العمليّةِ قبلَ `finally` يتركُ الشفرةَ مطفَّرةً. فالآنَ يُنسَخُ ما يقرؤه الحاجزُ (‏`src` و`scripts` و`config` و`docs` و`tests/readiness` و`.github/workflows` وملفّاتُ الجذر — `R9` يقرأُ الأخيرَين)
// إلى مجلدٍ مؤقّت، وتُطفَّرُ النسخةُ ويُشغَّلُ حاجزُها هي، ويُثبَتُ أنّ الأصلَ لم يُلمَسْ بايتاً.
const COPIED_DIRS = ['src', 'scripts', 'config', 'docs', 'tests/readiness', '.github/workflows'];

/**
 * @param {string} needle
 * @param {string} replacement
 * @returns {{ status: number | null, stderr: string, controlStatus: number | null }}
 */
function runGuardOnMutatedCopy(needle, replacement) {
  const before = fs.readFileSync(EVIDENCE, 'utf8');
  assert.ok(before.includes(needle), 'موضعُ المُطفَرةِ غيرُ موجودٍ — فالاختبارُ لا يقيس شيئاً.');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'xuux-r11-'));
  try {
    for (const name of fs.readdirSync(ROOT, { withFileTypes: true })) {
      if (name.isFile()) fs.copyFileSync(path.join(ROOT, name.name), path.join(tmp, name.name));
    }
    for (const dir of COPIED_DIRS) {
      fs.cpSync(path.join(ROOT, dir), path.join(tmp, dir), { recursive: true });
    }
    fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(tmp, 'node_modules'), 'dir');
    // ضابط: النسخةُ غيرُ المطفَّرةِ تمرُّ — فالرسوبُ بعدَها من الطفرةِ لا من النسخ.
    const control = runGuardAt(tmp);
    const target = path.join(tmp, 'src/readiness/evidence.mjs');
    fs.writeFileSync(target, before.replace(needle, replacement), 'utf8');
    const mutated = runGuardAt(tmp);
    return { ...mutated, controlStatus: control.status };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
    assert.equal(
      fs.readFileSync(EVIDENCE, 'utf8'),
      before,
      'الأصلُ في src/ تغيّر — الطفرةُ يجبُ ألّا تلمسَه.',
    );
  }
}

test('حقلُ «المسار والخطوة» يُقرأ إسناداً مُعلَناً لا ذِكراً', () => {
  assert.deepEqual(kindsFor(`- **${ATTRIBUTION_FIELD_TITLE}:** الخطوة M4.03\n- **الحالة:** تمّة`), [
    'evidence:worklog-attribution',
  ]);
});

test('ترويسةُ «المسار والخطوة» تُقرأ إسناداً كسطرِ القائمةِ', () => {
  assert.deepEqual(kindsFor(`#### ${ATTRIBUTION_FIELD_TITLE}\n\nالخطوة M4.03 والبوابة G7.`), [
    'evidence:worklog-attribution',
  ]);
});

test('ذِكرُ الحَجبِ في المتنِ يُقرأ ذِكراً سياقيّاً — لا إسناداً', () => {
  // هذا **جوهرُ الدَّينِ**: قبلَ الإغلاقِ كان النوعُ الواحدُ يجعلُ هذا الذِّكرَ
  // مساوياً لإسنادٍ مُعلَنٍ، فيُقرأ الحَجبُ إنجازاً.
  const kinds = kindsFor(
    `- **${ATTRIBUTION_FIELD_TITLE}:** الخطوة M9.09\n\nوالخطوة M4.03 محجوبةٌ لا عملَ عليها هنا.`,
  );
  assert.deepEqual(kinds, ['evidence:worklog-mention']);
  assert.ok(!kinds.includes('evidence:worklog-attribution'));
});

test('صيغةُ الإحالةِ المحيَّدةِ تُخرِجُ الذِّكرَ من الدليلِ كلِّه', () => {
  for (const body of [
    `- **${ATTRIBUTION_FIELD_TITLE}:** الخطوة M9.09\n\nووثيقةُ ${NEUTRAL_REFERENCE_PREFIX}\`M4.03\` قديمةٌ.`,
    `- **${ATTRIBUTION_FIELD_TITLE}:** لا عملَ على ${NEUTRAL_REFERENCE_PREFIX}M4.03`,
    `- **${ATTRIBUTION_FIELD_TITLE}:** الخطوة M9.09\n\nراجِعْ ${NEUTRAL_REFERENCE_PREFIX} M4.03 لاحقاً.`,
  ]) {
    assert.deepEqual(kindsFor(body), [], `صيغةٌ محيَّدةٌ قُرِئت دليلاً: ${body}`);
  }
});

test('الحيادُ للذِّكرِ لا للمُدخلةِ: ذِكرٌ محيَّدٌ وآخرُ غيرُ محيَّدٍ يُقرأ الثاني', () => {
  assert.deepEqual(
    kindsFor(
      `- **${ATTRIBUTION_FIELD_TITLE}:** الخطوة M9.09\n\nووثيقةُ ${NEUTRAL_REFERENCE_PREFIX}\`M4.03\` قديمةٌ، والخطوة M4.03 ذُكِرت هنا سياقاً.`,
    ),
    ['evidence:worklog-mention'],
  );
});

test('مُدخلةٌ بلا حقلِ إسنادٍ لا يُفترَض لها إسنادٌ', () => {
  assert.equal(attributionTextOf('نصٌّ بلا حقولٍ يذكرُ M4.03.'), '');
  assert.deepEqual(kindsFor('نصٌّ بلا حقولٍ يذكرُ M4.03.'), ['evidence:worklog-mention']);
});

test('حدُّ الحقلِ حدُّه: بندُ القائمةِ التالي ليس من الإسنادِ', () => {
  const text = attributionTextOf(
    `- **${ATTRIBUTION_FIELD_TITLE}:** الخطوة M9.09\n- **ما تم فعلاً:** لمسُ M4.03 عرَضاً`,
  );
  assert.ok(text.includes('M9.09'));
  assert.ok(!text.includes('M4.03'));
});

test('العقدُ والشفرةُ مصدرٌ واحدٌ للقاعدةِ لا مصدرانِ', () => {
  const contract = /** @type {Record<string, unknown>} */ (loadReadinessContract());
  const attribution = /** @type {{ fieldTitle: string, neutralReferencePrefix: string }} */ (
    contract.attribution
  );
  assert.equal(attribution.fieldTitle, ATTRIBUTION_FIELD_TITLE);
  assert.equal(attribution.neutralReferencePrefix, NEUTRAL_REFERENCE_PREFIX);
  const kinds = /** @type {{ id: string }[]} */ (contract.evidenceKinds).map((kind) => kind.id);
  assert.ok(kinds.includes('evidence:worklog-attribution'));
  assert.ok(kinds.includes('evidence:worklog-mention'));
});

test('R11 يرفض إلغاءَ التمييزِ — مُطفَرةٌ تُعيدُ قراءةَ كلِّ المتنِ إسناداً (‏على نسخةٍ مؤقّتة، `WL-759`)', () => {
  const { status, stderr, controlStatus } = runGuardOnMutatedCopy(
    'const attribution = attributionTextOf(entry.body);',
    'const attribution = entry.body;',
  );
  assert.equal(controlStatus, 0, 'الحاجزُ على النسخةِ غيرِ المطفَّرةِ لم يمرَّ — النسخُ ناقص.');
  assert.notEqual(status, 0, 'الحاجزُ مرَّ على شفرةٍ لا تُفرِّقُ الإسنادَ من السياقِ.');
  assert.match(stderr, /R11/u);
});

test('R11 يرفض إلغاءَ صيغةِ الإحالةِ المحيَّدةِ (‏على نسخةٍ مؤقّتة، `WL-759`)', () => {
  const { status, stderr, controlStatus } = runGuardOnMutatedCopy(
    "export const NEUTRAL_REFERENCE_PREFIX = 'لا-إسناد:';",
    "export const NEUTRAL_REFERENCE_PREFIX = 'لا-إسنادٌ-آخرُ:';",
  );
  assert.equal(controlStatus, 0, 'الحاجزُ على النسخةِ غيرِ المطفَّرةِ لم يمرَّ — النسخُ ناقص.');
  assert.notEqual(status, 0, 'الحاجزُ مرَّ على صيغةٍ في الشفرةِ تخالفُ المُعلَنَ في العقدِ.');
  assert.match(stderr, /R11/u);
});

test('التقريرُ المُقيَّدُ يُسمّي القسمَينِ ويُعلِنُ الصيغةَ المحيَّدةَ', () => {
  const report = fs.readFileSync(path.join(ROOT, 'docs/READINESS_REPORT.md'), 'utf8');
  for (const needle of ['إسناداً مُعلَناً', 'ذِكرٌ سياقيٌّ', NEUTRAL_REFERENCE_PREFIX]) {
    assert.ok(report.includes(needle), `التقريرُ لا يذكرُ «${needle}».`);
  }
});

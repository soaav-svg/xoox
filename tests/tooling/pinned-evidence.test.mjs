// تثبيتُ الأدلّةِ الخارجيّةِ بايتاً ببايت — XIR-011، WL-789.
//
// كانت بصمةُ تقريرِ الجولةِ السابعةِ معلنةً في نثرِ `05-work-log.md` (‏WL-430) بلا
// اختبارٍ يقارنُها، فعُدِّلَ الدليلُ في `#51` ومرّت الاختباراتُ كلُّها. هنا تُقارَنُ
// بصمةُ كلِّ ملفٍّ في `config/pinned-evidence.json` وحجمُه، ويُتحقَّقُ أنّ كلَّ
// استثناءٍ للماسحِ يقعُ على سطرٍ موجودٍ يطابقُه الكاشفُ فعلاً (لا استثناءَ ميّت).
// التشغيل: node --test tests/tooling/pinned-evidence.test.mjs

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { loadPinnedEvidence, sha256Hex } from '../../scripts/lib/scan-evidence.mjs';
import { scanText } from '../../scripts/scan-secrets.mjs';
import { scanTextForKeys } from '../../scripts/scan-private-keys.mjs';

const repoRoot = new URL('../..', import.meta.url).pathname;
const pinned = loadPinnedEvidence(repoRoot);

test('XIR-011: الإعداداتُ موجودةٌ وفيها تقريرا الجولةِ السابعةِ المثبَّتانِ في WL-430', () => {
  const paths = pinned.map((p) => p.path);
  assert.ok(
    paths.includes(
      'docs/external-review/reports/M11.05-round-7-model-council-report-gpt-6-1-sol.md',
    ),
  );
  assert.ok(
    paths.includes(
      'docs/external-review/reports/M11.05-round-7-model-council-report-claude-opus-5-5.md',
    ),
  );
  for (const p of pinned) {
    assert.match(p.sha256, /^[0-9a-f]{64}$/, p.path);
    assert.ok(Number.isInteger(p.bytes) && p.bytes > 0, p.path);
    assert.match(p.pinnedBy, /^WL-\d+$/, p.path);
  }
});

for (const p of pinned) {
  test(`XIR-011: ${p.path} مطابقٌ بايتاً ببايت (${p.sha256.slice(0, 8)}…، ${p.bytes} بايت)`, () => {
    const buf = readFileSync(join(repoRoot, p.path));
    assert.equal(buf.length, p.bytes, 'الحجم تغيّر');
    assert.equal(sha256Hex(buf), p.sha256, 'البصمة تغيّرت — الدليلُ المثبَّتُ لا يُعدَّل');
  });

  for (const a of p.scanAllow ?? []) {
    test(`XIR-011: استثناءُ ${a.scanner} على ${p.path}:${a.line} (${a.id}) حيٌّ ومبرَّر`, () => {
      assert.ok(a.reason && a.reason.length > 10, 'الاستثناءُ بلا مبرِّر');
      const text = readFileSync(join(repoRoot, p.path), 'utf8');
      const found =
        a.scanner === 'secrets' ? scanText(text, p.path) : scanTextForKeys(text, p.path);
      assert.ok(
        found.some((f) => f.line === a.line && f.id === a.id),
        'الاستثناءُ لا يقعُ على مخالفةٍ قائمة — ميّتٌ فيُحذَف',
      );
    });
  }
}

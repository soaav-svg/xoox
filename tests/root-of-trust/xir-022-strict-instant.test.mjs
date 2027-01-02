// XIR-022 (‏`WL-796`) — حكمُ الزمنِ الموقَّعِ لا يتوقّفُ على المنطقةِ الزمنيّةِ للمضيف.
//
// العيبُ (‏المراجعُ المستقلُّ، `REVIEW-XIR-8` على `main@3513fabb`): `Date.parse` المتساهلُ يقرأُ
// `YYYY-MM-DDTHH:mm:ss` بلا منطقةٍ بتوقيتِ العمليّة، ويقبلُ RFC-1123 والتاريخَ وحدَه والسنةَ وحدَها،
// ويُدحرِجُ `2027-02-30` و`24:00:00`. فكان الأمرُ الملكيُّ الموقَّعُ نفسُه يُقبَلُ في `TZ=UTC`، ويُردُّ
// `EXPIRED` في الرياض و`FUTURE` في GMT+12.
//
// الإصلاحُ: `parseStrictInstant` في `src/root-of-trust/strict-instant.mts` — دالّةٌ واحدةٌ لكلِّ المواضع.
// وهذا الاختبارُ يقيسُ العقدَ في ثلاثِ طبقات:
//   ١ — القارئُ نفسُه: ما يُرفَضُ وما يُقبَلُ وقيمتُه بالملّي ثانية.
//   ٢ — المواضعُ عبرَ واجهاتِها العامّةِ في **عمليّاتٍ فرعيّةٍ بـ`TZ` مختلفة** (‏المجسُّ
//       `tests/helpers/xir022-tz-probe.mjs`): الحكمُ المتوقَّعُ، وهو واحدٌ في المناطقِ الثلاث.
//   ٣ — مواضعُ استرجاعِ المنحِ داخلَ العمليّةِ بطوابعَ مُدحرَجةٍ (‏`Date.parse` يقبلُها في كلِّ منطقة).

import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  parseStrictInstant,
  STRICT_INSTANT_PATTERN,
} from '../../src/root-of-trust/strict-instant.mjs';
import { EventLog } from '../../src/root-of-trust/index.mjs';
import { loadCapabilityCatalog } from '../../src/identity/capability-catalog.mjs';
import { CapabilityGrantLedger } from '../../src/identity/capability-grants.mjs';
import { FIXED_REJECTS } from '../helpers/xir022-tz-probe.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '..', '..');
const PROBE = path.join(REPO_ROOT, 'tests', 'helpers', 'xir022-tz-probe.mjs');
const ZONES = ['UTC', 'Asia/Riyadh', 'Etc/GMT+12'];

// ───────────────────────── ١ — القارئ ─────────────────────────

test('XIR-022: القارئُ الصارمُ يرفضُ كلَّ طابعٍ في معيارِ القبولِ وما يماثلُه', () => {
  const rejects = [
    ...FIXED_REJECTS,
    '2027-02-29T00:00:00Z', // 2027 ليست كبيسة
    '2027-04-31T00:00:00Z',
    '2027-13-01T00:00:00Z',
    '2027-00-10T00:00:00Z',
    '2027-01-00T00:00:00Z',
    '2027-01-02T23:59:60Z', // ثانيةٌ كبيسةٌ لا يمثّلُها Date
    '2027-01-02T23:60:00Z',
    '2027-01-02T04:34:40+24:00',
    '2027-01-02T04:34:40+03:60',
    '2027-01-02T04:34:40+0300',
    '2027-01-02T04:34:40+03',
    '2027-01-02T04:34:40.1234Z',
    '2027-01-02T04:34:40.Z',
    '2027-01-02T04:34:40z',
    '2027-01-02t04:34:40Z',
    '2027-01-02 04:34:40Z',
    '2027-01-02T04:34Z',
    '2027-01-02T04:34:40Z\n',
    '\u06F2\u06F0\u06F2\u06F7-01-02T04:34:40Z', // أرقامٌ فارسيّةٌ لا تطابقُ \d في النمطِ بلا u
    '',
  ];
  for (const s of rejects) {
    assert.ok(Number.isNaN(parseStrictInstant(s)), `قُبِلَ ما يجبُ رفضُه: ${JSON.stringify(s)}`);
  }
  for (const v of [undefined, null, 0, 1798864480000, {}, [], new Date()]) {
    assert.ok(Number.isNaN(parseStrictInstant(v)), `قُبِلَ غيرُ نصٍّ: ${String(v)}`);
  }
});

test('XIR-022: القارئُ الصارمُ يقبلُ Z بالملّي ثانيةِ وبدونِها والإزاحةَ، بقيمةٍ مطابقة', () => {
  const at = Date.UTC(2027, 0, 2, 4, 34, 40);
  assert.equal(parseStrictInstant('2027-01-02T04:34:40Z'), at);
  assert.equal(parseStrictInstant('2027-01-02T04:34:40.123Z'), at + 123);
  assert.equal(parseStrictInstant('2027-01-02T04:34:40.1Z'), at + 100);
  assert.equal(parseStrictInstant('2027-01-02T04:34:40.12Z'), at + 120);
  assert.equal(parseStrictInstant('2027-01-02T07:34:40+03:00'), at);
  assert.equal(parseStrictInstant('2027-01-01T23:04:40-05:30'), at);
  assert.equal(parseStrictInstant('2027-01-02T04:34:40+00:00'), at);
  assert.equal(parseStrictInstant('2027-01-02T04:34:40-00:00'), at);
  assert.equal(parseStrictInstant('2028-02-29T00:00:00Z'), Date.UTC(2028, 1, 29));
  // السنواتُ 0000–0099 تُقرأُ كما كُتبتْ لا 1900+ (‏`Date.UTC` يُحوِّلُها).
  const y50 = new Date(0);
  y50.setUTCFullYear(50, 0, 1);
  assert.equal(parseStrictInstant('0050-01-01T00:00:00Z'), y50.getTime());
  // `toISOString` مقروءٌ بنفسِه دائماً (‏كلُّ ما يُولِّدُه `createRoyalCommand`).
  for (const ms of [0, at, at + 999, Date.now()]) {
    assert.equal(parseStrictInstant(new Date(ms).toISOString()), ms);
  }
});

test('XIR-022: `utcOnly` يشترطُ Z وحدَها (‏الأمرُ الملكيُّ على halt/resume)', () => {
  assert.equal(
    parseStrictInstant('2027-01-02T04:34:40Z', { utcOnly: true }),
    Date.UTC(2027, 0, 2, 4, 34, 40),
  );
  assert.ok(Number.isNaN(parseStrictInstant('2027-01-02T07:34:40+03:00', { utcOnly: true })));
  assert.ok(Number.isNaN(parseStrictInstant('2027-01-02T04:34:40+00:00', { utcOnly: true })));
  assert.ok(Number.isNaN(parseStrictInstant('2027-02-30T00:00:00Z', { utcOnly: true })));
});

test('XIR-022: النمطُ يشترطُ المنطقةَ ويُثبِّتُ الطرفين', () => {
  assert.equal(STRICT_INSTANT_PATTERN.test('2027-01-02T04:34:40'), false);
  assert.equal(STRICT_INSTANT_PATTERN.test('x2027-01-02T04:34:40Z'), false);
  assert.equal(STRICT_INSTANT_PATTERN.test('2027-01-02T04:34:40Zx'), false);
  assert.equal(STRICT_INSTANT_PATTERN.test('2027-01-02T04:34:40Z'), true);
});

// ───────────────────── ٢ — المواضعُ في عمليّاتٍ فرعيّةٍ بـ`TZ` ─────────────────────

/** الحكمُ المتوقَّعُ لكلِّ موضع: [Z.ms، Z، +03:00، بلا منطقةٍ (الآن)، ثمّ FIXED_REJECTS]. */
const EXPECTED = {
  crown: [
    'accepted',
    'accepted',
    'accepted',
    ...Array(1 + FIXED_REJECTS.length).fill('INVALID_COMMAND_TIME'),
  ],
  royalAuth: [
    'accepted',
    'accepted',
    'accepted',
    ...Array(1 + FIXED_REJECTS.length).fill('ROYAL_AUTH_MALFORMED'),
  ],
  console: [
    'accepted',
    'accepted',
    'accepted',
    ...Array(1 + FIXED_REJECTS.length).fill('CONSOLE_COMMAND_REJECTED'),
  ],
  session: [
    'accepted',
    'accepted',
    'accepted',
    ...Array(1 + FIXED_REJECTS.length).fill('API_POP_EXPIRED'),
  ],
  certificate: ['valid', 'valid', 'valid', ...Array(1 + FIXED_REJECTS.length).fill('invalid')],
  grant: ['active', 'active', 'active', ...Array(1 + FIXED_REJECTS.length).fill('inactive')],
  // الأمرُ على halt/resume صيغتُه Z وحدَها قبلَ التوحيدِ وبعدَه، فالإزاحةُ مرفوضةٌ هنا قصداً.
  haltBody: ['well-formed', 'well-formed', ...Array(2 + FIXED_REJECTS.length).fill('malformed')],
};

/**
 * @param {string} tz
 * @returns {{ tz: string, sites: Record<string, { verdicts: Array<[string, string]>, idReusable?: boolean }> }}
 */
function probeIn(tz) {
  const r = spawnSync(process.execPath, [PROBE], {
    cwd: REPO_ROOT,
    env: { ...process.env, TZ: tz },
    encoding: 'utf8',
    timeout: 110_000,
  });
  assert.equal(r.status, 0, `المجسُّ في TZ=${tz} خرجَ بـ${r.status}: ${r.stderr}`);
  const out = JSON.parse(r.stdout.trim().split('\n').at(-1) ?? '');
  assert.equal(out.tz, tz, 'المجسُّ لم يرَ TZ المحقون');
  return out;
}

test('XIR-022: حكمُ كلِّ موضعٍ على الطابعِ نفسِه واحدٌ في UTC والرياض وGMT+12، ومطابقٌ للعقد', () => {
  /** @type {Record<string, Record<string, string[]>>} */
  const byZone = {};
  for (const tz of ZONES) {
    const out = probeIn(tz);
    byZone[tz] = {};
    for (const [site, expected] of Object.entries(EXPECTED)) {
      const got = out.sites[site];
      assert.ok(got, `الموضعُ ${site} غائبٌ من المجسّ`);
      const verdicts = got.verdicts.map(([, v]) => v);
      const stamps = got.verdicts.map(([s]) => s);
      for (let i = 0; i < expected.length; i++) {
        assert.equal(
          verdicts[i],
          expected[i],
          `TZ=${tz} · ${site} · ${JSON.stringify(stamps[i])}: الحكمُ «${verdicts[i]}» والمتوقَّعُ «${expected[i]}»`,
        );
      }
      assert.equal(verdicts.length, expected.length, `${site}: عددُ الطوابعِ تغيّر`);
      byZone[tz][site] = verdicts;
    }
    // الرفضُ قبلَ حرقِ المعرّف: معرّفٌ رُفِضَ طابعُه يُقبَلُ بعدَه بطابعٍ صالح.
    assert.equal(out.sites.crown?.idReusable, true, `TZ=${tz}: رفضُ الطابعِ أحرقَ معرّفَ الأمر`);
  }
  const [first, ...rest] = ZONES;
  for (const tz of rest) {
    assert.deepEqual(byZone[tz], byZone[String(first)], `الحكمُ في ${tz} يخالفُ حكمَه في ${first}`);
  }
});

// ───────────────────── ٣ — استرجاعُ المنحِ داخلَ العمليّة ─────────────────────

const ROLLED = '2027-02-30T00:00:00Z'; // `Date.parse` يقبلُه في كلِّ منطقةٍ ويُدحرِجُه إلى 2 مارس

const BASE_GRANT = {
  agentId: 'agent:worker',
  capability: 'action:read-registry',
  reason: 'تدقيقُ XIR-022',
  principal: { id: 'agent:minister', role: 'role:minister', state: 'active' },
  ttlSeconds: 3600,
};

/** لقطةُ منحةٍ سليمةٍ واحدةٍ من دفترٍ حقيقيّ. */
async function oneGrantSnapshot() {
  /** @type {unknown[]} */
  let saved = [];
  const ledger = new CapabilityGrantLedger({
    catalog: loadCapabilityCatalog(),
    log: new EventLog(),
    store: { load: () => null, save: (entries) => void (saved = entries.map((e) => ({ ...e }))) },
  });
  ledger.grant(BASE_GRANT);
  await ledger.persist();
  assert.equal(saved.length, 1, 'اللقطةُ لم تُحفظ');
  return /** @type {Record<string, unknown>} */ (saved[0]);
}

/**
 * @param {unknown[]} snapshot
 * @param {Map<string, { granted: object, revoked: object | null }> | null} [grantWitness]
 * @param {() => Date} [now]
 */
function restore(snapshot, grantWitness = null, now = undefined) {
  return new CapabilityGrantLedger({
    catalog: loadCapabilityCatalog(),
    log: new EventLog(),
    store: { load: () => snapshot, save() {} },
    grantWitness,
    ...(now ? { now } : {}),
  });
}

test('XIR-022: لقطةٌ بـ`grantedAt` أو `expiresAt` مُدحرَجٍ تُرفَضُ عندَ الاسترجاعِ برمزِ البنية', async () => {
  const good = await oneGrantSnapshot();
  assert.doesNotThrow(() => restore([good]), 'اللقطةُ السليمةُ يجبُ أن تُسترجَع');
  for (const field of ['grantedAt', 'expiresAt']) {
    for (const bad of [ROLLED, '2027-01-02T04:34:40', '2027-01-01T24:00:00Z']) {
      assert.throws(
        () => restore([{ ...good, [field]: bad }]),
        (e) => e instanceof Error && e.message === 'CAPABILITY_GRANT_STORE_INVALID',
        `${field}=${bad} لم يُرفَضْ برمزِ البنية`,
      );
    }
  }
});

test('XIR-022: لقطةٌ بـ`revokedAt` مُدحرَجٍ تُرفَضُ عندَ الاسترجاع', async () => {
  const good = await oneGrantSnapshot();
  const revoked = { ...good, revokedAt: new Date().toISOString(), revokedReason: 'قياس' };
  assert.doesNotThrow(() => restore([revoked]));
  assert.throws(
    () => restore([{ ...revoked, revokedAt: ROLLED }]),
    (e) => e instanceof Error && e.message === 'CAPABILITY_GRANT_STORE_INVALID',
  );
});

test('XIR-022: سحبُ الشاهدِ المختومِ بطابعٍ مُدحرَجٍ لا يُنسخُ كما هو بل يُختَمُ بالآن', async () => {
  const good = await oneGrantSnapshot();
  const fixed = new Date(Date.UTC(2027, 0, 2, 4, 34, 40));
  const witness = new Map([
    [
      String(good.id),
      {
        granted: {
          agentId: good.agentId,
          capability: good.capability,
          grantedBy: good.grantedBy,
          grantorRole: good.grantorRole,
          grantedAt: good.grantedAt,
          expiresAt: good.expiresAt,
          reason: good.reason,
        },
        revoked: { revokedAt: ROLLED, reason: 'سحبٌ مختوم' },
      },
    ],
  ]);
  const ledger = restore([good], witness, () => fixed);
  const restored = ledger.grants.get(String(good.id));
  assert.ok(restored, 'المنحةُ لم تُسترجَع');
  assert.equal(restored.revokedAt, fixed.toISOString(), 'طابعُ السحبِ المُدحرَجُ نُسِخَ كما هو');
  assert.equal(CapabilityGrantLedger.isActive(restored, fixed.getTime()), false);
});

// F — حذفُ فرعِ الطلبِ المدموجِ وحدَه، والتحقّقُ من زوالِه (‏`WL-329`).

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { parse } from 'yaml';
import { cleanupMergedBranch, decideBranchDeletion } from '../../scripts/lib/merged-branch.mjs';
import {
  FALLBACK_DIR,
  PG_TOOL_ERRORS,
  PgToolError,
  VERSIONED_ROOT,
  assertClientNotOlder,
  envVarFor,
  majorVersionOf,
  readToolVersion,
  resolvePgTool,
} from '../../scripts/lib/pg-tools.mjs';

const SHA = 'a'.repeat(40);
const base = {
  merged: true,
  sameRepo: true,
  headRef: 'fix/x',
  prHeadSha: SHA,
  defaultBranch: 'main',
  currentRefSha: SHA,
  isProtected: false,
  otherOpenPrs: 0,
  openPrsOnBase: 0,
};

test('F — فرعٌ مدموجٌ رأسُه رأسُ الطلبِ يمرُّ إلى الحذف', () => {
  assert.equal(decideBranchDeletion(base).action, 'delete');
});

test('F — لا يُحذَفُ: غيرُ مدموجٍ · نسخةٌ أخرى · main · افتراضيٌّ · محميٌّ · تقدَّمَ رأسُه · مستعمَلٌ', () => {
  const cases = /** @type {const} */ ([
    [{ merged: false }, 'NOT-MERGED'],
    [{ sameRepo: false }, 'FORK'],
    [{ headRef: 'main' }, 'DEFAULT'],
    [{ headRef: 'trunk', defaultBranch: 'trunk' }, 'DEFAULT'],
    [{ isProtected: true }, 'PROTECTED'],
    [{ currentRefSha: 'b'.repeat(40) }, 'MOVED'],
    [{ otherOpenPrs: 1 }, 'IN-USE'],
  ]);
  for (const [patch, code] of cases) {
    const d = decideBranchDeletion({ ...base, ...patch });
    assert.equal(d.action, 'keep', `${code}: ${d.reason}`);
    assert.ok(d.reason.startsWith(code), d.reason);
  }
  assert.equal(decideBranchDeletion({ ...base, currentRefSha: null }).action, 'already-gone');
});

/**
 * @param {{ merged?: boolean, sha?: string | null, survives?: boolean, deleteThrows?: boolean, protectedRef?: boolean }} o
 */
function stubApi(o) {
  /** @type {string[]} */
  const calls = [];
  let present = o.sha === undefined ? SHA : o.sha;
  return {
    calls,
    api: {
      /** @param {number} n */
      async isMerged(n) {
        calls.push(`merged?${n}`);
        return o.merged ?? true;
      },
      /** @param {string} ref */
      async getRefSha(ref) {
        calls.push(`get ${ref}`);
        return present;
      },
      async isProtected() {
        return o.protectedRef ?? false;
      },
      async countOpenPrsWithHead() {
        return 0;
      },
      async countOpenPrsWithBase() {
        return 0;
      },
      /** @param {string} ref */
      async deleteRef(ref) {
        calls.push(`delete ${ref}`);
        if (o.deleteThrows) throw new Error('HTTP 403');
        if (!o.survives) present = null;
      },
    },
  };
}

const event = { pr: 7, headRef: 'fix/x', prHeadSha: SHA, sameRepo: true, defaultBranch: 'main' };

test('F — الحذفُ يُتحقَّقُ منه بقراءةٍ ثانية', async () => {
  const s = stubApi({});
  const r = await cleanupMergedBranch(event, s.api);
  assert.equal(r.ok, true);
  assert.equal(r.verified, 'absent');
  // ‏`WL-740`: قراءةٌ ثانيةٌ للحقائقِ قبيلَ الحذفِ (‏السباق)، ثمّ الحذفُ، ثمّ التحقّق.
  assert.deepEqual(s.calls, [
    'merged?7',
    'get fix/x',
    'merged?7',
    'get fix/x',
    'delete fix/x',
    'get fix/x',
  ]);
});

test('F — طلبٌ غيرُ مدموجٍ (‏مقروءاً من الواجهة) لا يُستدعى له حذف', async () => {
  const s = stubApi({ merged: false });
  const r = await cleanupMergedBranch(event, s.api);
  assert.equal(r.decision.action, 'keep');
  assert.ok(!s.calls.some((c) => c.startsWith('delete')), s.calls.join(','));
});

test('F — فرعٌ محميٌّ لا يُستدعى له حذف', async () => {
  const s = stubApi({ protectedRef: true });
  const r = await cleanupMergedBranch(event, s.api);
  assert.equal(r.decision.action, 'keep');
  assert.ok(!s.calls.some((c) => c.startsWith('delete')));
});

test('F — فشلُ الحذفِ أو بقاءُ الفرعِ بعدَه فشلٌ مُعلَنٌ لا إتمامٌ مُدّعى', async () => {
  const thrown = await cleanupMergedBranch(event, stubApi({ deleteThrows: true }).api);
  assert.equal(thrown.ok, false);
  assert.match(thrown.verified, /^DELETE-FAILED/u);
  const survived = await cleanupMergedBranch(event, stubApi({ survives: true }).api);
  assert.equal(survived.ok, false);
  assert.match(survived.verified, /^STILL-PRESENT/u);
});

test('F — فرعٌ حذفَه إعدادُ المستودعِ قبلَنا: «غائبٌ» بلا حذفٍ ثانٍ', async () => {
  const s = stubApi({ sha: null });
  const r = await cleanupMergedBranch(event, s.api);
  assert.equal(r.decision.action, 'already-gone');
  assert.equal(r.ok, true);
  assert.ok(!s.calls.some((c) => c.startsWith('delete')));
});

test('F — سيرُ العمل: عندَ إغلاقِ طلبٍ مدموجٍ إلى main، وكتابةٌ في وظيفتِه وحدَها، ولا كودَ من الطلب', () => {
  const doc = parse(
    readFileSync(
      path.join(process.cwd(), '.github', 'workflows', 'delete-merged-branch.yml'),
      'utf8',
    ),
  );
  assert.deepEqual(doc.on.pull_request_target.types, ['closed']);
  assert.deepEqual(doc.on.pull_request_target.branches, ['main']);
  assert.equal(doc.permissions.contents, 'read');
  const job = doc.jobs.delete;
  assert.equal(job.if, 'github.event.pull_request.merged == true');
  assert.equal(job.permissions.contents, 'write');
  const checkout = job.steps.find((/** @type {any} */ s) =>
    String(s.uses ?? '').startsWith('actions/checkout'),
  );
  assert.equal(checkout.with.ref, '${{ github.event.repository.default_branch }}');
  assert.equal(checkout.with['persist-credentials'], false);
  const run = job.steps.map((/** @type {any} */ s) => String(s.run ?? '')).join('\n');
  assert.match(run, /node scripts\/delete-merged-branch\.mjs/u);
  assert.doesNotMatch(
    run,
    /npm (ci|install)/u,
    'لا تثبيتَ ولا تنفيذَ لتبعيّاتٍ في وظيفةِ الكتابة.',
  );
});

// ── WL-740: الفرعُ أساسٌ لطلبٍ مفتوح، والسباقُ، وفشلُ الواجهة — حالاتٌ مسمّاةٌ مستقلّة (‏`DMB-01`..`DMB-14`) ──
//
// كلُّ حالةٍ اختبارٌ مستقلٌّ باسمِه (‏لا حلقةٌ تُخفي سببَ الفشل). والمبدأ: **عندَ العجزِ عن إثباتِ غيابِ
// الاعتماديات لا يُحذَفُ الفرع**؛ وفشلُ القراءةِ فشلٌ أحمرُ مُعلَنٌ لا «إبقاءٌ» صامت.

/**
 * عميلٌ مُبرمَج: كلُّ حقيقةٍ تسلسلٌ يُستهلَكُ قراءةً بعدَ قراءة (‏الأخيرُ يتكرّر)، ليُحاكى تغيُّرُها بينَ الفحصِ
 * والحذف. وقيمةُ `Error` في التسلسلِ تُرمى.
 * @param {{ merged?: Array<boolean | Error>, sha?: Array<string | null | Error>, base?: Array<number | Error>, head?: Array<number | Error>, prot?: Array<boolean | Error> }} o
 */
function scriptedApi(o) {
  /** @type {string[]} */
  const calls = [];
  let deleted = false;
  /**
   * @template T
   * @param {Array<T | Error> | undefined} seq
   * @param {T} dflt
   * @returns {() => T}
   */
  const take = (seq, dflt) => {
    let i = 0;
    return () => {
      const list = seq ?? [dflt];
      const v = list[Math.min(i, list.length - 1)];
      i += 1;
      if (v instanceof Error) throw v;
      return /** @type {T} */ (v);
    };
  };
  const merged = take(o.merged, true);
  const sha = take(o.sha, /** @type {string | null} */ (SHA));
  const baseN = take(o.base, 0);
  const headN = take(o.head, 0);
  const prot = take(o.prot, false);
  return {
    calls,
    api: {
      /** @param {number} n */
      async isMerged(n) {
        calls.push(`merged?${n}`);
        return merged();
      },
      /** @param {string} ref */
      async getRefSha(ref) {
        calls.push(`get ${ref}`);
        return deleted ? null : sha();
      },
      async isProtected() {
        calls.push('protected?');
        return prot();
      },
      async countOpenPrsWithHead() {
        calls.push('head?');
        return headN();
      },
      /** @param {string} ref */
      async countOpenPrsWithBase(ref) {
        calls.push(`base? ${ref}`);
        return baseN();
      },
      /** @param {string} ref */
      async deleteRef(ref) {
        calls.push(`delete ${ref}`);
        deleted = true;
      },
    },
  };
}

/** @param {string[]} calls */
const deleted = (calls) => calls.some((c) => c.startsWith('delete'));

/**
 * السيناريوهاتُ نفسُها تُشغَّلُ على الوحدةِ الأصليّةِ وعلى نسخِها المطفَّرة؛ فكلُّ سيناريو يُعيدُ `true` إن
 * تحقّقَ سلوكُه المطلوب.
 * @type {Record<string, (m: { cleanupMergedBranch: typeof cleanupMergedBranch }) => Promise<boolean>>}
 */
const DMB = {
  // مدموجٌ بلا تابعين ⇒ يُحذَفُ ويُتحقَّقُ من زوالِه، والأساسُ يُفحَصُ قبلَ الحذفِ مرّتين.
  'DMB-01': async (m) => {
    const s = scriptedApi({});
    const r = await m.cleanupMergedBranch(event, s.api);
    return (
      r.ok &&
      r.decision.action === 'delete' &&
      r.verified === 'absent' &&
      s.calls.filter((c) => c === 'base? fix/x').length === 2
    );
  },
  // أساسُ طلبٍ مفتوحٍ واحد ⇒ يُبقى.
  'DMB-02': async (m) => {
    const s = scriptedApi({ base: [1] });
    const r = await m.cleanupMergedBranch(event, s.api);
    return r.ok && r.decision.reason.startsWith('BASE-OF-OPEN-PR') && !deleted(s.calls);
  },
  // أساسُ عدّةِ طلبات ⇒ يُبقى والعددُ في السبب.
  'DMB-03': async (m) => {
    const s = scriptedApi({ base: [3] });
    const r = await m.cleanupMergedBranch(event, s.api);
    return r.decision.reason.startsWith('BASE-OF-OPEN-PR: 3') && !deleted(s.calls);
  },
  // الأساسُ صارَ تابعاً بينَ الفحصِ والحذف (‏طلبٌ جديدٌ عليه) ⇒ إعادةُ القراءةِ تُبقيه.
  'DMB-06': async (m) => {
    const s = scriptedApi({ base: [0, 1] });
    const r = await m.cleanupMergedBranch(event, s.api);
    return r.decision.reason.startsWith('RECHECK: BASE-OF-OPEN-PR') && !deleted(s.calls);
  },
  // السباق: تقدَّمَ رأسُ الفرعِ بينَ الفحصِ والحذف ⇒ يُبقى.
  'DMB-07': async (m) => {
    const s = scriptedApi({ sha: [SHA, 'c'.repeat(40)] });
    const r = await m.cleanupMergedBranch(event, s.api);
    return r.decision.reason.startsWith('RECHECK: MOVED') && !deleted(s.calls);
  },
  // فشلُ قراءةِ الطلباتِ على الأساس ⇒ لا حذف، وفشلٌ أحمر.
  'DMB-08': async (m) => {
    const s = scriptedApi({ base: [new Error('GET pulls?base: HTTP 502')] });
    const r = await m.cleanupMergedBranch(event, s.api);
    return !r.ok && r.decision.reason.startsWith('FACTS-UNAVAILABLE') && !deleted(s.calls);
  },
  // بياناتٌ ناقصة: عددٌ غيرُ صحيح ⇒ لا حذف، وفشلٌ أحمر.
  'DMB-09': async (m) => {
    const s = scriptedApi({ base: [Number.NaN] });
    const r = await m.cleanupMergedBranch(event, s.api);
    return !r.ok && r.decision.reason.startsWith('UNKNOWN-DEPENDENTS') && !deleted(s.calls);
  },
  // فشلُ قراءةِ الدمج ⇒ لا حذف، وفشلٌ أحمر (‏لا «غيرُ مدموجٍ» صامت).
  'DMB-10': async (m) => {
    const s = scriptedApi({ merged: [new Error('GET merge 7: HTTP 403')] });
    const r = await m.cleanupMergedBranch(event, s.api);
    return !r.ok && r.decision.reason.startsWith('FACTS-UNAVAILABLE') && !deleted(s.calls);
  },
  // إعادةُ القراءةِ قبلَ الحذفِ فشلت ⇒ لا حذف، وفشلٌ أحمر.
  'DMB-11': async (m) => {
    const s = scriptedApi({ base: [0, new Error('HTTP 500')] });
    const r = await m.cleanupMergedBranch(event, s.api);
    return !r.ok && r.decision.reason.startsWith('FACTS-UNAVAILABLE') && !deleted(s.calls);
  },
  // عددٌ سالبٌ (‏بياناتٌ مشوّهة) على الرأس ⇒ لا حذف.
  'DMB-12': async (m) => {
    const s = scriptedApi({ head: [-1] });
    const r = await m.cleanupMergedBranch(event, s.api);
    return !r.ok && r.decision.reason.startsWith('UNKNOWN-DEPENDENTS') && !deleted(s.calls);
  },
};

for (const [id, run] of Object.entries(DMB)) {
  test(`${id} — حذفُ الفرعِ المدموجِ محافظٌ (‏WL-740)`, async () => {
    assert.equal(await run({ cleanupMergedBranch }), true, id);
  });
}

test('DMB-02d — القرارُ النقيّ: الأساسُ لطلبٍ مفتوحٍ يُبقي حتى لو انتفى كلُّ مانعٍ آخر', () => {
  const d = decideBranchDeletion({ ...base, openPrsOnBase: 1 });
  assert.equal(d.action, 'keep');
  assert.match(d.reason, /^BASE-OF-OPEN-PR: 1/u);
});

test('DMB-09d — القرارُ النقيّ: عددُ التابعينَ غيرُ المُثبَت (‏undefined/NaN/سالب/كسر) ليس صفراً', () => {
  for (const v of [undefined, Number.NaN, -1, 0.5]) {
    const d = decideBranchDeletion({ ...base, openPrsOnBase: /** @type {any} */ (v) });
    assert.equal(d.action, 'keep', String(v));
    assert.match(d.reason, /^UNKNOWN-DEPENDENTS/u, String(v));
  }
});

// ── العميلُ الفعليّ (‏`scripts/delete-merged-branch.mjs`) على واجهةٍ مُحاكاةٍ بـ`fetch` مُستبدَل ──
// يُثبِتُ: أنّ الاستعلامَ يطلبُ المفتوحةَ وحدَها على الفرعِ أساساً، وأنّ التابعَ المغلقَ أو المدموجَ لا يمنعُ
// الحذف، وأنّ الصفحاتِ كلَّها تُقرأ، وأنّ ردّاً غيرَ متوقَّعٍ يمنعُه ويُسقِطُ السيرَ أحمر.

const FAKE_FETCH = `
import { readFileSync, appendFileSync } from 'node:fs';
const fx = JSON.parse(readFileSync(process.env.FAKE_GH, 'utf8'));
let deleted = false;
const j = (status, body) => new Response(status === 204 ? null : JSON.stringify(body), { status });
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(String(url));
  const method = init.method ?? 'GET';
  appendFileSync(process.env.FAKE_LOG, method + ' ' + u.pathname + u.search + '\\n');
  const p = u.pathname.replace('/repos/o/r', '');
  if (method === 'DELETE') { deleted = true; return j(204); }
  if (p === '/pulls/7/merge') return j(fx.mergeStatus ?? 204, {});
  if (p.startsWith('/git/ref/heads/')) return deleted ? j(404, {}) : j(200, { object: { sha: fx.sha } });
  if (p.startsWith('/branches/')) return j(200, { protected: false });
  if (p === '/pulls' && u.searchParams.has('head')) {
    const hp = u.searchParams.get('page') ?? '1';
    if (fx.headPageStatus && fx.headPageStatus[hp]) return j(fx.headPageStatus[hp], {});
    const hall = fx.headPrs ?? [];
    const hper = Number(u.searchParams.get('per_page') ?? '30');
    return j(200, hall.slice((Number(hp) - 1) * hper, Number(hp) * hper));
  }
  if (p === '/pulls' && u.searchParams.has('base')) {
    if (fx.baseStatus) return j(fx.baseStatus, {});
    if (fx.baseBody !== undefined) return j(200, fx.baseBody);
    const pg = u.searchParams.get('page') ?? '1';
    if (fx.basePageStatus && fx.basePageStatus[pg]) return j(fx.basePageStatus[pg], {});
    if (fx.endlessBase) return j(200, Array.from({ length: 100 }, (_, i) => ({ number: 1000 + i, state: 'open' })));
    const state = u.searchParams.get('state');
    const all = (fx.basePrs ?? []).filter((x) => state === 'all' || x.state === state);
    const page = Number(u.searchParams.get('page') ?? '1');
    const per = Number(u.searchParams.get('per_page') ?? '30');
    return j(200, all.slice((page - 1) * per, page * per));
  }
  return j(500, {});
};
`;

/**
 * @param {Record<string, unknown>} fixture
 * @returns {{ status: number | null, out: string, log: string[] }}
 */
function runClient(fixture) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'dmb-'));
  try {
    const pre = path.join(dir, 'fake-fetch.mjs');
    writeFileSync(pre, FAKE_FETCH);
    writeFileSync(path.join(dir, 'fx.json'), JSON.stringify({ sha: SHA, ...fixture }));
    writeFileSync(
      path.join(dir, 'event.json'),
      JSON.stringify({
        repository: { default_branch: 'main' },
        pull_request: { number: 7, head: { ref: 'fix/x', sha: SHA, repo: { full_name: 'o/r' } } },
      }),
    );
    const r = spawnSync(
      process.execPath,
      [
        '--import',
        pathToFileURL(pre).href,
        path.join(process.cwd(), 'scripts', 'delete-merged-branch.mjs'),
      ],
      {
        encoding: 'utf8',
        env: {
          PATH: process.env['PATH'] ?? '',
          GITHUB_TOKEN: 'x',
          GITHUB_REPOSITORY: 'o/r',
          GITHUB_EVENT_PATH: path.join(dir, 'event.json'),
          FAKE_GH: path.join(dir, 'fx.json'),
          FAKE_LOG: path.join(dir, 'log.txt'),
        },
      },
    );
    /** @type {string[]} */
    let log = [];
    try {
      log = readFileSync(path.join(dir, 'log.txt'), 'utf8').trim().split('\n');
    } catch {
      log = [];
    }
    return { status: r.status, out: `${r.stdout}${r.stderr}`, log };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** @param {string[]} log */
const didDelete = (log) => log.some((l) => l.startsWith('DELETE '));

test('DMB-04 — العميل: تابعٌ **مغلقٌ** لا يمنعُ الحذف، والاستعلامُ يطلبُ المفتوحةَ على الأساس', () => {
  const r = runClient({ basePrs: [{ number: 9, state: 'closed' }] });
  assert.equal(r.status, 0, r.out);
  assert.ok(didDelete(r.log), r.log.join('\n'));
  assert.ok(
    r.log.some((l) => l.includes('state=open&base=fix%2Fx')),
    r.log.join('\n'),
  );
});

test('DMB-05 — العميل: تابعٌ **مدموجٌ** (‏حالتُه closed في الواجهة) لا يمنعُ الحذف', () => {
  const r = runClient({
    basePrs: [{ number: 9, state: 'closed', merged_at: '2026-12-22T00:00:00Z' }],
  });
  assert.equal(r.status, 0, r.out);
  assert.ok(didDelete(r.log), r.log.join('\n'));
});

test('DMB-02c — العميل: تابعٌ مفتوحٌ على الأساس ⇒ لا DELETE، وخروجٌ 0 بسببٍ مُعلَن', () => {
  const r = runClient({ basePrs: [{ number: 9, state: 'open' }] });
  assert.equal(r.status, 0, r.out);
  assert.ok(!didDelete(r.log), r.log.join('\n'));
  assert.match(r.out, /BASE-OF-OPEN-PR/u);
});

test('DMB-13 — العميل: كلُّ الصفحاتِ تُقرأ — التابعُ المفتوحُ في الصفحةِ الثانيةِ يمنعُ الحذف', () => {
  const prs = Array.from({ length: 100 }, (_, i) => ({ number: 100 + i, state: 'open' }));
  // المئةُ الأولى مفتوحةٌ أيضاً؛ والقياسُ أنّ الصفحةَ الثانيةَ طُلِبت.
  prs.push({ number: 999, state: 'open' });
  const r = runClient({ basePrs: prs });
  assert.ok(!didDelete(r.log), r.log.join('\n'));
  assert.ok(
    r.log.some((l) => l.includes('page=2')),
    r.log.join('\n'),
  );
  assert.match(r.out, /BASE-OF-OPEN-PR: 101/u);
});

test('DMB-15 — العميل: صفحةٌ أولى ممتلئةٌ (‏100) ثمّ الثانيةُ تسقطُ ⇒ لا DELETE وخروجٌ 1، لا عدٌّ جزئيٌّ يُقرأُ مكتملاً', () => {
  // صفحةٌ أولى ممتلئةٌ بمفتوحةٍ تمنعُ الحذفَ وحدَها؛ والقياسُ أنّ سقوطَ الثانيةِ لا يُبتلَعُ فيُقرأُ العدُّ مكتملاً.
  const prs = Array.from({ length: 100 }, (_, i) => ({ number: 100 + i, state: 'open' }));
  const r = runClient({ basePrs: prs, basePageStatus: { 2: 502 } });
  assert.equal(r.status, 1, r.out);
  assert.ok(!didDelete(r.log), r.log.join('\n'));
  assert.ok(
    r.log.some((l) => l.includes('page=2')),
    r.log.join('\n'),
  );
  assert.match(r.out, /FACTS-UNAVAILABLE/u);
});

test('DMB-16 — العميل: صفحاتٌ لا تنتهي ⇒ السقفُ (‏50) يرمي، لا DELETE وخروجٌ 1، لا حلقةٌ بلا حدّ', () => {
  const r = runClient({ endlessBase: true });
  assert.equal(r.status, 1, r.out);
  assert.ok(!didDelete(r.log), 'لا حذف');
  const pages = r.log.filter((l) => l.includes('base=') && l.startsWith('GET ')).length;
  assert.equal(pages, 50, `عددُ الصفحاتِ المطلوبةِ في القراءةِ الأولى ${pages}`);
  assert.match(r.out, /50/u);
});

test('DMB-17 — العميل: طلبٌ مفتوحٌ آخرُ بالرأسِ نفسِه في الصفحةِ الثانيةِ يمنعُ الحذف (‏كلُّ صفحاتِ head تُقرأ)', () => {
  // الصفحةُ الأولى مئةُ نسخةٍ من الطلبِ المدموجِ نفسِه (‏مستثنى)، والثانيةُ فيها طلبٌ آخر.
  const prs = Array.from({ length: 100 }, () => ({ number: 7, state: 'open' }));
  prs.push({ number: 42, state: 'open' });
  const r = runClient({ headPrs: prs });
  assert.ok(!didDelete(r.log), r.log.join('\n'));
  assert.ok(
    r.log.some((l) => l.includes('head=') && l.includes('page=2')),
    r.log.join('\n'),
  );
});

test('DMB-18 — العميل: سقوطُ الصفحةِ الثانيةِ من head بعدَ ممتلئةٍ ⇒ لا DELETE وخروجٌ 1 بـFACTS-UNAVAILABLE', () => {
  const prs = Array.from({ length: 100 }, () => ({ number: 7, state: 'open' }));
  const r = runClient({ headPrs: prs, headPageStatus: { 2: 502 } });
  assert.equal(r.status, 1, r.out);
  assert.ok(!didDelete(r.log), r.log.join('\n'));
  assert.match(r.out, /FACTS-UNAVAILABLE/u);
});

test('DMB-19 — سببُ الحذفِ يحملُ الـSHA الكاملَ لرأسِ الفرعِ فيُستردُّ منه من سجلِّ السير', () => {
  const d = decideBranchDeletion({ ...base });
  assert.equal(d.action, 'delete');
  assert.ok(d.reason.includes(base.prHeadSha), d.reason);
});

test('DMB-14 — العميل: فشلُ الواجهةِ أو ردٌّ ناقص ⇒ لا DELETE، وخروجٌ 1 (‏سيرٌ أحمر)', () => {
  for (const fx of [{ baseStatus: 502 }, { baseBody: { message: 'oops' } }, { mergeStatus: 403 }]) {
    const r = runClient(fx);
    assert.equal(r.status, 1, `${JSON.stringify(fx)}\n${r.out}`);
    assert.ok(!didDelete(r.log), JSON.stringify(fx));
    assert.match(r.out, /FACTS-UNAVAILABLE/u, JSON.stringify(fx));
  }
});

// ── طفراتٌ على الوحدةِ النقيّة: كلُّ طفرةٍ تُعيدُ عيباً بعينِه، ويجبُ أن يرسبَ السيناريو المسمّى ──
/** @type {Array<{ name: string, expect: string[], from: string | RegExp, to: string }>} */
const DMB_MUTANTS = [
  {
    name: 'M1 — حذفُ فحصِ الأساس (‏العيبُ قبلَ WL-740)',
    expect: ['DMB-02', 'DMB-03', 'DMB-06'],
    from: 'if (f.openPrsOnBase > 0) {',
    to: 'if (false) {',
  },
  {
    name: 'M2 — لا إعادةَ قراءةٍ قبلَ الحذف (‏السباق)',
    // ‏DMB-01 يرسبُ كذلك (‏يقيسُ أنّ الأساسَ قُرِئَ مرّتين)، وDMB-11 (‏فشلُ إعادةِ القراءةِ لا يقعُ بلا إعادة).
    expect: ['DMB-01', 'DMB-06', 'DMB-07', 'DMB-11'],
    from: 'recheck = await gather();',
    to: 'recheck = facts;',
  },
  {
    name: 'M3 — فشلُ القراءةِ يُعامَلُ «إبقاءً» ناجحاً لا فشلاً أحمر',
    expect: ['DMB-08', 'DMB-10'],
    from: /return \{\n {6}ok: false,\n {6}decision: \{\n {8}action: 'keep',\n {8}reason: `FACTS-UNAVAILABLE: \$\{error/u,
    to: "return {\n      ok: true,\n      decision: {\n        action: 'keep',\n        reason: `FACTS-UNAVAILABLE: ${error",
  },
  {
    name: 'M4 — عددٌ غيرُ مُثبَتٍ يُعامَلُ صفراً',
    expect: ['DMB-09'],
    from: 'if (!Number.isInteger(f.openPrsOnBase) || f.openPrsOnBase < 0) {',
    to: 'if (false) {',
  },
  {
    name: 'M5 — فحصُ الأساسِ بالعتبةِ الخطأ (‏> 1)',
    expect: ['DMB-02', 'DMB-06'],
    from: 'if (f.openPrsOnBase > 0) {',
    to: 'if (f.openPrsOnBase > 1) {',
  },
  {
    name: 'M6 — رميُ إعادةِ القراءةِ يُبتلَعُ فيمضي الحذف',
    expect: ['DMB-11'],
    from: 'recheck = await gather();\n  } catch (error) {\n    return {',
    to: 'recheck = await gather();\n  } catch (error) {\n    recheck = facts;\n  }\n  if (false) {\n    return {',
  },
  {
    name: 'M7 — عددٌ سالبٌ على الرأسِ يُقبَل',
    expect: ['DMB-12'],
    from: 'if (!Number.isInteger(f.otherOpenPrs) || f.otherOpenPrs < 0) {',
    to: 'if (false) {',
  },
];

const LIB = path.join(process.cwd(), 'scripts', 'lib', 'merged-branch.mjs');

test('DMB-M0 — الوحدةُ غيرُ المطفَّرةِ (‏نسخةٌ مؤقّتة) تجتازُ كلَّ السيناريوهات', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'dmb-m0-'));
  try {
    const f = path.join(dir, 'merged-branch.mjs');
    writeFileSync(f, readFileSync(LIB, 'utf8'));
    const m = await import(pathToFileURL(f).href);
    for (const [id, run] of Object.entries(DMB)) assert.equal(await run(m), true, id);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

for (const mu of DMB_MUTANTS) {
  test(`DMB-${mu.name}: يرسبُ ${mu.expect.join(' و')} وينجحُ غيرُهما`, async () => {
    const src = readFileSync(LIB, 'utf8');
    const mutated = src.replace(mu.from, mu.to);
    assert.notEqual(mutated, src, `الطفرةُ لم تنطبق: ${mu.name}`);
    const dir = mkdtempSync(path.join(os.tmpdir(), 'dmb-mu-'));
    try {
      const f = path.join(dir, 'merged-branch.mjs');
      writeFileSync(f, mutated);
      const m = await import(pathToFileURL(f).href);
      /** @type {string[]} */
      const failed = [];
      for (const [id, run] of Object.entries(DMB)) {
        let okRun = false;
        try {
          okRun = await run(m);
        } catch {
          okRun = false;
        }
        if (!okRun) failed.push(id);
      }
      assert.deepEqual(failed.sort(), [...mu.expect].sort(), mu.name);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
}

// ── WL-556: دُمِجَ هنا `tests/tooling/pg-tools.test.mjs` حرفيّاً (‏أجسامُ الاختباراتِ ومساعداتُها كما هي؛ أُضيفت استيراداتُه الجديدةُ وحدَها) لتوفيرِ ملفٍّ تحتَ G1. ──
/**
 * اختبارات تحديد أدوات PostgreSQL وفحص فرق الإصدار — WL-022.
 *
 * سبب وجود هذه الاختبارات: الإخفاق الذي عالجه الملف ظهر على منصّة الفحص فقط،
 * ولو بقي منطق الاختيار غير مُختبَر لعاد الانحدار صامتاً. فالحُقن يجعل الاختيار
 * قابلاً للفحص على أي جهاز، والفحص القَبْليّ للإصدار يُختبَر في الاتجاهين.
 */

test('majorVersionOf يقرأ الإصدار الأكبر من صيَغ الأدوات والخادم', () => {
  assert.equal(majorVersionOf('pg_dump (PostgreSQL) 16.15 (Ubuntu 16.15-1.pgdg24.04+2)'), 16);
  assert.equal(majorVersionOf('18.6'), 18);
  assert.equal(majorVersionOf('PostgreSQL 18.6 on x86_64-pc-linux-musl'), 18);
  assert.equal(majorVersionOf('16'), 16);
  assert.ok(Number.isNaN(majorVersionOf('بلا رقم')));
  assert.ok(Number.isNaN(majorVersionOf('')));
});

test('resolvePgTool يختار أعلى إصدار مثبَّت لا أوّل ما يجد', () => {
  const present = new Set([
    `${VERSIONED_ROOT}/16/bin/pg_dump`,
    `${VERSIONED_ROOT}/18/bin/pg_dump`,
    `${FALLBACK_DIR}/pg_dump`,
  ]);
  const resolved = resolvePgTool('pg_dump', {
    env: {},
    exists: (p) => present.has(p),
    listVersions: () => ['16', '18', 'lost+found'],
  });
  assert.equal(resolved, `${VERSIONED_ROOT}/18/bin/pg_dump`);
});

test('resolvePgTool يرجع إلى /usr/bin إن لم يوجد تثبيت متعدّد الإصدارات', () => {
  const resolved = resolvePgTool('pg_restore', {
    env: {},
    exists: (p) => p === `${FALLBACK_DIR}/pg_restore`,
    listVersions: () => [],
  });
  assert.equal(resolved, `${FALLBACK_DIR}/pg_restore`);
});

test('resolvePgTool يفشل بخطأ مُسمّى إن غابت الأداة كلياً', () => {
  assert.throws(
    () => resolvePgTool('pg_dump', { env: {}, exists: () => false, listVersions: () => ['18'] }),
    (error) => error instanceof PgToolError && error.code === PG_TOOL_ERRORS.NOT_FOUND,
  );
});

test('متغيّر البيئة يتغلّب على الاختيار التلقائي، ومسارٌ معلَن غير موجود يفشل', () => {
  assert.equal(envVarFor('pg_dump'), 'PG_DUMP');
  const chosen = resolvePgTool('pg_dump', {
    env: { PG_DUMP: '/opt/pg/18/pg_dump' },
    exists: (p) => p === '/opt/pg/18/pg_dump',
    listVersions: () => ['16'],
  });
  assert.equal(chosen, '/opt/pg/18/pg_dump');
  assert.throws(
    () =>
      resolvePgTool('pg_dump', {
        env: { PG_DUMP: '/opt/pg/غائب' },
        exists: () => false,
        listVersions: () => ['18'],
      }),
    (error) => error instanceof PgToolError && error.code === PG_TOOL_ERRORS.NOT_FOUND,
  );
});

test('assertClientNotOlder يرفض العميل الأقدم بالرمز والنص اللذين يشرحان الإصلاح', () => {
  assert.throws(
    () =>
      assertClientNotOlder({
        toolPath: '/usr/bin/pg_dump',
        clientVersion: 'pg_dump (PostgreSQL) 16.15 (Ubuntu 16.15-1.pgdg24.04+2)',
        serverVersion: '18.6',
      }),
    (error) => {
      assert.ok(error instanceof PgToolError);
      assert.equal(error.code, PG_TOOL_ERRORS.CLIENT_OLDER_THAN_SERVER);
      assert.match(error.message, /postgresql-client-18/u);
      return true;
    },
  );
});

test('assertClientNotOlder يقبل التساوي ويقبل العميل الأحدث', () => {
  assert.deepEqual(
    assertClientNotOlder({
      toolPath: '/usr/lib/postgresql/18/bin/pg_dump',
      clientVersion: 'pg_dump (PostgreSQL) 18.6',
      serverVersion: '18.6',
    }),
    { clientMajor: 18, serverMajor: 18 },
  );
  assert.deepEqual(
    assertClientNotOlder({
      toolPath: '/usr/lib/postgresql/19/bin/pg_dump',
      clientVersion: 'pg_dump (PostgreSQL) 19.1',
      serverVersion: '18.6',
    }),
    { clientMajor: 19, serverMajor: 18 },
  );
});

test('إصدارٌ لا يُقرأ خطأٌ مُسمّى لا تخمين', () => {
  assert.throws(
    () =>
      assertClientNotOlder({
        toolPath: '/usr/bin/pg_dump',
        clientVersion: 'بلا رقم',
        serverVersion: '18.6',
      }),
    (error) => error instanceof PgToolError && error.code === PG_TOOL_ERRORS.VERSION_UNREADABLE,
  );
});

test('readToolVersion يقرأ الخرج القياسي ويفشل بخطأ مُسمّى على رمز غير صفري', async () => {
  const version = await readToolVersion('/usr/lib/postgresql/18/bin/pg_dump', async () => ({
    code: 0,
    stdout: 'pg_dump (PostgreSQL) 18.6\n',
    stderr: '',
  }));
  assert.equal(version, 'pg_dump (PostgreSQL) 18.6');
  await assert.rejects(
    readToolVersion('/usr/bin/pg_dump', async () => ({
      code: 127,
      stdout: '',
      stderr: 'not found',
    })),
    (error) => error instanceof PgToolError && error.code === PG_TOOL_ERRORS.VERSION_UNREADABLE,
  );
});

#!/usr/bin/env node
// WL-744 (‏تكليفُ الدفعةِ الخامسة، المحور ج): **الربطُ الآليُّ لكلِّ وحدةٍ في `src/`** بمجالِها وصنفِها ومدخلِها
// ومسارِ بلوغِها وتبعيّاتِها واختباراتِها والديونِ والمتطلّباتِ التي تذكرُها، مع **مستوياتِ الدليلِ الأربعةِ منفصلة**:
// البلوغُ البنيويّ (‏مقيس)، والتركيبُ الفعليّ، والتشغيلُ المثبت، والإنتاجُ المثبت (‏غيرُ مقيسةٍ هنا).
//
// **ما لا تدّعيه:** «مبلوغٌ من مدخلِ الإنتاج» ليس «يعملُ في الإنتاج». `scripts/production-entry.mjs` يرفضُ الإقلاعَ
// مغلقاً عمداً، و`RISK-0054 = NO-GO`؛ فصنفُ «Production runtime proven» **فارغٌ بالتعريف** حتى يوجدَ دليلُ تشغيلٍ
// إنتاجيٍّ مسمّى، والأداةُ لا تملكُ أن تملأه. و«اختبارُ تكامل» هنا = ملفُّ اختبارٍ يبلغُ بإغلاقِ استيرادِه الساكنِ الوحدةَ
// **ومدخلاً إنتاجيّاً معاً**؛ واختبارٌ يُطلِقُ المدخلَ عمليّةً ابنةً لا يُرى (‏حدٌّ مكتوب).
//
// **الديون:** صفوفُ §4 في `docs/roadmap/06-debt-register.md`؛ الصفُّ يُربَطُ بالوحدةِ إن ذكرَ مسارَها (‏بـ`src/` أو
// بدونِه)، أو اسمَ ملفِّها بينَ علامتَي `` ` `` **إن كانَ الاسمُ فريداً في `src/`** وليسَ اسماً عامّاً (‏`index`…).
// الصفُّ المشطوبُ (‏`~~ID~~`) أو الموسومُ 🟢 مغلقٌ. **والمتطلّبات:** معرّفاتُ الخطواتِ `M<n>.<nn>` في نصِّ الوحدة.
// الربطُ نصّيٌّ: ذكرُ الوحدةِ في دَينٍ ليس إثباتاً أنّ الدَّينَ عنها وحدَها، وغيابُه ليس براءة.
//
// الاستعمال: node scripts/link-modules.mjs [--root <دليل>] [--markdown | --check <ملف>]
// الخروج: 0 · 1 المصنِّفُ أبلغَ أخطاءً، أو الملفُّ المولَّدُ قديم (‏`--check`) · 2 استعمالٌ خاطئ.

import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';

import { classify, IMPORT_RE, resolveSpec, stripComments } from './classify-runtime-reach.mjs';

/** الفئاتُ التسعُ المطلوبةُ بنصِّ التكليف، بترتيبِ العرض. */
export const CATEGORIES = Object.freeze([
  'production-runtime-proven',
  'production-integration-unproven',
  'structural-reachability-only',
  'operator-tooling',
  'test-harness-drills',
  'bootstrap-config',
  'generator',
  'guard-only',
  'unreachable-unclassified',
]);

const GENERIC_NAMES = new Set([
  'index',
  'model',
  'types',
  'util',
  'utils',
  'errors',
  'constants',
  'schema',
]);

/**
 * صنفُ الوحدةِ من المصنِّفِ ⇒ إحدى الفئاتِ التسع. **لا مسارَ إلى `production-runtime-proven`:** لا دليلَ تشغيلٍ
 * إنتاجيٍّ في المستودع، والأداةُ لا تستنتجُه من البلوغ.
 * @param {string} moduleClass
 * @param {boolean} hasIntegrationTest
 */
export function categoryOf(moduleClass, hasIntegrationTest) {
  switch (moduleClass) {
    case 'production-runtime':
      return hasIntegrationTest
        ? 'production-integration-unproven'
        : 'structural-reachability-only';
    case 'operator-tool':
    case 'ci-tool':
    case 'dev-tool':
      return 'operator-tooling';
    case 'drill-exercise':
      return 'test-harness-drills';
    case 'bootstrap-validation':
      return 'bootstrap-config';
    case 'generator':
      return 'generator';
    case 'guard-only':
      return 'guard-only';
    default:
      return 'unreachable-unclassified';
  }
}

/**
 * صفوفُ الديونِ في §4 من السجلّ.
 * @param {string} text
 * @returns {Array<{ id: string, open: boolean, text: string }>}
 */
export function parseDebtRows(text) {
  const lines = text.split('\n');
  const start = lines.findIndex((l) => /^## 4 /u.test(l));
  const end = lines.findIndex((l, i) => i > start && /^## 5 /u.test(l));
  if (start === -1 || end === -1)
    throw new Error('سجلُّ الديون: لم يُعثَرْ على §4..§5 — لا ربطَ بتخمين');
  /** @type {Array<{ id: string, open: boolean, text: string }>} */
  const rows = [];
  for (const line of lines.slice(start, end)) {
    if (!line.startsWith('| ') || /^\| -/u.test(line)) continue;
    const first = line.split('|')[1] ?? '';
    const id = /`([^`]+)`/u.exec(first)?.[1];
    if (id === undefined) continue;
    rows.push({ id, open: !(first.includes('~~') || first.includes('🟢')), text: line });
  }
  return rows;
}

/**
 * @param {string} root
 */
export function linkModules(root) {
  const r = classify(root);
  const abs = (/** @type {string} */ rel) => path.resolve(root, rel);
  const relOf = (/** @type {string} */ full) => path.relative(root, full).split(path.sep).join('/');

  /** @type {Map<string, string[]>} */
  const declaredFrom = new Map();
  for (const e of r.declaredEdges)
    declaredFrom.set(e.from, [...(declaredFrom.get(e.from) ?? []), e.to]);

  /** @type {Map<string, string[]>} */
  const depCache = new Map();
  /** @param {string} rel */
  const deps = (rel) => {
    const hit = depCache.get(rel);
    if (hit) return hit;
    const text = stripComments(fs.readFileSync(abs(rel), 'utf8'));
    const out = new Set();
    for (const m of text.matchAll(IMPORT_RE)) {
      const next = resolveSpec(abs(rel), m[1] ?? m[2] ?? m[3] ?? '');
      if (next !== null) out.add(relOf(next));
    }
    for (const to of declaredFrom.get(rel) ?? []) out.add(to);
    const list = [...out].sort();
    depCache.set(rel, list);
    return list;
  };
  /** @param {string} from @param {string} to @returns {string[] | null} */
  const shortestPath = (from, to) => {
    /** @type {Map<string, string | null>} */
    const prev = new Map([[from, null]]);
    const queue = [from];
    while (queue.length > 0) {
      const cur = /** @type {string} */ (queue.shift());
      if (cur === to) {
        const out = [];
        for (let at = /** @type {string | null} */ (cur); at !== null; at = prev.get(at) ?? null)
          out.unshift(at);
        return out;
      }
      for (const n of deps(cur)) {
        if (!prev.has(n)) {
          prev.set(n, cur);
          queue.push(n);
        }
      }
    }
    return null;
  };
  /** @param {string} rel @returns {Set<string>} */
  const closure = (rel) => {
    const seen = new Set();
    const stack = [rel];
    while (stack.length > 0) {
      const f = /** @type {string} */ (stack.pop());
      if (seen.has(f)) continue;
      seen.add(f);
      for (const n of deps(f)) stack.push(n);
    }
    return seen;
  };

  // الاختبارات: إغلاقُ كلِّ ملفِّ اختبار، ومَن يستوردُ الوحدةَ مباشرة، ومَن يبلغُها ومدخلاً إنتاجيّاً معاً.
  const productionRoots = Object.entries(r.entries)
    .filter(([, c]) => c === 'production-runtime')
    .map(([rel]) => rel);
  /** @type {Map<string, Set<string>>} */
  const rootCache = new Map();
  /** @param {string} p */
  const rootClosure = (p) => {
    const hit = rootCache.get(p) ?? closure(p);
    rootCache.set(p, hit);
    return hit;
  };
  const testFiles = /** @type {string[]} */ (fs.readdirSync(abs('tests'), { recursive: true }))
    .map((f) => `tests/${String(f).split(path.sep).join('/')}`)
    .filter((f) => /\.test\.(?:mjs|mts)$/u.test(f))
    .sort();
  /** @type {Map<string, { direct: string[], reached: string[], integration: string[] }>} */
  const testsOf = new Map();
  for (const t of testFiles) {
    const reach = closure(t);
    const direct = new Set(deps(t));
    // تكاملٌ = الاختبارُ يبلغُ مدخلاً إنتاجيّاً **يبلغُ إغلاقُه الوحدةَ نفسَها**؛ فاختبارٌ يجمعُ الوحدةَ ومدخلاً لا يبلغُها
    // ليسَ تكاملاً لها (‏وحدةٌ حاجزٌ وحدَه لا تكتسبُ «تكاملاً» من اختبارٍ يستوردُ العاملَ أيضاً).
    const roots = productionRoots.filter((p) => reach.has(p));
    for (const f of reach) {
      if (!f.startsWith('src/')) continue;
      const rec = testsOf.get(f) ?? { direct: [], reached: [], integration: [] };
      if (direct.has(f)) rec.direct.push(t);
      rec.reached.push(t);
      if (roots.some((p) => rootClosure(p).has(f))) rec.integration.push(t);
      testsOf.set(f, rec);
    }
  }

  const debts = parseDebtRows(fs.readFileSync(abs('docs/roadmap/06-debt-register.md'), 'utf8'));
  const baseCount = new Map();
  for (const rel of Object.keys(r.modules)) {
    const b = path.basename(rel);
    baseCount.set(b, (baseCount.get(b) ?? 0) + 1);
  }

  /** @type {Record<string, any>} */
  const modules = {};
  for (const [rel, m] of Object.entries(r.modules)) {
    const source = fs.readFileSync(abs(rel), 'utf8');
    const summary =
      source
        .split('\n')
        .map((l) => l.replace(/^\s*(?:\/\/+|\/\*+|\*+\/?)\s?/u, '').trim())
        .find(
          (l) => l.length > 0 && !l.startsWith('#!') && !l.startsWith('@') && !/^import\b/u.test(l),
        ) ?? '';
    const base = path.basename(rel);
    const stem = base.replace(/\.m[jt]s$/u, '');
    const unique = baseCount.get(base) === 1 && !GENERIC_NAMES.has(stem);
    const mentions = (/** @type {string} */ t) =>
      t.includes(rel) || t.includes(rel.slice(4)) || (unique && t.includes(`\`${base}\``));
    const linked = debts.filter((d) => mentions(d.text));
    const requirements = [...new Set(source.match(/\bM\d{1,2}\.\d{2}\b/gu) ?? [])].sort();
    const t = testsOf.get(rel) ?? { direct: [], reached: [], integration: [] };
    const sameClassEntry =
      m.entryScripts.find((e) => r.entries[e] === m.class) ?? m.entryScripts[0];
    const reachPath = sameClassEntry ? shortestPath(sameClassEntry, rel) : null;
    const category = categoryOf(m.class, t.integration.length > 0);
    const openDebts = linked.filter((d) => d.open).map((d) => d.id);
    /** @type {string[]} */
    const gaps = [];
    if (m.class !== 'production-runtime')
      gaps.push(`غيرُ مبلوغٍ من مدخلٍ إنتاجيّ (‏الصنف: ${m.class})`);
    else if (t.integration.length === 0) gaps.push('لا اختبارَ تكاملٍ يبلغُه مع مدخلٍ إنتاجيّ');
    if (t.reached.length === 0) gaps.push('لا اختبارَ يبلغُه بالاستيراد');
    gaps.push('التركيبُ الفعليُّ غيرُ مقيس');
    gaps.push('التشغيلُ المثبتُ غيرُ مقيس');
    gaps.push('الإنتاجُ غيرُ مثبت (‏RISK-0054 = NO-GO)');
    if (openDebts.length > 0) gaps.push(`ديونٌ مفتوحةٌ تذكرُه: ${openDebts.join('، ')}`);
    modules[rel] = {
      name: stem,
      domain: rel.split('/')[1] ?? rel,
      type: m.class,
      function: summary.slice(0, 160),
      entryScripts: m.entryScripts,
      dependencies: deps(rel).filter((d) => d.startsWith('src/')),
      reachPath,
      evidence: {
        structuralReach: m.class !== 'unmounted' && m.class !== 'export-barrel',
        mounted: 'not-measured',
        integrationTests: t.integration,
        executionProven: 'not-measured',
        productionProven: false,
      },
      tests: { direct: t.direct, reached: t.reached.length },
      requirements,
      debts: linked.map((d) => ({ id: d.id, open: d.open })),
      category,
      gaps,
    };
  }
  /** @type {Record<string, number>} */
  const categories = Object.fromEntries(CATEGORIES.map((c) => [c, 0]));
  for (const m of Object.values(modules))
    categories[m.category] = (categories[m.category] ?? 0) + 1;
  return { modules, categories, errors: r.errors };
}

/** @param {ReturnType<typeof linkModules>} out */
export function toMarkdown(out) {
  const esc = (/** @type {string} */ s) => s.replace(/\|/gu, '\\|').replace(/\n/gu, ' ');
  const lines = [
    '# ربطُ الوحداتِ بالمجالاتِ والاختباراتِ والديونِ والمتطلّبات — مولَّدٌ لا يُحرَّرُ يدويّاً (‏`WL-744`)',
    '',
    '> مولَّدٌ بـ`node scripts/link-modules.mjs --markdown`، ويُسقِطُه `tests/tooling/link-modules.test.mjs` إن قدُم.',
    '> **البلوغُ البنيويُّ وحدَه مقيس.** التركيبُ الفعليّ والتشغيلُ المثبتُ والإنتاجُ المثبتُ غيرُ مقيسةٍ هنا؛ وفئةُ',
    '> «Production runtime proven» فارغةٌ بالتعريف (‏`RISK-0054 = NO-GO`). لا يُقرأُ من هذا الجدولِ «يعملُ في الإنتاج».',
    '',
    '## الأعدادُ لكلِّ فئة',
    '',
    '| الفئة | الوحدات |',
    '| --- | --- |',
    ...CATEGORIES.map((c) => `| \`${c}\` | ${out.categories[c]} |`),
    '',
    '## الوحدات',
    '',
    '| الوحدة | المجال | الصنف | الفئة | المدخل | اختباراتُ تكامل | اختباراتٌ تبلغُها | المتطلّبات | الديون (‏مفتوحة) |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- |',
  ];
  for (const [rel, m] of Object.entries(out.modules).sort(([a], [b]) => (a < b ? -1 : 1))) {
    const entry = m.reachPath?.[0] ?? '—';
    const open = m.debts
      .filter((/** @type {any} */ d) => d.open)
      .map((/** @type {any} */ d) => d.id);
    lines.push(
      `| \`${rel}\` | ${m.domain} | ${m.type} | ${m.category} | ${entry === '—' ? '—' : `\`${entry}\``} | ${m.evidence.integrationTests.length} | ${m.tests.reached} | ${esc(m.requirements.join(' ') || '—')} | ${esc(open.join(' ') || '—')} |`,
    );
  }
  lines.push('');
  return lines.join('\n');
}

const isMain =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === new URL(import.meta.url).pathname;
if (isMain) {
  const argv = process.argv.slice(2);
  let root = process.cwd();
  const at = argv.indexOf('--root');
  if (at !== -1) {
    if (argv[at + 1] === undefined) {
      console.error('--root يتطلّبُ مساراً');
      process.exit(2);
    }
    root = path.resolve(/** @type {string} */ (argv[at + 1]));
  }
  const out = linkModules(root);
  if (out.errors.length > 0) {
    for (const e of out.errors) console.error(e);
    process.exit(1);
  }
  const ci = argv.indexOf('--check');
  if (ci !== -1) {
    const file = argv[ci + 1];
    if (file === undefined) {
      console.error('--check يتطلّبُ مسارَ ملفّ');
      process.exit(2);
    }
    const want = toMarkdown(out);
    const have = fs.existsSync(path.resolve(root, file))
      ? fs.readFileSync(path.resolve(root, file), 'utf8')
      : '';
    if (have !== want) {
      console.error(
        `::error::LINK_MODULES_STALE: ${file} لا يطابقُ الناتج — أعِدْ توليدَه بـ--markdown`,
      );
      process.exit(1);
    }
    console.log(`✅ ${file} مطابقٌ للناتج.`);
  } else if (argv.includes('--markdown')) {
    process.stdout.write(toMarkdown(out));
  } else {
    console.log(JSON.stringify(out, null, 2));
  }
}

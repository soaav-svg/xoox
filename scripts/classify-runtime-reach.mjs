#!/usr/bin/env node
// WL-744 (‏المرحلةُ الرابعةُ من تكليفِ المالك، 2026-12-22): **البلوغُ المصنَّف**. `measure-runtime-reach.mjs`
// يسألُ «هل تُبلَغُ الوحدةُ من هذه المداخل؟»؛ وهذه الأداةُ تسألُ «**من أيِّ صنفٍ من المداخلِ** تُبلَغ؟».
// فوحدةٌ لا يبلغُها إلا تمرينٌ أو أداةُ مشغِّلٍ تُحكَمُ `drill-exercise` أو `operator-tool`، لا «مركَّبة».
//
// **ما تقرؤه:** كلَّ `scripts/*.mjs` في المستوى الأعلى مدخلاً، وصنفَه من `config/runtime-entry-classes.yaml`،
// والاستيرادَ الساكنَ و`import()` النصّيَّ النسبيّ، **وحوافَّ مُعلَنةً** لما لا يراه الاستيرادُ الساكن
// (‏عمليّةٌ ابنةٌ بمسار، استيرادٌ من سجلٍّ بمتغيّر) — ولكلِّ حافّةٍ دليلٌ نصّيٌّ يُتحقَّقُ منه حرفاً.
//
// **ما لا تقرؤه (‏حدودٌ مكتوبة):** حقنُ التبعيّاتِ في وقتِ التشغيل (‏دالةٌ تُمرَّرُ كائناً) لا يُرى إلا إن
// استوردَ المُركِّبُ الوحدةَ نصّاً؛ و`import(متغيّر)` غيرُ المُعلَنِ في `edges` لا يُرى — والأداةُ تعدُّ
// هذه المواضعَ في `src/` وتطبعُها تحت `unresolvedDynamic` ليُقرَّرَ فيها لا ليُتجاهَل.
//
// الاستعمال: node scripts/classify-runtime-reach.mjs [--root <دليل>] [--domains]
// الخروج: 0 حكمٌ مكتمل؛ 1 نصٌّ بلا صنف، أو صنفٌ مجهول، أو حافّةٌ بلا دليلٍ قائم، أو `spawned` بلا حافّة؛ 2 استعمالٌ خاطئ.

import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';

import YAML from 'yaml';

/**
 * ‏`WL-744` (‏مراجعةُ #16): المستوياتُ الأربعةُ للدليل. هذه الأداةُ تملأُ الأوّلَ وحدَه؛ والثلاثةُ الباقيةُ **ثابتةٌ**
 * «غيرُ مقيس» هنا عمداً، فلا يُستنتَجُ من «مبلوغٍ من مدخلِ الإنتاج» أنّه مركَّبٌ أو يعملُ أو يعملُ في الإنتاج
 * (‏`scripts/production-entry.mjs` يرفضُ الإقلاعَ مغلقاً، و`RISK-0054 = NO-GO`).
 */
export const LEVELS = Object.freeze({
  structuralReach: 'measured-static-import-graph',
  mounted: 'not-measured',
  executionProven: 'not-measured',
  productionProven: 'not-proven',
});

export const ENTRY_CLASSES = Object.freeze([
  'production-runtime',
  'operator-tool',
  'drill-exercise',
  'bootstrap-validation',
  'generator',
  'ci-tool',
  'dev-tool',
  'spawned',
  'guard',
]);

/** ترتيبُ الأسبقيّة: وحدةٌ يبلغُها صنفان تُحكَمُ بالأعلى. `guard` وحدَه ⇒ `guard-only`. */
const PRECEDENCE = [
  'production-runtime',
  'operator-tool',
  'drill-exercise',
  'bootstrap-validation',
  'generator',
  'ci-tool',
  'dev-tool',
];

/** ترتيبُ اختيارِ `topClass` للمجال: أسبقيّةُ المداخلِ ثمّ الحاجزُ وحدَه. */
const DOMAIN_ORDER = [...PRECEDENCE, 'guard-only'];

export const MODULE_CLASSES = Object.freeze([
  ...PRECEDENCE,
  'guard-only',
  'export-barrel',
  'unmounted',
]);

export const IMPORT_RE =
  /(?:import|export)\s(?!type\s)[^'"]*?from\s*['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)|^\s*import\s*['"]([^'"]+)['"]/gmu;
// `import type …`/`export type … from` يُمحى في الترجمة، فليس بلوغاً (‏`import { type X, y }` يبقى بلوغاً).
const DYNAMIC_VAR_RE = /\bimport\(\s*(?!['"`])[^)]/gu;

/**
 * يحذفُ التعليقاتَ قبلَ المطابقة: أنواعُ JSDoc (‏`@type {import('./x.mjs').T}`) **ليست** بلوغاً في وقتِ
 * التشغيل، و`measure-runtime-reach.mjs` (‏WL-666) كان يعدُّها. سطرُ `//` يُحذَفُ إن سبقته مسافةٌ أو بدأ
 * السطرَ وكانت علاماتُ الاقتباسِ قبلَه زوجيّة (‏فلا يُقطَعُ `'https://…'`).
 * @param {string} text
 */
export function stripComments(text) {
  return text
    .replace(/\/\*[\s\S]*?\*\//gu, (m) => m.replace(/[^\n]/gu, ' '))
    .split('\n')
    .map((line) => {
      for (let i = line.indexOf('//'); i !== -1; i = line.indexOf('//', i + 2)) {
        const before = line.slice(0, i);
        const quotes = (before.match(/['"`]/gu) ?? []).length;
        if ((i === 0 || /\s$/u.test(before)) && quotes % 2 === 0) return before;
      }
      return line;
    })
    .join('\n');
}

/**
 * @param {string} from
 * @param {string} spec
 * @returns {string | null}
 */
export function resolveSpec(from, spec) {
  if (!spec.startsWith('.')) return null;
  let target = path.resolve(path.dirname(from), spec);
  const mts = target.replace(/\.mjs$/u, '.mts');
  if (target.endsWith('.mjs') && fs.existsSync(mts)) target = mts;
  return fs.existsSync(target) ? target : null;
}

/**
 * برميلُ تصدير: كلُّ عبارةٍ غيرِ تعليقٍ فيه `export … from`.
 * @param {string} text
 */
export function isExportBarrel(text) {
  const body = text
    .replace(/\/\*[\s\S]*?\*\//gu, '')
    .replace(/^\s*\/\/.*$/gmu, '')
    .replace(/^#!.*$/mu, '')
    .trim();
  if (body === '') return false;
  const statements = body
    .split(';')
    .map((s) => s.trim())
    .filter((s) => s !== '');
  return statements.every((s) => /^export\s[\s\S]*\sfrom\s*['"][^'"]+['"]$/u.test(s));
}

/**
 * @param {string} name
 * @param {{ patterns?: Array<{ glob?: unknown, class?: unknown }>, scripts?: Record<string, unknown> }} doc
 * @returns {string | null}
 */
function classOfScript(name, doc) {
  const explicit = doc.scripts?.[name];
  if (typeof explicit === 'string') return explicit;
  for (const p of doc.patterns ?? []) {
    if (typeof p?.glob !== 'string' || typeof p.class !== 'string') continue;
    const re = new RegExp(
      `^${p.glob.replace(/[.+^${}()|[\]\\]/gu, '\\$&').replace(/\*/gu, '.*')}$`,
      'u',
    );
    if (re.test(name)) return p.class;
  }
  return null;
}

/**
 * @param {string} root
 */
export function classify(root) {
  const abs = (/** @type {string} */ rel) => path.resolve(root, rel);
  const relOf = (/** @type {string} */ full) => path.relative(root, full).split(path.sep).join('/');
  const doc = YAML.parse(fs.readFileSync(abs('config/runtime-entry-classes.yaml'), 'utf8')) ?? {};
  /** @type {string[]} */
  const errors = [];

  /** @type {Map<string, string[]>} حوافُّ معلنةٌ: from (‏مطلق) ⇒ to (‏مطلق) */
  const declared = new Map();
  for (const edge of Array.isArray(doc.edges) ? doc.edges : []) {
    const { from, to, evidence, kind } = edge ?? {};
    if (
      typeof from !== 'string' ||
      typeof to !== 'string' ||
      typeof evidence !== 'string' ||
      evidence === ''
    ) {
      errors.push(`حافّةٌ ناقصة: ${JSON.stringify(edge)}`);
      continue;
    }
    if (kind !== 'spawn' && kind !== 'registry-import')
      errors.push(`حافّةٌ بنوعٍ مجهول: ${from} → ${to}`);
    if (!fs.existsSync(abs(from)) || !fs.existsSync(abs(to))) {
      errors.push(`حافّةٌ إلى ملفٍّ غائب: ${from} → ${to}`);
      continue;
    }
    if (!fs.readFileSync(abs(from), 'utf8').includes(evidence)) {
      errors.push(`حافّةٌ قديمة — دليلُها غيرُ موجودٍ في ${from}: ${evidence}`);
      continue;
    }
    const list = declared.get(abs(from)) ?? [];
    list.push(abs(to));
    declared.set(abs(from), list);
  }

  /** @param {string} entry */
  function closure(entry) {
    /** @type {Set<string>} */
    const seen = new Set();
    const stack = [entry];
    while (stack.length > 0) {
      const file = /** @type {string} */ (stack.pop());
      if (seen.has(file)) continue;
      seen.add(file);
      const text = stripComments(fs.readFileSync(file, 'utf8'));
      for (const match of text.matchAll(IMPORT_RE)) {
        const next = resolveSpec(file, match[1] ?? match[2] ?? match[3] ?? '');
        if (next !== null) stack.push(next);
      }
      for (const next of declared.get(file) ?? []) stack.push(next);
    }
    return seen;
  }

  /** @type {Map<string, Set<string>>} ملف ⇒ أصنافُ المداخلِ التي تبلغه */
  const reachedBy = new Map();
  /** @type {Record<string, string>} */
  const entries = {};
  const scriptNames = fs
    .readdirSync(abs('scripts'))
    .filter((n) => n.endsWith('.mjs'))
    .sort();
  for (const name of scriptNames) {
    const cls = classOfScript(name, doc);
    if (cls === null) {
      errors.push(`نصٌّ بلا صنف: scripts/${name}`);
      continue;
    }
    if (!ENTRY_CLASSES.includes(cls)) {
      errors.push(`صنفٌ مجهول «${cls}» لـscripts/${name}`);
      continue;
    }
    entries[`scripts/${name}`] = cls;
  }
  for (const name of Object.keys(doc.scripts ?? {})) {
    if (!scriptNames.includes(name)) errors.push(`صنفٌ لنصٍّ غائب: scripts/${name}`);
  }
  /** @type {Map<string, Set<string>>} ملف ⇒ النصوصُ التي تبلغُه (‏للربطِ في `link-modules.mjs`) */
  const reachedFrom = new Map();
  for (const [rel, cls] of Object.entries(entries)) {
    if (cls === 'spawned') continue; // صنفُه صنفُ مُطلِقِه عبرَ الحوافّ
    for (const file of closure(abs(rel))) {
      const set = reachedBy.get(file) ?? new Set();
      set.add(cls);
      reachedBy.set(file, set);
      const from = reachedFrom.get(file) ?? new Set();
      from.add(rel);
      reachedFrom.set(file, from);
    }
  }
  for (const [rel, cls] of Object.entries(entries)) {
    if (cls === 'spawned' && !reachedBy.has(abs(rel)))
      errors.push(`spawned بلا حافّةٍ تبلغه: ${rel}`);
  }

  /** @type {Record<string, { class: string, reachedBy: string[], entryScripts: string[] }>} */
  const modules = {};
  /** @type {string[]} */
  const unresolvedDynamic = [];
  for (const rel of /** @type {string[]} */ (
    fs.readdirSync(abs('src'), { recursive: true })
  ).sort()) {
    if (!/\.(mjs|mts)$/u.test(rel) || rel.endsWith('.d.mts')) continue;
    const full = abs(path.join('src', rel));
    if (rel.endsWith('.mjs') && fs.existsSync(full.replace(/\.mjs$/u, '.mts'))) continue;
    const text = fs.readFileSync(full, 'utf8');
    if (DYNAMIC_VAR_RE.test(stripComments(text)) && !declared.has(full))
      unresolvedDynamic.push(relOf(full));
    DYNAMIC_VAR_RE.lastIndex = 0;
    const by = [...(reachedBy.get(full) ?? [])].filter((c) => c !== 'spawned');
    let cls = PRECEDENCE.find((c) => by.includes(c));
    if (cls === undefined) {
      if (by.includes('guard')) cls = 'guard-only';
      else if (isExportBarrel(text)) cls = 'export-barrel';
      else cls = 'unmounted';
    }
    modules[relOf(full)] = {
      class: cls,
      reachedBy: by.sort(),
      entryScripts: [...(reachedFrom.get(full) ?? [])].sort(),
    };
  }

  // ‏`WL-744` (‏مراجعةُ #16، الملاحظتان 1 و2): **مستوياتُ الدليلِ الأربعةُ منفصلةٌ، وصنفُ المجالِ لا يتضخّم.**
  // كانَ صنفُ المجالِ أعلى صنفٍ لأيِّ وحدةٍ فيه، فيظهرُ `constitution` (‏1 من 3) «production-runtime». الآن:
  // `topClass` أعلى صنفٍ بلغَه شيءٌ في المجال؛ و`class` هو `topClass` **إن بلغَ كلَّ وحداتِه غيرِ البراميل**،
  // وإلّا `partial-<topClass>`؛ و`coverage` العددُ والكسر. و`levels` يُعلِنُ أنّ هذه الأداةَ تقيسُ **البلوغَ البنيويَّ
  // وحدَه**: التركيبُ الفعليّ والتشغيلُ المثبتُ والإنتاجُ المثبتُ غيرُ مقيسةٍ هنا، فلا يُقرأُ أيٌّ منها من الناتج.
  /** @typedef {{ total: number, counts: Record<string, number>, topClass: string | null, class: string, partial: boolean, coverage: { modules: number, of: number, fraction: number }, levels: typeof LEVELS }} DomainVerdict */
  /** @type {Record<string, DomainVerdict>} */
  const domains = {};
  for (const [rel, info] of Object.entries(modules)) {
    const top = rel.split('/')[1] ?? rel;
    const d = (domains[top] ??= /** @type {DomainVerdict} */ ({
      total: 0,
      counts: {},
      topClass: null,
      class: 'unmounted',
      partial: false,
      coverage: { modules: 0, of: 0, fraction: 0 },
      levels: LEVELS,
    }));
    d.total += 1;
    d.counts[info.class] = (d.counts[info.class] ?? 0) + 1;
  }
  for (const d of Object.values(domains)) {
    // البرميلُ لا يُركِّبُ ما يُعيدُ تصديرَه، فلا يُعَدُّ في المقام؛ ومجالٌ كلُّه براميلُ ⇒ `export-barrel`.
    const of = d.total - (d.counts['export-barrel'] ?? 0);
    const top = DOMAIN_ORDER.find((c) => (d.counts[c] ?? 0) > 0) ?? null;
    const hit = top === null ? 0 : (d.counts[top] ?? 0);
    d.topClass = top;
    d.coverage = {
      modules: hit,
      of,
      fraction: of === 0 ? 0 : Math.round((hit / of) * 1000) / 1000,
    };
    if (of === 0) d.class = 'export-barrel';
    else if (top === null) d.class = 'unmounted';
    else if (hit === of) d.class = top;
    else d.class = `partial-${top}`;
    d.partial = of > 0 && top !== null && hit < of;
  }
  const declaredEdges = [...declared.entries()].flatMap(([from, tos]) =>
    tos.map((to) => ({ from: relOf(from), to: relOf(to) })),
  );
  return { entries, modules, domains, declaredEdges, unresolvedDynamic, errors };
}

const isMain =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === new URL(import.meta.url).pathname;
if (isMain) {
  const argv = process.argv.slice(2);
  let root = process.cwd();
  const at = argv.indexOf('--root');
  if (at !== -1) {
    const value = argv[at + 1];
    if (value === undefined) {
      console.error('--root يتطلّبُ مساراً');
      process.exit(2);
    }
    root = path.resolve(value);
  }
  const result = classify(root);
  const out = argv.includes('--domains')
    ? {
        domains: result.domains,
        unresolvedDynamic: result.unresolvedDynamic,
        errors: result.errors,
      }
    : result;
  console.log(JSON.stringify(out, null, 2));
  if (result.errors.length > 0) {
    for (const e of result.errors) console.error(e);
    process.exit(1);
  }
}

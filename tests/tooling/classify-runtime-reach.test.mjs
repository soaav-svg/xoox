// اختبارُ البلوغِ المصنَّف — `WL-744` (‏المرحلةُ الرابعةُ من تكليفِ المالك، 2026-12-22).
//
// **ما يُقاس:** أنّ `scripts/classify-runtime-reach.mjs` يحكمُ على الوحدةِ **بصنفِ المدخلِ** الذي يبلغها
// (‏إنتاج، مشغِّل، تمرين، مولِّد، تهيئة، CI، تطوير، حاجز)، وأنّ أنواعَ JSDoc و`import type` ليست بلوغاً، وأنّ
// الحافّةَ المعلنةَ بلا دليلٍ قائمٍ تُسقِطُ الأداة، وأنّ نصّاً بلا صنفٍ يُسقِطُها. كلُّ حالةٍ على شجرةٍ مؤقّتةٍ
// مصنوعة، والخروجُ يُقاسُ بتشغيلِ الأداةِ عمليّةً ابنة.
//
// **حدودٌ معلنة:** الأداةُ تقرأُ النصّ؛ فحقنُ التبعيّاتِ الذي لا يستوردُ فيه المُركِّبُ الوحدةَ نصّاً لا يُرى، و
// `import(متغيّر)` غيرُ المعلنِ يُبلَّغُ في `unresolvedDynamic` ولا يُحلّ. و«مبلوغٌ من مدخلِ الإنتاج» ليس
// «مُركَّباً ويعمل» — `production-entry.mjs` يرفضُ الإقلاعَ مغلقاً عمداً.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import YAML from 'yaml';

import { registerTmpRoot } from '../helpers/tmp-roots.mjs';
import { classify, isExportBarrel, stripComments } from '../../scripts/classify-runtime-reach.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const TOOL = path.join(ROOT, 'scripts/classify-runtime-reach.mjs');

/**
 * @param {Record<string, string>} files
 * @param {Record<string, unknown>} config
 */
function tree(files, config) {
  const root = registerTmpRoot(fs.mkdtempSync(path.join(os.tmpdir(), 'classify-reach-')));
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), text);
  }
  fs.mkdirSync(path.join(root, 'config'), { recursive: true });
  fs.writeFileSync(path.join(root, 'config/runtime-entry-classes.yaml'), YAML.stringify(config));
  return root;
}

/** @param {string} root */
function run(root) {
  const r = spawnSync(process.execPath, [TOOL, '--root', root], { encoding: 'utf8', cwd: ROOT });
  return { status: r.status, out: r.status === 2 ? null : JSON.parse(r.stdout), stderr: r.stderr };
}

test('CR-1: الوحدةُ تُحكَمُ بصنفِ مدخلِها؛ وبلوغُ الإنتاجِ يعلو غيرَه', () => {
  const root = tree(
    {
      'scripts/prod.mjs': "import '../src/a/x.mjs';\n",
      'scripts/op.mjs': "import '../src/a/x.mjs';\nimport '../src/b/y.mjs';\n",
      'scripts/drill.mjs': "import { z } from '../src/c/z.mjs';\n",
      'src/a/x.mjs': 'export const x = 1;\n',
      'src/b/y.mjs': 'export const y = 1;\n',
      'src/c/z.mjs': 'export const z = 1;\n',
    },
    {
      scripts: {
        'prod.mjs': 'production-runtime',
        'op.mjs': 'operator-tool',
        'drill.mjs': 'drill-exercise',
      },
    },
  );
  const { status, out } = run(root);
  assert.equal(status, 0);
  assert.equal(out.modules['src/a/x.mjs'].class, 'production-runtime');
  assert.deepEqual(out.modules['src/a/x.mjs'].reachedBy, ['operator-tool', 'production-runtime']);
  assert.equal(out.modules['src/b/y.mjs'].class, 'operator-tool');
  assert.equal(out.modules['src/c/z.mjs'].class, 'drill-exercise');
});

test('CR-2: نوعُ JSDoc و`import type` ليسا بلوغاً', () => {
  const root = tree(
    {
      'scripts/prod.mjs': [
        "/** @typedef {import('../src/a/t.mjs').T} T */",
        "// import '../src/a/c.mjs';",
        "import '../src/a/m.mts';",
        '',
      ].join('\n'),
      'src/a/m.mts': "import type { U } from './u.mjs';\nexport const m = 1;\n",
      'src/a/u.mjs': 'export const u = 1;\n',
      'src/a/t.mjs': 'export const t = 1;\n',
      'src/a/c.mjs': 'export const c = 1;\n',
    },
    { scripts: { 'prod.mjs': 'production-runtime' } },
  );
  const { status, out } = run(root);
  assert.equal(status, 0);
  assert.equal(out.modules['src/a/m.mts'].class, 'production-runtime');
  for (const rel of ['src/a/u.mjs', 'src/a/t.mjs', 'src/a/c.mjs']) {
    assert.equal(out.modules[rel].class, 'unmounted', rel);
  }
});

test('CR-3: حافّةٌ معلنةٌ بدليلٍ قائمٍ تُبلِغ؛ وبدليلٍ زائلٍ تُسقِطُ الأداة', () => {
  const files = {
    'scripts/prod.mjs': "import '../src/a/runner.mjs';\n",
    'scripts/child.mjs': "import '../src/b/work.mjs';\n",
    'src/a/runner.mjs': "export const PATH = '../../scripts/child.mjs';\n",
    'src/b/work.mjs': 'export const w = 1;\n',
  };
  const config = {
    scripts: { 'prod.mjs': 'production-runtime', 'child.mjs': 'spawned' },
    edges: [
      {
        from: 'src/a/runner.mjs',
        to: 'scripts/child.mjs',
        kind: 'spawn',
        evidence: "'../../scripts/child.mjs'",
      },
    ],
  };
  const ok = run(tree(files, config));
  assert.equal(ok.status, 0);
  assert.equal(ok.out.modules['src/b/work.mjs'].class, 'production-runtime');

  const stale = run(tree({ ...files, 'src/a/runner.mjs': 'export const PATH = null;\n' }, config));
  assert.equal(stale.status, 1);
  assert.match(stale.stderr, /حافّةٌ قديمة/u);
  assert.match(stale.stderr, /spawned بلا حافّةٍ تبلغه: scripts\/child\.mjs/u);
  assert.equal(stale.out.modules['src/b/work.mjs'].class, 'unmounted');
});

test('CR-4: نصٌّ بلا صنف، أو صنفٌ مجهول، أو صنفٌ لنصٍّ غائب ⇒ خروجٌ بـ1', () => {
  const files = {
    'scripts/a.mjs': '',
    'scripts/b.mjs': '',
    'src/x/y.mjs': 'export const y = 1;\n',
  };
  const missing = run(tree(files, { scripts: { 'a.mjs': 'operator-tool' } }));
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /نصٌّ بلا صنف: scripts\/b\.mjs/u);

  const unknown = run(
    tree(files, { scripts: { 'a.mjs': 'operator-tool', 'b.mjs': 'production' } }),
  );
  assert.equal(unknown.status, 1);
  assert.match(unknown.stderr, /صنفٌ مجهول «production»/u);

  const ghost = run(
    tree(files, { scripts: { 'a.mjs': 'operator-tool', 'b.mjs': 'ci-tool', 'c.mjs': 'ci-tool' } }),
  );
  assert.equal(ghost.status, 1);
  assert.match(ghost.stderr, /صنفٌ لنصٍّ غائب: scripts\/c\.mjs/u);
});

test('CR-5: الحاجزُ وحدَه ⇒ guard-only؛ والبرميلُ لا يُركِّبُ مجالَه', () => {
  const root = tree(
    {
      'scripts/guard-x.mjs': "import '../src/g/a.mjs';\n",
      'src/g/a.mjs': 'export const a = 1;\n',
      'src/n/index.mjs': "// برميل\nexport { b } from './b.mjs';\nexport * from './c.mjs';\n",
      'src/n/b.mjs': 'export const b = 1;\n',
      'src/n/c.mjs': 'export const c = 1;\n',
    },
    { patterns: [{ glob: 'guard-*.mjs', class: 'guard' }] },
  );
  const { status, out } = run(root);
  assert.equal(status, 0);
  assert.equal(out.modules['src/g/a.mjs'].class, 'guard-only');
  assert.equal(out.domains.g.class, 'guard-only');
  assert.equal(out.modules['src/n/index.mjs'].class, 'export-barrel');
  assert.equal(out.modules['src/n/b.mjs'].class, 'unmounted');
  assert.equal(out.domains.n.class, 'unmounted');
});

test('CR-6: `import(متغيّر)` غيرُ المعلن يُبلَّغ، والمذكورُ في تعليقٍ لا يُبلَّغ', () => {
  const root = tree(
    {
      'scripts/.keep': '',
      'src/d/dyn.mjs': 'export const load = (p) => import(p);\n',
      'src/d/doc.mjs': '// يُستدعى بـ import(path) في موضعٍ آخر\nexport const d = 1;\n',
    },
    {},
  );
  const { status, out } = run(root);
  assert.equal(status, 0);
  assert.deepEqual(out.unresolvedDynamic, ['src/d/dyn.mjs']);
});

test('CR-7: حذفُ التعليقاتِ لا يقطعُ نصّاً فيه `//` ولا استيراداً بعده', () => {
  const text =
    "const u = 'https://example.invalid/x'; import('./b.mjs');\n/* import('./c.mjs') */\n";
  const out = stripComments(text);
  assert.match(out, /https:\/\/example\.invalid\/x/u);
  assert.match(out, /import\('\.\/b\.mjs'\)/u);
  assert.doesNotMatch(out, /c\.mjs/u);
  assert.equal(isExportBarrel("export { a } from './a.mjs';\nexport * from './b.mjs';\n"), true);
  assert.equal(isExportBarrel("export { a } from './a.mjs';\nexport const b = 1;\n"), false);
  assert.equal(isExportBarrel('// تعليقٌ وحدَه\n'), false);
});

test('CR-8: الشجرةُ الحقيقيّة — كلُّ نصٍّ مصنَّف، وكلُّ حافّةٍ بدليلٍ قائم، وكلُّ مجالٍ محكوم', () => {
  const r = classify(ROOT);
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.unresolvedDynamic, []);
  const tops = fs
    .readdirSync(path.join(ROOT, 'src'), { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();
  assert.deepEqual(Object.keys(r.domains).sort(), tops);
  // مدخلُ الإنتاجِ الوحيدُ المكتوبُ في سجلِّ المُعالِجاتِ يُبلِغُ مُعالِجاتِ اختبارٍ وحدَها — حقيقةٌ تُوثَّق لا تُصلَح هنا.
  assert.equal(r.modules['src/execution/handlers/test-success.mjs']?.class, 'production-runtime');
});

test('CR-9: استيرادُ `./x.mjs` يُحَلُّ إلى `x.mts` إن وُجدَ المصدرُ وحدَه (‏مراجعةُ #16، الطفرةُ الناجيةُ الأولى)', () => {
  const root = tree(
    {
      'scripts/prod.mjs': "import '../src/a/m.mjs';\n",
      'src/a/m.mts': "import { u } from './u.mjs';\nexport const m = u;\n",
      'src/a/u.mts': 'export const u = 1;\n',
    },
    { scripts: { 'prod.mjs': 'production-runtime' } },
  );
  const { status, out } = run(root);
  assert.equal(status, 0);
  assert.equal(out.modules['src/a/m.mts']?.class, 'production-runtime');
  assert.equal(out.modules['src/a/u.mts']?.class, 'production-runtime', 'الإغلاقُ يمرُّ عبرَ .mts');
});

test('CR-10: صنفُ المجالِ لا يتضخّم — كاملٌ أو `partial-*` مع العددِ والكسر (‏مراجعةُ #16، الطفرةُ الناجيةُ الثانية)', () => {
  const root = tree(
    {
      'scripts/prod.mjs': "import '../src/full/a.mjs';\nimport '../src/half/a.mjs';\n",
      'scripts/op.mjs': "import '../src/half/b.mjs';\nimport '../src/ops/a.mjs';\n",
      'src/full/a.mjs': "import './b.mjs';\nexport const a = 1;\n",
      'src/full/b.mjs': 'export const b = 1;\n',
      'src/full/index.mjs': "export * from './a.mjs';\n",
      'src/half/a.mjs': 'export const a = 1;\n',
      'src/half/b.mjs': 'export const b = 1;\n',
      'src/half/c.mjs': 'export const c = 1;\n',
      'src/ops/a.mjs': 'export const a = 1;\n',
      'src/none/a.mjs': 'export const a = 1;\n',
      'src/bar/index.mjs': "export * from './x.mjs';\n",
    },
    { scripts: { 'prod.mjs': 'production-runtime', 'op.mjs': 'operator-tool' } },
  );
  const { status, out } = run(root);
  assert.equal(status, 0);
  const d = out.domains;
  // كاملٌ: البرميلُ خارجَ المقام.
  assert.equal(d.full.class, 'production-runtime');
  assert.equal(d.full.partial, false);
  assert.deepEqual(d.full.coverage, { modules: 2, of: 2, fraction: 1 });
  // جزئيٌّ: وحدةٌ إنتاجٌ وأخرى مشغِّلٌ وثالثةٌ لا شيء ⇒ ليس production-runtime.
  assert.equal(d.half.topClass, 'production-runtime');
  assert.equal(d.half.class, 'partial-production-runtime');
  assert.equal(d.half.partial, true);
  assert.deepEqual(d.half.coverage, { modules: 1, of: 3, fraction: 0.333 });
  assert.equal(d.half.counts['operator-tool'], 1);
  assert.equal(d.half.counts.unmounted, 1);
  // الأدنى لا يعلو: مجالٌ كلُّه مشغِّلٌ يبقى مشغِّلاً، ومجالٌ بلا بلوغٍ غيرُ مركَّب، وبراميلُ وحدَها برميل.
  assert.equal(d.ops.class, 'operator-tool');
  assert.equal(d.none.class, 'unmounted');
  assert.equal(d.none.topClass, null);
  assert.equal(d.bar.class, 'export-barrel');
});

test('CR-11: مستوياتُ الدليلِ الأربعةُ معلنةٌ في كلِّ مجال، والأداةُ لا تدّعي تركيباً ولا تشغيلاً ولا إنتاجاً', () => {
  const r = classify(ROOT);
  for (const [name, d] of Object.entries(r.domains)) {
    assert.deepEqual(
      d.levels,
      {
        structuralReach: 'measured-static-import-graph',
        mounted: 'not-measured',
        executionProven: 'not-measured',
        productionProven: 'not-proven',
      },
      name,
    );
    if (d.class === 'production-runtime') assert.equal(d.coverage.modules, d.coverage.of, name);
  }
  // شاهدانِ من الشجرةِ الحقيقيّةِ ذكرتْهما المراجعة: لا يُقرآنِ «production-runtime» بوحدةٍ واحدة.
  assert.equal(r.domains.constitution?.class, 'partial-production-runtime');
  assert.equal(r.domains.persistence?.class, 'partial-production-runtime');
});

test('CR-12: الاختلافُ مع الأداةِ القديمةِ (‏معيارُ LIVE-81) محصورٌ في المعلَنِ بسببِه — لا تناقضَ جديدٌ صامت', () => {
  // ‏`measure-runtime-reach.mjs` (‏WL-666) لا يجرّدُ التعليقاتِ ولا يقرأُ الحوافَّ المعلنة. فالفروقُ المعلنةُ:
  //  - `registry` ‏−1: `src/registry/loader.mjs` في `@typedef` من JSDoc وحدَه (‏generate-registries.mjs) — ق-10.
  //  - `policy` ‏−1: `src/policy/model.mts` في JSDoc وحدَه — ق-10.
  //  - `execution` ‏+4: حوافُّ `config/runtime-entry-classes.yaml` (‏العاملُ ⇒ `isolated-task-runner`، و`limits`،
  //    والمعالجات) التي لا يراها الاستيرادُ الساكن.
  // أيُّ فرقٍ آخرَ يُسقِطُ هذا الاختبار: يُفحَصُ ويُعلَنُ بسببِه هنا، أو يُصلَحُ مصدرُه. ولا تُعدَّلُ الأداةُ القديمةُ هنا.
  const KNOWN = { registry: -1, policy: -1, execution: 4 };
  const entries = [
    ...fs
      .readdirSync(path.join(ROOT, 'scripts'))
      .filter((f) => f.endsWith('.mjs') && !f.startsWith('guard-'))
      .map((f) => path.join('scripts', f)),
    'clients/state-reader/read-state.mjs',
  ];
  const r0 = spawnSync(process.execPath, ['scripts/measure-runtime-reach.mjs', ...entries], {
    cwd: ROOT,
    encoding: 'utf8',
  });
  assert.equal(r0.status, 0, r0.stderr);
  /** @type {Record<string, { reached: number }>} */
  const old = JSON.parse(r0.stdout);
  const r = classify(ROOT);
  /** @type {Record<string, number>} */
  const now = {};
  for (const [rel, m] of Object.entries(r.modules)) {
    const top = rel.split('/')[1] ?? rel;
    now[top] = (now[top] ?? 0) + (m.reachedBy.some((c) => c !== 'guard') ? 1 : 0);
  }
  /** @type {Record<string, number>} */
  const diff = {};
  for (const [top, o] of Object.entries(old)) {
    const delta = (now[top] ?? 0) - o.reached;
    if (delta !== 0) diff[top] = delta;
  }
  assert.deepEqual(diff, KNOWN);
  assert.equal(r.modules['src/registry/loader.mjs']?.class, 'unmounted');
  assert.equal(r.modules['src/policy/model.mts']?.class, 'unmounted');
});

// الربطُ الآليُّ للوحدات — `WL-744` (‏تكليفُ الدفعةِ الخامسة، المحور ج).
//
// **ما يُقاس:** أنّ `scripts/link-modules.mjs` يُعطي كلَّ وحدةٍ حقولَها، وأنّ فئةَ «Production runtime proven» **لا
// تُملأُ من البلوغ** (‏لا مسارَ إليها في الأداة)، وأنّ «اختبارَ التكامل» يشترطُ مدخلاً إنتاجيّاً يبلغُ الوحدةَ نفسَها،
// وأنّ ربطَ الديونِ لا يأخذُ اسماً عامّاً أو مكرَّراً ويُفرِّقُ المغلقَ من المفتوح، وأنّ الوثيقةَ المولَّدةَ ليست قديمة.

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
import { MODULE_CLASSES } from '../../scripts/classify-runtime-reach.mjs';
import { CATEGORIES, categoryOf, linkModules, parseDebtRows } from '../../scripts/link-modules.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DOC = 'docs/audits/WL-744-module-linkage.md';

const REGISTER = (/** @type {string[]} */ rows) =>
  [
    '# سجلّ',
    '',
    '## 4 — الجدول',
    '',
    '| المعرّف | النص |',
    '| --- | --- |',
    ...rows,
    '',
    '## 5 — ما بعده',
    '',
  ].join('\n');

test('LM-1: لا صنفَ وحدةٍ يُفضي إلى production-runtime-proven — البلوغُ لا يُثبِتُ تشغيلاً', () => {
  for (const c of [...MODULE_CLASSES, 'unknown']) {
    for (const integ of [true, false]) {
      const cat = categoryOf(c, integ);
      assert.notEqual(cat, 'production-runtime-proven', `${c}/${integ}`);
      assert.ok(CATEGORIES.includes(cat), cat);
    }
  }
  assert.equal(categoryOf('production-runtime', true), 'production-integration-unproven');
  assert.equal(categoryOf('production-runtime', false), 'structural-reachability-only');
  assert.equal(categoryOf('unmounted', true), 'unreachable-unclassified');
});

test('LM-2: صفوفُ الديون — المشطوبُ و🟢 مغلقان، وسجلٌّ بلا §4 يرمي لا يُخمِّن', () => {
  const rows = parseDebtRows(
    REGISTER([
      '| `D-1` | مفتوح |',
      '| ~~`D-2`~~ 🟢 | مغلق |',
      '| `D-3` 🟢 | مغلق |',
      '| بلا معرّف | — |',
    ]),
  );
  assert.deepEqual(
    rows.map((r) => [r.id, r.open]),
    [
      ['D-1', true],
      ['D-2', false],
      ['D-3', false],
    ],
  );
  assert.throws(() => parseDebtRows('# لا شيء\n'), /§4/u);
});

test('LM-3: شجرةٌ مصنوعة — التكاملُ يشترطُ مدخلاً يبلغُ الوحدة، والديونُ تُربَطُ بالمسارِ أو بالاسمِ الفريدِ وحدَه', () => {
  const root = registerTmpRoot(fs.mkdtempSync(path.join(os.tmpdir(), 'link-modules-')));
  const files = {
    'scripts/prod.mjs': "import '../src/a/x.mjs';\n",
    'src/a/x.mjs': '// وحدةُ س — الخطوة M3.07\nexport const x = 1;\n',
    'src/a/index.mjs': '// برميلٌ لا يُستوردُ\nexport const i = 1;\n',
    'src/b/y.mjs': '// وحدةُ ص\nexport const y = 1;\n',
    'src/b/index.mjs': '// اسمٌ عامٌّ مكرّر\nexport const j = 1;\n',
    'tests/a/x.test.mjs': "import '../../scripts/prod.mjs';\n",
    'tests/b/y.test.mjs': "import '../../src/b/y.mjs';\nimport '../../scripts/prod.mjs';\n",
    'docs/roadmap/06-debt-register.md': REGISTER([
      '| `D-1` | يذكرُ `x.mjs` الفريد |',
      '| ~~`D-2`~~ 🟢 | يذكرُ `src/b/y.mjs` |',
      '| `D-3` | يذكرُ `index.mjs` العامّ |',
    ]),
  };
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), text);
  }
  fs.mkdirSync(path.join(root, 'config'), { recursive: true });
  fs.writeFileSync(
    path.join(root, 'config/runtime-entry-classes.yaml'),
    YAML.stringify({ scripts: { 'prod.mjs': 'production-runtime' } }),
  );
  const out = linkModules(root);
  assert.deepEqual(out.errors, []);
  const x = out.modules['src/a/x.mjs'];
  const y = out.modules['src/b/y.mjs'];
  assert.deepEqual(x.evidence.integrationTests, ['tests/a/x.test.mjs', 'tests/b/y.test.mjs']);
  assert.equal(x.category, 'production-integration-unproven');
  assert.deepEqual(x.reachPath, ['scripts/prod.mjs', 'src/a/x.mjs']);
  assert.deepEqual(x.requirements, ['M3.07']);
  assert.deepEqual(x.debts, [{ id: 'D-1', open: true }]);
  assert.equal(x.evidence.productionProven, false);
  assert.equal(x.evidence.mounted, 'not-measured');
  // ص يجمعُه اختبارٌ مع المدخل، والمدخلُ لا يبلغُه ⇒ لا تكامل.
  assert.deepEqual(y.evidence.integrationTests, []);
  assert.deepEqual(y.tests.direct, ['tests/b/y.test.mjs']);
  assert.equal(y.category, 'unreachable-unclassified');
  assert.deepEqual(y.debts, [{ id: 'D-2', open: false }]);
  assert.ok(
    !y.gaps.some((/** @type {string} */ g) => g.includes('D-2')),
    'الدَّينُ المغلقُ ليس فجوة',
  );
  for (const rel of ['src/a/index.mjs', 'src/b/index.mjs'])
    assert.deepEqual(out.modules[rel].debts, [], rel);
});

test('LM-4: الشجرةُ الحقيقيّة — كلُّ وحدةٍ بحقولِها، والمجموعُ كاملٌ، ولا إنتاجَ مثبتٌ ولا ادّعاءُ تركيب', () => {
  const out = linkModules(ROOT);
  assert.deepEqual(out.errors, []);
  const mods = Object.values(out.modules);
  assert.equal(
    Object.values(out.categories).reduce((a, b) => a + b, 0),
    mods.length,
  );
  assert.equal(out.categories['production-runtime-proven'], 0);
  for (const [rel, m] of Object.entries(out.modules)) {
    for (const k of [
      'name',
      'domain',
      'type',
      'function',
      'entryScripts',
      'dependencies',
      'reachPath',
      'evidence',
      'tests',
      'requirements',
      'debts',
      'category',
      'gaps',
    ])
      assert.ok(k in m, `${rel}: ${k}`);
    assert.equal(m.evidence.productionProven, false, rel);
    assert.equal(m.evidence.mounted, 'not-measured', rel);
    assert.equal(m.evidence.executionProven, 'not-measured', rel);
    if (m.category === 'production-integration-unproven')
      assert.ok(m.evidence.integrationTests.length > 0, rel);
  }
  assert.equal(out.modules['src/registry/loader.mjs']?.category, 'unreachable-unclassified');
});

test('LM-5: الوثيقةُ المولَّدةُ مطابقةٌ للناتج (‏`--check`) — لا جدولَ قديمٌ يُقرأُ حالاً', () => {
  const r = spawnSync(process.execPath, ['scripts/link-modules.mjs', '--check', DOC], {
    cwd: ROOT,
    encoding: 'utf8',
  });
  assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
});

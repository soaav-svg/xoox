// ‏`WL-743` (‏مراجعةُ #15، الملاحظة 2): اتّساقُ تصنيفِ `registry` في خريطةِ البلوغِ مع الاستيرادِ الفعليّ.
// الأداةُ القديمةُ تعدُّ `@typedef {import('../src/registry/loader.mjs')…}` في JSDoc استيراداً (‏ق-10، لا تُعدَّل هنا)؛
// وهذا الاختبارُ يمنعُ أن تعودَ الوثيقةُ إلى «مبلوغ» بلا استيرادٍ حقيقيّ، أو أن يُضافَ استيرادٌ حقيقيٌّ ولا تُحدَّث.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const DOC = path.join(ROOT, 'docs', 'audits', 'WL-743-production-reach-map.md');
const TARGET = 'src/registry/loader.mjs';

/** يجرّدُ التعليقاتِ الكتليّةَ والسطريّة (‏كافٍ لنصوصٍ بلا محارفِ تعليقٍ داخلَ السلاسل في مواضعِ الاستيراد). */
const stripComments = (/** @type {string} */ src) =>
  src.replace(/\/\*[\s\S]*?\*\//gu, '').replace(/(^|[^:'"`])\/\/.*$/gmu, '$1');

/** @param {string} source @param {string} fromFile */
function importsTarget(source, fromFile) {
  const code = stripComments(source);
  const re = /(?:\bfrom\s*|\bimport\s*\(\s*|^\s*import\s*)['"]([^'"]+)['"]/gmu;
  for (const m of code.matchAll(re)) {
    const spec = m[1] ?? '';
    if (!spec.startsWith('.')) continue;
    const resolved = path.relative(ROOT, path.resolve(path.dirname(fromFile), spec));
    if (resolved === TARGET) return true;
  }
  return false;
}

/** @param {string} dir @returns {string[]} */
function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === 'node_modules' ? [] : walk(p);
    return /\.(?:mjs|mts)$/u.test(e.name) ? [p] : [];
  });
}

const realImporters = [...walk(path.join(ROOT, 'scripts')), ...walk(path.join(ROOT, 'src'))].filter(
  (f) => path.relative(ROOT, f) !== TARGET && importsTarget(fs.readFileSync(f, 'utf8'), f),
);
const row = fs
  .readFileSync(DOC, 'utf8')
  .split('\n')
  .find((l) => l.startsWith('| `registry` |'));

test('RMR-1: صفُّ `registry` في خريطةِ WL-743 موجودٌ مرّةً', () => {
  assert.ok(row, 'لا صفَّ لـregistry في الخريطة');
});

test('RMR-2: الصفُّ يطابقُ الاستيرادَ الفعليّ — لا «مبلوغ» بلا مستوردٍ حقيقيّ، ولا «غيرُ مركَّب» مع مستورد', () => {
  if (realImporters.length === 0) {
    assert.match(
      String(row),
      /غيرُ مركَّب/u,
      'لا مستوردَ فعليّاً: الصفُّ يجبُ أن يقولَ «غيرُ مركَّب»',
    );
    assert.match(
      String(row),
      /إيجابيّةٌ كاذبة/u,
      'عدُّ الأداةِ القديمةِ يجبُ أن يُعلَمَ إيجابيّةً كاذبة',
    );
  } else {
    assert.doesNotMatch(
      String(row),
      /غيرُ مركَّب/u,
      `صارَ لـ${TARGET} مستوردٌ فعليّ (${realImporters.map((f) => path.relative(ROOT, f)).join('، ')}): حدِّثِ الصفّ`,
    );
  }
});

test('RMR-3: الإيجابيّةُ الكاذبةُ قائمةٌ فعلاً — المولِّدُ يذكرُ الوحدةَ في JSDoc ولا يستوردُها', () => {
  const gen = path.join(ROOT, 'scripts', 'generate-registries.mjs');
  const src = fs.readFileSync(gen, 'utf8');
  assert.ok(
    src.includes("import('../src/registry/loader.mjs')"),
    'المذكورُ في JSDoc غابَ: حدِّثِ التصحيح',
  );
  assert.equal(importsTarget(src, gen), false, 'المولِّدُ صارَ يستوردُ الوحدةَ فعلاً');
});

test('RMR-4: المجرِّدُ لا يُسقِطُ استيراداً حقيقيّاً (‏ضبطٌ للاختبارِ نفسِه)', () => {
  const f = path.join(ROOT, 'scripts', 'x.mjs');
  assert.equal(importsTarget("import { a } from '../src/registry/loader.mjs';", f), true);
  assert.equal(importsTarget("const m = await import('../src/registry/loader.mjs');", f), true);
  assert.equal(
    importsTarget("/** @typedef {import('../src/registry/loader.mjs').X} Y */", f),
    false,
  );
  assert.equal(importsTarget("// import { a } from '../src/registry/loader.mjs';", f), false);
});

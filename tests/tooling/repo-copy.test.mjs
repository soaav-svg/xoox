// ‏`WL-776` (‏`TEST-INPLACE-MUTATION`): ضماناتُ `tests/helpers/repo-copy.mjs` مقيسةٌ مباشرةً، لا عبرَ مُستعمليه وحدَهم.
//
// **على مستودعٍ مؤقّتٍ لا على هذا المستودع** (‏مراجعةُ `#40`، الدورة 6): انحدارُ المساعدِ (‏حذفُ فكِّ الرابط، أو
// إضعافُ حدِّ النسخة) يُسقِطُ الاختبارَ ويكتبُ في المستودعِ المؤقّتِ وحدَه — فالاختبارُ لا يكرّرُ العيبَ الذي يُغلِقُه.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { makeRepoCopy, STALE_COPY_MS, sweepStaleCopies } from '../helpers/repo-copy.mjs';
import { registerTmpRoot } from '../helpers/tmp-roots.mjs';

const REL = 'docs/allowlist.txt';
const ORIGINAL = 'أصلٌ لا يُلمَس\n';

/** مستودعٌ مؤقّتٌ بملفٍّ متعقَّبٍ واحدٍ في الفهرس. @returns {string} */
function scratchRepo() {
  const dir = registerTmpRoot(fs.mkdtempSync(path.join(os.tmpdir(), 'xuux-wl776-src-')));
  execFileSync('git', ['init', '-q'], { cwd: dir });
  fs.mkdirSync(path.join(dir, 'docs'));
  fs.writeFileSync(path.join(dir, REL), ORIGINAL);
  execFileSync('git', ['add', REL], { cwd: dir });
  return dir;
}

test('WL776-1: الكتابةُ في النسخةِ لا تبلغُ الأصلَ مع الربطِ الصلب، والنسخةُ ترى الكتابة', () => {
  const source = scratchRepo();
  try {
    const copy = makeRepoCopy('xuux-wl776-unit-', { source });
    try {
      // ضابط: الربطُ صلبٌ فعلاً (‏inode واحد) — وإلّا فالاختبارُ لا يقيسُ فكَّ الرابط.
      assert.equal(
        fs.statSync(path.join(copy.root, REL)).ino,
        fs.statSync(path.join(source, REL)).ino,
      );
      copy.writeInCopy(REL, `${ORIGINAL}probe-wl776\n`);
      assert.ok(fs.readFileSync(path.join(copy.root, REL), 'utf8').endsWith('probe-wl776\n'));
    } finally {
      copy.dispose();
    }
    assert.equal(
      fs.readFileSync(path.join(source, REL), 'utf8'),
      ORIGINAL,
      'الأصلُ تغيّرَ عبرَ الرابطِ الصلب',
    );
    assert.equal(fs.existsSync(copy.root), false, 'بقيَت النسخةُ بعدَ dispose');
  } finally {
    fs.rmSync(source, { recursive: true, force: true });
  }
});

test('WL776-2: `git ls-files` في النسخةِ يقرأُ فهرسَ الأصل، والملفُّ الجديدُ في النسخةِ غيرُ متعقَّب', () => {
  const source = scratchRepo();
  try {
    const copy = makeRepoCopy('xuux-wl776-unit-', { source });
    try {
      const ls = (/** @type {string} */ cwd) =>
        execFileSync('git', ['ls-files', '-z'], { cwd, encoding: 'utf8' })
          .split('\0')
          .filter(Boolean);
      assert.deepEqual(ls(copy.root), [REL]);
      assert.deepEqual(ls(copy.root), ls(source));
      copy.writeInCopy('docs/probe-wl776.md', 'x\n');
      const others = execFileSync('git', ['ls-files', '--others', '--exclude-standard', '-z'], {
        cwd: copy.root,
        encoding: 'utf8',
      });
      assert.ok(others.split('\0').includes('docs/probe-wl776.md'));
      assert.equal(fs.existsSync(path.join(source, 'docs/probe-wl776.md')), false);
    } finally {
      copy.dispose();
    }
  } finally {
    fs.rmSync(source, { recursive: true, force: true });
  }
});

test('WL776-3: مسارٌ يخرجُ من النسخةِ يُرفَضُ ولا يُكتَب — صاعدٌ ومطلقٌ وشقيقٌ يشاركُ الجذرَ بادئتَه', () => {
  const source = scratchRepo();
  const copy = makeRepoCopy('xuux-wl776-unit-', { source });
  // الشقيق: `<الجذر>x/f` — يبدأُ نصّاً بالجذرِ وليسَ تحتَه (‏مراجعةُ `#40`: `startsWith(root)` بلا فاصلٍ يقبلُه).
  const sibling = `${copy.root}x`;
  try {
    assert.throws(() => copy.writeInCopy('../escape-wl776.txt', 'x'), /خارجَ النسخة/u);
    assert.throws(() => copy.writeInCopy(path.join(source, REL), 'x'), /خارجَ النسخة/u);
    assert.throws(
      () => copy.writeInCopy(`../${path.basename(copy.root)}x/f`, 'x'),
      /خارجَ النسخة/u,
    );
    assert.throws(() => copy.removeInCopy(path.join(source, REL)), /خارجَ النسخة/u);
    assert.equal(fs.existsSync(sibling), false, 'كُتِبَ في المجلدِ الشقيق');
    assert.equal(fs.readFileSync(path.join(source, REL), 'utf8'), ORIGINAL);
  } finally {
    copy.dispose();
    fs.rmSync(sibling, { recursive: true, force: true });
    fs.rmSync(path.join(os.tmpdir(), 'escape-wl776.txt'), { force: true });
    fs.rmSync(source, { recursive: true, force: true });
  }
});

test('WL776-4: نسخةٌ أقدمُ من العتبةِ بالبادئةِ نفسِها تُكنَسُ عندَ إنشاءِ جديدة، والأحدثُ والغريبُ يبقيان', () => {
  const prefix = 'xuux-wl776-sweep-';
  const old = registerTmpRoot(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  const fresh = registerTmpRoot(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  const foreign = registerTmpRoot(fs.mkdtempSync(path.join(os.tmpdir(), 'xuux-wl776-other-')));
  const past = (Date.now() - STALE_COPY_MS - 60_000) / 1000;
  fs.utimesSync(old, past, past);
  fs.utimesSync(foreign, past, past);
  const source = scratchRepo();
  try {
    const copy = makeRepoCopy(prefix, { source });
    copy.dispose();
    assert.equal(fs.existsSync(old), false, 'النسخةُ القديمةُ لم تُكنَس');
    assert.equal(fs.existsSync(fresh), true, 'كُنِسَت نسخةٌ حديثةٌ قد تكونُ قيدَ الاستعمال');
    assert.equal(fs.existsSync(foreign), true, 'كُنِسَ ما ليسَ بالبادئة');
    assert.throws(() => sweepStaleCopies('repo-'), /لا تُكنَس/u);
  } finally {
    for (const d of [old, fresh, foreign, source]) fs.rmSync(d, { recursive: true, force: true });
  }
});

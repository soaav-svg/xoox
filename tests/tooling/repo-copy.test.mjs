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

test('WL776-1: الكتابةُ في النسخةِ لا تبلغُ الأصل، والنسخةُ ترى الكتابة، ولا inode مشتركاً (‏XVR-003)', () => {
  const source = scratchRepo();
  try {
    const copy = makeRepoCopy('xuux-wl776-unit-', { source });
    try {
      // ‏`XVR-003`: الملفُّ في النسخةِ inode مستقلٌّ عن الأصل — الربطُ الصلبُ يُسقِطُ هذا.
      assert.notEqual(
        fs.statSync(path.join(copy.root, REL)).ino,
        fs.statSync(path.join(source, REL)).ino,
        'النسخةُ تشارِكُ الأصلَ inode — ربطٌ صلبٌ لا نسخ',
      );
      assert.equal(fs.readFileSync(path.join(copy.root, REL), 'utf8'), ORIGINAL);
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

test('WL776-5 (‏XR-012): لا كتابةَ ولا محوَ عبرَ رابطٍ رمزيّ — `node_modules` الأصليُّ ورابطٌ متعقَّبٌ إلى الخارج', () => {
  const source = scratchRepo();
  const outside = registerTmpRoot(fs.mkdtempSync(path.join(os.tmpdir(), 'xuux-wl776-out-')));
  const pkg = path.join(source, 'node_modules', 'pkg', 'package.json');
  fs.mkdirSync(path.dirname(pkg), { recursive: true });
  fs.writeFileSync(pkg, '{}\n');
  fs.symlinkSync(outside, path.join(source, 'docs', 'ext'));
  execFileSync('git', ['add', 'docs/ext'], { cwd: source });
  const copy = makeRepoCopy('xuux-wl776-unit-', { source });
  try {
    // ضابط: الرابطانِ في النسخةِ رابطانِ فعلاً، وإلّا فالحالةُ لا تقيسُ شيئاً.
    assert.ok(fs.lstatSync(path.join(copy.root, 'node_modules')).isSymbolicLink());
    assert.ok(fs.lstatSync(path.join(copy.root, 'docs', 'ext')).isSymbolicLink());
    assert.throws(() => copy.writeInCopy('node_modules/.probe-wl776', 'x'), /خارجَ النسخة/u);
    assert.throws(() => copy.writeInCopy('node_modules/pkg/new/deep.txt', 'x'), /خارجَ النسخة/u);
    assert.throws(() => copy.removeInCopy('node_modules/pkg/package.json'), /خارجَ النسخة/u);
    assert.throws(() => copy.writeInCopy('docs/ext/f', 'x'), /خارجَ النسخة/u);
    assert.equal(fs.existsSync(path.join(source, 'node_modules', '.probe-wl776')), false);
    assert.equal(fs.existsSync(path.join(source, 'node_modules', 'pkg', 'new')), false);
    assert.equal(fs.readFileSync(pkg, 'utf8'), '{}\n');
    assert.deepEqual(fs.readdirSync(outside), []);
    // والكتابةُ داخلَ النسخةِ ما زالت تعمل، والقراءةُ عبرَ الرابطِ مقصودة.
    copy.writeInCopy('docs/new-wl776.txt', 'y');
    assert.equal(
      fs.readFileSync(path.join(copy.root, 'node_modules', 'pkg', 'package.json'), 'utf8'),
      '{}\n',
    );
  } finally {
    copy.dispose();
    for (const d of [outside, source]) fs.rmSync(d, { recursive: true, force: true });
  }
});

test('WL776-6 (‏XR-013): النسخُ من `git worktree` — `.git` في المصدرِ ملفٌّ، و`git ls-files` في النسخةِ يساوي المصدر', () => {
  const main = scratchRepo();
  const wt = path.join(
    registerTmpRoot(fs.mkdtempSync(path.join(os.tmpdir(), 'xuux-wl776-wt-'))),
    'w',
  );
  const git = (/** @type {string} */ cwd, /** @type {string[]} */ args) =>
    execFileSync('git', args, { cwd, encoding: 'utf8' });
  try {
    git(main, ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'init']);
    git(main, ['worktree', 'add', '-q', '-b', 'wl776-wt', wt]);
    fs.writeFileSync(path.join(wt, 'docs', 'wt-only.txt'), 'w\n');
    git(wt, ['add', 'docs/wt-only.txt']);
    assert.ok(fs.lstatSync(path.join(wt, '.git')).isFile(), 'ضابط: `.git` في الـworktree ملفّ');
    const copy = makeRepoCopy('xuux-wl776-unit-', { source: wt });
    try {
      const ls = (/** @type {string} */ cwd) =>
        git(cwd, ['ls-files', '-z']).split('\0').filter(Boolean);
      assert.deepEqual(ls(copy.root), [REL, 'docs/wt-only.txt']);
      assert.deepEqual(ls(copy.root), ls(wt));
    } finally {
      copy.dispose();
    }
  } finally {
    fs.rmSync(path.dirname(wt), { recursive: true, force: true });
    fs.rmSync(main, { recursive: true, force: true });
  }
});

test('WL776-7 (‏XVR-003): سكربتٌ يُشغَّلُ بـ`run()` ويكتبُ ملفّاً متعقَّباً في النسخةِ لا يكتبُ الأصل', () => {
  const source = scratchRepo();
  try {
    fs.writeFileSync(
      path.join(source, 'writer.mjs'),
      "import fs from 'node:fs';\nfs.writeFileSync(process.argv[2], 'WRITTEN-BY-SCRIPT-IN-COPY\\n');\n",
    );
    execFileSync('git', ['add', 'writer.mjs'], { cwd: source });
    const copy = makeRepoCopy('xuux-wl776-unit-', { source });
    try {
      const r = copy.run('writer.mjs', [REL]);
      assert.equal(r.status, 0, r.out);
      // ضابط: الكتابةُ وقعَت فعلاً في النسخة — وإلّا فالاختبارُ لا يقيسُ شيئاً.
      assert.equal(
        fs.readFileSync(path.join(copy.root, REL), 'utf8'),
        'WRITTEN-BY-SCRIPT-IN-COPY\n',
      );
    } finally {
      copy.dispose();
    }
    assert.equal(
      fs.readFileSync(path.join(source, REL), 'utf8'),
      ORIGINAL,
      'كتابةُ run() بلغَت الأصلَ عبرَ inode مشترك',
    );
  } finally {
    fs.rmSync(source, { recursive: true, force: true });
  }
});

// ‏`WL-776` (‏`TEST-INPLACE-MUTATION`): ضماناتُ `tests/helpers/repo-copy.mjs` مقيسةٌ مباشرةً، لا عبرَ مُستعمليه وحدَهم.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import { makeRepoCopy, REPO_ROOT } from '../helpers/repo-copy.mjs';

const REL = 'docs/audit/template-allowlist.txt';

test('WL776-1: الكتابةُ في النسخةِ لا تبلغُ الأصلَ مع الربطِ الصلب، والنسخةُ ترى الكتابة', () => {
  const original = fs.readFileSync(path.join(REPO_ROOT, REL));
  const copy = makeRepoCopy('xuux-wl776-unit-');
  try {
    copy.writeInCopy(REL, `${original.toString('utf8')}probe-wl776\n`);
    assert.ok(fs.readFileSync(path.join(copy.root, REL), 'utf8').endsWith('probe-wl776\n'));
  } finally {
    copy.dispose();
  }
  assert.deepEqual(
    fs.readFileSync(path.join(REPO_ROOT, REL)),
    original,
    'الأصلُ تغيّرَ عبرَ الرابطِ الصلب',
  );
  assert.equal(fs.existsSync(copy.root), false, 'بقيَت النسخةُ بعدَ dispose');
});

test('WL776-2: `git ls-files` في النسخةِ يقرأُ فهرسَ الأصل، والملفُّ الجديدُ في النسخةِ غيرُ متعقَّب', () => {
  const copy = makeRepoCopy('xuux-wl776-unit-');
  try {
    const ls = (/** @type {string} */ cwd) =>
      execFileSync('git', ['ls-files', '-z'], { cwd, encoding: 'utf8' })
        .split('\0')
        .filter(Boolean);
    assert.deepEqual(ls(copy.root), ls(REPO_ROOT));
    copy.writeInCopy('civilization/001-domain/probe-wl776.md', 'x\n');
    const others = execFileSync('git', ['ls-files', '--others', '--exclude-standard', '-z'], {
      cwd: copy.root,
      encoding: 'utf8',
    });
    assert.ok(others.split('\0').includes('civilization/001-domain/probe-wl776.md'));
    assert.equal(
      fs.existsSync(path.join(REPO_ROOT, 'civilization/001-domain/probe-wl776.md')),
      false,
    );
  } finally {
    copy.dispose();
  }
});

test('WL776-3: مسارٌ يخرجُ من النسخةِ يُرفَضُ ولا يُكتَب', () => {
  const copy = makeRepoCopy('xuux-wl776-unit-');
  try {
    assert.throws(() => copy.writeInCopy('../escape-wl776.txt', 'x'), /خارجَ النسخة/u);
    assert.throws(() => copy.writeInCopy(path.join(REPO_ROOT, REL), 'x'), /خارجَ النسخة/u);
  } finally {
    copy.dispose();
  }
});

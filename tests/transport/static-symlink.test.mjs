/**
 * `XR-004` — الملفّاتُ الثابتةُ لا تتبعُ الروابطَ الرمزيةَ إلى خارجِ الجذر.
 *
 * الدعوى المقيسةُ هنا: «التحقيقُ ثمَّ التحقُّقُ أنّه تحتَ الجذرِ» يجبُ أن يكونَ
 * حلّاً فعليّاً للمسارِ (`realpath`) لا تطبيعاً نصّياً (`resolve`). فرابطٌ رمزيٌّ
 * داخلَ الجذرِ يُشيرُ إلى ملفٍّ خارجِه كانَ يُخدَمُ قبلَ الإصلاح، وهو دفاعٌ في
 * العمقِ مكسور. والاختبارُ يُثبِتُ أيضاً أنّ الإصلاحَ لا يمنعُ الخدمةَ المشروعة:
 * ملفٌّ عاديٌّ، ورابطٌ رمزيٌّ إلى داخلِ الجذرِ، وجذرٌ نفسُه رابطٌ رمزيّ.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { registerTmpRoot } from '../helpers/tmp-roots.mjs';
import { resolveStaticFile } from '../../src/transport/index.mjs';

/** @returns {{ base: string, root: string }} */
function fixture() {
  const base = registerTmpRoot(fs.mkdtempSync(path.join(os.tmpdir(), 'xr004-static-')));
  const root = path.join(base, 'web');
  fs.mkdirSync(root);
  return { base, root };
}

test('XR004-1: رابطٌ رمزيٌّ داخلَ جذرِ الواجهةِ يُشيرُ إلى ملفٍّ خارجِه لا يُخدَم', () => {
  const { base, root } = fixture();
  const outside = path.join(base, 'outside-secret.js');
  fs.writeFileSync(outside, 'SECRET');
  fs.symlinkSync(outside, path.join(root, 'app.js'));
  try {
    assert.equal(
      resolveStaticFile(root, '/app.js'),
      null,
      'خُدِمَ ملفٌّ خارجَ الجذرِ عبرَ رابطٍ رمزيّ — الإصلاحُ غائب',
    );
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('XR004-2: ملفٌّ عاديٌّ داخلَ الجذرِ يُخدَمُ بنوعِه المُعلَن', () => {
  const { base, root } = fixture();
  const file = path.join(root, 'app.js');
  fs.writeFileSync(file, 'export const x = 1;\n');
  try {
    const r = resolveStaticFile(root, '/app.js');
    assert.ok(r, 'ملفٌّ مشروعٌ لم يُخدَم — الإصلاحُ أفرطَ في المنع');
    assert.equal(r.file, fs.realpathSync(file));
    assert.equal(r.type, 'text/javascript; charset=utf-8');
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('XR004-3: رابطٌ رمزيٌّ إلى داخلِ الجذرِ نفسِه يبقى مشروعاً', () => {
  const { base, root } = fixture();
  const inner = path.join(root, 'real.js');
  fs.writeFileSync(inner, 'export const y = 2;\n');
  fs.symlinkSync(inner, path.join(root, 'alias.js'));
  try {
    const r = resolveStaticFile(root, '/alias.js');
    assert.ok(r, 'رابطٌ داخليٌّ مشروعٌ مُنِع — الإصلاحُ أوسعُ من العيب');
    assert.equal(r.file, fs.realpathSync(inner));
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('XR004-4: ترميزُ صعودٍ لا يعبرُ الجذر', () => {
  const { base, root } = fixture();
  fs.writeFileSync(path.join(base, 'outside.js'), 'SECRET');
  try {
    assert.equal(resolveStaticFile(root, '/%2e%2e/outside.js'), null);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('XR004-7: مجلدٌ شقيقٌ يشتركُ مع الجذرِ في البادئةِ لا يُخدَمُ عبرَ رابطٍ رمزيّ', () => {
  const { base, root } = fixture();
  const sibling = path.join(base, 'web-evil');
  fs.mkdirSync(sibling);
  fs.writeFileSync(path.join(sibling, 'x.js'), 'SECRET');
  fs.symlinkSync(path.join('..', 'web-evil', 'x.js'), path.join(root, 'alias.js'));
  try {
    assert.equal(
      resolveStaticFile(root, '/alias.js'),
      null,
      'خُدِمَ ملفٌّ من مجلدٍ شقيقٍ يشتركُ في البادئةِ — فحصُ الفاصلِ غائب',
    );
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('XR004-5: جذرٌ نفسُه رابطٌ رمزيٌّ يُخدَمُ منه بعدَ حلِّه', () => {
  const base = registerTmpRoot(fs.mkdtempSync(path.join(os.tmpdir(), 'xr004-root-')));
  const realRoot = path.join(base, 'real-web');
  fs.mkdirSync(realRoot);
  fs.writeFileSync(path.join(realRoot, 'index.html'), '<!doctype html>');
  const linkRoot = path.join(base, 'web-link');
  fs.symlinkSync(realRoot, linkRoot);
  try {
    const r = resolveStaticFile(linkRoot, '/');
    assert.ok(r, 'جذرٌ رابطٌ رمزيٌّ لم يُخدَم — حلُّ الجذرِ غائب');
    assert.equal(r.type, 'text/html; charset=utf-8');
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('XR004-6: جذرٌ غيرُ موجودٍ ⇒ لا خدمة', () => {
  const base = registerTmpRoot(fs.mkdtempSync(path.join(os.tmpdir(), 'xr004-absent-')));
  try {
    assert.equal(resolveStaticFile(path.join(base, 'nope'), '/x.js'), null);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

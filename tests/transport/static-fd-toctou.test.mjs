/**
 * `XVR-002` — تبديلٌ بينَ التحقُّقِ والقراءةِ في خدمةِ الملفّاتِ الثابتة.
 *
 * كانَ `resolveStaticFile` يتحقّقُ من المسارِ المحلولِ ثمّ يُعيدُ الخادمُ فتحَ **المسار**، فرابطٌ
 * يُبدَّلُ بينَهما يُتبَعُ إلى خارجِ الجذر (‏مسبارُ المراجع: ~١٨٬٠٠٠ تسرّبٍ من ٢٠٠٬٠٠٠). الاختبارُ
 * حتميٌّ: خطّافٌ على `fs` نفسِه يُجري التبديلَ في اللحظةِ المقصودةِ بالضبط، ثمّ يُعادُ كما كان.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { resolveStaticFile } from '../../src/transport/static.mjs';
import { registerTmpRoot } from '../helpers/tmp-roots.mjs';

function layout() {
  const base = registerTmpRoot(fs.mkdtempSync(path.join(os.tmpdir(), 'xvr002-')));
  const root = path.join(base, 'web');
  const outsideDir = path.join(base, 'outside');
  fs.mkdirSync(path.join(root, 'sub'), { recursive: true });
  fs.mkdirSync(outsideDir);
  fs.writeFileSync(path.join(root, 'app.js'), 'legit');
  fs.writeFileSync(path.join(root, 'sub', 'app.js'), 'legit-sub');
  fs.writeFileSync(path.join(base, 'secret.js'), 'OUTSIDE-SECRET');
  fs.writeFileSync(path.join(outsideDir, 'app.js'), 'OUTSIDE-SECRET');
  return { base, root, outsideDir, secret: path.join(base, 'secret.js') };
}

/**
 * يستبدلُ `fs[name]` مؤقّتاً فيُجري `swap` مرّةً واحدةً قبلَ النداءِ الأصليّ.
 * @param {'openSync' | 'fstatSync'} name
 * @param {() => void} swap
 * @param {() => void} body
 */
function withHook(name, swap, body) {
  const fsAny = /** @type {any} */ (fs);
  const original = fsAny[name];
  let fired = false;
  fsAny[name] = (/** @type {any[]} */ ...args) => {
    if (!fired) {
      fired = true;
      swap();
    }
    return original.apply(fs, args);
  };
  try {
    body();
  } finally {
    fsAny[name] = original;
  }
  assert.ok(fired, `الخطّافُ ${name} لم يُطلَق — تغيّرَ المسارُ فحدِّثِ الاختبارَ ولا تُسقِطْه`);
}

test('XVR002-1: تبديلُ الملفِّ برابطٍ إلى الخارجِ بعدَ الفتحِ وقبلَ القراءة ⇒ يُخدَمُ ما تُحقِّقَ منه', () => {
  const l = layout();
  const target = path.join(l.root, 'app.js');
  /** @type {any} */
  let result = null;
  withHook(
    'fstatSync',
    () => {
      fs.rmSync(target);
      fs.symlinkSync(l.secret, target);
    },
    () => {
      result = resolveStaticFile(l.root, '/app.js');
    },
  );
  assert.notEqual(result, null);
  assert.equal(result.body.toString('utf8'), 'legit');
  assert.equal(result.type, 'text/javascript; charset=utf-8');
});

test('XVR002-2: تبديلُ المكوِّنِ الأخيرِ برابطٍ إلى الخارجِ قبلَ الفتح ⇒ لا خدمة', () => {
  const l = layout();
  const target = path.join(l.root, 'app.js');
  /** @type {any} */
  let result = 'unset';
  withHook(
    'openSync',
    () => {
      fs.rmSync(target);
      fs.symlinkSync(l.secret, target);
    },
    () => {
      result = resolveStaticFile(l.root, '/app.js');
    },
  );
  assert.equal(result, null);
});

test('XVR002-3: تبديلُ مجلدٍ وسيطٍ برابطٍ إلى الخارجِ قبلَ الفتح ⇒ لا خدمة', () => {
  const l = layout();
  const sub = path.join(l.root, 'sub');
  /** @type {any} */
  let result = 'unset';
  withHook(
    'openSync',
    () => {
      fs.rmSync(sub, { recursive: true });
      fs.symlinkSync(l.outsideDir, sub);
    },
    () => {
      result = resolveStaticFile(l.root, '/sub/app.js');
    },
  );
  assert.equal(result, null);
});

test('XVR002-4: ضابط — بلا تبديلٍ يُخدَمُ الملفُّ ببايتاتِه، والرابطُ الداخليُّ مشروع', () => {
  const l = layout();
  const plain = resolveStaticFile(l.root, '/sub/app.js');
  assert.equal(plain?.body.toString('utf8'), 'legit-sub');
  fs.symlinkSync(path.join(l.root, 'app.js'), path.join(l.root, 'alias.js'));
  const alias = resolveStaticFile(l.root, '/alias.js');
  assert.equal(alias?.body.toString('utf8'), 'legit');
});

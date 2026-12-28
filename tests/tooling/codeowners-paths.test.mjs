// `XR-007` — `CODEOWNERS` لا يعلن مساراً غير موجود.
//
// العيبُ كانَ مَدخَلَينِ ميتَينِ في `CODEOWNERS` (`/src/crown/` و`/src/security/`)
// لا يقابلانِ مساراً في المستودعِ، فيوهمانِ بحمايةٍ قائمةٍ حيثُ لا شيءَ يُحمى.
// ومسارُ crown الحقيقيُّ محروسٌ سلفاً بـ`/src/root-of-trust/`، فلا حاجةَ لإضافةِ مسار.
//
// والمقيسُ هنا: كلُّ مسارٍ صريحٍ في الملفِّ موجودٌ فعلاً، والمَدخَلانِ الميتانِ غائبان،
// وأنّ الفحصَ نفسَهُ يُسقِطُ مَدخَلاً ميتاً مُحقَناً — فلا يكونُ الحارسُ وصفاً بلا أثر.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

const ROOT = process.cwd();
const CODEOWNERS = join(ROOT, 'CODEOWNERS');

/**
 * يستخرج مسارات `CODEOWNERS` الصريحة، ويتجاهل التعليقات والأنماط العامة.
 * @param {string} text - نص ملف `CODEOWNERS`
 * @returns {string[]} المسارات المعلنة بلا أنماط عامة
 */
function declaredPaths(text) {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'))
    .map((line) => line.split(/\s+/u)[0])
    .filter((pattern) => pattern && !/[*?[\]!]/u.test(pattern));
}

/**
 * يتحقق من وجود كل مسار معلن، ويرفع خطأً باسم أول مسار ميت.
 * @param {string} text - نص ملف `CODEOWNERS`
 * @param {string} root - جذر المستودع
 * @returns {true} يثبت أن كل المسارات موجودة
 */
function assertPathsExist(text, root) {
  for (const pattern of declaredPaths(text)) {
    const target = join(root, pattern.replace(/^\//u, ''));
    assert.ok(existsSync(target), `مَدخَلٌ ميتٌ في CODEOWNERS: ${pattern} لا يقابل مساراً موجوداً`);
  }
  return true;
}

test('XR007-1: كلُّ مسارٍ معلنٍ في CODEOWNERS موجودٌ فعلاً', () => {
  const text = readFileSync(CODEOWNERS, 'utf8');
  assert.ok(declaredPaths(text).length > 0, 'لم يُقرأ أيُّ مسارٍ صريحٍ من CODEOWNERS');
  assert.equal(assertPathsExist(text, ROOT), true);
});

test('XR007-2: المَدخَلانِ الميتانِ غائبان (src/crown/ وsrc/security/)', () => {
  const text = readFileSync(CODEOWNERS, 'utf8');
  assert.doesNotMatch(text, /^\/src\/crown\/\s/mu);
  assert.doesNotMatch(text, /^\/src\/security\/\s/mu);
});

test('XR007-M1: مَدخَلٌ ميتٌ مُحقَنٌ يُسقِطُ الفحص (الطفرة)', () => {
  const text = readFileSync(CODEOWNERS, 'utf8');
  assert.throws(
    () => assertPathsExist(`${text}\n/src/crown-probe/\t@soaav-svg\n`, ROOT),
    /مَدخَلٌ ميتٌ في CODEOWNERS: \/src\/crown-probe\//u,
  );
});

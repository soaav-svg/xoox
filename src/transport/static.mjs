/**
 * خدمةُ ملفّاتِ الواجهةِ — سدادُ `D-1`، وبلا اعتمادِ npm واحدٍ (عهدُ `M10`).
 *
 * خادمُ ملفّاتٍ مكتوبٌ يداً موضعُ عَيبٍ مشهورٍ واحدٍ: **الخروجُ من الجذرِ**
 * (`../../etc/passwd` وصورُه المُرمَّزةُ). فالحمايةُ هنا ليست بترشيحِ نصٍّ — لأنّ
 * الترشيحَ يُخدَعُ بترميزٍ — بل بـ**تحقيقِ المسارِ ثمَّ التحقُّقِ أنّه تحتَ الجذرِ
 * حقّاً** بعدَ التحقيقِ. وما لم يكنْ تحتَه لا يُخدَمُ ولو كان موجوداً.
 *
 * وثانياً: **لا يُخدَمُ إلا ما امتدادُه مُعلَنٌ** بنوعِه. فامتدادٌ مجهولٌ يُخدَمُ
 * بنوعٍ مخمَّنٍ باب رفعِ محتوىً يُنفَّذُ في المتصفِّحِ، ولا حاجةَ إليه أصلاً.
 *
 * **حدٌّ مُعلَنٌ (‏`XVR-002`):** التحقُّقُ ممّا فُتِحَ يقرأُ `/proc/self/fd`، فالخدمةُ الثابتةُ تتطلّبُ Linux
 * (‏أو نظاماً يوفّرُ `/proc`). ودونَه يفشلُ كلُّ طلبٍ مغلقاً (‏`null`) ولا يُخدَمُ ملفٌّ بلا برهان.
 */

import fs from 'node:fs';
import path from 'node:path';

/** الأنواعُ المُعلَنةُ — وما ليس فيها لا يُخدَمُ. */
const TYPE_BY_EXTENSION = Object.freeze({
  '.html': 'text/html; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
});

// ولا `.json` في القائمةِ عن قصدٍ: بياناتُ الدولةِ لا تُخدَمُ ملفّاتٍ ساكنةً بحالٍ.
// كلُّ بياناتٍ تمرُّ بالبوابةِ وعقباتِها الخمسِ، فملفُّ JSON ساكنٌ بابُ نسخةٍ من
// البياناتِ تُقرأُ بلا جلسةٍ ولا تفويضٍ ولا قيدٍ في سجلِّ الأحداثِ.

/**
 * يحلُّ عنواناً وارداً إلى ملفٍّ تحتَ الجذرِ، أو `null` إن لم يجزْ.
 * @param {string} root الجذرُ المُعلَنُ (مسارٌ مُطلَقٌ).
 * @param {string} pathname
 * @returns {{ file: string, type: string, body: Buffer } | null}
 */
export function resolveStaticFile(root, pathname) {
  // `realpath` للجذرِ لا `resolve` وحدَه: `resolve` يُطبّعُ النصَّ ولا يحلُّ
  // رابطاً رمزياً، فجذرٌ نفسُه قد يكونُ رابطاً إلى مكانٍ آخر.
  /** @type {string} */
  let rootReal;
  try {
    rootReal = fs.realpathSync(path.resolve(root));
  } catch {
    return null;
  }
  const requested = pathname === '/' ? '/index.html' : pathname;
  // `decodeURIComponent` قبلَ التحقيقِ لا بعدَه: ترميزٌ مثلُ `%2e%2e` يُفَكُّ هنا
  // فيراهُ التحقيقُ صعوداً، ولو فُكَّ بعدَ التحقيقِ لعبرَ.
  /** @type {string} */
  let decoded;
  try {
    decoded = decodeURIComponent(requested);
  } catch {
    return null;
  }
  if (decoded.includes('\u0000')) return null;
  const candidate = path.resolve(rootReal, `.${path.posix.normalize(decoded)}`);
  // التحقُّقُ بعدَ التحقيقِ: يجبُ أن يكونَ الناتجُ الجذرَ نفسَه أو تحتَه بفاصلٍ.
  if (candidate !== rootReal && !candidate.startsWith(rootReal + path.sep)) return null;
  // ثمّ الحلُّ الفعليُّ للمرشَّحِ: رابطٌ رمزيٌّ داخلَ الجذرِ قد يُشيرُ إلى خارجِه،
  // والتحقُّقُ النصّيُّ وحدَه لا يراه. فما لا يكونُ تحتَ الجذرِ بعدَ الحلِّ لا يُخدَم.
  /** @type {string} */
  let realCandidate;
  try {
    realCandidate = fs.realpathSync(candidate);
  } catch {
    return null;
  }
  if (realCandidate !== rootReal && !realCandidate.startsWith(rootReal + path.sep)) return null;
  const types = /** @type {Readonly<Record<string, string>>} */ (TYPE_BY_EXTENSION);
  const type = types[path.extname(realCandidate).toLowerCase()];
  if (type === undefined) return null;
  // `XVR-002`: لا يُعادُ فتحُ **المسارِ** بعدَ التحقُّق — رابطٌ يُبدَّلُ بينَ التحقُّقِ والقراءةِ
  // كانَ يُتبَعُ إلى خارجِ الجذر. فيُفتَحُ المسارُ المحلولُ مرّةً واحدةً بـ`O_NOFOLLOW` (‏مكوِّنُه
  // الأخيرُ لا يكونُ رابطاً بعدَ الحلّ، فإن صارَ رابطاً رُفِض)، ثمّ يُتحقَّقُ من **الواصفِ نفسِه**:
  // ملفٌّ عاديٌّ، ومسارُه الفعليُّ عبرَ `/proc/self/fd` تحتَ الجذر — فمجلدٌ وسيطٌ بُدِّلَ يُرى هنا —
  // ثمّ تُقرأُ البايتاتُ **من الواصف**. فما يُخدَمُ هو ما تُحقِّقَ منه لا ما صارَ في المسارِ بعدَه.
  /** @type {number} */
  let fd;
  try {
    // `XVR-006`: و`O_NONBLOCK` لأنّ الفتحَ يسبقُ `fstat`، وفتحُ أنبوبٍ مسمّى (‏FIFO) للقراءةِ بلا كاتبٍ
    // يحجبُ إلى أن يظهرَ كاتب — والنداءُ متزامنٌ فتتوقّفُ حلقةُ الأحداثِ كلُّها. ومع العَلَمِ يعودُ الفتحُ
    // فوراً ثمّ يُردُّ بـ`isFile()`. وقراءةُ ملفٍّ عاديٍّ لا يُغيّرُها العَلَم.
    fd = fs.openSync(
      realCandidate,
      fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK,
    );
  } catch {
    return null;
  }
  try {
    if (!fs.fstatSync(fd).isFile()) return null;
    /** @type {string} */
    let opened;
    try {
      opened = fs.readlinkSync(`/proc/self/fd/${fd}`);
    } catch {
      // بلا `/proc` لا برهانَ على ما فُتِح، فالفشلُ مغلق.
      return null;
    }
    if (opened !== rootReal && !opened.startsWith(rootReal + path.sep)) return null;
    const body = fs.readFileSync(fd);
    return { file: opened, type, body };
  } finally {
    fs.closeSync(fd);
  }
}

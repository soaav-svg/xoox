// WL-745 — مُبلِّغُ `node --test` يسجّلُ الملفّاتِ التي **جرت فعلاً** لا التي أُسنِدَت.
//
// ملاحظةُ المراجعةِ المستقلّة على `e1fb4ade` (‏#17): تحقّقُ التجميعِ كان يثبتُ أنّ الملفَّ «أُسنِدَ» إلى جزءٍ
// واحدٍ (‏القائمةُ ما كتبَه المُرشِّح)، لا أنّه جرى. ومُبلِّغا `tap` و`junit` في Node 20 لا يحملانِ اسمَ
// الملفّ. أمّا العدّاءُ فيُصدِرُ لكلِّ ملفٍّ اختباراً في المستوى 0 اسمُه مسارُ الملفّ، وينتهي بـ`test:complete`، ولو
// كانَ الملفُّ فارغاً أو منهاراً أو منتهيَ المهلة. فهذا المُبلِّغُ يجمعُها ويكتبُها نسبيّةً إلى الجذر في
// `XUUX_TEST_RAN_MANIFEST` عندَ نهايةِ التشغيل.
//
// - **لا يكتبُ إلى stdout شيئاً**، فيبقى TAP (‏المُبلِّغُ الأوّلُ) كما كان بايتاً ببايت.
// - **بلا `XUUX_TEST_RAN_MANIFEST` لا يكتبُ شيئاً** (‏`npm test` محلّيّاً كما كان).
// - **إنشاءٌ حصريٌّ (`wx`)** كأثرِ الإسناد: أثرٌ موجودٌ ⇒ يرمي `CI_TEST_RAN_MANIFEST_EXISTS`، فلا تكتبُ
//   عمليّةٌ متداخلةٌ ورثَت البيئةَ فوقَ قائمةِ الجزء.
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';

/**
 * @param {AsyncIterable<{ type: string, data?: { nesting?: number, file?: string, name?: string } }>} source
 * @returns {AsyncGenerator<string>}
 */
export default async function* ranFilesReporter(source) {
  /** @type {Set<string>} */
  const files = new Set();
  for await (const ev of source) {
    // اختبارُ الملفِّ الذي يُنشئُه العدّاءُ في الأب: `test:complete` في المستوى 0 واسمُه مسارُ الملفِّ نفسُه.
    // لا `test:pass`/`test:fail`: `data.file` فيهما **موضعُ نداءِ `test()`**، فاختبارٌ يُعرِّفُه مساعدٌ
    // (‏`tests/helpers/lease-expiry-suite.mjs`) يُنسَبُ إلى المساعد (‏تشغيلة CI ‏51239661544 على `823f7235`).
    if (ev.type !== 'test:complete') continue;
    const file = ev.data?.file;
    const name = ev.data?.name;
    if (ev.data?.nesting === 0 && typeof file === 'string' && file !== '' && name === file) {
      files.add(path.relative(process.cwd(), file).split(path.sep).join('/'));
    }
  }
  const out = process.env.XUUX_TEST_RAN_MANIFEST;
  if (out) {
    try {
      writeFileSync(
        out,
        [...files]
          .sort()
          .map((f) => `${f}\n`)
          .join(''),
        { flag: 'wx' },
      );
    } catch (e) {
      const code = /** @type {any} */ (e)?.code;
      throw new Error(
        `${code === 'EEXIST' ? 'CI_TEST_RAN_MANIFEST_EXISTS' : 'CI_TEST_RAN_MANIFEST_WRITE_FAILED'}: ${String(code ?? e)} — ${out}`,
        { cause: e },
      );
    }
  }
  yield '';
}

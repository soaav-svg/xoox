// WL-745 — مُبلِّغُ `node --test` يسجّلُ الملفّاتِ التي **جرت فعلاً** لا التي أُسنِدَت.
//
// ملاحظةُ المراجعةِ المستقلّة على `e1fb4ade` (‏#17): تحقّقُ التجميعِ كان يثبتُ أنّ الملفَّ «أُسنِدَ» إلى جزءٍ
// واحدٍ (‏القائمةُ ما كتبَه المُرشِّح)، لا أنّه جرى. ومُبلِّغا `tap` و`junit` في Node 20 لا يحملانِ اسمَ
// الملفّ؛ أمّا أحداثُ `test:pass`/`test:fail` فتحملُه (‏`data.file`). فهذا المُبلِّغُ يجمعُ ملفَّ كلِّ اختبارٍ في
// المستوى الأعلى، ويكتبُها نسبيّةً إلى الجذر في `XUUX_TEST_RAN_MANIFEST` عندَ نهايةِ التشغيل.
//
// - **لا يكتبُ إلى stdout شيئاً**، فيبقى TAP (‏المُبلِّغُ الأوّلُ) كما كان بايتاً ببايت.
// - **بلا `XUUX_TEST_RAN_MANIFEST` لا يكتبُ شيئاً** (‏`npm test` محلّيّاً كما كان).
// - **إنشاءٌ حصريٌّ (`wx`)** كأثرِ الإسناد: أثرٌ موجودٌ ⇒ يرمي `CI_TEST_RAN_MANIFEST_EXISTS`، فلا تكتبُ
//   عمليّةٌ متداخلةٌ ورثَت البيئةَ فوقَ قائمةِ الجزء.
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';

/**
 * @param {AsyncIterable<{ type: string, data?: { nesting?: number, file?: string } }>} source
 * @returns {AsyncGenerator<string>}
 */
export default async function* ranFilesReporter(source) {
  /** @type {Set<string>} */
  const files = new Set();
  for await (const ev of source) {
    if (ev.type !== 'test:pass' && ev.type !== 'test:fail') continue;
    const file = ev.data?.file;
    if (ev.data?.nesting === 0 && typeof file === 'string' && file !== '') {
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

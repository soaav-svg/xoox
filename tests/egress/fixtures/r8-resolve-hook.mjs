// خطّافُ حلٍّ (‏`EGRESS-R8`، `WL-697`، RA-7): يُسجِّلُ كلَّ وحدةٍ مدمجةٍ تحلُّها وحدةٌ تحتَ `src/egress/`، فيُقاسُ
// **وقتَ التحميلِ** لا بالنصِّ أنّ وحداتِ الخروجِ لا تبلغُ بدائيّةَ شبكة.
/**
 * @param {string} specifier
 * @param {{ parentURL?: string }} context
 * @param {(specifier: string, context: object) => Promise<{ url: string }>} nextResolve
 */
export async function resolve(specifier, context, nextResolve) {
  const result = await nextResolve(specifier, context);
  const parent = context.parentURL ?? '';
  if (/\/src\/egress\/[^/]+\.mjs(?:\?.*)?$/u.test(parent) && result.url.startsWith('node:')) {
    process.stderr.write(`R8-RESOLVE ${parent.replace(/^.*\/src\//u, 'src/')} ${result.url}\n`);
  }
  return result;
}

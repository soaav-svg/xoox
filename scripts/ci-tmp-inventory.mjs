#!/usr/bin/env node
/**
 * مقايسةُ `/tmp` بعدَ الاختباراتِ (‏`WL-219` · `LIVE-9`، وقياسٌ مُثبَّتٌ في `WL-699`).
 *
 * **العيبُ الذي يعالجُه:** المقايسةُ كانت لقطةً واحدةً (‏`ls -A /tmp`) تُقابَلُ بجردِ ما قبلَ الاختبارات،
 * فما يعيشُ أجزاءً من الثانيةِ يُعَدُّ «باقياً». ومثالُه المقيسُ في التشغيلة `48979903490` (‏PR #707):
 * `runc-process4066858910` — ملفُّ مواصفةِ العمليّةِ الذي يكتبُه `runc exec` في `/tmp` المضيفِ ويمحوه
 * فوراً، ويُستدعى كلَّ 5 ثوانٍ لفحصِ صحّةِ حاويتَي `postgres` الخدميّتَين (‏`--health-interval 5s`). فسقطَت
 * الوظيفةُ على أثرٍ ليس من الاختباراتِ ولا يبقى.
 *
 * **الإصلاحُ بالقياسِ لا بالاسم:** لقطتانِ تفصلُهما مهلةُ استقرار، و«الباقي» ما ظهرَ في **كلتَيهما** ولم يكن
 * في جردِ ما قبل. فالجذرُ المتسرِّبُ باقٍ بطبيعتِه ويظهرُ في اللقطتَين **بأيِّ اسمٍ كان** — ولا استثناءَ لاسمٍ
 * سوى `.xuux-tmp-*` (‏أثرُ هذا القياسِ نفسِه، كما كان). **حدٌّ معلَن:** أثرٌ عابرٌ يتّفقُ أن يُعادَ إنشاؤه
 * **بالاسمِ نفسِه** في اللقطتَين يُعَدُّ باقياً (‏فشلٌ مغلق، لا تمريرٌ صامت)؛ وأسماءُ `runc` عشوائيّة.
 *
 * الاستعمال: `node scripts/ci-tmp-inventory.mjs --before /tmp/.xuux-tmp-before.txt [--dir /tmp] [--settle-ms 3000]`
 * رمزُ الخروج: 0 لا باقٍ · 1 باقٍ · 2 استعمالٌ خاطئ · 3 جردُ ما قبلَ الاختباراتِ غائبٌ (‏`WL-743`) ·
 * 4 مسارٌ موجودٌ لا يصلحُ مرجعاً أو مجلّداً للقياس (‏`WL-743`، مراجعةُ #15).
 *
 * **`WL-743` — غيابُ الجردِ رمزٌ مسمّى لا أثرُ مكدّس:** خطوةُ CI التي تستدعي المقياسَ تعملُ بـ`if: always()`،
 * فإذا سقطَ حاجزٌ قبلَ خطوةِ الجردِ (‏مثالُه المقيس: التشغيلة `50655886048`، `guard:project-state`) لم يُكتَبِ
 * الجردُ، فكان المقياسُ يرمي `ENOENT` بأثرٍ مكدّسٍ يُقرأُ عطباً ثانياً غامضاً. الآن يخرجُ بـ3 وبرمزِ
 * `CI_TMP_INVENTORY_NO_BASELINE` — **سقوطٌ لا نجاح**: لا يُقاسُ شيءٌ بلا مرجع، ولا يُعَدُّ الغيابُ «لا باقٍ».
 *
 * **`WL-743` (‏مراجعةُ #15، الملاحظة 1) — عقدُ المدخلاتِ مغلقٌ ومسمّى في كلِّ حالة، بلا أثرٍ مكدّس:**
 * - المرجعُ غائب ⇒ 3 و`CI_TMP_INVENTORY_NO_BASELINE`.
 * - المرجعُ موجودٌ وليسَ ملفّاً عاديّاً (‏مجلّد، جهاز، أنبوب…) ⇒ 4 و`CI_TMP_INVENTORY_BASELINE_NOT_FILE`.
 * - المرجعُ ملفٌّ لا يُقرأ (‏صلاحيات، EIO…) ⇒ 4 و`CI_TMP_INVENTORY_BASELINE_UNREADABLE`.
 * - مجلّدُ القياسِ غائبٌ أو ليسَ مجلّداً أو لا يُقرأ ⇒ 4 و`CI_TMP_INVENTORY_DIR_INVALID`.
 * - المرجعُ ملفٌّ صالحٌ ⇒ القياسُ (‏0 أو 1). والمرجعُ الفارغُ يُقاسُ فيسقطُ بما في المجلّد (‏TI-7).
 * لا حالةَ منها تُعَدُّ نجاحاً، ولا يُؤخَذُ لقطةٌ قبلَ أن يصحَّ المرجعُ والمجلّد.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const SELF_PREFIX = '.xuux-tmp-';

/**
 * الباقي = (‏اللقطةُ الأولى ∩ اللقطةُ الثانية) − جردُ ما قبل − أثرُ القياس. دالّةٌ نقيّةٌ تُختبَرُ وحدَها.
 * @param {{ before: Iterable<string>, first: Iterable<string>, second: Iterable<string> }} input
 * @returns {string[]}
 */
export function persistentNewEntries({ before, first, second }) {
  const prior = new Set(before);
  const later = new Set(second);
  return [...new Set(first)]
    .filter((name) => later.has(name) && !prior.has(name) && !name.startsWith(SELF_PREFIX))
    .sort();
}

/**
 * @param {string} dir
 * @returns {string[]}
 */
function snapshot(dir) {
  return readdirSync(dir);
}

/**
 * @param {{ beforeFile: string, dir: string, settleMs: number }} options
 * @returns {Promise<string[]>}
 */
export async function measure({ beforeFile, dir, settleMs }) {
  const before = readFileSync(beforeFile, 'utf8')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  const first = snapshot(dir);
  // علامةٌ للاختبارِ وحدَه: تُعلِنُ أخذَ اللقطةِ الأولى ليُحاكى أثرٌ عابرٌ بعدَها بلا توقيتٍ مخمَّن.
  if (process.env.XUUX_TMPINV_TRACE === '1') console.log('TMPINV:first-snapshot');
  await new Promise((resolve) => setTimeout(resolve, settleMs));
  const second = snapshot(dir);
  return persistentNewEntries({ before, first, second });
}

/** @param {string[]} argv */
function parseArgs(argv) {
  /** @type {{ beforeFile?: string, dir: string, settleMs: number }} */
  const out = { dir: '/tmp', settleMs: 3000 };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    const value = argv[i + 1];
    if (flag === '--before' && value) out.beforeFile = value;
    else if (flag === '--dir' && value) out.dir = value;
    else if (flag === '--settle-ms' && value && /^\d+$/u.test(value)) out.settleMs = Number(value);
    else return null;
    i += 1;
  }
  return out.beforeFile ? out : null;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const args = parseArgs(process.argv.slice(2));
  if (!args) {
    console.error(
      'الاستعمال: ci-tmp-inventory.mjs --before <ملف> [--dir <مجلّد>] [--settle-ms <ms>]',
    );
    process.exit(2);
  }
  if (!existsSync(/** @type {string} */ (args.beforeFile))) {
    console.error(
      `::error::CI_TMP_INVENTORY_NO_BASELINE: جردُ ما قبلَ الاختباراتِ غائبٌ (${args.beforeFile}) — خطوةُ الجردِ لم تعمل (‏غالباً لسقوطِ خطوةٍ قبلَها)، فلا مقايسةَ بلا مرجع. هذا سقوطٌ لا نجاح.`,
    );
    process.exit(3);
  }
  const beforeFile = /** @type {string} */ (args.beforeFile);
  /** @param {string} code @param {string} detail @returns {never} */
  const invalid = (code, detail) => {
    console.error(`::error::${code}: ${detail} — لا مقايسةَ بمدخلٍ لا يصلح. هذا سقوطٌ لا نجاح.`);
    process.exit(4);
  };
  /** @param {unknown} error */
  const reasonOf = (error) => String(/** @type {any} */ (error)?.code ?? 'UNKNOWN');
  let baselineStat;
  try {
    baselineStat = statSync(beforeFile);
  } catch (error) {
    invalid(
      'CI_TMP_INVENTORY_BASELINE_UNREADABLE',
      `تعذّرَ فحصُ المرجعِ (${beforeFile}، ${reasonOf(error)})`,
    );
  }
  if (!baselineStat.isFile()) {
    invalid('CI_TMP_INVENTORY_BASELINE_NOT_FILE', `المرجعُ ليسَ ملفّاً عاديّاً (${beforeFile})`);
  }
  try {
    readFileSync(beforeFile, 'utf8');
  } catch (error) {
    invalid(
      'CI_TMP_INVENTORY_BASELINE_UNREADABLE',
      `المرجعُ لا يُقرأ (${beforeFile}، ${reasonOf(error)})`,
    );
  }
  try {
    if (!statSync(args.dir).isDirectory())
      throw Object.assign(new Error('not dir'), { code: 'ENOTDIR' });
    readdirSync(args.dir);
  } catch (error) {
    invalid(
      'CI_TMP_INVENTORY_DIR_INVALID',
      `مجلّدُ القياسِ لا يصلح (${args.dir}، ${reasonOf(error)})`,
    );
  }
  const left = await measure(/** @type {any} */ (args));
  console.log(
    `مدخلات /tmp الجديدة الباقية بعد الاختبارات (‏في لقطتَين بينهما ${args.settleMs} ms): ${left.length}`,
  );
  if (left.length > 0) {
    for (const name of left) console.log(`  • ${name}`);
    console.error(
      `::error::بقيت ${left.length} مدخلةً في /tmp بعد الاختبارات — فئةُ LIVE-9 عادت بأسماءٍ جديدةٍ. غلِّفْ موضعَ الإنشاءِ بـregisterTmpRoot أو امحُ بـrmSync.`,
    );
    process.exit(1);
  }
  console.log('لا جذرٌ باقٍ — نظافةٌ مقيسةٌ سلوكاً لا نصّاً وحدَه.');
}

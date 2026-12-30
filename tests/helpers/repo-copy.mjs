/**
 * نسخةٌ مؤقّتةٌ من شجرةِ المستودعِ تُطفَّرُ ويُشغَّلُ حاجزُها هي — `TEST-INPLACE-MUTATION` (‏`WL-776`).
 *
 * **العيبُ الذي تُغلِقُه (‏مقيس):** ثلاثةُ اختباراتٍ كانت تكتبُ الطفرةَ في ملفِّ المستودعِ الحقيقيِّ ثمّ تُعيدُه في
 * `finally`؛ فاختبارٌ متزامنٌ يقرأُ الملفَّ مطفَّراً، **وقطعُ العمليّةِ قبلَ `finally` يتركُه مطفَّراً** — وقعَ فعلاً في
 * `WL-775`: إيقافُ تشغيلةٍ في منتصفِها تركَ `docs/audit/template-allowlist.txt` بسطرِ المِجَسِّ فأسقطَ التشغيلةَ التالية.
 *
 * **الطريقة:** كلُّ ملفٍّ متعقَّبٍ (‏`git ls-files -z` على الأصل) **يُنسَخُ** إلى مجلدٍ مؤقّت (‏`COPYFILE_FICLONE`: نسخةٌ
 * عندَ الكتابةِ حيثُ يدعمُها نظامُ الملفّات، وإلّا نسخٌ كامل)، و`node_modules` رابطٌ رمزيّ، و`.git` في النسخةِ **ملفُّ
 * `gitdir:`** يشيرُ إلى مستودعِ الأصل — فـ`git ls-files` في النسخةِ يقرأُ فهرسَ الأصلِ (‏ما هو متعقَّب) وشجرةُ العملِ هي
 * النسخة.
 *
 * **لماذا النسخُ لا الربطُ الصلب (‏`XVR-003`، مراجعةُ الدورة 0):** الربطُ الصلبُ يُشارِكُ الـinode، فـ`writeInCopy` كانت
 * تفكُّه، لكنّ `run(script)` يشغّلُ سكربتاً حرّاً يكتبُ ملفّاً متعقَّباً **فيكتبُ الأصل**. ولا يُصلَحُ ذلك بـ`chmod 0444`
 * على الرابط: الصلاحيةُ صفةُ الـinode فتُطبَّقُ على ملفِّ الأصلِ نفسِه (‏مقيس). فالعزلُ بالنسخِ وحدَه، وكلفتُه مقيسةٌ
 * على هذا المستودع: نحو 0.4 ثانيةٍ لـ70 ميغابايت مقابلَ 0.1 للربط.
 *
 * **حدٌّ مُعلَن:** النسخةُ تحملُ الملفّاتِ المتعقَّبةَ وحدَها؛ وحاجزٌ يكتبُ في فهرسِ Git (‏`git add`/`status` مُحدِّثاً)
 * يكتبُ في فهرسِ الأصل — والحواجزُ المستعمَلةُ هنا تقرأُ بـ`ls-files` فقط.
 *
 * **الحدُّ بالمسارِ الحقيقيّ (‏`XR-012`، مراجعةُ الدورة 7):** `writeInCopy`/`removeInCopy` ترفضانِ مساراً أقربُ أبٍ موجودٍ
 * له يقعُ بـ`realpath` خارجَ النسخة — فلا كتابةَ ولا محوَ في `node_modules` الأصليِّ ولا عبرَ رابطٍ رمزيٍّ متعقَّب.
 * والقراءةُ عبرَ تلكَ الروابطِ (‏تشغيلُ الحواجز) مقصودةٌ ولا تُقيَّد.
 *
 * **حدٌّ مُعلَنٌ ثانٍ (‏مراجعةُ الدورة 1):** `node_modules` في النسخةِ **رابطٌ رمزيٌّ إلى `node_modules` الأصل**، لا نسخة.
 * فـ`writeInCopy` و`removeInCopy` ترفضانِ الكتابةَ فيه (‏`XR-012`)، أمّا سكربتٌ حرٌّ يُشغَّلُ بـ`run()` ويكتبُ تحتَ
 * `node_modules/` فيكتبُ الأصل. ولا يفعلُ ذلك أيٌّ من المستعمِلينَ الحاليّين.
 *
 * @module tests/helpers/repo-copy
 */

import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import { listTrackedFiles } from '../../scripts/lib/git-files.mjs';
import { registerTmpRoot } from './tmp-roots.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(HERE, '..', '..');

/** النسخُ الأقدمُ من هذا تُكنَسُ عندَ إنشاءِ نسخةٍ جديدةٍ بالبادئةِ نفسِها — بقايا `SIGKILL` (‏مراجعةُ `#40`، الدورة 6). */
export const STALE_COPY_MS = 60 * 60 * 1000;

/**
 * يمحو من `os.tmpdir()` كلَّ مجلدٍ يبدأُ بـ`prefix` أقدمَ من `STALE_COPY_MS` — لا يمسُّ الأحدثَ (‏قد تكونُ نسخةَ تشغيلٍ
 * متزامنٍ قائم). البادئةُ يجبُ أن تبدأَ بـ`xuux-` فلا يُكنَسُ ما ليسَ لنا.
 *
 * @param {string} prefix
 * @param {number} [now]
 * @returns {string[]} ما مُحي
 */
export function sweepStaleCopies(prefix, now = Date.now()) {
  if (!/^xuux-[\w-]+-$/u.test(prefix)) throw new Error(`بادئةٌ لا تُكنَس: ${prefix}`);
  const tmp = os.tmpdir();
  /** @type {string[]} */
  const removed = [];
  for (const name of fs.readdirSync(tmp)) {
    if (!name.startsWith(prefix)) continue;
    const abs = path.join(tmp, name);
    try {
      const st = fs.lstatSync(abs);
      if (!st.isDirectory() || now - st.mtimeMs <= STALE_COPY_MS) continue;
      fs.rmSync(abs, { recursive: true, force: true });
      removed.push(abs);
    } catch {
      // مُحيَ بيدٍ أخرى بينَ القراءةِ والمحو — لا شيءَ يُفعَل.
    }
  }
  return removed;
}

/**
 * @param {string} [prefix]
 * @param {{ source?: string }} [options] `source`: جذرُ المستودعِ المنسوخ (افتراضاً هذا المستودع) — اختباراتُ
 *   المساعدِ نفسِه تمرّرُ مستودعاً مؤقّتاً، فانحدارُه لا يكتبُ في الشجرةِ الحقيقيّة.
 * @returns {{ root: string, writeInCopy: (rel: string, content: string | Buffer) => void,
 *   removeInCopy: (rel: string) => void, run: (script: string, args?: string[]) => { status: number | null, out: string },
 *   dispose: () => void }}
 */
export function makeRepoCopy(prefix = 'xuux-repo-copy-', options = {}) {
  const source = path.resolve(options.source ?? REPO_ROOT);
  sweepStaleCopies(prefix);
  const root = registerTmpRoot(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  for (const rel of listTrackedFiles({ cwd: source })) {
    const src = path.join(source, rel);
    const dst = path.join(root, rel);
    /** @type {fs.Stats} */
    let st;
    try {
      st = fs.lstatSync(src);
    } catch {
      continue; // متعقَّبٌ محذوفٌ من شجرةِ العمل: النسخةُ تعكسُ الشجرةَ كما هي.
    }
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    if (st.isSymbolicLink()) {
      fs.symlinkSync(fs.readlinkSync(src), dst);
      continue;
    }
    if (!st.isFile()) continue;
    // ‏`XVR-003`: نسخٌ لا ربطٌ صلب — فلا inode مشتركاً تبلغُ عبرَه كتابةُ `run()` الأصل.
    fs.copyFileSync(src, dst, fs.constants.COPYFILE_FICLONE);
    fs.chmodSync(dst, st.mode & 0o777);
  }
  if (fs.existsSync(path.join(source, 'node_modules'))) {
    fs.symlinkSync(path.join(source, 'node_modules'), path.join(root, 'node_modules'), 'dir');
  }
  // ‏`XR-013`: في `git worktree` يكونُ `<source>/.git` ملفّاً لا مجلداً — فالمرجعُ مجلدُ Git الحقيقيُّ كما يحلُّه Git.
  const gitDir = execFileSync('git', ['-C', source, 'rev-parse', '--absolute-git-dir'], {
    encoding: 'utf8',
  }).trim();
  fs.writeFileSync(path.join(root, '.git'), `gitdir: ${gitDir}\n`);
  const realRoot = fs.realpathSync(root);

  /** @param {string} rel */
  const inside = (rel) => {
    const abs = path.resolve(root, rel);
    if (!abs.startsWith(`${root}${path.sep}`)) throw new Error(`مسارٌ خارجَ النسخة: ${rel}`);
    // ‏`XR-012`: الحدُّ النصّيُّ لا يكفي — أبٌ رابطٌ رمزيٌّ (‏`node_modules` أو أيُّ رابطٍ متعقَّبٍ منسوخٍ كما هو)
    // يُخرِجُ الكتابةَ إلى الأصل. فالمقياسُ `realpath` لأقربِ أبٍ موجودٍ للمسار؛ والورقةُ نفسُها إن كانت رابطاً
    // تُفَكُّ بـ`rmSync` (‏يمحو الرابطَ لا هدفَه) قبلَ الكتابة.
    let parent = path.dirname(abs);
    while (!fs.existsSync(parent)) parent = path.dirname(parent);
    const realParent = fs.realpathSync(parent);
    if (realParent !== realRoot && !realParent.startsWith(`${realRoot}${path.sep}`)) {
      throw new Error(`مسارٌ خارجَ النسخة: ${rel}`);
    }
    return abs;
  };
  return {
    root,
    writeInCopy(rel, content) {
      const abs = inside(rel);
      fs.rmSync(abs, { force: true }); // ورقةٌ رابطٌ رمزيٌّ تُمحى هي لا هدفُها قبلَ الكتابة (‏`XR-012`).
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, content);
    },
    removeInCopy(rel) {
      fs.rmSync(inside(rel), { force: true });
    },
    run(script, args = []) {
      const r = spawnSync(process.execPath, [path.join(root, script), ...args], {
        cwd: root,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        timeout: 180_000,
      });
      return { status: r.status, out: `${r.stdout ?? ''}${r.stderr ?? ''}` };
    },
    dispose() {
      fs.rmSync(root, { recursive: true, force: true });
    },
  };
}

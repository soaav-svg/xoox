/**
 * نسخةٌ مؤقّتةٌ من شجرةِ المستودعِ تُطفَّرُ ويُشغَّلُ حاجزُها هي — `TEST-INPLACE-MUTATION` (‏`WL-776`).
 *
 * **العيبُ الذي تُغلِقُه (‏مقيس):** ثلاثةُ اختباراتٍ كانت تكتبُ الطفرةَ في ملفِّ المستودعِ الحقيقيِّ ثمّ تُعيدُه في
 * `finally`؛ فاختبارٌ متزامنٌ يقرأُ الملفَّ مطفَّراً، **وقطعُ العمليّةِ قبلَ `finally` يتركُه مطفَّراً** — وقعَ فعلاً في
 * `WL-775`: إيقافُ تشغيلةٍ في منتصفِها تركَ `docs/audit/template-allowlist.txt` بسطرِ المِجَسِّ فأسقطَ التشغيلةَ التالية.
 *
 * **الطريقة:** كلُّ ملفٍّ متعقَّبٍ (‏`git ls-files -z` على الأصل) يُربَطُ ربطاً صلباً في مجلدٍ مؤقّت (‏أو يُنسَخُ إن تعذّرَ
 * الربطُ بينَ نظامَي ملفّات)، و`node_modules` رابطٌ رمزيّ، و`.git` في النسخةِ **ملفُّ `gitdir:`** يشيرُ إلى مستودعِ
 * الأصل — فـ`git ls-files` في النسخةِ يقرأُ فهرسَ الأصلِ (‏ما هو متعقَّب) وشجرةُ العملِ هي النسخة. والكتابةُ في النسخةِ
 * **بـ`writeInCopy` وحدَها:** تفكُّ الرابطَ الصلبَ أوّلاً، فلا تمرُّ الكتابةُ إلى الأصلِ عبرَ الـinode المشترك.
 *
 * **حدٌّ مُعلَن:** النسخةُ تحملُ الملفّاتِ المتعقَّبةَ وحدَها؛ وحاجزٌ يكتبُ في فهرسِ Git (‏`git add`/`status` مُحدِّثاً)
 * يكتبُ في فهرسِ الأصل — والحواجزُ المستعمَلةُ هنا تقرأُ بـ`ls-files` فقط.
 *
 * @module tests/helpers/repo-copy
 */

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import { listTrackedFiles } from '../../scripts/lib/git-files.mjs';
import { registerTmpRoot } from './tmp-roots.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(HERE, '..', '..');

/**
 * @param {string} [prefix]
 * @returns {{ root: string, writeInCopy: (rel: string, content: string | Buffer) => void,
 *   removeInCopy: (rel: string) => void, run: (script: string, args?: string[]) => { status: number | null, out: string },
 *   dispose: () => void }}
 */
export function makeRepoCopy(prefix = 'xuux-repo-copy-') {
  const root = registerTmpRoot(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  let linkable = true;
  for (const rel of listTrackedFiles({ cwd: REPO_ROOT })) {
    const src = path.join(REPO_ROOT, rel);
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
    if (linkable) {
      try {
        fs.linkSync(src, dst);
        continue;
      } catch (error) {
        if (/** @type {NodeJS.ErrnoException} */ (error).code !== 'EXDEV') throw error;
        linkable = false;
      }
    }
    fs.copyFileSync(src, dst);
  }
  fs.symlinkSync(path.join(REPO_ROOT, 'node_modules'), path.join(root, 'node_modules'), 'dir');
  fs.writeFileSync(path.join(root, '.git'), `gitdir: ${path.join(REPO_ROOT, '.git')}\n`);

  /** @param {string} rel */
  const inside = (rel) => {
    const abs = path.resolve(root, rel);
    if (!abs.startsWith(`${root}${path.sep}`)) throw new Error(`مسارٌ خارجَ النسخة: ${rel}`);
    return abs;
  };
  return {
    root,
    writeInCopy(rel, content) {
      const abs = inside(rel);
      fs.rmSync(abs, { force: true }); // فكُّ الرابطِ الصلبِ قبلَ الكتابة — وإلّا كُتِبَ الأصل.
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

/**
 * عقدُ ذاكرةِ المشروعِ التنفيذيّةِ — وحدةُ الحكمِ النقيّةُ لـ`guard:project-state` (‏`WL-329`).
 *
 * **العيبُ الذي تُغلِقُه:** المشروعُ يُنفَّذُ بوكيلٍ واحدٍ في كلِّ مرّةٍ، فإذا نفدَ رصيدُ وكيلٍ
 * جاءَ غيرُه لا يعرفُ ما جرى. وكانت الدورةُ الممكنةُ: وكيلٌ يُعدِّلُ `src/` ويدفعُ وينتهي،
 * ثمّ يأتي آخرُ فيُحدِّثُ الوثائقَ في دفعةٍ لاحقةٍ — وبينهما `main` كودُه متقدِّمٌ على ذاكرتِه.
 * والحواجزُ القائمةُ (‏`status-freshness` · `work-log-ids` · `progress` · `readiness`) تقيسُ
 * **اتّساقَ الوثائقِ فيما بينها** على شجرةٍ واحدةٍ، **ولا تَرى الفرقَ**: كودٌ تغيَّرَ ووثائقُ
 * متّسقةٌ فيما بينها على حالٍ قديمٍ تمرُّ كلُّها خضراءَ.
 *
 * **فهذه الوحدةُ تحكمُ على الفرقِ لا على الشجرةِ:** تُصنِّفُ كلَّ ملفٍّ تغيَّرَ (‏ذاكرةٌ ·
 * محايدٌ · تنفيذيٌّ)، فإن كانَ في الفرقِ تغييرٌ حاملٌ للحالةِ طالبَت بأن تكونَ الحزمةُ نفسُها
 * قد قيَّدَته. والوحدةُ نقيّةٌ: لا تقرأُ قرصاً ولا Git — يُمرَّرُ إليها كلُّ شيءٍ، فتُختبَرُ
 * بكلِّ سيناريو بلا مستودعٍ.
 *
 * **حدٌّ معلَنٌ:** تقيسُ الاقترانَ والأثرَ المُدّعى، لا صدقَ النصِّ (‏المادة 1).
 *
 * @module lib/project-state
 */

import { Parser as CommonMarkParser } from 'commonmark';

/**
 * @typedef {{ path: string, role?: string, affectedBy?: string[] }} MemoryEntry
 * @typedef {{
 *   version: number,
 *   entryPoint: string,
 *   workLog: string,
 *   status: string,
 *   debtRegister: string,
 *   handoff: string,
 *   selfRecords: string[],
 *   memory: MemoryEntry[],
 *   neutral: string[],
 * }} ProjectStateManifest
 * @typedef {{ status: string, path: string }} ChangedFile
 * @typedef {{ id: string, date: string, title: string, body: string }} WorkLogEntry
 * @typedef {{ id: string, closed: boolean, owner: string, line: string, section: string }} DebtRow
 * @typedef {{ code: string, message: string }} Violation
 */

/** حروفُ التشكيلِ والتطويلِ وعلامةُ الاتّجاهِ — تُزالُ قبلَ مطابقةِ العناوينِ العربيّة. */
const ARABIC_MARKS = /[\u064B-\u0652\u0670\u0640\u200E\u200F]/gu;

/**
 * يُطبِّعُ نصّاً عربيّاً للمطابقةِ: بلا تشكيلٍ ولا تطويلٍ ولا علاماتِ اتّجاه.
 *
 * @param {string} text
 * @returns {string}
 */
export function normalizeArabic(text) {
  return String(text).replace(ARABIC_MARKS, '');
}

/**
 * يُحوِّلُ نمطَ glob بسيطاً إلى تعبيرٍ نمطيٍّ: `**` أيُّ عمقٍ، و`*` داخلَ مقطعٍ واحد.
 * ونمطٌ ينتهي بـ`/` بادئةُ مجلّد.
 *
 * @param {string} pattern
 * @returns {RegExp}
 */
export function globToRegExp(pattern) {
  let source = '';
  const p = pattern.endsWith('/') ? `${pattern}**` : pattern;
  for (let i = 0; i < p.length; i += 1) {
    const ch = p[i];
    if (ch === '*') {
      if (p[i + 1] === '*') {
        // `**/` يطابقُ صفراً أو أكثرَ من المقاطع، و`**` في الذيلِ يطابقُ أيَّ شيء.
        if (p[i + 2] === '/') {
          source += '(?:.*/)?';
          i += 2;
        } else {
          source += '.*';
          i += 1;
        }
      } else {
        source += '[^/]*';
      }
    } else if (ch !== undefined && '\\^$.|?+()[]{}'.includes(ch)) {
      source += `\\${ch}`;
    } else {
      source += ch ?? '';
    }
  }
  return new RegExp(`^${source}$`, 'u');
}

/**
 * هل يطابقُ المسارُ نمطاً من الأنماط؟
 *
 * @param {string} filePath
 * @param {readonly string[]} patterns
 * @returns {boolean}
 */
export function matchesAny(filePath, patterns) {
  return patterns.some((pattern) => globToRegExp(pattern).test(filePath));
}

/**
 * يُصنِّفُ مساراً: `memory` إن طابقَ مُدخلةَ ذاكرةٍ، وإلّا `neutral` إن طابقَ المحايدَ،
 * وإلّا `executive` — فالأصلُ تنفيذيٌّ.
 *
 * @param {string} filePath
 * @param {ProjectStateManifest} manifest
 * @returns {'memory' | 'neutral' | 'executive'}
 */
export function classifyPath(filePath, manifest) {
  if (
    matchesAny(
      filePath,
      manifest.memory.map((entry) => entry.path),
    )
  ) {
    return 'memory';
  }
  if (matchesAny(filePath, manifest.neutral)) return 'neutral';
  return 'executive';
}

/**
 * يتحقّقُ من بنيةِ العقدِ ويرمي خطأً مُسمّىً عندَ أوّلِ عيبٍ — فعقدٌ مُعطَّلٌ لا يُقرأُ «فارغاً».
 *
 * @param {unknown} raw
 * @returns {ProjectStateManifest}
 */
export function parseManifest(raw) {
  if (raw === null || typeof raw !== 'object') throw new Error('MANIFEST: ليس كائناً.');
  const m = /** @type {Record<string, unknown>} */ (raw);
  if (m['version'] !== 1) throw new Error('MANIFEST: الإصدارُ ليس 1.');
  for (const key of ['entryPoint', 'workLog', 'status', 'debtRegister', 'handoff']) {
    if (typeof m[key] !== 'string' || String(m[key]).length === 0) {
      throw new Error(`MANIFEST: الحقلُ ${key} غائبٌ أو ليس نصّاً.`);
    }
  }
  for (const key of ['selfRecords', 'neutral']) {
    if (!Array.isArray(m[key]) || !m[key].every((x) => typeof x === 'string')) {
      throw new Error(`MANIFEST: الحقلُ ${key} ليس قائمةَ نصوص.`);
    }
  }
  if (!Array.isArray(m['memory']) || m['memory'].length === 0) {
    throw new Error('MANIFEST: قائمةُ الذاكرةِ فارغةٌ أو غائبة.');
  }
  /** @type {MemoryEntry[]} */
  const memory = [];
  for (const item of m['memory']) {
    const e = /** @type {Record<string, unknown>} */ (item);
    if (typeof e['path'] !== 'string') throw new Error('MANIFEST: مُدخلةُ ذاكرةٍ بلا مسار.');
    const affected = e['affectedBy'];
    if (
      affected !== undefined &&
      (!Array.isArray(affected) || !affected.every((x) => typeof x === 'string'))
    ) {
      throw new Error(`MANIFEST: affectedBy لـ${e['path']} ليس قائمةَ نصوص.`);
    }
    /** @type {MemoryEntry} */
    const entry = { path: e['path'] };
    if (typeof e['role'] === 'string') entry.role = e['role'];
    if (Array.isArray(affected)) entry.affectedBy = /** @type {string[]} */ (affected);
    memory.push(entry);
  }
  const manifest = /** @type {ProjectStateManifest} */ ({
    version: 1,
    entryPoint: String(m['entryPoint']),
    workLog: String(m['workLog']),
    status: String(m['status']),
    debtRegister: String(m['debtRegister']),
    handoff: String(m['handoff']),
    selfRecords: /** @type {string[]} */ (m['selfRecords']),
    memory,
    neutral: /** @type {string[]} */ (m['neutral']),
  });
  for (const key of /** @type {const} */ ([
    'entryPoint',
    'workLog',
    'status',
    'debtRegister',
    'handoff',
  ])) {
    if (classifyPath(manifest[key], manifest) !== 'memory') {
      throw new Error(`MANIFEST: ${key} (${manifest[key]}) ليس مُدرَجاً في الذاكرة.`);
    }
  }
  return manifest;
}

/**
 * يُفكِّكُ سجلَّ الأعمالِ إلى مُدخلاتٍ بقالبِ المادة 6: `### [YYYY-MM-DD] — WL-NNN — العنوان`.
 *
 * @param {string} text
 * @returns {WorkLogEntry[]}
 */
export function parseWorkLog(text) {
  const header = /^###\s*\[(\d{4}-\d{2}-\d{2})\]\s*—\s*(WL-\d{3})\s*—\s*(.*)$/gmu;
  /** @type {{ id: string, date: string, title: string, start: number, bodyStart: number }[]} */
  const marks = [];
  for (const match of String(text).matchAll(header)) {
    const start = match.index ?? 0;
    marks.push({
      id: String(match[2]),
      date: String(match[1]),
      title: String(match[3]),
      start,
      bodyStart: start + match[0].length,
    });
  }
  return marks.map((mark, i) => {
    const next = marks[i + 1];
    const end = next === undefined ? String(text).length : next.start;
    return {
      id: mark.id,
      date: mark.date,
      title: mark.title,
      body: String(text).slice(mark.bodyStart, end),
    };
  });
}

/**
 * مُدخلاتُ الرأسِ التي ليست في الأساسِ — أي ما أضافَته هذه الحزمةُ.
 *
 * @param {string} baseLog
 * @param {string} headLog
 * @returns {WorkLogEntry[]}
 */
export function newWorkLogEntries(baseLog, headLog) {
  const baseIds = new Set(parseWorkLog(baseLog).map((entry) => entry.id));
  return parseWorkLog(headLog).filter((entry) => !baseIds.has(entry.id));
}

/**
 * نصُّ المُدخلةِ كاملاً كما يُقارَنُ: العنوانُ ثمّ المتنُ — بايتاً ببايتٍ بلا تطبيعٍ،
 * فإعادةُ صياغةٍ أو تنسيقٍ تغييرٌ لا تطابق.
 *
 * @param {WorkLogEntry} entry
 * @returns {string}
 */
export function entryText(entry) {
  return `### [${entry.date}] — ${entry.id} — ${entry.title}${entry.body}`;
}

/**
 * عناوينُ المُدخلاتِ **بكلِّ صيغِها** على تاريخِ السجلِّ — نفسُ قاعدتَي `guard:work-log-ids`:
 * `### [YYYY-MM-DD] — WL-NNN` متبوعةً بأيِّ فاصلٍ (‏`—` أو `:`)، أو عنوانٌ قديمٌ ينتهي بـ`(WL-NNN)`.
 *
 * **لماذا لا يكفي `parseWorkLog` هنا** (‏`DOC-27`، `WL-335`): ذاك يعرفُ صيغةَ المادة 6 وحدَها لأنّه
 * يحكمُ على **المُدخلاتِ الجديدة**. أمّا التاريخُ ففيه صيغٌ أقدم (‏`— WL-128:` و`… (WL-115)`)، فكانَ
 * نصُّها يُحسَبُ متنَ مُدخلةٍ قبلَها: تعديلُ `WL-115` في `d61742ac` نُسِبَ إلى `WL-129`.
 */
const HISTORY_HEADING = /^### \[\d{4}-\d{2}-\d{2}\] — (WL-\d{3})\b/u;
const HISTORY_LEGACY_TAIL = /\((WL-\d{3})\)\s*$/u;

/**
 * يُفكِّكُ السجلَّ إلى مُدخلاتٍ تاريخيّةٍ: كلُّ عنوانٍ يحملُ معرِّفاً بإحدى الصيغِ يبدأُ مُدخلةً،
 * ونصُّها خامٌ حتّى العنوانِ التالي (‏عنوانٌ بلا معرِّفٍ يبقى من متنِ ما قبلَه — فلا يسقطُ من القياس).
 *
 * @param {string} text
 * @returns {{ id: string, text: string }[]}
 */
export function historyEntries(text) {
  /** @type {{ id: string, lines: string[] }[]} */
  const out = [];
  for (const line of String(text).split('\n')) {
    const match = line.startsWith('### ')
      ? (HISTORY_HEADING.exec(line) ?? HISTORY_LEGACY_TAIL.exec(line))
      : null;
    if (match) out.push({ id: String(match[1]), lines: [line] });
    else out.at(-1)?.lines.push(line);
  }
  return out.map((e) => ({ id: e.id, text: e.lines.join('\n') }));
}

/**
 * صورةُ المُدخلةِ للمقارنةِ عبرَ الزمن: نصُّها كاملاً **إلّا ذيلَها** — الأسطرُ الفارغةُ وسطورُ `---`
 * في **آخرِها** وحدَها، لأنّها تتغيّرُ حينَ تُضافُ مُدخلةٌ مجاورةٌ (‏`WL-271` في `75b39aa7`).
 * كلُّ ما سواها — حرفٌ أو سطرٌ فارغٌ في الوسطِ أو فاصلٌ في الوسطِ أو ترتيبٌ — تغييرٌ.
 *
 * (‏`DOC-27`: الصيغةُ في `WL-334` كانت `/(?:\s|^-{3,}$)+$/gmu`، وبعلمِ `m` تُطبَّقُ عند كلِّ نهايةِ
 * سطرٍ فتمحو الأسطرَ الفارغةَ والفواصلَ والمسافاتِ اللاحقةَ **في كلِّ المُدخلة** — قيسَ: متنانِ
 * يختلفانِ في ذلك فقط كانا متطابقَين.)
 *
 * @param {string} text
 * @returns {string}
 */
export function historyFingerprint(text) {
  const lines = String(text).split('\n');
  while (lines.length > 0 && /^\s*(?:-{3,}\s*)?$/u.test(lines.at(-1) ?? '')) lines.pop();
  return lines.join('\n').trimEnd();
}

/**
 * @param {WorkLogEntry} entry
 * @returns {string}
 */
export function entryFingerprint(entry) {
  return historyFingerprint(entryText(entry));
}

/**
 * سطورُ «آخر تحديث» في لوحةِ الحالةِ — كلُّ سطرٍ قيدُ حدثٍ، ومعرِّفُه أوّلُ `WL-NNN` فيه.
 *
 * @param {string} text
 * @returns {{ id: string | null, line: string }[]}
 */
export function statusRecords(text) {
  return String(text)
    .split('\n')
    .filter((line) => line.startsWith('آخر تحديث:'))
    .map((line) => ({ id: /WL-\d{3}/u.exec(line)?.[0] ?? null, line }));
}

/**
 * @param {{ id: string, text: string }[]} entries
 * @returns {Map<string, string[]>}
 */
function fingerprintsById(entries) {
  /** @type {Map<string, string[]>} */
  const map = new Map();
  for (const e of entries) map.set(e.id, [...(map.get(e.id) ?? []), historyFingerprint(e.text)]);
  return map;
}

/**
 * يتحقّقُ من إعلاناتِ الاستعادةِ في `config/work-log-ids.yaml`.
 *
 * **ما الاستعادةُ:** نصٌّ كانَ على تاريخِ `main` ثمّ سقطَ أو بُتِرَ، فأُعيدَ **حرفيّاً**. وهي **ليست
 * بابَ توثيقٍ لاحقٍ ولا إعفاءً عامّاً**: النصُّ المُستعادُ يطابقُ — بعدَ إهمالِ الذيلِ وحدَه — نصَّه في
 * كوميتٍ هو **سلفٌ للأساس** (‏قُيِّدَ ودُمِجَ في وقتِه)، وتُعلِنُه **مُدخلةٌ جديدةٌ في الحزمةِ نفسِها**.
 *
 * - `restored_entries` (‏`WL-332`): مُدخلةٌ **غائبةٌ** عن الأساسِ تعودُ ⇒ تُستثنى من `PS4`/`PS5`/`PS7`
 *   لأنّها ليست عملاً جديداً. أو (‏`WL-335`، `DOC-25`) مُدخلةٌ **على الأساسِ مبتورةٌ أو مُعدَّلةٌ**
 *   تعودُ إلى نصِّها السابق ⇒ يُعفى ذلك التغييرُ من `PS12` وحدَه؛ ولا تُستثنى من أيِّ قاعدةٍ أخرى.
 * - `restored_status_lines` (‏`WL-335`): سطرُ «آخر تحديث» سقطَ والمُدخلةُ باقيةٌ ⇒ يعودُ حرفيّاً.
 * - **`PS10/STATUS-UNSOURCED`:** كلُّ سطرِ «آخر تحديث» جديدٍ على الأساسِ مصدرُه مُدخلةٌ جديدةٌ في
 *   الحزمة، أو استعادةٌ مُتحقَّقةٌ (‏السطرُ نفسُه في لوحةِ `from`)، أو `amend` مُعلَنٌ. فلا يُختلَقُ
 *   سطرُ حالةٍ لمُدخلةٍ قديمةٍ.
 *
 * والإعلانُ عن نصٍّ مطابقٍ للأساسِ **سجلٌّ تاريخيٌّ خاملٌ** لا يُعفي شيئاً.
 *
 * @param {{
 *   declarations: readonly unknown[],
 *   statusDeclarations?: readonly unknown[],
 *   baseWorkLog: string,
 *   headWorkLog: string,
 *   baseStatus?: string,
 *   headStatus?: string,
 *   amendedIds?: ReadonlySet<string>,
 *   workLogAt: (commit: string) => string | null,
 *   statusAt?: (commit: string) => string | null,
 *   isAncestorOfBase: (commit: string) => boolean,
 * }} input
 * @returns {{ restored: Set<string>, rewritten: Set<string>, statusLines: Set<string>, violations: Violation[] }}
 */
export function verifyRestorations(input) {
  /** @type {Violation[]} */
  const violations = [];
  /** @type {Set<string>} */ const restored = new Set();
  /** @type {Set<string>} */ const rewritten = new Set();
  /** @type {Set<string>} */ const statusLines = new Set();
  /** @type {Map<string, string>} */ const fromOf = new Map();
  const statusAt = input.statusAt ?? (() => null);
  const base = fingerprintsById(historyEntries(input.baseWorkLog));
  const head = fingerprintsById(historyEntries(input.headWorkLog));
  const fresh = new Set(
    parseWorkLog(input.headWorkLog)
      .map((e) => e.id)
      .filter((id) => !base.has(id)),
  );

  /**
   * @param {unknown} raw
   * @param {string} kind
   */
  const parseDecl = (raw, kind) => {
    const item = /** @type {{ id?: unknown, from?: unknown, by?: unknown, reason?: unknown }} */ (
      raw ?? {}
    );
    const decl = {
      id: String(item.id ?? ''),
      from: String(item.from ?? ''),
      by: String(item.by ?? ''),
      reason: String(item.reason ?? '').trim(),
    };
    if (
      !/^WL-\d{3}$/u.test(decl.id) ||
      !/^WL-\d{3}$/u.test(decl.by) ||
      decl.from === '' ||
      decl.reason === ''
    ) {
      violations.push({
        code: 'PS10/RESTORE-MALFORMED',
        message: `إعلانُ استعادةٍ (‏${kind}) ناقصٌ (‏\`id\` و\`from\` و\`by\` و\`reason\` شرطٌ): ${JSON.stringify(raw)}`,
      });
      return null;
    }
    return decl;
  };
  /** @type {{ id: string, by: string, what: string }[]} */
  const active = [];

  for (const raw of input.declarations) {
    const decl = parseDecl(raw, 'restored_entries');
    if (decl === null) continue;
    const { id, from } = decl;
    const was = base.get(id) ?? [];
    const now = head.get(id) ?? [];
    if (was.length > 0 && was.length === now.length && was.every((fp, i) => fp === now[i]))
      continue; // خاملٌ.
    if (now.length !== 1) {
      violations.push({
        code: 'PS10/RESTORE-ABSENT',
        message: `\`${id}\` مُعلَنةٌ مُستعادةً وليست في السجلِّ مرّةً واحدةً (‏المقيسُ ${now.length}).`,
      });
      continue;
    }
    if (!input.isAncestorOfBase(from)) {
      violations.push({
        code: 'PS10/RESTORE-NOT-HISTORY',
        message: `مصدرُ استعادةِ \`${id}\` (‏\`${from}\`) ليس سلفاً للأساسِ — لا يُستعادُ إلّا ما دُمِجَ في وقتِه، وإلّا كانَ توثيقاً لاحقاً.`,
      });
      continue;
    }
    const then = fingerprintsById(historyEntries(input.workLogAt(from) ?? '')).get(id) ?? [];
    if (then.length !== 1 || then[0] !== now[0]) {
      violations.push({
        code: 'PS10/RESTORE-ALTERED',
        message: `\`${id}\` المُستعادةُ لا تطابقُ نصَّها في \`${from}\` (‏المقيسُ هناكَ ${then.length} نسخةً) — الاستعادةُ نسخٌ لا إعادةُ كتابة.`,
      });
      continue;
    }
    (was.length > 0 ? rewritten : restored).add(id);
    fromOf.set(id, from);
    active.push({ id, by: decl.by, what: id });
  }

  const baseLines = new Set(statusRecords(input.baseStatus ?? '').map((r) => r.line));
  const headRecords = statusRecords(input.headStatus ?? '');
  const newLines = headRecords.filter((r) => !baseLines.has(r.line));
  for (const raw of input.statusDeclarations ?? []) {
    const decl = parseDecl(raw, 'restored_status_lines');
    if (decl === null) continue;
    const { id, from } = decl;
    const mine = newLines.filter((r) => r.id === id);
    if (mine.length === 0 && [...baseLines].some((l) => /WL-\d{3}/u.exec(l)?.[0] === id)) continue; // خاملٌ.
    if (mine.length !== 1) {
      violations.push({
        code: 'PS10/RESTORE-ABSENT',
        message: `سطرُ «آخر تحديث» لـ\`${id}\` مُعلَنٌ مُستعاداً وليس في اللوحةِ سطراً جديداً واحداً (‏المقيسُ ${mine.length}).`,
      });
      continue;
    }
    if (!input.isAncestorOfBase(from)) {
      violations.push({
        code: 'PS10/RESTORE-NOT-HISTORY',
        message: `مصدرُ استعادةِ سطرِ \`${id}\` (‏\`${from}\`) ليس سلفاً للأساس.`,
      });
      continue;
    }
    const [line] = mine;
    if (
      line === undefined ||
      !statusRecords(statusAt(from) ?? '').some((r) => r.line === line.line)
    ) {
      violations.push({
        code: 'PS10/RESTORE-ALTERED',
        message: `سطرُ «آخر تحديث» المُستعادُ لـ\`${id}\` ليس في لوحةِ \`${from}\` بايتاً ببايت.`,
      });
      continue;
    }
    statusLines.add(line.line);
    active.push({ id, by: decl.by, what: `سطر ${id}` });
  }

  const owners = new Set([...fresh].filter((id) => !restored.has(id)));
  for (const { id, by, what } of active) {
    if (owners.has(by)) continue;
    violations.push({
      code: 'PS10/RESTORE-UNOWNED',
      message: `استعادةُ ${what} تُعلِنُها \`${by}\` وليست مُدخلةً جديدةً في هذه الحزمة — الاستعادةُ حدثٌ يُقيَّدُ بمُدخلتِه.`,
    });
    if (what === id) {
      restored.delete(id);
      rewritten.delete(id);
      fromOf.delete(id);
    } else {
      for (const r of newLines) if (r.id === id) statusLines.delete(r.line);
    }
  }

  const amended = input.amendedIds ?? new Set();
  for (const r of newLines) {
    if (r.id !== null && owners.has(r.id)) continue;
    if (statusLines.has(r.line)) continue;
    if (r.id !== null && amended.has(r.id)) continue;
    const from = r.id === null ? undefined : fromOf.get(r.id);
    if (from !== undefined && statusRecords(statusAt(from) ?? '').some((x) => x.line === r.line)) {
      continue;
    }
    violations.push({
      code: 'PS10/STATUS-UNSOURCED',
      message:
        `سطرُ «آخر تحديث»${r.id === null ? ' بلا معرِّف' : ` لـ\`${r.id}\``} جديدٌ وليس لمُدخلةٍ جديدةٍ في الحزمةِ ولا استعادةً مُتحقَّقةً ` +
        `ولا \`amend\` مُعلَناً: «${r.line.slice(0, 90)}…»`,
    });
  }

  return { restored, rewritten, statusLines, violations };
}

/**
 * حقولُ قالبِ المادة 6 التي يُسمَحُ بإعلانِها في `history_amendments` (‏`PS16`) — بصيغتِها المُطبَّعةِ
 * كما تُقارَنُ بها نصوصُ المُدخلاتِ (‏`normalizeArabic`)، فلا تنكسرُ المطابقةُ بتشكيلٍ أو تطويل.
 *
 * @type {readonly string[]}
 */
export const ARTICLE6_FIELDS = [
  'المنفِّذ',
  'المسار والخطوة',
  'الحالة بعد العمل',
  'ما تمَّ فعلاً',
  'الملفات المتأثرة',
  'الـ commit',
  'الدليل',
  'ما لم يتم ولماذا',
  'الأثر على المسارات الأخرى',
].map((label) => normalizeArabic(label));

/**
 * نمطُ سطرِ حقلٍ من قالبِ المادة 6: «- **الحقل:** …» أو «**الحقل:** …» — **صارماً وبلا إزاحة**.
 *
 * **لماذا بلا إزاحةٍ ولا استمرار** (‏`XV2-19`، `WL-766`): كانَ النمطُ يَقبَلُ `^\s*`، وكانَ الحارسُ
 * يُعفى كلَّ سطرٍ يبدأُ بمسافتَين أو أكثر — فأيُّ ادعاءِ حالةٍ مُزاحٍ («  ✅ مُغلَقٌ نهائياً») يمرُّ
 * داخلَ مُدخلةٍ مدموجةٍ تحتَ اسمِ التعديل. والمسافةُ غيرُ القابلةِ للكسرِ (`\u00A0`) و`\t` داخلتانِ في
 * `\s` في JavaScript، فكانتا ثغرتَين أيضاً. الآن: سطرُ الحقلِ يبدأُ بـ`-` أو `*` أو `**` من العمودِ
 * الأوّلِ وحدَه، ويحملُ قيمةً غيرَ فارغة، ولا سطرَ استمرارٍ مُزاحٍ يُقبَلُ في التعديلِ ألبتّة.
 *
 * @param {string} label حقلٌ مُطبَّعٌ بـ`normalizeArabic`
 * @returns {RegExp}
 */
export function fieldLinePattern(label) {
  const escaped = label.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
  return new RegExp(`^(?:[-*][ \\t]+)?\\*\\*[ \\t]*${escaped}[ \\t]*:[ \\t]*\\*\\*[ \\t]*\\S`, 'u');
}

/**
 * أسطرُ نصِّ مُدخلةٍ بعد التطبيعِ، بلا أسطرٍ فارغة — وحدةُ المقارنةِ في `PS16`.
 *
 * @param {string} text
 * @returns {string[]}
 */
export function entryLines(text) {
  return normalizeArabic(text)
    .split('\n')
    .map((line) => line.replace(/\s+$/u, ''))
    .filter((line) => line.trim() !== '');
}

/**
 * هل تبقى أسطرُ الأساسِ في المرشَّحِ حرفاً وترتيباً؟ ويُعاد ما زادَ عن الأساسِ.
 *
 * @param {readonly string[]} base
 * @param {readonly string[]} head
 * @returns {{ ok: boolean, extra: string[] }}
 */
export function preservesOrder(base, head) {
  let i = 0;
  /** @type {string[]} */
  const extra = [];
  for (const line of head) {
    if (i < base.length && line === base[i]) {
      i += 1;
      continue;
    }
    extra.push(line);
  }
  return { ok: i === base.length, extra };
}

/**
 * **عدمُ فقدانِ التاريخِ** (‏`WL-334`، `DOC-24`): كلُّ مُدخلةِ سجلٍّ — **بأيِّ صيغةِ عنوانٍ** (‏`WL-335`) —
 * وكلُّ سطرِ «آخر تحديث» على **الأساسِ** يجبُ أن يبقى في **المرشَّحِ** (‏بعدَ إهمالِ الذيلِ وحدَه).
 *
 * **لماذا الأساسُ لا الشجرةُ:** `guard:work-log-ids` يقيسُ اتّصالَ الترقيمِ في شجرةٍ واحدةٍ، فإن
 * سقطَت مُدخلةٌ وأُعلِنَ معرِّفُها فجوةً مرَّ (‏هكذا سقطَت `WL-330` في `#255`). هنا السؤالُ: هل
 * يمحو هذا التغييرُ شيئاً كانَ مُثبَتاً قبلَه؟ — والجوابُ لا يتوقّفُ على ملفِّ الاستثناءات.
 *
 * **الإعفاءُ:** إعلانٌ في `history_amendments` (‏`id` · `action: remove|amend` · `by` · `reason`)
 * **جديدٌ في هذه الحزمةِ** و`by` مُدخلةٌ جديدةٌ فيها؛ أو استعادةٌ مُتحقَّقةٌ لنصٍّ سابقٍ
 * (‏`restoredRewrites` من `verifyRestorations`) تُعفي من `PS12` وحدَها.
 *
 * **والإعلانُ دعوى تُقاسُ لا رخصةٌ عامّةٌ** (‏`WL-765`، ثمّ `WL-766` بعدَ مراجعةِ المالكِ العدائيةِ
 * التي كشفت ثلاثَ ثغراتٍ في النسخةِ الأولى، `XV2-19`–`XV2-21`): إعلانُ `amend` **بلا `fields` يُرَدُّ**
 * (‏`PS16/AMENDMENT-FIELDS-REQUIRED`)، و`fields` الفارغةُ تُرَدُّ (‏`PS16/AMENDMENT-FIELDS-EMPTY`)،
 * والحقلُ يجبُ أن يكونَ من حقولِ المادة 6 (‏`PS16/AMENDMENT-FIELD-UNKNOWN`)، وألّا يُكرَّرَ في الإعلانِ
 * (‏`PS16/AMENDMENT-FIELD-DUPLICATE`)، وألّا يكونَ **موجوداً سلفاً** في المُدخلةِ (‏`PS16/AMENDMENT-FIELD-PRESENT`)
 * — وإلّا فالإعلانُ لا يُثبِتُ إضافةً ويُتيحُ حقلَاً مكرَّراً. ويجبُ أن يحملَ المُدخلةُ كلَّ حقلٍ مُعلَنٍ
 * (‏`PS16/AMEND-FIELD-MISSING`) **مرّةً واحدةً** (‏`PS16/AMEND-FIELD-DUPLICATED`)، وأن يبقى نصُّ الأساسِ
 * حرفاً وترتيباً، وألّا يُضافَ سطرٌ خارجَ الحقولِ المُعلَنة (‏`PS16/AMEND-UNDECLARED-EDIT`). **ولا سطرَ
 * مُزاحٌ يُقبَلُ ألبتّة** — مسافتَينِ أو `\t` أو `\u00A0` كانت ممرّاً لادعاءِ حالةٍ في تاريخٍ مدموج
 * (‏`XV2-19`). فلا يمرُّ تحتَ اسمِ التعديلِ محوٌ ولا تعديلٌ غيرُ مُعلَنٍ.
 *
 * @param {{
 *   baseWorkLog: string,
 *   headWorkLog: string,
 *   baseStatus: string,
 *   headStatus: string,
 *   baseAmendments: readonly unknown[],
 *   headAmendments: readonly unknown[],
 *   restoredRewrites?: ReadonlySet<string>,
 * }} input
 * @returns {{ violations: Violation[], amended: string[] }}
 */
export function verifyHistoryPreserved(input) {
  /** @type {Violation[]} */
  const violations = [];
  const baseEntries = historyEntries(input.baseWorkLog);
  const headEntries = historyEntries(input.headWorkLog);
  const baseIds = new Set(baseEntries.map((e) => e.id));
  const fresh = new Set(headEntries.filter((e) => !baseIds.has(e.id)).map((e) => e.id));
  const restoredRewrites = input.restoredRewrites ?? new Set();

  /** @param {unknown} raw */
  const key = (raw) => JSON.stringify(raw);
  const inherited = new Set(input.baseAmendments.map(key));
  /** @type {Map<string, Set<string>>} */
  const allowed = new Map();
  /** @type {Array<{ id: string, by: string, fields: string[] }>} */
  const fieldAmendments = [];
  for (const raw of input.headAmendments) {
    const item =
      /** @type {{ id?: unknown, action?: unknown, by?: unknown, reason?: unknown, fields?: unknown }} */ (
        raw ?? {}
      );
    const id = String(item.id ?? '');
    const action = String(item.action ?? '');
    const by = String(item.by ?? '');
    const reason = String(item.reason ?? '').trim();
    if (
      !/^WL-\d{3}$/u.test(id) ||
      !/^WL-\d{3}$/u.test(by) ||
      !['remove', 'amend'].includes(action) ||
      reason === ''
    ) {
      violations.push({
        code: 'PS13/AMENDMENT-MALFORMED',
        message: `إعلانُ تعديلِ تاريخٍ ناقصٌ (‏\`id\` و\`action: remove|amend\` و\`by\` و\`reason\` شرطٌ): ${key(raw)}`,
      });
      continue;
    }
    if (inherited.has(key(raw))) continue; // إعلانٌ قديمٌ: سجلٌّ لا إعفاءٌ لحذفٍ جديد.
    if (!fresh.has(by)) {
      violations.push({
        code: 'PS13/AMENDMENT-UNOWNED',
        message: `تعديلُ تاريخِ \`${id}\` يُعلِنُه \`${by}\` وليست مُدخلةً جديدةً في هذه الحزمة.`,
      });
      continue;
    }
    const set = allowed.get(id) ?? new Set();
    set.add(action);
    if (action === 'remove') set.add('amend');
    allowed.set(id, set);
    if (action === 'amend' && item.fields !== undefined && item.fields !== null) {
      const declared = Array.isArray(item.fields)
        ? item.fields.map((f) => normalizeArabic(String(f)).trim()).filter((f) => f !== '')
        : [];
      if (declared.length === 0) {
        violations.push({
          code: 'PS16/AMENDMENT-FIELDS-EMPTY',
          message: `إعلانُ \`amend\` لـ\`${id}\` يُعلِنُ \`fields\` بلا أيِّ حقلٍ — الحقلُ المُعلَنُ شرطٌ لإثباتِ التعديلِ لا لتمكينِه.`,
        });
      } else {
        const unknown = declared.filter((f) => !ARTICLE6_FIELDS.includes(f));
        for (const f of unknown) {
          violations.push({
            code: 'PS16/AMENDMENT-FIELD-UNKNOWN',
            message: `إعلانُ \`amend\` لـ\`${id}\` يُعلِنُ حقل \`${f}\` وليسَ من حقولِ المادة 6 (‏${ARTICLE6_FIELDS.join(' · ')}).`,
          });
        }
        /** @type {Set<string>} */
        const seen = new Set();
        for (const f of declared) {
          if (seen.has(f)) {
            violations.push({
              code: 'PS16/AMENDMENT-FIELD-DUPLICATE',
              message:
                `إعلانُ \`amend\` لـ\`${id}\` يُكرِّرُ الحقل \`${f}\` — ` +
                'إعلانُ الحقلِ مرّةً واحدةً (‏XV2-21): التكرارُ يُتيحُ إضافةَ سطرٍ ثانٍ لحقلٍ واحد.',
            });
          }
          seen.add(f);
        }
        fieldAmendments.push({
          id,
          by,
          fields: [...new Set(declared.filter((f) => ARTICLE6_FIELDS.includes(f)))],
        });
      }
    } else if (action === 'amend') {
      // **إعلانُ تعديلٍ بلا حقولٍ مُسمّاةٍ ليسَ رخصةَ إعادةِ كتابة** (‏`XV2-20`، `WL-766`):
      // كانَ يُمرِّرُ استبدالَ نصِّ المُدخلةِ كاملةً فلا يُثبِتُ الحارسُ شيئاً. الآنَ يُرَدُّ.
      violations.push({
        code: 'PS16/AMENDMENT-FIELDS-REQUIRED',
        message:
          `إعلانُ \`amend\` لـ\`${id}\` (‏من \`${by}\`) بلا \`fields\`: ` +
          'التعديلُ يُعلَنُ بحقلِه المُسمّى من حقولِ المادة 6، وإعلانٌ عامٌّ رخصةُ إعادةِ كتابةٍ لا تُقبَل (‏XV2-20).',
      });
    }
  }

  const headTexts = fingerprintsById(headEntries);
  /** @type {Map<string, number>} */
  const baseCounts = new Map();
  for (const e of baseEntries) baseCounts.set(e.id, (baseCounts.get(e.id) ?? 0) + 1);

  for (const [id, count] of baseCounts) {
    const now = headTexts.get(id) ?? [];
    if (now.length < count && !allowed.get(id)?.has('remove')) {
      violations.push({
        code: 'PS11/HISTORY-LOST',
        message:
          `مُدخلةُ \`${id}\` على الأساسِ (‏${count}) غائبةٌ عن المرشَّحِ (‏${now.length}) — ` +
          'تغييرٌ يمحو تقدّماً مُثبَتاً. أعِدْها حرفيّاً، أو أعلِنِ الحذفَ في `history_amendments` بمُدخلةٍ جديدة.',
      });
    }
  }
  for (const e of baseEntries) {
    const now = headTexts.get(e.id) ?? [];
    if (now.length === 0) continue; // حُكِمَ عليه فقداً أعلاه.
    if (now.includes(historyFingerprint(e.text))) continue;
    if (allowed.get(e.id)?.has('amend') || restoredRewrites.has(e.id)) continue;
    violations.push({
      code: 'PS12/HISTORY-REWRITTEN',
      message:
        `مُدخلةُ \`${e.id}\` أُعيدَت كتابتُها (‏نصُّها على الأساسِ ليس في المرشَّحِ) — ` +
        'المادة 6: التصحيحُ بمُدخلةٍ جديدةٍ، أو إعلانُ `amend` في `history_amendments`، أو استعادةُ نصِّها السابقِ حرفيّاً في `restored_entries`.',
    });
  }

  for (const ea of fieldAmendments) {
    const targets = headEntries.filter((e) => e.id === ea.id);
    if (targets.length === 0) continue; // غيابُها حُكِمَ عليه فقداً أعلاه.
    const baseForId = baseEntries.filter((e) => e.id === ea.id);
    for (const label of ea.fields) {
      const pattern = fieldLinePattern(label);
      const inBase = baseForId.some((e) =>
        normalizeArabic(e.text)
          .split('\n')
          .some((line) => pattern.test(line)),
      );
      if (inBase) {
        // **إعلانُ حقلٍ موجودٍ سلفاً ليسَ تعديلاً** (‏`XV2-21`، `WL-766`): كانَ يمرُّ فيُتيحُ
        // إضافةَ سطرٍ ثانٍ للحقلِ نفسِه، وهذا تكرارُ حقلٍ في مُدخلةٍ واحدةٍ باسمِ التعديل.
        violations.push({
          code: 'PS16/AMENDMENT-FIELD-PRESENT',
          message:
            `إعلانُ \`amend\` لـ\`${ea.id}\` (‏من \`${ea.by}\`) يُعلِنُ حقل \`${label}\` وهو موجودٌ في المُدخلةِ على الأساسِ — ` +
            'التحقُّقُ من وجودِه لا يُثبِتُ إضافةَ شيء، ويُفتَحُ به بابُ حقلٍ مكرَّرٍ (‏XV2-21).',
        });
        continue;
      }
      const hit = targets.some((e) =>
        normalizeArabic(e.text)
          .split('\n')
          .some((line) => pattern.test(line)),
      );
      if (!hit) {
        violations.push({
          code: 'PS16/AMEND-FIELD-MISSING',
          message:
            `إعلانُ \`amend\` لـ\`${ea.id}\` (‏من \`${ea.by}\`) يُعلِنُ حقل \`${label}\` وهو غائبٌ عن المُدخلةِ في المرشَّحِ — ` +
            'الإعلانُ دعوى، والحقلُ المُعلَنُ يجبُ أن يكونَ في نصِّها.',
        });
        continue;
      }
    }
    // **لا تعديلَ غيرُ مُعلَن:** نصُّ الأساسِ يبقى، والمُضافُ هو الحقولُ المُعلَنةُ وحدَها.
    for (const before of baseForId) {
      const baseLines = entryLines(before.text);
      const fits = targets.filter((e) => preservesOrder(baseLines, entryLines(e.text)).ok);
      if (fits.length === 0) {
        violations.push({
          code: 'PS16/AMEND-UNDECLARED-EDIT',
          message:
            `إعلانُ \`amend\` لـ\`${ea.id}\` لا يحفَظُ نصَّ المُدخلةِ على الأساسِ حرفاً وترتيباً — ` +
            'التعديلُ المُعلَنُ إضافةُ حقولٍ، لا إعادةُ كتابةٍ ولا حذف.',
        });
        continue;
      }
      for (const e of fits) {
        const added = preservesOrder(baseLines, entryLines(e.text)).extra;
        /** @type {Map<string, number>} */
        const perField = new Map();
        for (const line of added) {
          const matched = ea.fields.filter((label) => fieldLinePattern(label).test(line));
          if (matched.length === 0) {
            // **لا استثناءَ لسطرٍ مُزاح** (‏`XV2-19`، `WL-766`): كانَ `^\s{2,}\S` يُعفى فيمرُّ
            // ادعاءُ حالةٍ مُزاحٌ (بمسافتَين أو `\t` أو `\u00A0`) في تاريخٍ مدموجٍ تحتَ اسمِ التعديل.
            violations.push({
              code: 'PS16/AMEND-UNDECLARED-EDIT',
              message:
                `إعلانُ \`amend\` لـ\`${ea.id}\` يُضيفُ سطراً لا يخصُّ حقلَاً مُعلَناً: «${line.slice(0, 90)}…» — ` +
                'كلُّ تعديلٍ يُعلَنُ بحقلِه، وسطرُ الحقلِ يبدأُ من العمودِ الأوّلِ بلا إزاحةٍ ولا استمرار.',
            });
            continue;
          }
          for (const label of matched) perField.set(label, (perField.get(label) ?? 0) + 1);
        }
        for (const [label, n] of perField) {
          if (n > 1) {
            violations.push({
              code: 'PS16/AMEND-FIELD-DUPLICATED',
              message:
                `إعلانُ \`amend\` لـ\`${ea.id}\` يُضيفُ الحقل \`${label}\` ${n} مرّاتٍ — ` +
                'الحقلُ المُعلَنُ يُضافُ مرّةً واحدةً (‏XV2-21)، فلا يُدسُّ ادعاءٌ ثانٍ تحتَ الاسمِ نفسِه.',
            });
          }
        }
      }
    }
  }

  const headLines = new Set(statusRecords(input.headStatus).map((r) => r.line));
  for (const r of statusRecords(input.baseStatus)) {
    if (headLines.has(r.line)) continue;
    if (r.id !== null && allowed.has(r.id)) continue;
    violations.push({
      code: 'PS11/STATUS-HISTORY-LOST',
      message: `سطرُ «آخر تحديث»${r.id === null ? '' : ` لـ\`${r.id}\``} على الأساسِ غائبٌ أو مُعدَّلٌ في المرشَّح: «${r.line.slice(0, 90)}…»`,
    });
  }

  return { violations, amended: [...allowed.keys()] };
}

/**
 * يستخرجُ قسمَ «الملفات المتأثرة» من متنِ مُدخلةٍ: من العنوانِ حتّى العنوانِ التالي.
 *
 * @param {string} body
 * @returns {string | null}
 */
export function affectedFilesSection(body) {
  const lines = String(body).split('\n');
  // ترويسةٌ أو تسميةٌ عريضةٌ في أوّلِ السطرِ وحدَهما — لا ذكرُ القسمِ في نصِّ بندٍ (‏«تُسمّيه «الملفات المتأثرة»»).
  const start = lines.findIndex((line) => {
    const norm = normalizeArabic(line);
    return /^#{2,6}\s+الملفات المتأثرة/u.test(norm) || /^(?:-\s+)?\*\*الملفات المتأثرة/u.test(norm);
  });
  if (start === -1) return null;
  /** @type {string[]} */
  const out = [];
  const first = lines[start] ?? '';
  // صيغةُ السطرِ الواحدِ: «**الملفات المتأثرة:** `a` · `b`».
  if (!/^#{2,6}\s/u.test(first)) out.push(first);
  for (const line of lines.slice(start + 1)) {
    if (/^#{2,6}\s/u.test(line) || /^---\s*$/u.test(line)) break;
    if (/^\*\*[^*]+:?\*\*/u.test(line) && !/الملفات المتأثرة/u.test(normalizeArabic(line))) break;
    out.push(line);
  }
  return out.join('\n');
}

/**
 * يستخرجُ المساراتِ المُعلَنةَ في قسمٍ: كلُّ رمزٍ بينَ علامتَيْ كودٍ يُشبِهُ مساراً
 * (‏فيه `/` أو امتدادٌ، بلا فراغٍ) — بادئةُ مجلّدٍ إن انتهى بـ`/`، ونمطٌ إن حوى `*`.
 *
 * **ملفٌّ جذريٌّ بلا امتداد (‏`WL-774`):** رمزٌ عارٍ بلا `/` ولا امتدادٍ (‏`CODEOWNERS`، `LICENSE`)
 * لا يُشبِهُ مساراً بهذا التعريف، فكانَ الطلبُ الذي يمسُّه مرفوضاً بـ`PS4` أبداً وإن سمّاه
 * (‏انكشفَ في `#37`، تشغيل `52202917033`). فيُقبَلُ مساراً **إن طابقَ حرفيّاً** ملفّاً في
 * `exactFiles` (‏ملفّاتُ الفرق) وحدَه — فلا يغطّي إلّا نفسَه، ولا يصيرُ ذكرُ `main` أو `RISK-0054`
 * ادّعاءً. **حدٌّ معلَن:** تسميةُ ملفٍّ جذريٍّ بلا امتدادٍ لم يتغيَّرْ لا تُلتقَطُ `PS5` (‏كما قبلُ).
 *
 * @param {string} section
 * @param {Iterable<string>} [exactFiles]
 * @returns {string[]}
 */
export function declaredPaths(section, exactFiles = []) {
  const exact = new Set(exactFiles);
  /** @type {string[]} */
  const out = [];
  for (const match of String(section).matchAll(/`([^`\s]+)`/gu)) {
    const token = String(match[1]);
    if (/^[\w.-]+$/u.test(token) && !token.includes('/') && exact.has(token)) {
      out.push(token);
      continue;
    }
    if (
      /^[\w.*-][\w./*@+-]*$/u.test(token) &&
      (token.includes('/') || /\.[A-Za-z][A-Za-z0-9]*$/u.test(token))
    ) {
      // لا معرِّفُ مُدخلةٍ ولا رقمُ إصدارٍ (‏`v0.65.0`) ولا رقم.
      if (!/^WL-\d{3}$/u.test(token) && !/^v?\d/u.test(token)) out.push(token);
    }
  }
  return [...new Set(out)];
}

/**
 * هل يغطّي مسارٌ مُعلَنٌ ملفّاً متغيِّراً؟ تطابقٌ تامٌّ، أو بادئةُ مجلّدٍ، أو نمط.
 *
 * @param {string} declared
 * @param {string} filePath
 * @returns {boolean}
 */
export function covers(declared, filePath) {
  if (declared === filePath) return true;
  if (declared.endsWith('/')) return filePath.startsWith(declared);
  if (declared.includes('*')) return globToRegExp(declared).test(filePath);
  return false;
}

/**
 * خلايا صفِّ جدولِ Markdown **بتعريفِ `R4` في `guard:doc-counts`** (‏`WL-219`/`WL-220`): ما بينَ
 * علامتَيْ كودٍ لا يُقسَمُ — فـ`|` أو `\|` داخلَ `` `…` `` جزءٌ من الخليّةِ لا فاصلٌ. والنصُّ داخلَ
 * الكودِ يُعادُ كما هو، فالخليّةُ المُعادةُ هي ما كُتِبَ حرفاً.
 *
 * **علّتُه (‏`DOC-31`):** كانَ `parseDebtRows` يقسمُ على كلِّ `|`، و`R4` يقسمُ بعدَ نزعِ الكود؛
 * فللمشروعِ تعريفانِ للخليّةِ يفترقانِ في كلِّ صفٍّ فيه `|` داخلَ كودٍ. فصفُّ `DOC-30` (‏`\|\|`
 * في الوصف) قُرِئَ ستَّ خلايا والترويسةُ أربعٌ، فعرضَ `docs/HANDOFF.md` نصّاً من وصفِه مالكاً.
 *
 * **حدٌّ معلَنٌ:** هذا تعريفُ `R4` لا تعريفُ GFM — GitHub يقسمُ على `|` غيرِ المُهرَّبِ ولو داخلَ
 * الكود. والتوفيقُ بينهما قيدٌ في صفِّ `DOC-31` لا يُحسَمُ هنا (‏طفرتا `M6`/`M8` تُثبِتانِ تعريفَ `R4`).
 *
 * @param {string} line صفٌّ يبدأُ بـ`|`.
 * @returns {string[]} الخلايا بلا الحدَّينِ الخارجيَّينِ، مُشذَّبةً.
 */
export function splitTableCells(line) {
  /** @type {string[]} */
  const spans = [];
  const masked = String(line).replace(/`[^`]*`/gu, (span) => {
    spans.push(span);
    return `\uE000${spans.length - 1}\uE000`;
  });
  return masked
    .split('|')
    .slice(1, -1)
    .map((cell) => cell.replace(/\uE000(\d+)\uE000/gu, (_, n) => spans[Number(n)] ?? '').trim());
}

/**
 * يقرأُ صفوفَ سجلِّ الديونِ **من جداولِه المُعرَّفةِ بترويستِها** (‏أوّلُ خليّةٍ «المعرِّف»):
 * المعرِّفُ، والقسمُ، والمالكُ من عمودِ «مَن» إن وُجِدَ (‏وإلّا آخرُ عمودٍ، أو «مالك» في قسمِ
 * ما يُرفَعُ إلى المالك)، و**علامةُ إغلاقٍ صريحةٌ** — معرِّفٌ مشطوبٌ أو 🟢 **في خليّةِ المعرِّفِ**
 * وحدَها (‏`DOC-30`): كانَ القديمُ يَفحَصُ السطرَ كلَّه فَيَحكُمُ بالإغلاقِ من رمزٍ في الوصفِ.
 *
 * **حدٌّ معلَنٌ (‏`DOC-23`):** السجلُّ لا يوحِّدُ علامةَ الإغلاقِ — بعضُ الصفوفِ المُغلَقةِ تُشطَبُ
 * معاييرُها لا معرِّفُها. فغيابُ العلامةِ **لا يعني أنّ الدَّينَ مفتوحٌ**؛ يعني أنّ الصفَّ لا يُعلِنُ
 * إغلاقَه بعلامة. ولذلك لا تقولُ هذه الدالّةُ «مفتوح».
 *
 * **حدٌّ معلَنٌ (‏`DOC-30`):** علامةُ الإغلاقِ تُقرأُ من خليّةِ المعرِّفِ وحدَها لا من السطرِ كلِّه —
 * رمزُ الإغلاقِ (‏`🟢`) في الوصفِ أو أيِّ خليّةٍ أخرى لا يُغلِقُ الصفَّ.
 *
 * **والخليّةُ (‏`DOC-31`):** تُقسَمُ بـ`splitTableCells` — `|` داخلَ كودٍ لا يُقسَم.
 *
 * @param {string} text
 * @returns {DebtRow[]}
 */
export function parseDebtRows(text) {
  /** @type {DebtRow[]} */
  const rows = [];
  const lines = String(text).split('\n');
  let section = '';
  /** @type {number | null} */
  let ownerColumn = null;
  let inTable = false;
  let ownerSection = false;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    if (/^#{1,6}\s/u.test(line)) {
      section = line.replace(/^#+\s*/u, '').trim();
      inTable = false;
      continue;
    }
    if (!line.startsWith('|')) {
      inTable = false;
      continue;
    }
    // ‏`DOC-31` (‏`WL-342`): الخليّةُ بتعريفِ `R4` في `guard:doc-counts` لا بقسمةٍ ساذجة.
    const cells = splitTableCells(line);
    const next = lines[i + 1] ?? '';
    if (/^\|\s*-{3}/u.test(next)) {
      inTable = normalizeArabic(cells[0] ?? '') === 'المعرف';
      const who = cells.findIndex((c) => normalizeArabic(c) === 'من');
      ownerColumn = who === -1 ? null : who;
      ownerSection = /المالك/u.test(normalizeArabic(section));
      i += 1;
      continue;
    }
    if (!inTable) continue;
    // ‏`DOC-29` (‏`WL-338`): المعرِّفُ قد يحملُ نقطةً (‏`M11.04-F05`) كما يحملُ `-` و`/` —
    // كانَ النمطُ بلا نقطةٍ فتسقطُ صفوفُ `M11.04-*` من الملخّصِ كلِّه بصمت.
    const match = /^(~~)?`([A-Z][A-Z0-9]*(?:[-/.][A-Za-z0-9]+)*)`(~~)?/u.exec(cells[0] ?? '');
    if (match === null) continue;
    const last = cells[cells.length - 1] ?? '';
    // صفٌّ يضعُ مالكَه في آخرِ خليّةٍ قصيرةٍ يُقرأُ كما كتبَه، ولو خالفَ ترويسةَ قسمِه.
    const owner =
      ownerColumn !== null
        ? (cells[ownerColumn] ?? '')
        : last.length <= 40
          ? last
          : ownerSection
            ? 'مالك'
            : last;
    rows.push({
      id: String(match[2]),
      // ‏`DOC-30` (‏`WL-340`): علامةُ الإغلاقِ تُقرأُ من خليّةِ المعرِّفِ وحدَها لا من السطرِ كلِّه —
      // كانَ `line.includes(…)` يَحكُمُ بالإغلاقِ من رمزٍ في الوصفِ أو أيِّ خليّةٍ أخرى.
      closed: match[1] === '~~' || (cells[0] ?? '').includes('🟢'),
      owner,
      line,
      section,
    });
  }
  return rows;
}

/**
 * معرِّفاتُ الديونِ المذكورةُ في عنوانِ مُدخلةٍ (‏بينَ علامتَيْ كودٍ، ولها صفٌّ في السجلّ).
 *
 * @param {string} title
 * @param {readonly DebtRow[]} rows
 * @returns {string[]}
 */
export function debtIdsInTitle(title, rows) {
  const known = new Set(rows.map((row) => row.id));
  /** @type {string[]} */
  const out = [];
  for (const match of String(title).matchAll(/`([^`]+)`/gu)) {
    const token = String(match[1]);
    if (known.has(token)) out.push(token);
  }
  return [...new Set(out)];
}

/**
 * إعلاناتُ «غيرُ متأثِّرٍ» في متنِ مُدخلةٍ: `غير متأثر: \`path\` — سببٌ` (‏السببُ عشرةُ أحرفٍ فأكثر).
 *
 * @param {string} body
 * @returns {Map<string, string>}
 */
export function unaffectedDeclarations(body) {
  /** @type {Map<string, string>} */
  const out = new Map();
  for (const line of normalizeArabic(body).split('\n')) {
    const match = /غير متأثر\S*\s*:?\s*`([^`]+)`\s*[—–-]+\s*(.+)$/u.exec(line);
    if (match === null) continue;
    const reason = String(match[2]).trim();
    if (reason.length >= 10) out.set(String(match[1]), reason);
  }
  return out;
}

/**
 * الحكمُ على حزمةِ تغييرٍ واحدةٍ (‏الفرقُ بينَ الأساسِ والرأس).
 *
 * القواعدُ — ولكلٍّ رمزٌ يُطبَعُ في الرفضِ:
 *   - `PS1/MISSING`: ملفُّ ذاكرةٍ مُعلَنٌ (‏غيرُ نمطٍ) غائبٌ عن الرأس.
 *   - `PS2/NO-RECORD`: تغييرٌ تنفيذيٌّ أو تغييرُ ذاكرةٍ **بلا مُدخلةِ سجلٍّ جديدةٍ** في الحزمةِ نفسِها.
 *   - `PS3/STATUS-STALE`: تغييرٌ حاملٌ للحالةِ ولوحةُ الحالةِ لم تُحدَّثْ في الحزمة.
 *   - `PS4/UNRECORDED-FILE`: ملفٌّ تنفيذيٌّ أو ذاكرةٌ تغيَّرَ ولا تُسمّيه «الملفات المتأثرة».
 *   - `PS5/PHANTOM-CLAIM`: مسارٌ تُسمّيه «الملفات المتأثرة» ولا أثرَ له في الفرق.
 *   - `PS6/NO-AFFECTED-SECTION`: مُدخلةٌ جديدةٌ بلا قسمِ «الملفات المتأثرة».
 *   - `PS7/DEBT-ROW-STALE`: دَينٌ في عنوانِ المُدخلةِ وصفُّه لا يذكرُها (‏الحالُ «معلَّقٌ» والعملُ تمّ).
 *   - (‏`PS10/RESTORE-*` يُصدِرُها `verifyRestorations`: مُدخلةٌ مُستعادةٌ تُستثنى من هذه القواعدِ
 *     بشرطِ مطابقتِها نصَّها في سلفٍ للأساسِ وإعلانِها بمُدخلةٍ جديدة.)
 *   - `PS8/AFFECTED-DOC-STALE`: وثيقةُ ذاكرةٍ يتأثّرُ ما تصفُه ولم تُحدَّثْ ولم يُعلَنْ أنّها غيرُ متأثّرة.
 *
 * @param {{
 *   manifest: ProjectStateManifest,
 *   changed: readonly ChangedFile[],
 *   headExists: (path: string) => boolean,
 *   baseWorkLog: string,
 *   headWorkLog: string,
 *   headDebtRegister: string,
 *   restored?: ReadonlySet<string>,
 * }} input
 * @returns {{ violations: Violation[], triggered: boolean, executive: string[], memory: string[], newEntries: string[] }}
 */
export function evaluateProjectState(input) {
  const { manifest, changed } = input;
  /** @type {Violation[]} */
  const violations = [];

  for (const entry of manifest.memory) {
    if (!entry.path.includes('*') && !input.headExists(entry.path)) {
      violations.push({
        code: 'PS1/MISSING',
        message: `ملفُّ الذاكرةِ \`${entry.path}\` (${entry.role ?? 'بلا دور'}) غائبٌ عن الشجرة.`,
      });
    }
  }

  const executive = changed
    .filter((f) => classifyPath(f.path, manifest) === 'executive')
    .map((f) => f.path);
  const memory = changed
    .filter((f) => classifyPath(f.path, manifest) === 'memory')
    .map((f) => f.path);
  // تغييرٌ في سجلِّ الأعمالِ وحدَه أو في المولَّداتِ وحدَها لا يُطلِقُ القاعدةَ: هو القيدُ نفسُه.
  const memoryBeyondRecords = memory.filter((p) => !manifest.selfRecords.includes(p));
  const triggered = executive.length > 0 || memoryBeyondRecords.length > 0;
  // المُستعادةُ المُتحقَّقةُ (‏`verifyRestorations`) ليست عملاً جديداً: قُيِّدَت يومَ عُمِلَت.
  const restored = input.restored ?? new Set();
  const entries = newWorkLogEntries(input.baseWorkLog, input.headWorkLog).filter(
    (e) => !restored.has(e.id),
  );

  if (!triggered) {
    return { violations, triggered, executive, memory, newEntries: entries.map((e) => e.id) };
  }

  if (entries.length === 0) {
    const sample = [...executive, ...memoryBeyondRecords]
      .slice(0, 8)
      .map((p) => `\`${p}\``)
      .join(' · ');
    violations.push({
      code: 'PS2/NO-RECORD',
      message:
        `تغييرٌ حاملٌ للحالةِ بلا مُدخلةٍ جديدةٍ في \`${manifest.workLog}\` في الحزمةِ نفسِها: ${sample}` +
        (executive.length + memoryBeyondRecords.length > 8 ? ' …' : '') +
        ' — **لا يُدفَعُ الكودُ وحدَه ولا يُؤجَّلُ قيدُه إلى دفعةٍ لاحقة.**',
    });
  }

  if (!memory.includes(manifest.status)) {
    violations.push({
      code: 'PS3/STATUS-STALE',
      message: `تغييرٌ حاملٌ للحالةِ و\`${manifest.status}\` لم يُحدَّثْ في الحزمةِ نفسِها (‏سطرُ «آخر تحديث» بالمُدخلةِ الجديدة).`,
    });
  }

  if (entries.length > 0) {
    /** @type {string[]} */
    const declared = [];
    for (const entry of entries) {
      const section = affectedFilesSection(entry.body);
      if (section === null) {
        violations.push({
          code: 'PS6/NO-AFFECTED-SECTION',
          message: `المُدخلةُ ${entry.id} بلا قسمِ «الملفات المتأثرة» — قالبُ المادة 6 يَشترطُه.`,
        });
        continue;
      }
      declared.push(
        ...declaredPaths(
          section,
          changed.map((f) => f.path),
        ),
      );
    }

    const mustCover = [...executive, ...memoryBeyondRecords];
    for (const file of mustCover) {
      if (!declared.some((d) => covers(d, file))) {
        violations.push({
          code: 'PS4/UNRECORDED-FILE',
          message: `\`${file}\` تغيَّرَ ولا تُسمّيه «الملفات المتأثرة» في ${entries.map((e) => e.id).join('/')}.`,
        });
      }
    }
    const allChanged = changed.map((f) => f.path);
    for (const d of new Set(declared)) {
      if (!allChanged.some((file) => covers(d, file))) {
        violations.push({
          code: 'PS5/PHANTOM-CLAIM',
          message: `«الملفات المتأثرة» تُسمّي \`${d}\` ولا أثرَ له في الفرقِ — ادّعاءُ تنفيذٍ بلا أثر.`,
        });
      }
    }

    const rows = parseDebtRows(input.headDebtRegister);
    for (const entry of entries) {
      for (const id of debtIdsInTitle(entry.title, rows)) {
        const row = rows.find((r) => r.id === id);
        if (row !== undefined && !row.line.includes(entry.id)) {
          violations.push({
            code: 'PS7/DEBT-ROW-STALE',
            message: `المُدخلةُ ${entry.id} عن \`${id}\` وصفُّه في \`${manifest.debtRegister}\` لا يذكرُها — السجلُّ يصفُ حالاً قبلَ العمل.`,
          });
        }
      }
    }

    /** @type {Map<string, string>} */
    const unaffected = new Map();
    for (const entry of entries) {
      for (const [k, v] of unaffectedDeclarations(entry.body)) unaffected.set(k, v);
    }
    for (const doc of manifest.memory) {
      if (doc.affectedBy === undefined || doc.affectedBy.length === 0) continue;
      const triggers = executive.filter((file) => matchesAny(file, doc.affectedBy ?? []));
      if (triggers.length === 0) continue;
      if (memory.includes(doc.path) || unaffected.has(doc.path)) continue;
      violations.push({
        code: 'PS8/AFFECTED-DOC-STALE',
        message:
          `\`${doc.path}\` يصفُ ما تغيَّرَ (${triggers
            .slice(0, 3)
            .map((t) => `\`${t}\``)
            .join(' · ')}) ولم يُحدَّثْ — ` +
          `حدِّثْه، أو أعلِنْ في المُدخلةِ: «غيرُ متأثِّرٍ: \`${doc.path}\` — السبب».`,
      });
    }
  }

  return { violations, triggered, executive, memory, newEntries: entries.map((e) => e.id) };
}

const ASCII_PUNCT = /[!-/:-@[-`{-~]/u;

/**
 * يُقطِّعُ النصَّ وحداتٍ سطريّةً بدلالةِ CommonMark لما يعنينا (‏`DOC-32`، `WL-619`): الهروبُ `\\x` لعلامةِ ترقيمٍ
 * وحدةٌ واحدة؛ وسلسلةُ backtick بطولِ `k` تفتحُ كوداً **لا يُغلِقُه إلّا** أوّلُ سلسلةٍ بعدَها بطولِ `k` نفسِه
 * (‏ولا هروبَ داخلَ الكود)، وإلّا فهي حرفيّة؛ وسلسلةُ `*` وحدةٌ لا تُقسَم.
 * @param {string} text
 * @returns {Array<{ kind: 'text' | 'escape' | 'code' | 'ticks' | 'stars', start: number, end: number, k?: number, inner?: number, close?: number }>}
 */
export function tokenizeInline(text) {
  /** @type {Array<{ kind: 'text' | 'escape' | 'code' | 'ticks' | 'stars', start: number, end: number, k?: number, inner?: number, close?: number }>} */
  const out = [];
  const runEnd = (/** @type {number} */ i, /** @type {string} */ ch) => {
    let j = i;
    while (text[j] === ch) j += 1;
    return j;
  };
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '\\' && i + 1 < text.length && ASCII_PUNCT.test(text[i + 1] ?? '')) {
      out.push({ kind: 'escape', start: i, end: i + 2 });
      i += 2;
    } else if (ch === '`') {
      const j = runEnd(i, '`');
      const k = j - i;
      let m = j;
      let close = -1;
      while (m < text.length) {
        if (text[m] !== '`') {
          m += 1;
          continue;
        }
        const e = runEnd(m, '`');
        if (e - m === k) {
          close = m;
          break;
        }
        m = e;
      }
      if (close === -1) {
        out.push({ kind: 'ticks', start: i, end: j, k });
        i = j;
      } else {
        out.push({ kind: 'code', start: i, end: close + k, k, inner: j, close });
        i = close + k;
      }
    } else if (ch === '*') {
      const j = runEnd(i, '*');
      out.push({ kind: 'stars', start: i, end: j });
      i = j;
    } else {
      let j = i + 1;
      while (j < text.length && !'\\`*'.includes(text[j] ?? '')) j += 1;
      out.push({ kind: 'text', start: i, end: j });
      i = j;
    }
  }
  return out;
}

const commonMark = new CommonMarkParser();

/**
 * ‏`DOC-32` (‏`WL-649`، P4 ومراجعة D1): ما يُقَصُّ يُعرَضُ **سطريّاً** — خليّةُ جدولٍ في §1 أو بعدَ نصٍّ في سطرِ قائمة — فعلامةُ
 * بدايةِ كتلةٍ (‏`#`، `>`، `- `، `1.`، سياجُ كود، كتلةُ HTML) تُعرَضُ هناك حرفاً أو HTML سطريّاً. ومحلِّلُ مستندٍ كاملٍ يقرؤها كتلة:
 * سياجٌ في أوّلِ العنوانِ جعلَ الظاهرَ كوداً كتليّاً فارغاً، وتعليقُ HTML في أوّلِه جعلَه كتلةَ HTML بلا نصّ. يُسبَقُ المصدرُ
 * للقياسِ وحدَه بفراغٍ غيرِ منكسر (‏U+00A0): ليس فراغاً بادئاً عندَ CommonMark فلا تبدأُ كتلة، وهو «فراغُ يونيكود» في قواعدِ
 * التوكيد كبدايةِ السطر — ثمّ يُحذَفُ من الملمح. **`cell`:** في خليّةِ جدولِ GFM يصيرُ `\|` حرفَ `|` قبلَ التحليلِ السطريّ
 * (‏حتى داخلَ الكود)، والعنوانُ يُهرَّبُ `|`ه قبلَ القصّ.
 */
const INLINE_SENTINEL = '\u00a0';

/** @typedef {{ cell?: boolean }} ClipContext */

/** رمزٌ (‏ما بينَ فراغَين) يربطُه GitHub آليّاً أو قد يربطُه إن قُصَّ: بريدٌ و`mailto:` و`https?://` و`www.` (‏و`:` عامّةً). */
const LINKISH = /[@:]|www\./u;

/**
 * ‏`DOC-32` (‏`WL-649`): ما يجعلُ مرشَّحاً أميناً في CommonMark غيرَ أمينٍ حينَ يعرضُه GitHub (‏GFM) — **رفضٌ محافظ لا نمذجة**:
 * (١) `<` — HTML خامٌّ يُفتَحُ ولا يُغلَق؛ (٢) أيُّ `~` — GFM يشطبُ بـ`~` و`~~` بقواعدِ جوارٍ لا يعرفُها CommonMark؛ (٣) قطعٌ
 * داخلَ رمزٍ فيه `@` أو `:` أو `www.` — GitHub يربطُ البادئةَ إلى **هدفٍ آخر** (‏مقيس: `see https://example.` ⇒
 * ‏`href="https://example"`، و`foo@example.c` ⇒ ‏`mailto:foo@example.c`). المرشَّحُ الخطِرُ يُرفَضُ فيأخذُ الاحتياط.
 * @param {string} orig @param {string} candidate @param {number} cut
 * @returns {boolean}
 */
export function gfmHazard(orig, candidate, cut) {
  if (/[<~]/u.test(candidate)) return true;
  if (
    cut <= 0 ||
    cut >= orig.length ||
    /\s/u.test(orig[cut - 1] ?? ' ') ||
    /\s/u.test(orig[cut] ?? ' ')
  )
    return false;
  let i = cut;
  while (i > 0 && !/\s/u.test(orig[i - 1] ?? ' ')) i -= 1;
  let j = cut;
  while (j < orig.length && !/\s/u.test(orig[j] ?? ' ')) j += 1;
  return LINKISH.test(orig.slice(i, j));
}

/**
 * ‏`DOC-32` (‏`WL-620`): ما يراه القارئ — حرفاً حرفاً — بمحلِّلِ CommonMark الحقيقيّ (‏`commonmark`، لا تقليد).
 * لكلِّ حرفٍ ظاهرٍ وسمُ تنسيقِه: ‏`s` غامق، `e` مائل، `l` رابط، `i` صورة، `c` كود، `h` HTML خامّ — مجموعةً مرتّبة
 * (‏`***x***` يُعرَضُ غامقاً مائلاً أيّاً كانَ ترتيبُ التداخل). الكتلُ (‏فقرة، عنوان…) لا تُوسَم.
 * @param {string} md @param {ClipContext} [ctx]
 * @returns {{ text: string[], fmt: string[] }}
 */
export function markdownProfile(md, ctx = {}) {
  /** @type {string[]} */
  const text = [];
  /** @type {string[]} */
  const fmt = [];
  /** @type {string[]} */
  const chain = [];
  const tags = /** @type {Record<string, string>} */ ({
    strong: 's',
    emph: 'e',
    link: 'l',
    image: 'i',
  });
  const src = (ctx.cell === true ? md.replace(/\\\|/gu, '|') : md).replace(/^[ \t]+/u, '');
  const walker = commonMark.parse(INLINE_SENTINEL + src).walker();
  for (let ev = walker.next(); ev; ev = walker.next()) {
    const node = ev.node;
    const tag = tags[node.type];
    if (tag !== undefined) {
      if (ev.entering) chain.push(tag);
      else chain.pop();
      continue;
    }
    if (!ev.entering) continue;
    /** @type {string | null} */
    let lit = null;
    let own = '';
    if (node.type === 'text') lit = node.literal;
    else if (node.type === 'code') [lit, own] = [node.literal, 'c'];
    else if (node.type === 'html_inline') [lit, own] = [node.literal, 'h'];
    else if (node.type === 'softbreak' || node.type === 'linebreak') lit = ' ';
    if (lit === null) continue;
    const f = [...chain, own].filter(Boolean).sort().join('');
    for (const ch of lit) {
      text.push(ch);
      fmt.push(f);
    }
  }
  // ‏الحارسُ السطريُّ (‏U+00A0) أوّلُ حرفٍ ظاهرٍ دائماً — يُحذَفُ فلا يدخلُ المقارنة.
  if (text[0] === INLINE_SENTINEL) {
    text.shift();
    fmt.shift();
  }
  return { text, fmt };
}

/**
 * ‏`DOC-32`: هل `clip` قصٌّ أمينٌ لـ`orig`؟ ما يظهرُ من `clip` بادئةٌ لما يظهرُ من `orig` حرفاً حرفاً **بالتنسيقِ نفسِه**
 * (‏`exact`) أو بتنسيقٍ لا يزيدُ عليه (‏`subset` — مسارُ الاحتياطِ وحدَه). علامةٌ يتيمةٌ تظهرُ حرفاً (‏`*` أو backtick)
 * لم يكن في الأصلِ هناك، وتوكيدٌ مزاوَجٌ خطأً يُبدِّلُ وسمَ الحرف — فكلاهما يُسقِطُ الفحص.
 * @param {string} orig @param {string} clip @param {'exact' | 'subset'} [mode] @param {ClipContext} [ctx]
 * @returns {boolean}
 */
export function clipIsFaithful(orig, clip, mode = 'exact', ctx = {}) {
  const o = markdownProfile(orig, ctx);
  const c = markdownProfile(clip, ctx);
  if (c.text.length > o.text.length) return false;
  for (let i = 0; i < c.text.length; i += 1) {
    if (c.text[i] !== o.text[i]) return false;
    const cf = c.fmt[i] ?? '';
    const of = o.fmt[i] ?? '';
    if (mode === 'exact' ? cf !== of : ![...cf].every((t) => of.includes(t))) return false;
  }
  return true;
}

/**
 * بادئةُ المصدرِ عندَ `cut` بلا قسمِ هروبٍ ولا سلسلةٍ ولا زوجٍ بديل؛ والقصُّ داخلَ كودٍ يُغلِقُه بطولِ محدِّدِه (‏`WL-619`).
 * @param {string} text @param {number} at
 * @returns {{ prefix: string, guess: string }} البادئةُ وتخمينُ مُغلِقاتِ التوكيد (‏يُتحقَّقُ منه لاحقاً).
 */
function clipPrefix(text, at) {
  const hi = text.charCodeAt(at - 1);
  const cut = hi >= 0xd800 && hi <= 0xdbff ? at - 1 : at;
  let s = '';
  /** @type {string[]} */
  const stack = [];
  const toggle = (/** @type {string} */ d) => {
    if (stack[stack.length - 1] === d) stack.pop();
    else stack.push(d);
  };
  for (const t of tokenizeInline(text)) {
    if (t.end <= cut) {
      s += text.slice(t.start, t.end);
      if (t.kind === 'stars') {
        let len = t.end - t.start;
        for (; len >= 2; len -= 2) toggle('**');
        if (len === 1) toggle('*');
      }
      continue;
    }
    if (t.kind === 'text') s += text.slice(t.start, cut);
    else if (t.kind === 'code' && t.inner !== undefined && t.close !== undefined && cut > t.inner) {
      const inner = text.slice(t.inner, Math.min(cut, t.close)).replace(/`+$/u, '');
      if (inner.trim() !== '') s += text.slice(t.start, t.inner) + inner + '`'.repeat(t.k ?? 1);
    }
    break;
  }
  return { prefix: s.replace(/[\s\\]+$/u, ''), guess: stack.reverse().join('') };
}

/**
 * ‏`DOC-32`: ذيلٌ مليءٌ بالمُغلِقات. القصُّ «مُغلَقٌ» إن لم يتغيَّرْ عرضُ حروفِه بإلحاقِه — فلا تبقى فيه علامةٌ حرفيّةٌ
 * يتيمةٌ (‏`**` أو backtick) تُزاوِجُ ما يأتي بعدَها في الخليّةِ نفسِها (‏`…` أو نصُّ عمودٍ مُلصَق).
 */
const CLOSURE_PROBE = ' x* x** x*** x` x`` x```';

/** @param {string} clip @param {ClipContext} [ctx] @returns {boolean} */
export function clipIsClosed(clip, ctx = {}) {
  const a = markdownProfile(clip, ctx);
  const b = markdownProfile(clip + CLOSURE_PROBE, ctx);
  return a.text.every((ch, i) => b.text[i] === ch && b.fmt[i] === a.fmt[i]);
}

/** مُغلِقاتُ التوكيدِ المُجرَّبةُ بعدَ التخمين (‏عمقُ تداخلٍ حتى ثلاثة: ‏`*` و`**` و`***`…). */
const CLOSERS = ['', '*', '**', '***', '****', '*****', '******'];

/**
 * يقصُّ النصَّ عندَ `n` تقريباً ويُبقيه Markdown أميناً (‏`DOC-32`؛ `WL-618` ثمّ `WL-619` ثمّ `WL-620`).
 * ‏`WL-619` أصلحَ الكودَ والهروبَ والأزواجَ البديلة، وبقيَ التوكيدُ تبديلاً ساذجاً (‏`***x***` والتداخلُ و`*`
 * داخلَ الكلمة) — فالآن **كلُّ مرشَّحٍ يُحكَمُ عليه بمحلِّلِ CommonMark** (‏`clipIsFaithful`، تطابقٌ تامّ): البادئةُ
 * الآمنة + تخمينُ المُغلِقات، ثمّ المُغلِقاتُ الأخرى؛ فإن لم يصحَّ شيءٌ رجعَ القصُّ حرفاً حرفاً. ولا يُعادُ نصٌّ لم يجتزْه.
 * والمرشَّحُ يجبُ أن يكونَ **مُغلَقاً** (‏`clipIsClosed`): لا علامةَ حرفيّةً يتيمةً تُزاوِجُ ما يُلصَقُ بعدَه.
 * **الاحتياط** (‏إن لم تصحَّ بادئةٌ في نصفِ الحدِّ الأخير): النصُّ الظاهرُ مُطبَّعَ الفراغِ مُهرَّباً بلا تنسيق، بطولٍ ≤ `n`
 * (‏`clipFallback`) — يُسقِطُ تنسيقاً ولا يُضيفُه. وفي المسارِ الرئيسيّ قد يزيدُ الناتجُ على `n` بطولِ المُغلِقاتِ وحدَها.
 * @param {string} text @param {number} n @param {ClipContext} [ctx]
 * @returns {string}
 */
export function clipMarkdown(text, n, ctx = {}) {
  if (text.length <= n) return text;
  // ‏لا يُرجَعُ أكثرَ من نصفِ الحدّ: بادئةٌ أمينةٌ أقصرُ (‏حتى «**» حرفيّةً) أسوأُ من الاحتياطِ المُهرَّب.
  for (let cut = n; cut > 0 && cut * 2 >= n; cut -= 1) {
    const { prefix, guess } = clipPrefix(text, cut);
    if (prefix === '') continue;
    for (const closers of [guess, ...CLOSERS.filter((c) => c !== guess)]) {
      const candidate = prefix + closers;
      if (
        markdownProfile(candidate, ctx).text.length > 0 &&
        clipIsFaithful(text, candidate, 'exact', ctx) &&
        clipIsClosed(candidate, ctx) &&
        !gfmHazard(text, candidate, cut)
      )
        return candidate;
    }
  }
  return clipFallback(text, n, ctx);
}

/**
 * ‏`DOC-32` (‏`WL-630`): النصُّ الظاهرُ مُطبَّعَ الفراغ — كلُّ سلسلةِ فراغٍ (‏ومنها سطرٌ جديدٌ من HTML خامٍّ أو كسرُ سطرٍ
 * صلب) فراغٌ واحد، ولا فراغَ في الطرفَين. هو ما يَعِدُ به الاحتياط.
 * ‏`WL-649`: وسومُ HTML الخامُّ (‏`h`) لا تُرى فلا تدخلُه.
 * @param {string} md @param {ClipContext} [ctx]
 * @returns {string}
 */
export function visibleNormalized(md, ctx = {}) {
  const p = markdownProfile(md, ctx);
  return p.text
    .filter((_, i) => !(p.fmt[i] ?? '').includes('h'))
    .join('')
    .replace(/\s+/gu, ' ')
    .trim();
}

/**
 * ‏`DOC-32` (‏`WL-630`، من مراجعةِ 2026-11-28): الاحتياطُ بعقدٍ مفحوص — كانَ يُهرِّبُ `n` حرفاً ظاهراً فيبلغُ الطولُ
 * نحوَ `2n`، وينسخُ سطراً جديداً خامّاً (‏يكسرُ خليّةَ الجدول)، ويبدأُ بفراغٍ يبتلعُه العرض. الآن: **الطولُ ≤ `n`**،
 * سطرٌ واحد، وما يظهرُ منه بادئةٌ لـ`visibleNormalized(text)` بلا تنسيق. فارغٌ فقط إن كانَ `n` أقلَّ من طولِ
 * أوّلِ حرفٍ مُهرَّب (‏`n = 1` وأوّلُه علامةُ ترقيم) — والمستدعي يضعُ `—`.
 * ‏`WL-649` (‏مراجعة D2–D4): **يقفُ قبلَ أوّلِ `~`** — شطبُ GFM يُسقِطُ المحدِّدَ أو يُبقيه بقواعدِ جوارٍ لا يعرفُها CommonMark،
 * وما قبلَ أوّلِ `~` ظاهرٌ كما هو في الحالَين؛ و**لا يقطعُ رمزاً فيه `@`** (‏الهروبُ لا يمنعُ ربطَ البريدِ في GFM، فبادئتُه تُربَطُ
 * إلى هدفٍ آخر) — يتراجعُ إلى أوّلِه.
 * @param {string} text @param {number} n @param {ClipContext} [ctx]
 * @returns {string}
 */
export function clipFallback(text, n, ctx = {}) {
  const all = [...visibleNormalized(text, ctx)];
  const tilde = all.indexOf('~');
  const vis = tilde < 0 ? all : all.slice(0, tilde);
  let k = 0;
  let len = 0;
  for (; k < vis.length; k += 1) {
    const ch = /** @type {string} */ (vis[k]);
    const piece = /[!-/:-@[-`{-~]/u.test(ch) ? 2 : ch.length;
    if (len + piece > n) break;
    len += piece;
  }
  if (k > 0 && k < all.length && all[k] !== ' ' && all[k - 1] !== ' ') {
    let i = k;
    while (i > 0 && all[i - 1] !== ' ') i -= 1;
    let j = k;
    while (j < all.length && all[j] !== ' ') j += 1;
    if (all.slice(i, j).includes('@')) k = i;
  }
  return vis
    .slice(0, k)
    .map((ch) => (/[!-/:-@[-`{-~]/u.test(ch) ? `\\${ch}` : ch))
    .join('')
    .trimEnd();
}

/**
 * دمجٌ مُعلَنٌ في `config/merge-status.yaml` (‏`WL-698`، `DOC-35`): مُدخلةٌ ⇒ طلبٌ ⇒ كوميتُ الدمج.
 * `repo` غائبٌ في الصفوفِ السابقةِ للنقلِ (‏مالكُها `MERGE_OWNER`)، وحاضرٌ لطلبٍ في مستودعٍ مثبَّتٍ في
 * `MERGE_REPOS` (‏`WL-747`) — فرقمُ الطلبِ لا يلتبسُ بينَ المستودعَين.
 * @typedef {{ wl: string, pr: number, branch: string, mergeCommit: string, repo?: string }} MergeClaim
 */

/**
 * مالكُ المستودعِ في عنوانِ دمجِ GitHub (‏مراجعةُ `#703` R-2): «Merge pull request #N from ovvvog/‹الفرع›» —
 * لا أيُّ مالك، فدمجُ طلبٍ من نسخةٍ أخرى بالعنوانِ نفسِه شكلاً لا يُقبَل.
 */
export const MERGE_OWNER = 'ovvvog';

/**
 * المستودعاتُ المثبَّتةُ بعدَ نقلِ التاريخِ من `ovvvog/xuux` إلى `soaav-svg/xoox` (‏2026-12-19، `WL-747`):
 * صفٌّ يحملُ `repo` يجبُ أن يكونَ مستودعُه هنا **حرفيّاً**، وعنوانُ دمجِه «… from ‹مالكُه›/‹الفرع›».
 * قائمةٌ مغلقةٌ لا نمط — فمستودعٌ آخرُ أو مالكٌ آخرُ بالعنوانِ نفسِه شكلاً يُرفَضُ (‏`PS14/MERGE-REPO`).
 * @type {ReadonlyMap<string, string>}
 */
export const MERGE_REPOS = new Map([['soaav-svg/xoox', 'soaav-svg']]);

/** عباراتُ «لم يُدمَج بعد» التي يُطالَبُ بعدَها بتصحيحٍ حينَ يُعلَنُ الدمج (‏`PS15`). */
const UNMERGED_PHRASE = /غير\s+(?:ال)?مدموج|بانتظار\s+الدمج|حت[ىي]\s+الدمج|عند\s+الدمج/gu;

/**
 * يتحقّقُ من إعلانِ الدمجِ مقابلَ Git: كلُّ دمجٍ مُدّعىً كوميتٌ موجودٌ **سلفٌ للرأس** عنوانُه
 * «Merge pull request #<pr> from <مالك>/<الفرع>» (‏عنوانُ GitHub لدمجِ الطلب)، لمُدخلةٍ في السجلّ، بلا تكرار
 * (‏`PS14`). **و**عنوانُ المُدخلةِ `### … — <wl> —` موجودٌ في `docs/roadmap/05-work-log.md` **داخلَ شجرةِ كوميتِ الدمج**
 * (‏مراجعةُ `#703` C-2: الصفُّ يُربَطُ بالمُدخلةِ التي حملَها الدمجُ لا بطلبٍ صحيحٍ وحدَه — `PS14/MERGE-WL-NOT-IN-MERGE`)،
 * و`merged_at` هو تاريخُ كوميتِ الدمجِ بالتوقيتِ العالميّ (‏R-4، `PS14/MERGE-DATE`). ثمّ كلُّ صفِّ دَينٍ غيرِ مُغلَقٍ (‏§4 و§8) يقولُ «غيرُ مدموج» عن مُدخلةٍ مُعلَنٍ دمجُها يجبُ أن يحملَ
 * **بعدَ العبارةِ** بصمةَ كوميتِ دمجِها (‏ثمانيةُ محارف) — تصحيحٌ مؤرَّخٌ مُلحَقٌ لا إعادةُ كتابة (‏`PS15`).
 * والمُدخلةُ المعنيّةُ بالعبارةِ: مُدخلةُ ترويسةِ التحديثِ التي هي فيها (‏`**[\`WL-NNN\`…`)، وإلّا أقربُ مُدخلةٍ قبلَها.
 *
 * **حدٌّ معلَنٌ:** يقيسُ أنّ الدمجَ المُدّعى وقعَ في Git، ولا يقيسُ أنّ كلَّ دمجٍ وقعَ مُعلَن — فـ«—» في الملخّصِ
 * «غيرُ مُعلَن» لا «غيرُ مدموج»؛ ولا يحكمُ على صدقِ ما سوى العباراتِ المسمّاة.
 *
 * @param {{
 *   raw: unknown,
 *   workLogIds: ReadonlySet<string>,
 *   ancestors: ReadonlyMap<string, string>,
 *   exists: (sha: string) => boolean,
 *   workLogAt: (sha: string) => string | null,
 *   commitDay: (sha: string) => string | null,
 *   debtRegister: string,
 * }} input
 * @returns {{ merges: MergeClaim[], violations: Violation[] }}
 */
export function verifyMergeStatus(input) {
  /** @type {Violation[]} */
  const violations = [];
  /** @type {MergeClaim[]} */
  const merges = [];
  const bad = (/** @type {string} */ code, /** @type {string} */ message) =>
    violations.push({ code, message });
  if (input.raw === null || input.raw === undefined) return { merges, violations };
  const raw = /** @type {Record<string, unknown>} */ (input.raw);
  if (typeof raw !== 'object' || raw['version'] !== 1 || !Array.isArray(raw['merges'])) {
    bad(
      'PS14/MERGE-STATUS-MALFORMED',
      '`config/merge-status.yaml`: يلزمُ `version: 1` وقائمةُ `merges`.',
    );
    return { merges, violations };
  }
  const seen = new Set();
  for (const item of /** @type {unknown[]} */ (raw['merges'])) {
    const e = /** @type {Record<string, unknown>} */ (item ?? {});
    const wl = e['wl'];
    const pr = e['pr'];
    const branch = e['branch'];
    const sha = e['merge_commit'];
    const mergedAt = e['merged_at'];
    const repo = e['repo'];
    if (
      (repo !== undefined && typeof repo !== 'string') ||
      typeof wl !== 'string' ||
      !/^WL-\d{3}$/u.test(wl) ||
      typeof pr !== 'number' ||
      !Number.isInteger(pr) ||
      pr <= 0 ||
      typeof branch !== 'string' ||
      !/^[\w./-]+$/u.test(branch) ||
      typeof sha !== 'string' ||
      !/^[0-9a-f]{40}$/u.test(sha) ||
      typeof mergedAt !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}$/u.test(mergedAt)
    ) {
      bad(
        'PS14/MERGE-STATUS-MALFORMED',
        `إعلانٌ معطوب: ${JSON.stringify(item)} — يلزمُ \`wl\` (‏WL-NNN) و\`pr\` و\`branch\` و\`merge_commit\` بأربعين محرفاً.`,
      );
      continue;
    }
    const owner = repo === undefined ? MERGE_OWNER : MERGE_REPOS.get(repo);
    if (owner === undefined) {
      bad(
        'PS14/MERGE-REPO',
        `\`${wl}\`: \`repo: ${String(repo)}\` ليس مستودعاً مثبَّتاً (‏${[...MERGE_REPOS.keys()].join('، ')}).`,
      );
      continue;
    }
    const ref = `${repo ?? ''}#${pr}`;
    // ‏مُدخلةٌ قد تُدمَجُ بطلبَين (‏`WL-548`، `WL-557`)؛ والمكرَّرُ الزوجُ نفسُه في المستودعِ نفسِه.
    if (seen.has(`${wl}${ref}`)) {
      bad('PS14/MERGE-DUPLICATE', `\`${wl}\` ⇐ \`${ref}\` مُعلَنٌ أكثرَ من مرّة.`);
      continue;
    }
    seen.add(`${wl}${ref}`);
    if (!input.workLogIds.has(wl)) {
      bad('PS14/MERGE-UNKNOWN-WL', `\`${wl}\` لا مُدخلةَ له في السجلّ.`);
      continue;
    }
    const subject = input.ancestors.get(sha);
    if (subject === undefined) {
      bad(
        input.exists(sha) ? 'PS14/MERGE-NOT-ANCESTOR' : 'PS14/MERGE-NOT-FOUND',
        input.exists(sha)
          ? `\`${wl}\`: \`${sha.slice(0, 8)}\` ليس سلفاً للرأس — الدمجُ المُدّعى لم يبلغْ هذا الفرع.`
          : `\`${wl}\`: \`${sha.slice(0, 8)}\` لا كوميتَ بهذه البصمة.`,
      );
      continue;
    }
    const want = new RegExp(
      `^Merge pull request #${pr} from ${owner}/${branch.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')}$`,
      'u',
    );
    if (!want.test(subject.trim())) {
      bad(
        'PS14/MERGE-SUBJECT',
        `\`${wl}\`: عنوانُ \`${sha.slice(0, 8)}\` «${subject.trim()}» لا يطابقُ «Merge pull request #${pr} from ${owner}/${branch}».`,
      );
      continue;
    }
    // ‏C-2 (‏مراجعةُ `#703`): الدمجُ حملَ المُدخلةَ نفسَها — عنوانُها في السجلِّ داخلَ شجرةِ كوميتِ الدمج.
    const heading = new RegExp(`^###[^\\n]*—\\s*${wl}\\s*—`, 'mu');
    if (!heading.test(input.workLogAt(sha) ?? '')) {
      bad(
        'PS14/MERGE-WL-NOT-IN-MERGE',
        `\`${wl}\` ⇐ \`#${pr}\`: لا عنوانَ «### … — ${wl} —» في \`docs/roadmap/05-work-log.md\` داخلَ شجرةِ \`${sha.slice(0, 8)}\` — الطلبُ لم يحملْ هذه المُدخلة.`,
      );
      continue;
    }
    // ‏R-4: `merged_at` تاريخُ كوميتِ الدمجِ (‏UTC)، لا نصٌّ حرّ.
    const day = input.commitDay(sha);
    if (day !== mergedAt) {
      bad(
        'PS14/MERGE-DATE',
        `\`${wl}\` ⇐ \`#${pr}\`: \`merged_at: ${mergedAt}\` وتاريخُ \`${sha.slice(0, 8)}\` (‏UTC) ${day ?? 'غيرُ مقروء'}.`,
      );
      continue;
    }
    merges.push(
      repo === undefined
        ? { wl, pr, branch, mergeCommit: sha }
        : { wl, pr, branch, mergeCommit: sha, repo },
    );
  }
  /** @type {Map<string, MergeClaim[]>} */
  const merged = new Map();
  for (const m of merges) merged.set(m.wl, [...(merged.get(m.wl) ?? []), m]);
  for (const line of String(input.debtRegister).split('\n')) {
    const first = /^\|\s*(~~)?`([A-Z][A-Z0-9]*(?:[-/.][A-Za-z0-9]+)*)`(~~)?([^|]*)\|/u.exec(line);
    if (first === null) continue;
    if (first[1] === '~~' || String(first[4]).includes('🟢')) continue;
    const text = normalizeArabic(line);
    for (const phrase of text.matchAll(UNMERGED_PHRASE)) {
      const at = phrase.index ?? 0;
      const before = text.slice(0, at);
      const headerStart = before.lastIndexOf('**[');
      const header =
        headerStart === -1 ? null : /^\*\*\[`?(WL-\d{3})`?/u.exec(before.slice(headerStart));
      // ‏موضوعُ العبارةِ بلا ترويسةِ تحديث: مفعولُ «غير مدموج من `WL-N`» هو `WL-N` نفسُه،
      // ‏لا «أقربُ مُعرّفٍ يسبقُها» — إذ قد يكونُ ذلك المُعرّفُ مؤلِّفَ تصحيحٍ مؤرَّخٍ
      // ‏(‏`**[تصحيح مؤرخ … `WL-X`:]**`) لا موضوعَ الحكم. النسبُ إلى المؤلِّفِ يُطالِبُ
      // ‏ببصمةِ دمجٍ لا تخصُّ العبارةَ (‏`WL-763` مؤلِّفٌ، و`WL-730` موضوعٌ في `LIVE-90`).
      const objectOf =
        header === null
          ? /^\s*ة?\s*من\s+`?(WL-\d{3})`?/u.exec(text.slice(at + phrase[0].length))
          : null;
      const ids = [...before.matchAll(/WL-\d{3}/gu)];
      const wl = header?.[1] ?? objectOf?.[1] ?? ids[ids.length - 1]?.[0];
      if (wl === undefined) continue;
      const claims = merged.get(wl);
      if (claims === undefined) continue;
      if (claims.some((c) => text.slice(at).includes(c.mergeCommit.slice(0, 8)))) continue;
      const claim = /** @type {MergeClaim} */ (claims[claims.length - 1]);
      bad(
        'PS15/MERGE-STALE-DEBT',
        `\`${first[2]}\`: «${phrase[0]}» عن \`${wl}\` وهو مدموجٌ في \`#${claim.pr}\` (‏\`${claim.mergeCommit.slice(0, 8)}\`) — ألحِقْ تصحيحاً مؤرَّخاً بعدَه يذكرُ البصمة.`,
      );
    }
  }
  return { merges, violations };
}

/**
 * يُولِّدُ ملخّصَ التسليمِ من مصادرِه وحدَها — نصٌّ حتميٌّ بلا تاريخِ تشغيلٍ ولا Git،
 * فيُقارَنُ بايتاً ببايتٍ ولا يبقى قديماً بصمت.
 *
 * @param {{
 *   manifest: ProjectStateManifest,
 *   workLog: string,
 *   status: string,
 *   debtRegister: string,
 *   externalReview: { findings?: Array<{ id?: string, status?: string }> } | null,
 *   version: { version?: string, completion?: { percent?: number } } | null,
 *   mergeStatus?: readonly MergeClaim[],
 * }} sources
 * @returns {string}
 */
export function renderHandoff(sources) {
  const entries = parseWorkLog(sources.workLog);
  const sorted = [...entries].sort((a, b) => Number(b.id.slice(3)) - Number(a.id.slice(3)));
  const newest = sorted[0];
  const rows = parseDebtRows(sources.debtRegister);
  const open = rows.filter((r) => !r.closed);
  const closed = rows.filter((r) => r.closed);
  const findings = sources.externalReview?.findings ?? [];
  const openFindings = findings.filter((f) => f.status !== 'closed').map((f) => String(f.id));
  const statusLine =
    String(sources.status)
      .split('\n')
      .find((line) => line.startsWith('آخر تحديث')) ?? '(لا سطرَ «آخر تحديث»)';

  /**
   * @param {WorkLogEntry} entry
   * @returns {string}
   */
  const stateOf = (entry) => {
    const line = normalizeArabic(entry.body)
      .split('\n')
      .find((l) => /الحالة بعد العمل/u.test(l));
    if (line === undefined) return '—';
    const after = line.split(/الحالة بعد العمل:?\*?\*?:?/u)[1] ?? '';
    return clipMarkdown(after.replace(/\s+/gu, ' ').trim(), 160) || '—';
  };

  const out = [];
  out.push('# ملخّصُ التسليمِ — ذاكرةُ المشروعِ للوكيلِ التالي');
  out.push('');
  out.push(
    '> ⛔ **مولَّدٌ لا مكتوبٌ بيدٍ:** `npm run handoff:report`، ويقارنُه `npm run guard:project-state`',
  );
  out.push('> بايتاً ببايتٍ — فمن عدَّلَه بيدٍ أو نسيَ توليدَه بعدَ تغييرِ مصادرِه رُدَّت دفعتُه.');
  out.push(
    `> **ومصادرُه:** \`${sources.manifest.workLog}\` · \`${sources.manifest.status}\` · \`${sources.manifest.debtRegister}\``,
  );
  out.push(
    '> · `config/external-review.yaml` · `version.json`. **ورأسُ `main` الحاليُّ من Git لا من هنا:**',
  );
  out.push("> `git fetch origin && git log -1 --format='%H %s' origin/main`.");
  out.push('');
  out.push('## 1 — آخرُ ما جرى');
  out.push('');
  if (newest === undefined) {
    out.push('لا مُدخلةَ في سجلِّ الأعمال.');
  } else {
    out.push(`- **آخرُ مُدخلةٍ:** \`${newest.id}\` (${newest.date})`);
    out.push(
      `- **سطرُ اللوحةِ الأوّلُ:** ${clipMarkdown(statusLine.replace(/^آخر تحديث:\s*/u, ''), 400)}`,
    );
  }
  out.push('');
  out.push(
    '> «الحالةُ بعدَ العملِ» سطرُ المُدخلةِ الثابتُ وقتَ كتابتِها (‏المادة 6 تمنعُ تعديلَه)، فلا يُقرأُ منه الدمج.',
  );
  out.push(
    '> **والدمجُ من `config/merge-status.yaml`** (‏`WL-698`): يتحقّقُ الحاجزُ أنّ كلَّ كوميتِ دمجٍ فيه سلفٌ للرأسِ',
  );
  out.push(
    '> بعنوانِ طلبِه (‏`PS14`). و«—» **غيرُ مُعلَن** لا «غيرُ مدموج»: `gh pr list --state merged` هو الحكم.',
  );
  out.push('');
  out.push(
    '| المُدخلةُ | التاريخُ | العنوانُ | الحالةُ بعدَ العملِ | الدمجُ (‏`config/merge-status.yaml`) |',
  );
  out.push('| --- | --- | --- | --- | --- |');
  /** @type {Map<string, MergeClaim[]>} */
  const mergedBy = new Map();
  for (const m of sources.mergeStatus ?? []) mergedBy.set(m.wl, [...(mergedBy.get(m.wl) ?? []), m]);
  // آخرُ ثماني مُدخلاتٍ على الأقلّ، ولا تسقطُ من الجدولِ مُدخلةٌ جزئيّةٌ (‏🟨) ما دامت في السلسلةِ المتّصلةِ من
  // الأحدث: عملٌ لم يُغلَق لا يُمحى من الملخّصِ بمجرّدِ قدومِ مُدخلةٍ أحدث (‏WL-540: كان WL-532 يسقط).
  const partialRun = sorted.findIndex((entry) => !stateOf(entry).startsWith('🟨'));
  const shown = Math.max(8, partialRun === -1 ? sorted.length : partialRun);
  for (const entry of sorted.slice(0, shown)) {
    const title = clipMarkdown(entry.title.replace(/\|/gu, '\\|'), 180, { cell: true }) || '—';
    const merge = mergedBy.get(entry.id);
    const mergeCell =
      merge === undefined
        ? '—'
        : `مدموجٌ: ${merge.map((m) => `\`${m.repo ?? ''}#${m.pr}\` · \`${m.mergeCommit.slice(0, 8)}\``).join('؛ ')}`;
    out.push(
      `| \`${entry.id}\` | ${entry.date} | ${title} | ${stateOf(entry).replace(/\|/gu, '\\|')} | ${mergeCell} |`,
    );
  }
  out.push('');
  out.push('## 2 — سجلُّ الديونِ: صفوفٌ بلا علامةِ إغلاقٍ صريحةٍ، بحسبِ القسمِ والمالك');
  out.push('');
  out.push(
    `صفوفٌ في جداولِ المعرِّفاتِ: **${rows.length}** — بعلامةِ إغلاقٍ صريحةٍ (‏مشطوبٌ أو 🟢): **${closed.length}** · ` +
      `بلا علامة: **${open.length}**. **وغيابُ العلامةِ لا يعني «مفتوحاً»** (‏\`DOC-23\`): بعضُ المُغلَقِ يُشطَبُ ` +
      `معيارُه لا معرِّفُه — **فالحكمُ لصفِّه في \`${sources.manifest.debtRegister}\`، فاقرأْه قبلَ العملِ عليه.**`,
  );
  out.push('');
  out.push('| القسمُ | المالكُ (‏كما في الصفّ) | المعرِّفاتُ |');
  out.push('| --- | --- | --- |');
  /** @type {Map<string, string[]>} */
  const groups = new Map();
  for (const row of open) {
    const owner =
      normalizeArabic(row.owner)
        .replace(/\*\*|`/gu, '')
        .replace(/\s+/gu, ' ')
        .trim()
        .slice(0, 48) || '—';
    const key = `${clipMarkdown(row.section, 40)}\u0000${owner}`;
    const list = groups.get(key) ?? [];
    list.push(row.id);
    groups.set(key, list);
  }
  for (const [key, ids] of groups) {
    const [sec, owner] = key.split('\u0000');
    out.push(
      `| ${String(sec).replace(/\|/gu, '\\|')} | ${String(owner).replace(/\|/gu, '\\|')} | ${ids.map((id) => `\`${id}\``).join(' ')} |`,
    );
  }
  out.push('');
  out.push('## 3 — نتائجُ المراجعةِ المستقلّةِ (‏حكمُها للمجلسِ لا للمنفِّذ)');
  out.push('');
  out.push(
    `مفتوحةٌ **${openFindings.length}** من **${findings.length}** في \`config/external-review.yaml\`:`,
  );
  out.push('');
  out.push(openFindings.length === 0 ? '—' : openFindings.map((id) => `\`${id}\``).join(' '));
  out.push('');
  out.push('## 4 — العدّادُ');
  out.push('');
  out.push(
    `\`version.json\`: الإصدارُ \`${sources.version?.version ?? '?'}\` · النسبةُ ${sources.version?.completion?.percent ?? '?'}% — ` +
      '**عدّادُ خطواتٍ محسوبٌ آليّاً لا مقياسُ جاهزيّةٍ ولا اعتماد.**',
  );
  out.push('');
  out.push('## 5 — ما لا يُعادُ تنفيذُه (‏صفوفٌ بعلامةِ إغلاقٍ صريحةٍ في سجلِّ الديون)');
  out.push('');
  out.push(closed.length === 0 ? '—' : closed.map((r) => `\`${r.id}\``).join(' '));
  out.push('');
  return `${out.join('\n')}\n`;
}

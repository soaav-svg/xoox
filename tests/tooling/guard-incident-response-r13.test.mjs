/**
 * `WL-693` (‏`DRILL-O2`، الملاحظةُ O-2 في `docs/reviews/WL-687/ops-818d6200.md`) — الحاجزُ R13 مقيسٌ بطفرات:
 * كلُّ طريقٍ إلى الشبكةِ أو إلى عمليّةٍ أو خيطٍ من منفِّذِ تمرينِ الاستجابةِ للحوادثِ ومكتبتِه — أو من إغلاقِ
 * استيراداتِهما — يُسقِطُ `guard:incident-response` برمزِ `1` ورسالةِ `R13`.
 *
 * الطفراتُ تُكتَبُ في **نسخةٍ مؤقّتةٍ** من الشجرةِ ويُشغَّلُ عليها الحاجزُ المنسوخُ (‏جذرُه موضعُه)؛ فلا يُمَسُّ ملفٌّ
 * في المستودع. والضابطُ: النسخةُ بلا طفرةٍ تمرُّ (‏خروجٌ `0`)، فالرسوبُ أثرُ الطفرةِ لا أثرُ النسخ.
 *
 * وR13 **فحصٌ ساكنٌ بأفضلِ جهدٍ لا عزل** (‏كـ`EGRESS-R8`/`I13`): حدودُه مُعلَنةٌ في رأسِ الحاجزِ وفي صفِّ الدَّين.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import { registerTmpRoot } from '../helpers/tmp-roots.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const DRILL = path.join('scripts', 'incident-drill.mjs');
const FACTS = path.join('scripts', 'lib', 'incident-drill-facts.mjs');
const OPERATIONS = path.join('src', 'operations', 'operations-center.mjs');
const NOTIFIER = path.join('src', 'incident-response', 'notifier.mjs');

/** ما يقرؤه الحاجزُ: الشفرةُ والإعدادُ والوثيقةُ والاختباراتُ المسمّاةُ وسيرُ CI، و`node_modules` رابطاً. */
function copyTree() {
  const dir = registerTmpRoot(fs.mkdtempSync(path.join(os.tmpdir(), 'xuux-r13-')));
  for (const rel of [
    'src',
    'scripts',
    'config',
    'package.json',
    path.join('docs', 'INCIDENT_RESPONSE.md'),
    path.join('tests', 'incident-response'),
    path.join('.github', 'workflows', 'ci.yml'),
  ]) {
    fs.cpSync(path.join(ROOT, rel), path.join(dir, rel), { recursive: true });
  }
  fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(dir, 'node_modules'), 'dir');
  return dir;
}

/** @param {string} dir */
function runGuard(dir) {
  const r = spawnSync(
    process.execPath,
    [path.join(dir, 'scripts', 'guard-incident-response.mjs')],
    {
      cwd: dir,
      encoding: 'utf8',
      timeout: 60_000,
    },
  );
  return { status: r.status, out: `${r.stdout}\n${r.stderr}` };
}

/**
 * [المعرِّف، رمزُ R13 المتوقَّع، الوصف، الملفّ، السطرُ المُلحَق]. ما بينَ «O-2» نصُّ الملاحظةِ حرفاً؛ والباقي طرقٌ من الصنفِ نفسِه
 * (‏مقيسةٌ في `I13`) يجبُ ألّا تفلتَ من قائمةٍ بيضاء.
 * @type {Array<[string, string, string, string, string]>}
 */
const MUTATIONS = [
  [
    'R13-M1',
    'IMPORT',
    "O-2: `import http from 'http'` بلا البادئة",
    FACTS,
    "import http from 'http';\nexport const m1 = http;",
  ],
  [
    'R13-M2',
    'IMPORT',
    'O-2: `https` بلا البادئةِ في المنفِّذ',
    DRILL,
    "import https from 'https';\nexport const m2 = https;",
  ],
  [
    'R13-M3',
    'IMPORT',
    'O-2: `net` بلا البادئة',
    FACTS,
    "import net from 'net';\nexport const m3 = net;",
  ],
  [
    'R13-M4',
    'DYNAMIC',
    "O-2: `import('node:' + 'https')` نصٌّ مركَّب",
    FACTS,
    "export const m4 = () => import('node:' + 'https');",
  ],
  [
    'R13-M5',
    'IMPORT',
    'O-2: `node:child_process`',
    DRILL,
    "import { execFile } from 'node:child_process';\nexport const m5 = execFile;",
  ],
  [
    'R13-M6',
    'IMPORT',
    'O-2: `undici`',
    FACTS,
    "import { request } from 'undici';\nexport const m6 = request;",
  ],
  [
    'R13-M7',
    'IMPORT',
    'O-2: `node:worker_threads`',
    FACTS,
    "import { Worker } from 'node:worker_threads';\nexport const m7 = Worker;",
  ],
  [
    'R13-M8',
    'DYNAMIC',
    'استيرادٌ ديناميكيٌّ بمتغيّر',
    DRILL,
    "const m8spec = 'https';\nexport const m8 = () => import(m8spec);",
  ],
  [
    'R13-M9',
    'IMPORT',
    '`createRequire`',
    FACTS,
    "import { createRequire } from 'node:module';\nexport const m9 = () => createRequire(import.meta.url)('https');",
  ],
  [
    'R13-M10',
    'ESCAPE',
    'فهرسةُ `globalThis` لبلوغِ `fetch`',
    DRILL,
    "export const m10 = (u) => globalThis['fe' + 'tch'](u);",
  ],
  [
    'R13-M11',
    'ESCAPE',
    '`process.getBuiltinModule`',
    FACTS,
    "export const m11 = () => process.getBuiltinModule('node:https');",
  ],
  [
    'R13-M12',
    'ESCAPE',
    'معرِّفٌ مُقنَّعٌ بهروبِ `\\u`',
    DRILL,
    'export const m12 = (u) => \\u0066etch(u);',
  ],
  ['R13-M13', 'ESCAPE', '`eval`', FACTS, 'export const m13 = (s) => eval(s);'],
  [
    'R13-M14',
    'IMPORT',
    'استيرادٌ غيرُ مُدرَجٍ ولو بريئاً (‏قائمةٌ بيضاءُ لا سوداء)',
    DRILL,
    "import os from 'node:os';\nexport const m14 = os;",
  ],
  [
    'R13-M15',
    'CLOSURE',
    'إغلاقُ الاستيرادات: وحدةٌ مستورَدةٌ تستوردُ `node:https`',
    OPERATIONS,
    "import 'node:https';",
  ],
  [
    'R13-M16',
    'CLOSURE',
    'إغلاقُ الاستيرادات: وحدةٌ مستورَدةٌ تستوردُ ديناميكيّاً بنصٍّ مركَّب',
    NOTIFIER,
    "export const m16 = () => import('ht' + 'tps');",
  ],
  [
    'R13-M17',
    'CLOSURE',
    'إغلاقُ الاستيرادات: `http` بلا البادئةِ في وحدةٍ مستورَدة',
    NOTIFIER,
    "import 'http';",
  ],
  // مراجعةُ `#702` (‏`docs/reviews/WL-693/review-9059d3af.md`) F-1: الإغلاقُ قائمةُ سماحٍ للمُعيِّناتِ غيرِ النسبيّة.
  [
    'R13-M18',
    'CLOSURE',
    "F-1: `import pg from 'pg'` (‏عميلُ TCP مُثبَّت) في وحدةٍ مستورَدة",
    NOTIFIER,
    "import pg from 'pg';\nexport const m18 = pg;",
  ],
  [
    'R13-M19',
    'CLOSURE',
    'F-1: إضافةٌ أصليّةٌ `pkcs11js` في وحدةٍ مستورَدة',
    NOTIFIER,
    "import 'pkcs11js';",
  ],
  // F-2: طرقٌ تعملُ وقتَ التشغيلِ في الملفَّين المحروسَين أنفسِهما (‏مسابيرُ المراجعةِ حرفاً).
  [
    'R13-M20',
    'ESCAPE',
    'F-2: `const { binding } = process`',
    FACTS,
    "const { binding } = process;\nexport const m20 = () => binding('tcp_wrap');",
  ],
  [
    'R13-M21',
    'ESCAPE',
    'F-2: `const { dlopen } = process`',
    FACTS,
    'const { dlopen } = process;\nexport const m21 = dlopen;',
  ],
  [
    'R13-M22',
    'ESCAPE',
    "F-2: `Reflect.get(process, 'getBuilt' + 'inModule')`",
    FACTS,
    "export const m22 = () => Reflect.get(process, 'getBuilt' + 'inModule')('node:' + 'net');",
  ],
  [
    'R13-M23',
    'ESCAPE',
    "F-2: `''.constructor.constructor(…)()` بانٍ بلا المعرِّفِ `Function`",
    FACTS,
    "export const m23 = () => ''.constructor.constructor('return imp' + 'ort(\"node:\" + \"net\")')();",
  ],
  // وما يعزلُ كلَّ شطرٍ من إصلاحِ F-2 وحدَه (‏لكلٍّ طفرةٌ في ملفِّ الطفرات).
  [
    'R13-M24',
    'ESCAPE',
    'فهرسةٌ بمفتاحٍ محسوبٍ على غيرِ الوسائط',
    DRILL,
    "export const m24 = (k) => ''[k];",
  ],
  [
    'R13-M25',
    'ESCAPE',
    'استيرادٌ مسمّى `binding` من `node:process`',
    DRILL,
    "import { binding as m25 } from 'node:process';\nexport { m25 };",
  ],
  [
    'R13-M26',
    'ESCAPE',
    '`process` قيمةً لا وصولاً مباشراً',
    DRILL,
    'const m26 = process;\nexport { m26 };',
  ],
  ['R13-M27', 'ESCAPE', '`Reflect` وحدَه', FACTS, 'export const m27 = Reflect.ownKeys;'],
  [
    'R13-M28',
    'ESCAPE',
    "فهرسةٌ بالاسمِ الحرفيِّ `'constructor'`",
    FACTS,
    "export const m28 = ({})['constructor'];",
  ],
];

test('R13-M0: الشجرةُ غيرُ المطفَّرةِ تمرُّ في النسخة (‏ومنها تعليقاتُ JSDoc بـ`import(…)` ونوعٌ مستورَد)', () => {
  const dir = copyTree();
  const r = runGuard(dir);
  assert.equal(r.status, 0, r.out.slice(-3000));
});

for (const [id, code, name, file, line] of MUTATIONS) {
  test(`${id}: ${name} ⇒ R13 يرسب`, () => {
    const dir = copyTree();
    fs.appendFileSync(path.join(dir, file), `\n${line}\n`);
    const r = runGuard(dir);
    assert.equal(r.status, 1, `مرَّ الحاجزُ على الطفرة: ${name}\n${r.out.slice(-1500)}`);
    assert.match(r.out, new RegExp(`R13/${code}: `, 'u'), r.out.slice(-1500));
  });
}

test('R13-B1 (‏حدّ): ذكرُ `node:https` أو `import(…)` في تعليقٍ لا يُعَدُّ استيراداً في إغلاقِ الاستيرادات', () => {
  const dir = copyTree();
  fs.appendFileSync(
    path.join(dir, OPERATIONS),
    "\n// لا تستوردْ 'node:https' هنا، ولا import('node:' + 'https').\n",
  );
  const r = runGuard(dir);
  assert.equal(r.status, 0, r.out.slice(-1500));
});

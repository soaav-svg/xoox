/**
 * `LIVE-93` (‏`WL-734`): طفراتٌ تُعيدُ كلَّ حمايةٍ إلى ما قبلَ الإصلاحِ فيرسبُ اختبارُها المسمّى في
 * `tests/notifications/live81-telegram-composition.test.mjs`، وينجحُ غيرُه (‏فالرسوبُ مقصودٌ لا خطأُ تحميل).
 *
 * الحماياتُ المقيسة: حلُّ العلامةِ في المسارِ وحدَه، رفضُ الرمزِ الحرفيِّ في البوابةِ (‏خاماً ومفكوكاً وبلا
 * حساسيةِ حالة)، رفضُ العلامةِ خارجَ المسارِ، شرطُ مزوِّدِ السرِّ وصحّةِ قيمتِه، حجبُ القيمةِ من نصِّ ردِّ
 * الخادمِ (‏خاماً ومرمَّزاً)، ومقارنةُ `expectedUri` على المسجَّلِ قبلَ الاستبدالِ (‏فلا أوراكلَ تأكيد).
 */
import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { registerTmpRoot } from '../helpers/tmp-roots.mjs';

const ROOT = process.cwd();
const TARGET = path.join('tests', 'notifications', 'live81-telegram-composition.test.mjs');
const GATE = path.join('src', 'egress', 'egress-gate.mjs');
const HTTPS = path.join('src', 'egress', 'https-transport.mjs');

/** @type {Array<{ name: string, file: string, expect: string[], edits?: Array<[string | RegExp, string]>, create?: string }>} */
// ‏`F-04`: طفرةُ «الترميز بحروفٍ صغيرة» القديمة أُسقِطت: صارَ حجبُ المكوِّنِ الحسّاسِ مستقلاً
// يغطّيها، فلم تبقَ قابلةً للكشف. الغطاءُ المقابلُ في طفرةِ «حجبُ المكوِّنِ الحسّاسِ وحدَه يُزال».
const MUTANTS = [
  {
    name: 'العلامةُ تبقى في المسارِ بلا استبدال (‏شكلُ ما قبلَ الحلّ)',
    file: HTTPS,
    expect: ['TG-9'],
    edits: [
      [
        'if (value !== undefined) pathname = pathname.split(marker).join(value);',
        'if (value !== undefined) void value;',
      ],
    ],
  },
  {
    name: 'قيمةُ السرِّ تُقبَلُ بلا تحقّقٍ من صيغةِ المسار',
    file: HTTPS,
    expect: ['TG-9U'],
    edits: [
      [
        "if (typeof value !== 'string' || !SECRET_VALUE.test(value)) {",
        "if (typeof value !== 'string') {",
      ],
    ],
  },
  {
    name: 'غيابُ مزوِّدِ السرِّ يُمرِّرُ العلامةَ بدلَ أن يرفض',
    file: HTTPS,
    expect: ['TG-9U'],
    edits: [
      [
        /if \(secretResolver === null\) \{\s*refuse\(\s*EGRESS_HTTPS_ERRORS\.SECRET_UNAVAILABLE,[\s\S]*?\n\s*\);\s*\}/u,
        'if (secretResolver === null) { continue; }',
      ],
    ],
  },
  {
    name: 'رفضُ الرمزِ الحرفيِّ في البوابةِ يُزال (‏الفحصُ يُرجِعُ دائماً `false`)',
    file: GATE,
    expect: ['TG-9R'],
    // ‏`F-04b`: صارَ الإرجاعُ على المرشّحاتِ ومطبَّعِها معاً، فتُطابِقُ الطفرةُ الشكلَين.
    edits: [[/return \[\.\.\.candidates, \.\.\.normalized\]\.some\([\s\S]*?\);/u, 'return false;']],
  },
  {
    name: 'مطابقةُ `bot` تصيرُ حسّاسةً لحالةِ الأحرف',
    file: GATE,
    expect: ['TG-9R'],
    edits: [[/\/iu;/u, '/u;']],
  },
  {
    name: 'فحصُ `uri` الخامِّ يُزال فيبقى `..` أو الاستعلامُ حاملاً الرمزَ في المسجَّل',
    file: GATE,
    expect: ['TG-9R'],
    edits: [
      [
        'const candidates = pathname === null ? [uri] : [uri, pathname];',
        'const candidates = pathname === null ? [] : [pathname];',
      ],
    ],
  },
  // ‏`F-003` (2026-12-22): طفرةُ بديلِ `%3a` أُزيلَت مع الشيفرةِ الزائدةِ نفسِها بعدَ قياسٍ:
  // الفكُّ المتسامحُ يُنتِجُ دائماً مرشّحاً بالنقطتينِ الحرفيّتين، فحذفُ `|%3a` من `BOT_TOKEN_IN_URI`
  // لا يُسقِطُ TG-9R. لا تُعاد الطفرةُ وحدَها ولا يُعاد البديلُ بلا حمايةٍ جديدة.
  {
    name: 'فكُّ ترميزِ المسارِ والمقاطعِ يُزال فلا يُكشَفُ `%3A`',
    file: GATE,
    expect: ['TG-9R'],
    edits: [
      [
        // ‏R-1 أضافَ فحصَ العنوانِ بلا جدولةٍ بينَ الفكَّين، فالطفرةُ تُزيلُ المنطقةَ كلَّها كما كانت تفعل.
        /addDecoded\(uri\);[\s\S]*?for \(const segment of pathname\.split\('\/'\)\) addDecoded\(segment\);\n {2}\}/u,
        'void addDecoded;',
      ],
    ],
  },
  {
    // ‏`F-04b` (‏`WL-749`): تطبيعُ أشكالِ النقطتَين غيرِ المئويّةِ يُزال فيُقبَلُ `&#x3a;` و`\x3a`.
    name: 'تطبيعُ `&#x3a;`/`\\x3a` إلى النقطتَين يُزال (‏F-04b)',
    file: GATE,
    expect: ['TG-9R-42', 'TG-9R-46', 'TG-9R-47', 'TG-9R-49'],
    // ‏`WL-751`: التطبيعُ صارَ في موضعَين (‏قبلَ NFKC وبعدَه)، فالطفرةُ تُزيلُهما معاً.
    edits: [[/\.replace\(COLON_FORMS, ':'\)/gu, '']],
  },
  {
    // ‏XV-08 (‏`WL-751`، الطفرةُ (أ)): الفحصُ يعودُ إلى شكلِ `bot\\d+:` وحدَه.
    name: 'كشفُ الرمزِ العاري يُزال فيعودُ الفحصُ إلى `bot<أرقام>:` وحدَه (‏XV-08)',
    file: GATE,
    expect: ['TG-9X-01', 'TG-9X-02', 'TG-9X-03', 'TG-9X-04', 'TG-9X-05', 'TG-9X-10'],
    edits: [[' || BARE_BOT_TOKEN.test(candidate)', '']],
  },
  {
    name: 'تطبيعُ NFKC والأرقامِ اليونيكوديّةِ يُزال (‏XV-08)',
    file: GATE,
    expect: ['TG-9X-07', 'TG-9X-08'],
    edits: [["asciiDigits(colons.normalize('NFKC'))", 'colons']],
  },
  {
    name: 'رفضُ UTF-8 المُطوَّلِ يُزال (‏XV-08)',
    file: GATE,
    expect: ['TG-9X-06'],
    edits: [[' || candidates.some((candidate) => OVERLONG_UTF8.test(candidate))', '']],
  },
  {
    name: 'كيانُ `&colon;` يُحذَفُ من أشكالِ النقطتَين (‏XV-08)',
    file: GATE,
    expect: ['TG-9X-09'],
    edits: [['/&colon;|', '/']],
  },
  {
    // ‏XV-08 (‏الطفرةُ (ب)): العنوانُ الخامُّ يعودُ إلى قيدَي المحاولةِ والإرسال.
    name: 'العنوانُ الخامُّ يعودُ إلى `egress.attempted`/`egress.sent` (‏XV-08)',
    file: GATE,
    expect: [
      'TG-9',
      'TG-9X-B',
      'TG-9X-B1',
      'TG-9X-B2',
      'TG-9X-B3',
      'TG-9X-B4',
      'TG-9X-B5',
      'TG-9X-B6',
    ],
    edits: [[/uri: redactedUri\(destination\.uri\),/gu, 'uri: destination.uri,']],
  },
  {
    // ‏`F-04b`: نسيانُ صيغةِ الكيانِ العشريّ وحدَها تسقطُ بـ`TG-9R-44`/`45`.
    name: 'نمطُ `&#58;` العشريُّ يُحذَفُ من أشكالِ النقطتَين (‏F-04b)',
    file: GATE,
    expect: ['TG-9R-44', 'TG-9R-45'],
    edits: [['|&#0*58;?', '']],
  },
  {
    name: 'فحصُ العلامةِ المرمَّزةِ في المسارِ يُزال فتُرسَلُ حرفيّاً',
    file: HTTPS,
    expect: ['TG-9P'],
    edits: [[/if \(decoded\.split\([^\n]+\) \{/u, 'if (false) {']],
  },
  {
    name: 'فحصُ العنوانِ غيرِ القابلِ للحلِّ يُمرَّرُ بلا فحصٍ (B2)',
    file: GATE,
    expect: ['TG-9R'],
    edits: [['addDecoded(uri);', 'if (pathname !== null) addDecoded(uri);']],
  },
  {
    name: 'حدُّ الرمزِ يعودُ إلى الشرطةِ وحدَها فتفوتُ الاستعلامات (R5)',
    file: GATE,
    expect: ['TG-9R'],
    edits: [['(?:^|[^A-Za-z0-9]|%(?:2f|5c))', '(?:^|\\/)']],
  },
  {
    name: 'فكُّ ترميزِ `uri` كاملاً يُزال فتفوتُ الفواصلُ المرمَّزة (R6)',
    file: GATE,
    expect: ['TG-9R'],
    edits: [['addDecoded(uri);', 'void addDecoded;']],
  },
  {
    name: 'حجبُ القيمةِ المحلولةِ من نصِّ ردِّ الخادمِ يُزال',
    file: HTTPS,
    expect: ['TG-9'],
    edits: [
      [
        "text: redactSecretValues(Buffer.concat(chunks).toString('utf8'), secretValues),",
        "text: Buffer.concat(chunks).toString('utf8'),",
      ],
    ],
  },
  {
    name: 'الحجبُ يشملُ الشكلَ الخامَّ وحدَه لا المرمَّز',
    file: HTTPS,
    expect: ['TG-9'],
    edits: [
      ['const forms = new Set([secret]);', 'const forms = new Set([secret]);\n  return forms;'],
    ],
  },
  {
    name: 'العلامةُ خارجَ المسارِ تُحَلُّ أو تُمرَّرُ بلا رفض',
    file: HTTPS,
    expect: ['TG-9M'],
    edits: [
      [
        /if \(\s*rawMarkers\.length === 0 \|\|\s*prefixOccurrences !== rawMarkers\.length \|\|\s*pathMarkers\.length !== rawMarkers\.length \|\|\s*rawMarkers\.some\(\(\{ name \}\) => !SECRET_NAME\.test\(name\)\)\s*\) \{/u,
        'if (false) {',
      ],
    ],
  },
  {
    name: 'مقارنةُ `expectedUri` تُقبِلُ أيَّ عنوانٍ متوقَّع (‏أثرُ تقديمِ الاستبدالِ عليها)',
    file: HTTPS,
    expect: ['TG-9E'],
    edits: [['if (expected !== target.href) {', 'if (false) {']],
  },
  {
    name: 'رسالةُ رفضِ الرمزِ الحرفيِّ تحملُ العنوانَ نفسَه',
    file: GATE,
    expect: ['TG-9R'],
    edits: [
      [
        '`الجهة «${destination.id}» تحمل رمز بوت في مسار عنوانها؛ ولا تُسجَّل جهةٌ يُكتَب عنوانها في سجل الخروج.`',
        '`الجهة «${destination.id}» تحمل رمز بوت في مسار عنوانها ${destination.uri}؛ ولا تُسجَّل جهةٌ يُكتَب عنوانها في سجل الخروج.`',
      ],
    ],
  },
  {
    name: 'فكُّ الترميزِ المتسامحِ يُسقِطُ البايتاتَ غيرَ الصالحةِ فيُخفي سرّاً مزدوجَ الترميز (ثغرةُ `#9`)',
    file: GATE,
    expect: ['TG-9R'],
    edits: [["out += Buffer.from(bytes.join(''), 'hex').toString('utf8');", 'return text;']],
  },
  {
    name: '`%` منفردةٌ تُسقِطُ الفكَّ كلَّه فيُخفي السرَّ (ثغرةُ `#9`)',
    file: GATE,
    expect: ['TG-9R'],
    edits: [
      [
        "    if (bytes.length === 0) {\n      // `%` منفردةٌ أو قبلَ غيرِ hex: تبقى حرفيّةً فلا تُخفي ما بعدَها.\n      out += '%';\n      index += 1;\n      continue;\n    }",
        '    if (bytes.length === 0) {\n      return text;\n    }',
      ],
    ],
  },
  {
    name: 'عنوانٌ غيرُ صالحٍ يُفحَصُ خامّاً بلا فكِّ ترميزٍ فيُخفي سرّاً مُرمَّزاً (ثغرةُ `#9`)',
    file: GATE,
    expect: ['TG-9R'],
    edits: [
      [
        'const candidates = pathname === null ? [uri] : [uri, pathname];',
        'if (pathname === null) return BOT_TOKEN_IN_URI.test(uri);\n  /** @type {string[]} */\n  const candidates = [uri, pathname];',
      ],
    ],
  },
  {
    name: 'حجبُ المكوِّنِ الحسّاسِ وحدَه يُزال فيظهرُ ما بعدَ `:` بلا فاصل (‏F-04)',
    file: HTTPS,
    expect: ['TG-9'],
    edits: [
      [
        "for (const part of secret.split(':')) {\n    if (part.length >= MIN_INDEPENDENT_SECRET_PART) forms.add(part);\n  }",
        'void MIN_INDEPENDENT_SECRET_PART;',
      ],
    ],
  },
  // مراجعةُ `f627ddbd`: طفرةُ المراجعِ الناجيةُ في فرعِ `Buffer` — دفعةُ بايتاتٍ لا يفكُّها `decodeURIComponent`
  // تُترَكُ مُرمَّزةً بدلَ قراءتِها؛ كانت تنجو لأنّ كلَّ حالةٍ سابقةٍ تضعُ `%3A` في دفعةٍ صالحةٍ وحدَها.
  {
    name: 'دفعةُ بايتاتٍ غيرُ صالحةٍ تُترَكُ مُرمَّزةً فيُخفي `%FF` الملاصقُ النقطتَين (‏فرعُ `Buffer`)',
    file: GATE,
    expect: ['TG-9R-33', 'TG-9R-34'],
    edits: [["out += Buffer.from(bytes.join(''), 'hex').toString('utf8');", 'out += escaped;']],
  },
  // مراجعةُ `f627ddbd` (R-1): حذفُ الجدولةِ وفواصلِ الأسطرِ من العنوانِ غيرِ القابلِ للحلِّ يُزال.
  {
    name: 'جدولةٌ أو فاصلُ سطرٍ داخلَ الرمزِ تُخفيه في العنوانِ غيرِ القابلِ للحلّ (‏R-1)',
    file: GATE,
    expect: ['TG-9R-35', 'TG-9R-36', 'TG-9R-37'],
    edits: [
      [
        "const withoutTabsOrNewlines = uri.replace(ASCII_TAB_OR_NEWLINE, '');",
        'const withoutTabsOrNewlines = uri;',
      ],
    ],
  },
  // ‏`F-04` (‏مراجعةُ `f627ddbd`): الحدُّ يعودُ إلى 12 فيُفلِتُ `svcuser1` و`Pa55word_x1` ومكوِّنُ الأربعةِ محارف.
  {
    name: 'حدُّ المكوِّنِ المستقلِّ يعودُ إلى 12 محرفاً (‏F-04)',
    file: HTTPS,
    expect: ['TG-9F-1', 'TG-9F-2'],
    edits: [['const MIN_INDEPENDENT_SECRET_PART = 4;', 'const MIN_INDEPENDENT_SECRET_PART = 12;']],
  },
  // ‏`F-04`، لا حجبَ غيرَ مقصود: حدٌّ أدنى من 4 يحجبُ مكوِّنَ الثلاثةِ محارف فيُسقِطُ الحدَّ المعلَن.
  {
    name: 'حدُّ المكوِّنِ المستقلِّ ينزلُ إلى 1 فيُحجَبُ كلُّ مكوِّنٍ قصير (‏F-04)',
    file: HTTPS,
    expect: ['TG-9F-2'],
    edits: [['const MIN_INDEPENDENT_SECRET_PART = 4;', 'const MIN_INDEPENDENT_SECRET_PART = 1;']],
  },
];

/** نسخةٌ من الشجرةِ تكفي لتشغيلِ الاختبار: الشفرةُ والإعدادُ والمساندُ، و`node_modules` رابطاً. */
function copyTree() {
  const dir = registerTmpRoot(fs.mkdtempSync(path.join(os.tmpdir(), 'xuux-live93-mutants-')));
  for (const rel of ['src', 'scripts', 'config', path.join('tests', 'helpers'), 'package.json']) {
    fs.cpSync(path.join(ROOT, rel), path.join(dir, rel), { recursive: true });
  }
  fs.mkdirSync(path.join(dir, 'tests', 'notifications'), { recursive: true });
  fs.copyFileSync(path.join(ROOT, TARGET), path.join(dir, TARGET));
  fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(dir, 'node_modules'), 'dir');
  return dir;
}

/** @param {string} dir */
function runTarget(dir) {
  const r = spawnSync(process.execPath, ['--test', '--test-reporter=tap', TARGET], {
    cwd: dir,
    encoding: 'utf8',
    env: { ...process.env, NODE_TEST_CONTEXT: undefined },
  });
  return { status: r.status, out: `${r.stdout}\n${r.stderr}` };
}

/**
 * ‏`WL-741`: كـ`runTarget` لكن غيرُ متزامن، لتجري الطفراتُ متوازيةً — كلٌّ في نسختِه — فلا يتجاوزُ الملفُّ حدَّ
 * `--test-timeout=120000` على مُشغِّلِ CI (‏التشغيلةُ 51023775746: 120 ثانيةً ورسوبٌ بالمهلة، وكانت 79 ثانيةً في
 * 50992146433؛ ومحلّيّاً 100–104 ثانية). سابقةُ `live90-mutations`. **الملفُّ الهدفُ يُشغَّلُ كاملاً لكلِّ طفرةٍ كما
 * كان** (‏لا تصفيةَ بنمطِ الاسم)، ولا تغييرَ في التوكيدات.
 * @param {string} dir
 * @returns {Promise<{ status: number | null, out: string }>}
 */
function runTargetAsync(dir) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--test', '--test-reporter=tap', TARGET], {
      cwd: dir,
      env: { ...process.env, NODE_TEST_CONTEXT: undefined },
    });
    /** @type {Buffer[]} */
    const out = [];
    /** @type {Buffer[]} */
    const err = [];
    child.stdout.on('data', (c) => out.push(c));
    child.stderr.on('data', (c) => err.push(c));
    child.on('error', reject);
    child.on('close', (status) =>
      resolve({
        status,
        out: `${Buffer.concat(out).toString('utf8')}\n${Buffer.concat(err).toString('utf8')}`,
      }),
    );
  });
}

/** التوازي: نوى المُشغِّل، بحدٍّ أعلى 4 (‏كـ`live90-mutations`). */
const PARALLEL = Math.max(1, Math.min(4, os.availableParallelism()));

test('L93-M0: الشجرةُ غيرُ المطفَّرةِ تنجحُ في النسخة', () => {
  const dir = copyTree();
  const r = runTarget(dir);
  assert.equal(r.status, 0, r.out.slice(-2000));
});

describe('L93-M: الطفرات', { concurrency: PARALLEL }, () => {
  for (const mutant of MUTANTS) {
    test(`L93-M: ${mutant.name} ⇒ يرسبُ اختبارُ الضمانِ المسمّى`, async () => {
      const dir = copyTree();
      const file = path.join(dir, mutant.file);
      if (mutant.create !== undefined) {
        fs.writeFileSync(file, mutant.create);
      } else {
        let text = fs.readFileSync(file, 'utf8');
        for (const [from, to] of mutant.edits ?? []) {
          const after = text.replace(from, to);
          assert.notEqual(after, text, `الطفرةُ لم تنطبق — حدِّثْها ولا تُسقِطْها: ${mutant.name}`);
          text = after;
        }
        fs.writeFileSync(file, text);
      }
      const r = await runTargetAsync(dir);
      assert.notEqual(
        r.status,
        0,
        `نجحَ الاختبارُ على الطفرة: ${mutant.name}\n${r.out.slice(-1500)}`,
      );
      // والرسوبُ مقصودٌ لا عَرَضيّ: اختبارٌ غيرُ متوقَّعٍ ينجحُ على الطفرة، فلا يكونُ سببُ الرسوبِ خطأَ تحميلٍ يُسقِطُ كلَّ شيء.
      const passed = [...r.out.matchAll(/^ok \d+ - (TG-9[RUEMP]?)\b/gmu)].map((m) => m[1]);
      assert.ok(
        passed.some((id) => !mutant.expect.includes(/** @type {string} */ (id))),
        `الطفرةُ أسقطَت الاختباراتِ كلَّها (‏خطأُ تحميلٍ لا رسوبٌ مقصود): ${mutant.name}\n${r.out.slice(-1500)}`,
      );
      for (const id of mutant.expect) {
        assert.match(
          r.out,
          new RegExp(`^not ok \\d+ - ${id}\\b`, 'mu'),
          `${id} لم يرسب على: ${mutant.name}`,
        );
      }
    });
  }
});

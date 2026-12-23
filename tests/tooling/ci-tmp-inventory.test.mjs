/**
 * مقايسةُ `/tmp` بعدَ الاختبارات (‏`WL-219`، وقياسُ اللقطتَين في `WL-699`): ما يُعَدُّ «باقياً» هو ما ظهرَ في لقطتَين
 * بينَهما مهلةُ استقرارٍ ولم يكن في جردِ ما قبل — **بأيِّ اسمٍ كان**. فالأثرُ العابرُ (‏مثالُه المقيس:
 * `runc-process*` من فحصِ صحّةِ حاويةِ `postgres`، التشغيلة `48979903490`) لا يُسقِطُ الوظيفة، والجذرُ المتسرِّبُ
 * يُسقِطُها ولو حملَ اسمَ ذلك الأثر. والطفراتُ في آخرِ الملفِّ تُثبِتُ أنّ كلَّ شطرٍ محروس.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { registerTmpRoot } from '../helpers/tmp-roots.mjs';
import { persistentNewEntries } from '../../scripts/ci-tmp-inventory.mjs';

const ROOT = process.cwd();
const SCRIPT = path.join('scripts', 'ci-tmp-inventory.mjs');
const SELF = path.join('tests', 'tooling', 'ci-tmp-inventory.test.mjs');

/** مجلّدُ قياسٍ وجردُ ما قبلَه. */
function rig() {
  const base = registerTmpRoot(fs.mkdtempSync(path.join(os.tmpdir(), 'xuux-tmpinv-')));
  const dir = path.join(base, 'tmp');
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'pre-existing'), '');
  const before = path.join(base, 'before.txt');
  fs.writeFileSync(before, `${fs.readdirSync(dir).sort().join('\n')}\n`);
  return { dir, before };
}

/**
 * يُشغِّلُ المقياسَ عمليّةً منفصلة؛ و`during` يُنفَّذُ بعدَ أن يأخذَ المقياسُ لقطتَه الأولى (‏علامةٌ في الإدخالِ القياسيِّ لا توقيتٌ مخمَّن).
 * @param {{ dir: string, before: string, settleMs: number, script?: string, cwd?: string, during?: () => void }} o
 * @returns {Promise<{ status: number | null, out: string }>}
 */
function runMeasure({ dir, before, settleMs, script = SCRIPT, cwd = ROOT, during }) {
  return new Promise((resolve) => {
    const child = spawn(
      process.execPath,
      [script, '--before', before, '--dir', dir, '--settle-ms', String(settleMs)],
      { cwd, env: { ...process.env, XUUX_TMPINV_TRACE: '1' } },
    );
    let out = '';
    let fired = false;
    child.stdout.on('data', (d) => {
      out += d;
      if (!fired && out.includes('TMPINV:first-snapshot')) {
        fired = true;
        during?.();
      }
    });
    child.stderr.on('data', (d) => (out += d));
    child.on('close', (status) => resolve({ status, out }));
  });
}

test('TI-1: الدالّةُ — العابرُ (‏في لقطةٍ واحدة) لا يُعَدّ، والباقي يُعَدُّ ولو اسمُه runc-process', () => {
  assert.deepEqual(
    persistentNewEntries({
      before: ['a', '.xuux-tmp-before.txt'],
      first: ['a', 'runc-process111', 'leak-x', 'runc-process999', '.xuux-tmp-after.txt'],
      second: ['a', 'leak-x', 'runc-process999', 'runc-process222', '.xuux-tmp-after.txt'],
    }),
    ['leak-x', 'runc-process999'],
  );
  assert.deepEqual(
    persistentNewEntries({ before: ['a'], first: ['a'], second: ['a', 'late'] }),
    [],
  );
});

test('TI-2: جذرٌ متسرِّبٌ باقٍ بأيِّ اسمٍ يُسقِطُ المقياسَ ويُسمّى', async () => {
  const { dir, before } = rig();
  fs.mkdirSync(path.join(dir, 'xuux-leaked-root-abc'));
  fs.writeFileSync(path.join(dir, 'runc-process4066858910'), '{}');
  const r = await runMeasure({ dir, before, settleMs: 200 });
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /• runc-process4066858910/u);
  assert.match(r.out, /• xuux-leaked-root-abc/u);
  assert.match(r.out, /::error::بقيت 2 مدخلةً في \/tmp/u);
  assert.doesNotMatch(r.out, /pre-existing/u);
});

test('TI-3: أثرٌ عابرٌ يُمحى بعدَ اللقطةِ الأولى (‏صورةُ runc-process) لا يُسقِطُ المقياس', async () => {
  const { dir, before } = rig();
  const transient = path.join(dir, 'runc-process4066858910');
  fs.writeFileSync(transient, '{}');
  const r = await runMeasure({ dir, before, settleMs: 1500, during: () => fs.rmSync(transient) });
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /: 0\n/u);
  assert.match(r.out, /لا جذرٌ باقٍ/u);
});

test('TI-4: لا جديدَ ⇒ 0؛ واستعمالٌ خاطئٌ ⇒ 2 لا تمريرٌ صامت', async () => {
  const { dir, before } = rig();
  const ok = await runMeasure({ dir, before, settleMs: 50 });
  assert.equal(ok.status, 0, ok.out);
  const bad = spawnSync(process.execPath, [SCRIPT, '--dir', dir], { cwd: ROOT, encoding: 'utf8' });
  assert.equal(bad.status, 2, bad.stderr);
});

test('TI-5: خطوةُ CI تستدعي المقياسَ بلقطتَين ولا تستثني اسماً', () => {
  const wf = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'ci.yml'), 'utf8');
  const start = wf.indexOf('- name: مقايسة /tmp بعد الاختبارات');
  assert.ok(start > 0, 'خطوةُ المقايسةِ باقية');
  const step = wf.slice(start, wf.indexOf('\n      - name:', start + 10));
  assert.match(step, /if: always\(\)/u);
  assert.match(
    step,
    /node scripts\/ci-tmp-inventory\.mjs --before \/tmp\/\.xuux-tmp-before\.txt --dir \/tmp --settle-ms [1-9]\d{2,}/u,
  );
  assert.doesNotMatch(step, /runc|grep -v/u, 'لا استثناءَ باسمٍ في الخطوة');
});

test('TI-6: جردُ ما قبلَ غائبٌ ⇒ 3 ورمزٌ مسمّى، لا أثرٌ مكدّسٌ ولا نجاحٌ (‏WL-743)', async () => {
  const { dir, before } = rig();
  fs.rmSync(before);
  const r = await runMeasure({ dir, before, settleMs: 50 });
  assert.equal(r.status, 3, r.out);
  assert.match(r.out, /CI_TMP_INVENTORY_NO_BASELINE/u);
  assert.doesNotMatch(r.out, /ENOENT|at measure \(/u, 'لا أثرَ مكدّساً');
  assert.doesNotMatch(r.out, /TMPINV:first-snapshot/u, 'لا لقطةَ تُؤخَذُ بلا مرجع');
});

test('TI-7: جردُ ما قبلَ فارغٌ (‏`ls` سقطَ والأنبوبُ بلا pipefail) ⇒ يسقطُ مغلقاً لا نجاحَ (‏WL-743)', async () => {
  const { dir, before } = rig();
  fs.writeFileSync(before, '');
  const r = await runMeasure({ dir, before, settleMs: 50 });
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /pre-existing/u, 'كلُّ ما في المجلّدِ يُعَدُّ جديداً حين يفرغُ المرجع');
});

test('TI-9: المرجعُ مجلّدٌ ⇒ 4 و`CI_TMP_INVENTORY_BASELINE_NOT_FILE`، لا EISDIR مكدّسٌ ولا لقطة (‏مراجعةُ #15)', async () => {
  const { dir, before } = rig();
  fs.rmSync(before);
  fs.mkdirSync(before);
  const r = await runMeasure({ dir, before, settleMs: 50 });
  assert.equal(r.status, 4, r.out);
  assert.match(r.out, /CI_TMP_INVENTORY_BASELINE_NOT_FILE/u);
  assert.doesNotMatch(r.out, /EISDIR|at measure \(|at readFileSync/u, 'لا أثرَ مكدّساً');
  assert.doesNotMatch(r.out, /TMPINV:first-snapshot/u, 'لا لقطةَ تُؤخَذُ بلا مرجعٍ صالح');
});

test('TI-10: مجلّدُ القياسِ غائبٌ أو ملفّ ⇒ 4 و`CI_TMP_INVENTORY_DIR_INVALID`، لا ENOENT/ENOTDIR مكدّس (‏مراجعةُ #15)', async () => {
  for (const shape of ['absent', 'file']) {
    const { dir, before } = rig();
    fs.rmSync(dir, { recursive: true, force: true });
    if (shape === 'file') fs.writeFileSync(dir, '');
    const r = await runMeasure({ dir, before, settleMs: 50 });
    assert.equal(r.status, 4, `${shape}\n${r.out}`);
    assert.match(r.out, /CI_TMP_INVENTORY_DIR_INVALID/u, shape);
    assert.doesNotMatch(r.out, /at measure \(|at readdirSync/u, `${shape}: لا أثرَ مكدّساً`);
    assert.doesNotMatch(r.out, /TMPINV:first-snapshot/u, shape);
  }
});

test('TI-11: المرجعُ ملفٌّ صالحٌ ⇒ يُقاسُ (‏0)، فالفحوصُ الجديدةُ لا ترفضُ المسارَ السليم', async () => {
  const { dir, before } = rig();
  const r = await runMeasure({ dir, before, settleMs: 50 });
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /TMPINV:first-snapshot/u);
});

test('TI-8: ترتيبُ خطواتِ CI — الجردُ قبلَ الاختباراتِ بلا شرطٍ، والمقايسةُ بعدَها، ولا continue-on-error (‏WL-743)', () => {
  const wf = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'ci.yml'), 'utf8');
  /** @param {string} name */
  const stepOf = (name) => {
    const start = wf.indexOf(`- name: ${name}`);
    assert.ok(start > 0, `الخطوةُ باقية: ${name}`);
    return { start, text: wf.slice(start, wf.indexOf('\n      - name:', start + 10)) };
  };
  const inv = stepOf('جرد /tmp قبل الاختبارات');
  const tests = stepOf('الاختبارات\n');
  const after = stepOf('مقايسة /tmp بعد الاختبارات');
  assert.ok(
    inv.start < tests.start && tests.start < after.start,
    'الجردُ ثمّ الاختباراتُ ثمّ المقايسة',
  );
  assert.doesNotMatch(inv.text, /^\s+if:/mu, 'الجردُ لا يُشرَطُ فيُتخطّى');
  assert.match(
    inv.text,
    /> \/tmp\/\.xuux-tmp-before\.txt/u,
    'الجردُ يكتبُ الملفَّ الذي تقرؤه المقايسة',
  );
  for (const s of [inv, after])
    assert.doesNotMatch(s.text, /continue-on-error/u, 'لا تجاوزَ للسقوط');
});

// ‏— الطفرات: كلٌّ منها تُعيدُ عيباً بعينِه في نسخةٍ من المقياس، ويجبُ أن يرسبَ عليها اختبارُها المسمّى وينجحَ غيرُه.
/** @type {Array<{ name: string, expect: string[], edits: Array<[string | RegExp, string]> }>} */
const MUTANTS = [
  {
    name: 'لقطةٌ واحدةٌ (‏العيبُ قبلَ الإصلاح)',
    expect: ['TI-1', 'TI-3'],
    edits: [
      [
        '.filter((name) => later.has(name) && !prior',
        '.filter((name) => (later.has(name) || true) && !prior',
      ],
    ],
  },
  {
    name: 'استثناءُ اسمِ runc-process بدلَ القياس',
    expect: ['TI-1', 'TI-2'],
    edits: [
      [
        '!name.startsWith(SELF_PREFIX))',
        "!name.startsWith(SELF_PREFIX) && !name.startsWith('runc-process'))",
      ],
    ],
  },
  {
    name: 'الباقي لا يُسقِطُ الخطوة',
    expect: ['TI-2'],
    edits: [['    process.exit(1);\n', '    process.exit(0);\n']],
  },
  {
    name: 'غيابُ الجردِ يُعَدُّ نجاحاً (‏WL-743)',
    expect: ['TI-6'],
    edits: [['    process.exit(3);\n', '    process.exit(0);\n']],
  },
  {
    name: 'مرجعٌ فارغٌ يُعَدُّ نجاحاً (‏WL-743)',
    expect: ['TI-7'],
    edits: [
      [
        '  const left = await measure(',
        "  if (readFileSync(/** @type {string} */ (args.beforeFile), 'utf8').trim() === '') process.exit(0);\n  const left = await measure(",
      ],
    ],
  },
  {
    name: 'المرجعُ المجلّدُ يُعَدُّ صالحاً — عودةُ EISDIR المكدّس (‏مراجعةُ #15)',
    expect: ['TI-9'],
    edits: [['  if (!baselineStat.isFile()) {', '  if (false) {']],
  },
  {
    name: 'رمزُ خروجِ المدخلِ غيرِ الصالحِ يصيرُ نجاحاً (‏مراجعةُ #15)',
    expect: ['TI-9', 'TI-10'],
    edits: [['    process.exit(4);\n', '    process.exit(0);\n']],
  },
  {
    name: 'حذفُ فحصِ مجلّدِ القياس (‏مراجعةُ #15)',
    expect: ['TI-10'],
    edits: [
      ['    if (!statSync(args.dir).isDirectory())\n', '    if (false)\n'],
      ['    readdirSync(args.dir);\n  } catch (error) {', '  } catch (error) {'],
    ],
  },
  {
    name: 'حذفُ فحصِ الجردِ — عودةُ ENOENT المكدّس (‏WL-743)',
    expect: ['TI-6'],
    edits: [['  if (!existsSync(', '  if (false && !existsSync(']],
  },
];

for (const mutant of MUTANTS) {
  test(`TI-M: ${mutant.name} ⇒ يرسبُ ${mutant.expect.join(' و')}`, () => {
    const dir = registerTmpRoot(fs.mkdtempSync(path.join(os.tmpdir(), 'xuux-tmpinv-mut-')));
    for (const rel of [
      SCRIPT,
      SELF,
      path.join('tests', 'helpers'),
      path.join('.github', 'workflows', 'ci.yml'),
      'package.json',
    ]) {
      fs.cpSync(path.join(ROOT, rel), path.join(dir, rel), { recursive: true });
    }
    const file = path.join(dir, SCRIPT);
    let text = fs.readFileSync(file, 'utf8');
    for (const [from, to] of mutant.edits) {
      const after = text.replace(from, to);
      assert.notEqual(after, text, `الطفرةُ لم تنطبق — حدِّثْها ولا تُسقِطْها: ${mutant.name}`);
      text = after;
    }
    fs.writeFileSync(file, text);
    const r = spawnSync(
      process.execPath,
      ['--test', '--test-reporter=tap', '--test-name-pattern=^TI-[0-9]', SELF],
      {
        cwd: dir,
        encoding: 'utf8',
        env: { ...process.env, NODE_TEST_CONTEXT: undefined },
      },
    );
    const out = `${r.stdout}\n${r.stderr}`;
    assert.notEqual(r.status, 0, `نجحَ الاختبارُ على الطفرة: ${mutant.name}\n${out.slice(-1500)}`);
    const passed = [...out.matchAll(/^ok \d+ - (TI-\d+):/gmu)].map((m) => m[1]);
    assert.ok(
      passed.some((id) => !mutant.expect.includes(/** @type {string} */ (id))),
      `الطفرةُ أسقطَت كلَّ شيء (‏خطأُ تحميل): ${mutant.name}\n${out.slice(-1500)}`,
    );
    for (const id of mutant.expect) {
      assert.match(
        out,
        new RegExp(`^not ok \\d+ - ${id}:`, 'mu'),
        `${id} لم يرسب على: ${mutant.name}`,
      );
    }
  });
}

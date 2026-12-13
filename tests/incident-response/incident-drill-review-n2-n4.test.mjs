/**
 * `WL-705` — `DRILL-REVIEW/N2`–`N4` (‏مراجعةٌ مستقلّةٌ لـ`#710` على `49dfc840`):
 *   N2: تقريرٌ يقولُ حكماً ورمزُ الخروجِ غيرُه حينَ يتعذّرُ قيدُ الدفترِ بعدَ كتابةِ التقرير.
 *   N3: فشلُ أثرٍ بعدَ قيدِ `completed` يُلحِقُ `refused` يناقضُه.
 *   N4: `refusalFor` يُصنِّفُ `IncidentDrillError` برمزٍ خارجَ `INCIDENT_DRILL_ERRORS` شرطاً مسبقاً (‏78).
 * المنفِّذُ عمليّةٌ ابنةٌ حقيقيّة، والأثرُ يُقرأ من القرص. `N2N4_SCRIPTS_DIR` يُشيرُ إلى نسخةٍ مطفَّرة
 * في `incident-drill-review-n2-n4-mutations.test.mjs`؛ ولا يُمَسُّ المستودع.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { registerTmpRoot } from '../helpers/tmp-roots.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const SCRIPTS = process.env.N2N4_SCRIPTS_DIR ?? path.join(ROOT, 'scripts');
const DRILL = path.join(SCRIPTS, 'incident-drill.mjs');
const FACTS = /** @type {typeof import('../../scripts/lib/incident-drill-facts.mjs')} */ (
  await import(pathToFileURL(path.join(SCRIPTS, 'lib', 'incident-drill-facts.mjs')).href)
);

function makeRoot() {
  return registerTmpRoot(fs.mkdtempSync(path.join(os.tmpdir(), 'xuux-drill-n2n4-')));
}

/** @param {string} root */
function run(root) {
  const r = spawnSync(process.execPath, [DRILL, '--root', root, '--json'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return { status: r.status, stderr: String(r.stderr ?? '') };
}

/** @param {string} root @returns {string[]} */
function runFiles(root) {
  const runs = path.join(root, '.state/incident-drill/runs');
  if (!fs.existsSync(runs)) return [];
  return fs
    .readdirSync(runs)
    .flatMap((id) => fs.readdirSync(path.join(runs, id)).map((f) => `${id}/${f}`));
}

/** @param {string} file */
function ledger(file) {
  return fs
    .readFileSync(file, 'utf8')
    .split('\n')
    .filter((l) => l.trim() !== '')
    .map((l) => JSON.parse(l));
}

test('N2-1: قيدُ الدفترِ يتعذّر ⇒ 79 ولا تقريرٌ باقٍ يقولُ حكماً آخر (‏ولا ‎.pending)', () => {
  const root = makeRoot();
  // الدفترُ مجلَّدٌ لا ملفّ ⇒ الإلحاقُ يرمي EISDIR بعدَ أن تمشي السلسلة.
  fs.mkdirSync(path.join(root, '.state/incident-drill/ledger.jsonl'), { recursive: true });
  const { status, stderr } = run(root);
  assert.equal(status, 79, stderr);
  assert.match(stderr, /INCIDENT_DRILL_INTERNAL/u);
  const files = runFiles(root);
  assert.ok(
    files.some((f) => f.endsWith('/events.log')),
    `السلسلةُ لم تمشِ: ${files.join(', ')}`,
  );
  assert.deepEqual(
    files.filter((f) => f.includes('report.json')),
    [],
    'تقريرٌ باقٍ والحكمُ لم يُقيَّد',
  );
});

test('N3-1: آخرُ تمرينٍ يتعذّرُ بعدَ قيدِ completed ⇒ 79 ولا refused يناقضُه، والتقريرُ يطابقُ القيد', () => {
  const root = makeRoot();
  // ملفُّ آخرِ تمرينٍ مجلَّدٌ ⇒ `writeLastDrill` يرمي بعدَ القيد.
  fs.mkdirSync(path.join(root, '.state/incident-drill/last-drill.json'), { recursive: true });
  const { status, stderr } = run(root);
  assert.equal(status, 79, stderr);
  assert.match(stderr, /INCIDENT_DRILL_POST_COMMIT/u);
  const events = ledger(path.join(root, '.state/incident-drill/ledger.jsonl'));
  assert.deepEqual(
    events.map((e) => e.type),
    ['incident.drill.completed'],
    'أُلحِقَ بعدَ القيدِ ما يناقضُه',
  );
  const report = runFiles(root).find((f) => f.endsWith('/report.json'));
  assert.ok(report, 'التقريرُ غائبٌ والحكمُ مُقيَّد');
  const body = JSON.parse(
    fs.readFileSync(path.join(root, '.state/incident-drill/runs', report), 'utf8'),
  );
  assert.equal(body.verdict, events[0].detail.verdict);
  assert.equal(body.exitCode, events[0].detail.exitCode);
  // خروجُ العمليّةِ 79 والحكمُ المُقيَّدُ غيرُه (‏78 بالعقدِ الحقيقيِّ اليوم): الدفترُ المرجع.
  assert.notEqual(events[0].detail.exitCode, 79);
});

test('N4-1: IncidentDrillError برمزٍ خارجَ INCIDENT_DRILL_ERRORS ⇒ داخليٌّ 79 incident:failed', () => {
  const r = FACTS.refusalFor(new FACTS.IncidentDrillError('INCIDENT_DRILL_NOT_DECLARED', 'x'), 'l');
  assert.equal(r.code, FACTS.INCIDENT_DRILL_INTERNAL);
  assert.equal(r.exitCode, 79);
  assert.equal(r.verdict, FACTS.VERDICT_FAILED);
});

test('N4-2 (ضابط): المسمّى برمزٍ معلَنٍ ⇒ 78، وغيرُ المسمّى ⇒ 79', () => {
  for (const code of Object.values(FACTS.INCIDENT_DRILL_ERRORS)) {
    const r = FACTS.refusalFor(new FACTS.IncidentDrillError(code, 'x'), 'l');
    assert.deepEqual(
      [r.code, r.exitCode, r.verdict],
      [code, 78, FACTS.VERDICT_PRECONDITION_MISSING],
    );
  }
  const plain = Object.assign(new Error('x'), { code: FACTS.INCIDENT_DRILL_ERRORS.CONFIG_INVALID });
  assert.equal(FACTS.refusalFor(plain, 'l').exitCode, 79);
});

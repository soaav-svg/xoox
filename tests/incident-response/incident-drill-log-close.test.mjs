// `WL-695` (‏`DRILL-O4`، الملاحظةُ O-4 من مراجعةِ #696): `runIncidentDrill` يُغلِقُ سجلَّه الدائمَ في `finally`.
//
// `PersistentEventLog` يأخذُ قفلاً بملفِّ `<السجلّ>.lock` (‏رقمُ العمليّةِ ورمز)، ولا يفلتُه إلا `close()`. فسجلٌّ لا
// يُغلَقُ يتركُ `events.log.lock` في كلِّ مجلَّدِ تشغيل. يُقاسُ هنا بعدَ النجاح (‏0) وبعدَ الشرطِ الغائب (‏78)
// وبعدَ الإخفاق (‏79) بعمليّةٍ ابنةٍ حقيقيّة، وبعدَ رميٍ يفلتُ من `runIncidentDrill` بندائِها مباشرةً.
// ولا يُكتَبُ شيءٌ في `config/` الحقيقيّ.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import YAML from 'yaml';

import { registerTmpRoot } from '../helpers/tmp-roots.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const SCRIPTS = process.env.O4_SCRIPTS_DIR ?? path.join(ROOT, 'scripts');
const DRILL_SCRIPT = path.join(SCRIPTS, 'incident-drill.mjs');
const FACTS = path.join(SCRIPTS, 'lib', 'incident-drill-facts.mjs');
const CONFIG_DIR = path.join(ROOT, 'config');

/** @returns {string} */
function makeRoot() {
  return registerTmpRoot(fs.mkdtempSync(path.join(os.tmpdir(), 'incident-drill-o4-')));
}

/**
 * @param {(doc: any) => any} edit
 * @returns {string}
 */
function makeConfig(edit) {
  const dir = path.join(makeRoot(), 'config');
  fs.cpSync(CONFIG_DIR, dir, { recursive: true });
  const file = path.join(dir, 'incident-drill.yaml');
  fs.writeFileSync(file, YAML.stringify(edit(YAML.parse(fs.readFileSync(file, 'utf8')))), 'utf8');
  return dir;
}

/** @param {string[]} args */
function runDrill(args) {
  const outcome = spawnSync(process.execPath, [DRILL_SCRIPT, ...args, '--json'], {
    encoding: 'utf8',
    shell: false,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  /** @type {Record<string, any>} */
  let report;
  try {
    report = JSON.parse(String(outcome.stdout ?? ''));
  } catch {
    report = {};
  }
  return { status: outcome.status, report, stderr: String(outcome.stderr ?? '') };
}

/**
 * السجلُّ كُتِبَ (‏فالقفلُ أُخِذَ فعلاً) ولا قفلَ باقياً بعدَه.
 *
 * @param {string} eventLog
 */
function assertLogClosed(eventLog) {
  assert.ok(fs.existsSync(eventLog), `السجلُّ غائب: ${eventLog}`);
  assert.ok(fs.statSync(eventLog).size > 0, 'السجلُّ فارغ — لم يُكتَب فيه شيء');
  const leftovers = fs
    .readdirSync(path.dirname(eventLog))
    .filter((name) => name.startsWith(`${path.basename(eventLog)}.lock`));
  assert.deepEqual(leftovers, [], `قفلٌ باقٍ بعدَ التشغيل: ${leftovers.join('، ')}`);
}

test('O4-1: بعدَ 78 بالعقدِ المُلتزَمِ لا يبقى events.log.lock', () => {
  const root = makeRoot();
  const { status, report, stderr } = runDrill(['--root', root]);
  assert.equal(status, 78, stderr);
  assert.equal(report.verdict, 'incident:precondition-missing');
  assertLogClosed(report.eventLog);
});

test('O4-2: بعدَ 0 (‏مناوبون مسمَّون بتثبيتاتِ اختبارٍ لا أشخاص) لا يبقى events.log.lock', () => {
  const root = makeRoot();
  const config = makeConfig((doc) => {
    for (const entry of doc.staffing.onCall) {
      entry.person = `person:test-fixture-not-a-person-${String(entry.contact).replace('contact:', '')}`;
    }
    return doc;
  });
  const { status, report, stderr } = runDrill(['--root', root, '--config', config]);
  assert.equal(status, 0, stderr);
  assertLogClosed(report.eventLog);
});

test('O4-6: العقدُ لا يُضعَف — بادئةُ `test-fixture:` تُرفَضُ ولا يُفتَحُ سجلٌّ ولا قفل', () => {
  const root = makeRoot();
  const config = makeConfig((doc) => {
    for (const entry of doc.staffing.onCall) {
      entry.person = `test-fixture:not-a-person:${String(entry.contact).replace('contact:', '')}`;
    }
    return doc;
  });
  const { status, stderr } = runDrill(['--root', root, '--config', config]);
  assert.equal(status, 78, stderr);
  assert.match(stderr, /INCIDENT_DRILL_CONFIG_INVALID/u);
  const leftovers = fs
    .readdirSync(root, { recursive: true })
    .map(String)
    .filter((name) => name.includes('events.log.lock'));
  assert.deepEqual(leftovers, [], `قفلٌ باقٍ بعدَ إعدادٍ مرفوض: ${leftovers.join('، ')}`);
});

test('O4-3: بعدَ 79 (‏سيناريو لا يُشعِلُ قواعدَه) لا يبقى events.log.lock', () => {
  const root = makeRoot();
  const config = makeConfig((doc) => {
    doc.scenarios.find((/** @type {any} */ s) => s.fault === 'slow').fault = 'silence';
    return doc;
  });
  const { status, report, stderr } = runDrill(['--root', root, '--config', config]);
  assert.equal(status, 79, stderr);
  assert.ok(report.failures.length > 0);
  assertLogClosed(report.eventLog);
});

test('O4-4: رميٌ يفلتُ من runIncidentDrill بعدَ فتحِ السجلِّ لا يتركُ قفلاً، والرميُ نفسُه يصلُ المُنادي', async () => {
  const facts = await import(FACTS);
  const policies = facts.loadDrillPolicies(CONFIG_DIR);
  const contract = facts.loadIncidentDrillContract({
    configDir: CONFIG_DIR,
    incident: policies.incident,
  });
  const dir = makeRoot();
  const eventLogFile = path.join(dir, 'events.log');
  // وثيقةٌ تالفةٌ بعدَ التحميل: `rotation` بلا `cycleMs` قابلٍ للقراءة يرمي `TypeError` بعدَ فتحِ السجلّ.
  const broken = { ...policies, incident: { ...policies.incident, rotation: undefined } };
  await assert.rejects(
    () => facts.runIncidentDrill({ contract, policies: broken, eventLogFile }),
    TypeError,
  );
  assert.ok(fs.existsSync(eventLogFile), 'السجلُّ لم يُفتَح قبلَ الرمي — الحالةُ لا تقيسُ شيئاً');
  const leftovers = fs.readdirSync(dir).filter((name) => name.startsWith('events.log.lock'));
  assert.deepEqual(leftovers, [], `قفلٌ باقٍ بعدَ الرمي: ${leftovers.join('، ')}`);
});

test('O4-5 (‏حدّ): السجلُّ بعدَ الإغلاقِ يُفتَحُ من جديدٍ لكاتبٍ آخرَ يأخذُ القفلَ ويفلتُه', async () => {
  const root = makeRoot();
  const { status, report } = runDrill(['--root', root]);
  assert.equal(status, 78);
  const { PersistentEventLog } = await import(
    path.join(ROOT, 'src', 'root-of-trust', 'persistent-log.mjs')
  );
  const reopened = new PersistentEventLog(report.eventLog, { fsync: false });
  try {
    assert.ok(fs.existsSync(`${report.eventLog}.lock`), 'الكاتبُ الجديدُ أخذَ القفل');
  } finally {
    reopened.close();
  }
  assert.equal(fs.existsSync(`${report.eventLog}.lock`), false);
});

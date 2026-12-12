// `WL-694` (‏`DRILL-O3`، الملاحظةُ O-3 من مراجعةِ #696): قيدُ رفضِ التمرينِ في الدفترِ يتبعُ رمزَ الخروج.
//
// الخطأُ غيرُ المتوقَّع (‏ليس `IncidentDrillError`) يخرجُ 79، فقيدُه `INCIDENT_DRILL_INTERNAL` و`incident:failed`
// لا `INCIDENT_DRILL_CONFIG_INVALID` و`incident:precondition-missing`. والدفترُ مسارُه `contract.ledger.path`
// حينَ يكونُ العقدُ محمَّلاً، لا المسارُ الحرفيُّ `.state/incident-drill/ledger.jsonl`.
//
// والخطأُ غيرُ المتوقَّعِ يُصنَعُ بلا تعديلِ شيفرة: ملفٌّ عاديٌّ مكانَ مجلَّدِ `source.runsDir` فيرمي
// `fs.mkdirSync` خطأَ نظامٍ (‏ENOTDIR/EEXIST) بعدَ تحميلِ العقد. ولا يُكتَبُ شيءٌ في `config/` الحقيقيّ.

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
const DRILL_SCRIPT = process.env.O3_DRILL_SCRIPT ?? path.join(ROOT, 'scripts/incident-drill.mjs');
const CONFIG_DIR = path.join(ROOT, 'config');
const DEFAULT_LEDGER = '.state/incident-drill/ledger.jsonl';
const CUSTOM_LEDGER = '.state/drill-o3-custom/ledger.jsonl';

const committed = YAML.parse(fs.readFileSync(path.join(CONFIG_DIR, 'incident-drill.yaml'), 'utf8'));

/** @returns {string} */
function makeRoot() {
  return registerTmpRoot(fs.mkdtempSync(path.join(os.tmpdir(), 'incident-drill-o3-')));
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

/** @param {string} root */
function blockRunsDir(root) {
  const runs = path.join(root, committed.source.runsDir);
  fs.mkdirSync(path.dirname(runs), { recursive: true });
  fs.writeFileSync(runs, 'ليس مجلَّداً — يُرغِمُ mkdirSync على خطأِ نظام\n', 'utf8');
}

/** @param {string[]} args */
function runDrill(args) {
  const outcome = spawnSync(process.execPath, [DRILL_SCRIPT, ...args], {
    encoding: 'utf8',
    shell: false,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return { status: outcome.status, stderr: String(outcome.stderr ?? '') };
}

/**
 * @param {string} root
 * @param {string} rel
 * @returns {Array<Record<string, any>>}
 */
function readLedger(root, rel) {
  return fs
    .readFileSync(path.join(root, rel), 'utf8')
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => JSON.parse(line));
}

test('O3-1: خطأٌ غيرُ متوقَّعٍ بالعقدِ المُلتزَم ⇒ 79، والقيدُ INCIDENT_DRILL_INTERNAL وincident:failed', () => {
  const root = makeRoot();
  blockRunsDir(root);
  const { status, stderr } = runDrill(['--root', root, '--json']);
  assert.equal(status, 79, stderr);
  assert.match(stderr, /\[INCIDENT_DRILL_INTERNAL\]/u);
  const events = readLedger(root, DEFAULT_LEDGER);
  assert.equal(events.length, 1);
  const event = events[0];
  assert.ok(event);
  assert.equal(event.type, committed.ledger.refusedEvent);
  assert.equal(event.production, false);
  assert.equal(event.detail.code, 'INCIDENT_DRILL_INTERNAL');
  assert.equal(event.detail.verdict, 'incident:failed');
  assert.equal(event.detail.exitCode, 79);
});

test('O3-2: عقدٌ محمَّلٌ بمسارِ دفترٍ آخر ⇒ القيدُ في contract.ledger.path لا في المسارِ الحرفيّ', () => {
  const root = makeRoot();
  blockRunsDir(root);
  const config = makeConfig((doc) => {
    doc.ledger.path = CUSTOM_LEDGER;
    return doc;
  });
  const { status, stderr } = runDrill(['--root', root, '--config', config, '--json']);
  assert.equal(status, 79, stderr);
  assert.equal(
    fs.existsSync(path.join(root, DEFAULT_LEDGER)),
    false,
    'قيدٌ في المسارِ الحرفيِّ والعقدُ يُسمّي غيرَه',
  );
  const event = readLedger(root, CUSTOM_LEDGER)[0];
  assert.ok(event);
  assert.equal(event.detail.code, 'INCIDENT_DRILL_INTERNAL');
  assert.equal(event.detail.verdict, 'incident:failed');
});

test('O3-3 (‏حدّ): IncidentDrillError بعقدٍ غائبٍ يبقى 78 وINCIDENT_DRILL_CONFIG_INVALID وprecondition-missing في المسارِ الاحتياطيّ', () => {
  const root = makeRoot();
  const config = path.join(makeRoot(), 'config');
  fs.cpSync(CONFIG_DIR, config, { recursive: true });
  fs.rmSync(path.join(config, 'incident-drill.yaml'));
  const { status, stderr } = runDrill(['--root', root, '--config', config, '--json']);
  assert.equal(status, 78, stderr);
  const event = readLedger(root, DEFAULT_LEDGER)[0];
  assert.ok(event);
  assert.equal(event.type, 'incident.drill.refused');
  assert.equal(event.detail.code, 'INCIDENT_DRILL_CONFIG_INVALID');
  assert.equal(event.detail.verdict, 'incident:precondition-missing');
  assert.equal(event.detail.exitCode, 78);
});

test('O3-4 (‏حدّ): عقدٌ يرسبُ مخطَّطُه (‏فلم يُحمَّل) ⇒ 78 والقيدُ في المسارِ الاحتياطيِّ لا في مسارِه المكتوب', () => {
  const root = makeRoot();
  const config = makeConfig((doc) => {
    doc.ledger.path = CUSTOM_LEDGER;
    doc.unexpectedKey = true;
    return doc;
  });
  const { status, stderr } = runDrill(['--root', root, '--config', config, '--json']);
  assert.equal(status, 78, stderr);
  assert.equal(fs.existsSync(path.join(root, CUSTOM_LEDGER)), false);
  const event = readLedger(root, DEFAULT_LEDGER)[0];
  assert.ok(event);
  assert.equal(event.detail.code, 'INCIDENT_DRILL_CONFIG_INVALID');
  assert.equal(event.detail.verdict, 'incident:precondition-missing');
});

test('O3-5 (‏حدّ): وسيطٌ غيرُ معروف ⇒ 78 وINCIDENT_DRILL_ARGUMENT_INVALID', () => {
  const root = makeRoot();
  const { status, stderr } = runDrill(['--root', root, '--bogus']);
  assert.equal(status, 78, stderr);
  const event = readLedger(root, DEFAULT_LEDGER)[0];
  assert.ok(event);
  assert.equal(event.detail.code, 'INCIDENT_DRILL_ARGUMENT_INVALID');
  assert.equal(event.detail.verdict, 'incident:precondition-missing');
});

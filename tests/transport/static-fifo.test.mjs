/**
 * `XVR-006` — أنبوبٌ مسمّى (‏FIFO) في مجلدِ الواجهةِ لا يجمّدُ الخادم.
 *
 * إصلاحُ `XVR-002` فتحَ الملفَّ قبلَ `fstat`، وفتحُ FIFO للقراءةِ بلا كاتبٍ يحجبُ، والنداءُ متزامنٌ فتتوقّفُ
 * حلقةُ الأحداثِ كلُّها. والنداءُ يُجرى في **عمليّةٍ فرعيّةٍ بمهلة**: فلو عادَ الحجبُ قُتلت الفرعيّةُ ورسبَ
 * الاختبارُ، ولا تعلقُ المجموعة.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { registerTmpRoot } from '../helpers/tmp-roots.mjs';

const STATIC_URL = pathToFileURL(path.join(process.cwd(), 'src', 'transport', 'static.mjs')).href;
/** مهلةُ الفرعيّة: أوسعُ كثيراً من الزمنِ المقيس (‏~1ms) وأضيقُ من أن تُعلّقَ المجموعة. */
const CHILD_TIMEOUT_MS = 5000;

/**
 * يُشغِّلُ `resolveStaticFile(root, pathname)` في عمليّةٍ فرعيّةٍ ويُرجِعُ نتيجتَها وزمنَها.
 * @param {string} root
 * @param {string} pathname
 */
function resolveInChild(root, pathname) {
  const code = `import { resolveStaticFile } from ${JSON.stringify(STATIC_URL)};
const t0 = Date.now();
const r = resolveStaticFile(${JSON.stringify(root)}, ${JSON.stringify(pathname)});
process.stdout.write(JSON.stringify({ result: r === null ? null : r.body.toString('utf8'), ms: Date.now() - t0 }));`;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], {
    encoding: 'utf8',
    timeout: CHILD_TIMEOUT_MS,
    killSignal: 'SIGKILL',
  });
  return r;
}

function layout() {
  const root = registerTmpRoot(fs.mkdtempSync(path.join(os.tmpdir(), 'xvr006-')));
  fs.writeFileSync(path.join(root, 'ok.js'), 'legit');
  execFileSync('mkfifo', [path.join(root, 'app.js')]);
  return root;
}

test('XVR006-1: FIFO بامتدادٍ مُعلَنٍ ⇒ null خلالَ أقلَّ من ثانيةٍ ولا حجب', () => {
  const root = layout();
  const r = resolveInChild(root, '/app.js');
  assert.equal(r.signal, null, `الفرعيّةُ قُتلت بالمهلة (${CHILD_TIMEOUT_MS}ms): الفتحُ حجبَ`);
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.equal(out.result, null);
  assert.ok(out.ms < 1000, `استغرقَ ${out.ms}ms`);
});

test('XVR006-2: الملفُّ العاديُّ في الجذرِ نفسِه يُخدَمُ كما هو مع O_NONBLOCK', () => {
  const root = layout();
  const r = resolveInChild(root, '/ok.js');
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout).result, 'legit');
});

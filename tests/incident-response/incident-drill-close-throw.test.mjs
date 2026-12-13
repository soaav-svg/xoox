// `WL-703` (‏`DRILL-O4/CLOSE-THROW`، الشطرُ المفوَّضُ من ملاحظةِ المراجعةِ المستقلّةِ لإغلاقِ `DRILL-O4`):
// إغلاقُ سجلِّ التمرينِ إن رمى **لا يحجبُ** خطأَ الجسمِ الأصليّ، وبعدَ جسمٍ ناجحٍ يرمي فلا يُعلَنُ حكمٌ على سجلٍّ لم
// يُغلَقْ سليماً.
//
// يُرمى `EIO` من `fs.closeSync` **على واصفِ ملفِّ السجلِّ وحدَه** (‏يُعرَفُ بـ`/proc/self/fd`) عبرَ
// `syncBuiltinESMExports`، بعدَ إغلاقِ الواصفِ فعلاً فلا يتسرّب. ولا يُكتَبُ شيءٌ في `config/`.
//
// **حدٌّ معلَن:** القفلُ `events.log.lock` يبقى بعدَ إغلاقٍ رمى — تحريرُه في `PersistentEventLog.close()`
// (‏`src/root-of-trust/persistent-log.mts` المحميّ) شطرٌ بقرارِ المالك، ويقيسُه `C3` هنا حدّاً لا إصلاحاً.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { registerTmpRoot } from '../helpers/tmp-roots.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const SCRIPTS = process.env.O4_SCRIPTS_DIR ?? path.join(ROOT, 'scripts');
const FACTS = path.join(SCRIPTS, 'lib', 'incident-drill-facts.mjs');
const CONFIG_DIR = path.join(ROOT, 'config');

/** @returns {string} */
function makeRoot() {
  return registerTmpRoot(fs.mkdtempSync(path.join(os.tmpdir(), 'incident-drill-close-throw-')));
}

/**
 * يُسلِّحُ `closeSync` ليرميَ `EIO` على واصفِ `target` بعدَ إغلاقِه فعلاً.
 * @param {string} target
 * @returns {{ calls: () => number, restore: () => void }}
 */
function armCloseThrow(target) {
  const original = fs.closeSync;
  let calls = 0;
  fs.closeSync = (/** @type {number} */ fd) => {
    const where = (() => {
      try {
        return fs.readlinkSync(`/proc/self/fd/${fd}`);
      } catch {
        return '';
      }
    })();
    original(fd);
    if (where === target) {
      calls++;
      const error = /** @type {NodeJS.ErrnoException} */ (new Error('EIO: injected close failure'));
      error.code = 'EIO';
      throw error;
    }
  };
  syncBuiltinESMExports();
  return {
    calls: () => calls,
    restore() {
      fs.closeSync = original;
      syncBuiltinESMExports();
    },
  };
}

async function load() {
  const facts = await import(FACTS);
  const policies = facts.loadDrillPolicies(CONFIG_DIR);
  const contract = facts.loadIncidentDrillContract({
    configDir: CONFIG_DIR,
    incident: policies.incident,
  });
  return { facts, policies, contract };
}

test('C1: جسمٌ يرمي وإغلاقٌ يرمي ⇒ الخطأُ الأصليُّ يصلُ المُنادي وخطأُ الإغلاقِ مُرفَقٌ به', async () => {
  const { facts, policies, contract } = await load();
  const eventLogFile = path.join(makeRoot(), 'events.log');
  const broken = { ...policies, incident: { ...policies.incident, rotation: undefined } };
  const armed = armCloseThrow(eventLogFile);
  try {
    await assert.rejects(
      () => facts.runIncidentDrill({ contract, policies: broken, eventLogFile }),
      (/** @type {any} */ error) => {
        assert.ok(error instanceof TypeError, `حُجِبَ الأصليّ: ${error?.code ?? error}`);
        assert.equal(/** @type {any} */ (error).closeError?.code, 'EIO');
        assert.equal(Object.keys(error).includes('closeError'), false, 'closeError معدود');
        return true;
      },
    );
  } finally {
    armed.restore();
  }
  assert.equal(armed.calls(), 1, 'الإغلاقُ لم يُنادَ على واصفِ السجلّ — الحالةُ لا تقيس');
});

test('C2: جسمٌ ينجحُ وإغلاقٌ يرمي ⇒ يُرمى EIO ولا يُعادُ حكم', async () => {
  const { facts, policies, contract } = await load();
  const eventLogFile = path.join(makeRoot(), 'events.log');
  const armed = armCloseThrow(eventLogFile);
  /** @type {unknown} */
  let returned;
  try {
    await assert.rejects(
      async () => {
        returned = await facts.runIncidentDrill({ contract, policies, eventLogFile });
      },
      (/** @type {any} */ error) => error?.code === 'EIO',
    );
  } finally {
    armed.restore();
  }
  assert.equal(returned, undefined, 'أُعيدَ حكمٌ على سجلٍّ لم يُغلَقْ سليماً');
  assert.equal(armed.calls(), 1);
});

test('C3 (‏حدٌّ معلَن): بعدَ إغلاقٍ رمى يبقى events.log.lock — تحريرُه شطرُ المالكِ في الملفِّ المحميّ', async () => {
  const { facts, policies, contract } = await load();
  const dir = makeRoot();
  const eventLogFile = path.join(dir, 'events.log');
  const armed = armCloseThrow(eventLogFile);
  try {
    await assert.rejects(() => facts.runIncidentDrill({ contract, policies, eventLogFile }));
  } finally {
    armed.restore();
  }
  assert.ok(
    fs.existsSync(`${eventLogFile}.lock`),
    'تغيّرَ سلوكُ الملفِّ المحميّ — حدِّثِ الدَّينَ والاختبار',
  );
});

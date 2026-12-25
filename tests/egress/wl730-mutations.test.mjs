/**
 * `LIVE-90` ④ (‏`WL-730`) — قياسُ القياسِ بالطفرات: كلُّ طفرةٍ في `src/egress/egress-gate.mjs` تُعيدُ في نسخةٍ مؤقّتةٍ
 * من الشجرةِ مسلكاً خامّاً بعينِه، ثمّ يُشغَّلُ `wl730-gate-internal-throws.test.mjs` عليها **ويجبُ أن يرسبَ الاختبارُ
 * المسمّى**. والشجرةُ غيرُ المطفَّرةِ تنجحُ في النسخةِ نفسِها. ولا تُمَسُّ ملفّاتُ المستودع.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { registerTmpRoot } from '../helpers/tmp-roots.mjs';

const ROOT = process.cwd();
const TARGET = path.join('tests', 'egress', 'wl730-gate-internal-throws.test.mjs');
const GATE = path.join('src', 'egress', 'egress-gate.mjs');

/**
 * @typedef {{ name: string, expect: string[], edits: Array<[string | RegExp, string]>, file?: string }} Mutant
 * @type {Mutant[]}
 */
const MUTANTS = [
  {
    name: 'XV-16: رمزُ الناقلِ بـ`.has` المباشرِ ويُعادُ `desc.value` (‏الرأسُ `26114fe8`)',
    expect: ['W730-28', 'W730-29', 'W730-31', 'W730-32'],
    edits: [
      [
        "errorCode = closedCode(KNOWN_TRANSPORT_CODES, KNOWN_TRANSPORT_CANON, desc.value) ?? 'OTHER';",
        "errorCode = typeof desc.value === 'string' && KNOWN_TRANSPORT_CODES.has(desc.value) ? desc.value : 'OTHER';",
      ],
    ],
  },
  {
    name: 'XV-16: رمزُ الناقلِ بـ`.has` المباشرِ وحدَه (‏والقيمةُ من الجدولِ القانونيّ)',
    expect: ['W730-29'],
    edits: [
      [
        "errorCode = closedCode(KNOWN_TRANSPORT_CODES, KNOWN_TRANSPORT_CANON, desc.value) ?? 'OTHER';",
        "errorCode = (typeof desc.value === 'string' && KNOWN_TRANSPORT_CODES.has(desc.value) && Object.hasOwn(KNOWN_TRANSPORT_CANON, desc.value) ? KNOWN_TRANSPORT_CANON[desc.value] : null) ?? 'OTHER';",
      ],
    ],
  },
  {
    name: 'XV-16: رمزُ `verify` بـ`.has` المباشرِ ويُعادُ `desc.value` (‏الرأسُ `26114fe8`)',
    expect: ['W730-30'],
    edits: [
      [
        'const code = closedCode(KNOWN_VERIFY_CODES, KNOWN_VERIFY_CANON, desc.value);',
        "const code = typeof desc.value === 'string' && KNOWN_VERIFY_CODES.has(desc.value) ? desc.value : null;",
      ],
    ],
  },
  {
    name: 'XV-16: `closedCode` يفحصُ بـ`.has` المباشرِ لا المأسور',
    expect: ['W730-29', 'W730-30'],
    edits: [['capturedSetHas(set, value) !== true', 'set.has(value) !== true']],
  },
  {
    name: 'XV-16: حقولُ الظرفِ بـ`.has` المباشر',
    expect: ['W730-33'],
    edits: [['capturedSetHas(ENVELOPE_FIELDS, key) !== true', '!ENVELOPE_FIELDS.has(key)']],
  },
  {
    name: 'XV-16: صنفُ الخطأِ بـ`Array.prototype.find` وقتَ الاستدعاء',
    expect: ['W730-34'],
    edits: [
      [
        '        /** @type {[object, string] | null} */\n        let hit = null;\n        for (let i = 0; i < BUILTIN_ERROR_CLASSES.length; i++) {\n          const entry = /** @type {[object, string]} */ (BUILTIN_ERROR_CLASSES[i]);\n          if (entry[0] === proto) {\n            hit = entry;\n            break;\n          }\n        }',
        '        const hit = BUILTIN_ERROR_CLASSES.find(([p]) => p === proto) ?? null;',
      ],
    ],
  },
  {
    name: 'رميُ المصنِّفِ يُعادُ خامّاً',
    expect: ['W730-1'],
    edits: [['classifierThrew = true;\n        classifierError = error;', 'throw error;']],
  },
  {
    name: 'القيمةُ المسجَّلةُ تُحوَّلُ بـ`String()`',
    expect: ['W730-2'],
    edits: [
      [
        "const shown = typeof recorded === 'string' ? recorded : `(‏${typeof recorded})`;",
        'const shown = String(recorded);',
      ],
    ],
  },
  {
    name: 'رميُ `authorize` يُعادُ خامّاً',
    expect: ['W730-3', 'W730-4'],
    edits: [['authorizeThrew = true;\n      authorizeError = error;', 'throw error;']],
  },
  {
    name: 'فشلُ قيدِ المحاولةِ يُعادُ خامّاً',
    expect: ['W730-5'],
    edits: [
      [
        '    } catch {\n      attemptLogFailed = true;\n    }',
        '    } catch (e) {\n      throw e;\n    }',
      ],
    ],
  },
  {
    name: 'فشلُ قيدِ الخاتمةِ يُعادُ خامّاً',
    expect: ['W730-6'],
    edits: [
      [
        '    } catch {\n      outcomeLogFailed = true;\n    }',
        '    } catch (e) {\n      throw e;\n    }',
      ],
    ],
  },
  {
    name: 'فشلُ قيدِ الرفضِ يُعادُ خامّاً',
    expect: ['W730-7'],
    edits: [
      [
        '    } catch (recordError) {\n      outcome.refusalRecorded = false;',
        '    } catch (recordError) {\n      throw recordError;',
      ],
    ],
  },
  {
    name: 'فشلُ حاجبِ الحجرِ يُعادُ خامّاً',
    expect: ['W730-8'],
    edits: [
      [
        '      } catch (reportError) {\n        outcome.quarantineReported = false;',
        '      } catch (reportError) {\n        throw reportError;',
      ],
    ],
  },
  {
    name: 'تشخيصُ عطلِ قيدِ الرفضِ يحملُ الرسالةَ الخامّة',
    expect: ['W730-26'],
    edits: [
      [
        'outcome.refusalRecordDiagnostic = transportFailureDiagnostic(recordError);',
        'outcome.refusalRecordDiagnostic = { ...transportFailureDiagnostic(recordError), message: String(/** @type {any} */ (recordError)?.message) };',
      ],
    ],
  },
  {
    name: 'تشخيصُ عطلِ قيدِ الرفضِ يُحذَف',
    expect: ['W730-26'],
    edits: [['outcome.refusalRecordDiagnostic = transportFailureDiagnostic(recordError);', '']],
  },
  {
    name: 'تشخيصُ عطلِ حاجبِ الحجرِ يحملُ الرسالةَ الخامّة',
    expect: ['W730-27'],
    edits: [
      [
        'outcome.quarantineReportDiagnostic = transportFailureDiagnostic(reportError);',
        'outcome.quarantineReportDiagnostic = { ...transportFailureDiagnostic(reportError), message: String(/** @type {any} */ (reportError)?.message) };',
      ],
    ],
  },
  {
    name: 'الإذنُ يُقرأُ صدقاً لا `true` حرفاً',
    expect: ['W730-9'],
    edits: [['allowed: allowed === true,', 'allowed: Boolean(allowed),']],
  },
  {
    name: '«بعدَ المحاولة» لفشلِ النقلِ وحدَه (‏العيبُ قبلَ إصلاحِ مراجعةِ `#2`)',
    expect: ['W730-11'],
    file: 'src/egress/attempt-facts.mjs',
    edits: [
      [
        'new Set([EGRESS_ERRORS.TRANSPORT_FAILED, EGRESS_ERRORS.OUTCOME_LOG_FAILED])',
        'new Set([EGRESS_ERRORS.TRANSPORT_FAILED])',
      ],
    ],
  },
  {
    name: 'البريدُ يُصنِّفُ «بعدَ المحاولة» برمزِ فشلِ النقلِ وحدَه',
    expect: ['W730-11'],
    file: 'src/notifications/channels/email.mjs',
    edits: [
      [
        "code.startsWith('EGRESS_') && transportAttemptOf(error) === null",
        "code.startsWith('EGRESS_') && code !== 'EGRESS_TRANSPORT_FAILED'",
      ],
    ],
  },
  {
    name: 'رمزُ القرارِ يُقرأُ خامّاً فيُحوَّلُ في قالبِ الرسالةِ خارجَ الحراسة (‏مراجعةُ `#2` الحاجبة)',
    expect: ['W730-12', 'W730-13', 'W730-14'],
    edits: [['code: decisionCodeText(code),', 'code,']],
  },
  {
    name: 'سببُ القرارِ يُقرأُ خامّاً فيُحوَّلُ في قالبِ الرسالةِ خارجَ الحراسة',
    expect: ['W730-12', 'W730-13', 'W730-14', 'W730-17', 'W730-18'],
    edits: [['reason: DECISION_REASON_WITHHELD,\n', 'reason: raw.reason,\n']],
  },
  {
    name: 'سببٌ نصّيٌّ يُنسَخُ (‏ولو بعدَ فحصِ النوع) (‏مراجعةُ `#2` الثالثة)',
    expect: ['W730-14', 'W730-15', 'W730-18'],
    edits: [
      [
        'reason: DECISION_REASON_WITHHELD,\n',
        "reason: typeof raw.reason === 'string' ? raw.reason : DECISION_REASON_WITHHELD,\n",
      ],
    ],
  },
  {
    name: 'رمزٌ بالشكلِ المقبولِ يُقبَلُ بلا القائمةِ المغلقة (‏مراجعةُ `#2` الثالثة)',
    expect: ['W730-14'],
    edits: [
      [
        'isKnownDecisionCode(code) ? code : DECISION_CODE_UNLISTED',
        "typeof code === 'string' && /^[A-Z][A-Z0-9_]{0,63}$/u.test(code) ? code : DECISION_CODE_UNLISTED",
      ],
    ],
  },
  {
    name: 'رمزٌ معروفٌ يُحذَفُ من القائمة',
    expect: ['W730-16'],
    edits: [["    'POLICY_NO_MATCH',\n", '']],
  },
  {
    name: 'رمزٌ زائدٌ يُضافُ إلى القائمة',
    expect: ['W730-16'],
    edits: [["    'POLICY_DENY',\n", "    'POLICY_DENY',\n    'POLICY_ALLOW',\n"]],
  },
  {
    name: 'كلُّ رمزٍ يُحجَبُ ولو كانَ رمزَ نقطةِ التفويضِ الحقيقيّ',
    expect: ['W730-15', 'W730-17', 'W730-18'],
    edits: [
      [
        'isKnownDecisionCode(code) ? code : DECISION_CODE_UNLISTED',
        'isKnownDecisionCode(code) ? DECISION_CODE_UNLISTED : DECISION_CODE_UNLISTED',
      ],
    ],
  },
  {
    name: 'المجموعةُ الداخليّةُ تُصدَّرُ نفسُها (‏مراجعةُ `#2` الرابعة)',
    expect: ['W730-19'],
    edits: [
      [
        'export const KNOWN_DECISION_CODES = Object.freeze([...DECISION_CODES]);',
        'export const KNOWN_DECISION_CODES = Object.freeze(DECISION_CODES);',
      ],
    ],
  },
  {
    name: 'الفحصُ بـ`has` غيرِ مأسور',
    expect: ['W730-19'],
    edits: [['apply(setHas, DECISION_CODES, [code]) === true', 'DECISION_CODES.has(code)']],
  },
  {
    name: 'رموزُ «بعدَ المحاولة»: المجموعةُ الداخليّةُ تُصدَّرُ نفسُها',
    expect: ['W730-20'],
    file: 'src/egress/attempt-facts.mjs',
    edits: [
      [
        'export const AFTER_ATTEMPT_CODES = Object.freeze([...AFTER_ATTEMPT]);',
        'export const AFTER_ATTEMPT_CODES = Object.freeze(AFTER_ATTEMPT);',
      ],
    ],
  },
  {
    name: 'رموزُ «بعدَ المحاولة»: الفحصُ بـ`has` غيرِ مأسور',
    expect: ['W730-20'],
    file: 'src/egress/attempt-facts.mjs',
    edits: [['apply(setHas, AFTER_ATTEMPT, [code]) === true', 'AFTER_ATTEMPT.has(code)']],
  },
  {
    name: '`policyId` يُقرأُ مرّتين (‏فحصٌ ثمّ نسخ)',
    expect: ['W730-21'],
    edits: [
      [
        "policyId: typeof policyId === 'string' ? policyId : null,",
        "policyId: typeof raw.policyId === 'string' ? raw.policyId : null,",
      ],
    ],
  },
  {
    name: '`attemptId` نصٌّ حرٌّ غيرُ مقيَّدٍ بشكلِ UUID',
    expect: ['W730-22'],
    file: 'src/egress/attempt-facts.mjs',
    edits: [
      [
        'attemptId: isAttemptIdShape(attemptId) ? attemptId : null,',
        "attemptId: typeof attemptId === 'string' && attemptId !== '' ? attemptId : null,",
      ],
    ],
  },
  {
    name: '`Reflect.apply` غيرُ مأسورٍ في فحصِ رموزِ القرار',
    expect: ['W730-23'],
    edits: [
      [
        'apply(setHas, DECISION_CODES, [code]) === true',
        'Reflect.apply(setHas, DECISION_CODES, [code]) === true',
      ],
    ],
  },
  {
    name: '`Reflect.apply` غيرُ مأسورٍ في فحصِ رموزِ «بعدَ المحاولة»',
    expect: ['W730-23'],
    file: 'src/egress/attempt-facts.mjs',
    edits: [
      [
        'apply(setHas, AFTER_ATTEMPT, [code]) === true',
        'Reflect.apply(setHas, AFTER_ATTEMPT, [code]) === true',
      ],
    ],
  },
  {
    name: 'XR-05: فحصُ شكلِ `attemptId` بـ`RegExp.prototype.test` المأسورِ (‏يستدعي `exec` الديناميكيّة، الرأسُ `1c09f9a8`)',
    expect: ['W730-35'],
    file: 'src/egress/attempt-facts.mjs',
    edits: [
      [
        "  if (typeof value !== 'string' || value.length !== UUID_LENGTH) return false;",
        "  return typeof value === 'string' && Reflect.apply(XR05_TEST, XR05_SHAPE, [value]) === true;\n  // eslint-disable-next-line no-unreachable\n  if (typeof value !== 'string' || value.length !== UUID_LENGTH) return false;",
      ],
      [
        'const UUID_LENGTH = 36;',
        'const UUID_LENGTH = 36;\nconst XR05_TEST = RegExp.prototype.test;\nconst XR05_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;',
      ],
    ],
  },
  {
    name: 'XR-05: موضعُ شرطةٍ لا يُفحَص (‏الموضعُ 23)',
    expect: ['W730-36'],
    file: 'src/egress/attempt-facts.mjs',
    edits: [
      [
        'if (i === 8 || i === 13 || i === 18 || i === 23) {',
        'if (i === 8 || i === 13 || i === 18) {',
      ],
    ],
  },
  {
    name: 'قيدُ `egress.sent` لا يُنتظَر',
    expect: ['W730-24'],
    edits: [["await this.#log.append('egress.sent'", "this.#log.append('egress.sent'"]],
  },
  {
    name: 'قيدُ `egress.refused` لا يُنتظَر',
    expect: ['W730-25'],
    edits: [["await this.#log.append('egress.refused'", "this.#log.append('egress.refused'"]],
  },
];

/** نسخةٌ من الشجرةِ تكفي لتشغيلِ الاختبار، و`node_modules` رابطاً. */
function copyTree() {
  const dir = registerTmpRoot(fs.mkdtempSync(path.join(os.tmpdir(), 'xuux-wl730-mutants-')));
  for (const rel of ['src', 'config', path.join('tests', 'helpers'), 'package.json']) {
    fs.cpSync(path.join(ROOT, rel), path.join(dir, rel), { recursive: true });
  }
  fs.mkdirSync(path.join(dir, 'tests', 'egress'), { recursive: true });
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

/** @param {string} s */
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');

test('W730-M0: الشجرةُ غيرُ المطفَّرةِ تنجحُ في النسخة (‏36 بعدَ W730-35/36، XR-05)', () => {
  const r = runTarget(copyTree());
  assert.equal(r.status, 0, r.out.slice(-2000));
  assert.match(r.out, /^# pass 36$/mu, r.out.slice(-800));
});

for (const mutant of MUTANTS) {
  test(`W730-M: ${mutant.name} ⇒ يرسبُ ${mutant.expect.join('، ')}`, () => {
    const dir = copyTree();
    const file = path.join(dir, mutant.file ?? GATE);
    let text = fs.readFileSync(file, 'utf8');
    for (const [from, to] of mutant.edits) {
      const after = text.replace(from, to);
      assert.notEqual(after, text, `الطفرةُ لم تنطبق — حدِّثْها ولا تُسقِطْها: ${mutant.name}`);
      text = after;
    }
    fs.writeFileSync(file, text);
    const r = runTarget(dir);
    assert.notEqual(
      r.status,
      0,
      `نجحَ الاختبارُ على الطفرة: ${mutant.name}\n${r.out.slice(-1500)}`,
    );
    for (const id of mutant.expect) {
      assert.match(
        r.out,
        new RegExp(`^not ok \\d+ - ${escape(id)}[: ]`, 'mu'),
        `${id} لم يرسب على: ${mutant.name}\n${r.out.slice(-1500)}`,
      );
    }
  });
}

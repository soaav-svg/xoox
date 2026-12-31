/**
 * عمليةٌ ابنةٌ لاختباراتِ `R11-01` وسباقِ القفل (البند 4 من مراجعة #41).
 *
 * تفتحُ الدفترَ بخطّافِ التداخلِ (‏`interleave`) وتتوقّفُ **حتميّاً** عندَ النقاطِ المطلوبة:
 * (أو `<point>#<n>` للمرورِ رقمِ n) تكتبُ `<gate>/<name>@<point>` ثمّ تنتظرُ `<gate>/<name>@<point>-go`. وتسجّلُ دخولَ
 * المقطعِ الحرجِ وخروجَه في `<gate>/cs.log`. لا توقيتَ ولا سباقَ: المُنسِّقُ يُطلقُ بالترتيب.
 *
 * الوسيط: JSON `{ file, id, name, gate, pause: string[], ops: string[] }`.
 * العمليات: `begin` `commit` `abort` `resolve-true` `resolve-false` `hold:<flag>`.
 * المخرج: سطرُ JSON بنتيجةِ كلِّ عمليّة (`ok` أو رمزُ الخطأ).
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const cfg = JSON.parse(process.argv[2] ?? '{}');
const { CommandLedger } = await import(
  pathToFileURL(path.resolve('src/root-of-trust/command-ledger.mjs')).href
);

const cell = new Int32Array(new SharedArrayBuffer(4));
/** @param {string} flag */
function waitFor(flag) {
  const deadline = Date.now() + 20_000;
  while (!fs.existsSync(flag)) {
    if (Date.now() > deadline) throw new Error(`انتهت مهلةُ ${flag}`);
    Atomics.wait(cell, 0, 0, 2);
  }
}
const log = (/** @type {string} */ what) =>
  fs.appendFileSync(path.join(cfg.gate, 'cs.log'), `${cfg.name} ${what}\n`);

/** @type {Record<string, number>} */
const seen = {};
const ledger = new CommandLedger(cfg.file, {
  fsync: false,
  env: { ...process.env, NODE_ENV: 'test' },
  interleave(/** @type {string} */ point) {
    if (point === 'lock-acquired') log('enter');
    if (point === 'lock-release') log('exit');
    seen[point] = (seen[point] ?? 0) + 1;
    const nth = `${point}#${seen[point]}`;
    const hit = cfg.pause.includes(nth) ? nth : cfg.pause.includes(point) ? point : null;
    if (hit !== null) {
      const at = path.join(cfg.gate, `${cfg.name}@${hit}`);
      fs.writeFileSync(at, '');
      waitFor(`${at}-go`);
    }
  },
});

const results = [];
for (const op of cfg.ops) {
  try {
    if (op === 'begin') ledger.begin({ id: cfg.id });
    else if (op === 'commit') ledger.commit({ id: cfg.id });
    else if (op === 'abort') ledger.abort({ id: cfg.id });
    else if (op === 'resolve-true')
      ledger.resolveIndeterminate(cfg.id, { executed: true, reason: 'r11' });
    else if (op === 'resolve-false')
      ledger.resolveIndeterminate(cfg.id, { executed: false, reason: 'r11' });
    else if (op.startsWith('hold:')) {
      fs.writeFileSync(path.join(cfg.gate, `${cfg.name}@${op}`), '');
      waitFor(path.join(cfg.gate, `${cfg.name}@${op}-go`));
    } else throw new Error(`عمليّةٌ مجهولة: ${op}`);
    results.push({ op, ok: true });
  } catch (error) {
    results.push({ op, code: /** @type {{ code?: string }} */ (error).code ?? String(error) });
  }
}
process.stdout.write(JSON.stringify(results) + '\n');

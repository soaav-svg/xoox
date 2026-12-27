// WL-746 — ما الذي تُقِرُّ به عقدةُ `halt-worker.mjs`: توجيهُ إيقافٍ **منشورٌ** لا قراءةٌ مغلقةٌ عابرة.
//
// السببُ المقيس: سقوطٌ متقطّعٌ لـ«المعيار: عدة عمليات، إيقاف واحد…» في CI (‏تشغيلةُ `pull_request` على #17،
// `HALT_WORKER_UNEXPECTED HaltError: HALT_NODE_PROOF_INVALID`). `HaltSwitch.halt` ينشرُ بترتيبٍ مغلق:
// يحجزُ العهدَ (‏ملفُّ `.epoch`) ثم يُلحِقُ التاريخَ ثم يكتبُ التوجيه. والقارئُ بينَ الحجزِ والنشرِ يرى قراءةً
// **مغلقة** (‏`state: 'halted'`، `directive: null`، `problem`)، فتوقّعُ العقدةُ إقرارَها فوقَ تجزئةٍ فارغة. ثم
// يقرأُ `confirmHalt` التوجيهَ المنشورَ فلا يطابقُ الإثباتُ تجزئتَه ⇒ `HALT_NODE_PROOF_INVALID`.
//
// الشرطُ هنا: لا إقرارَ إلا بتوجيهٍ منشورٍ بلا مشكلة، والقراءةُ المغلقةُ تُعادُ في الدورةِ التالية. ولا يُضعِفُ
// هذا المعيار: الأمُّ تنتظرُ إقراراتِ العقدِ الثلاثِ كلِّها، والعقدةُ لا تُنفِّذُ في الحالين (‏النواةُ ترفضُ بـ`SOVEREIGN_HALT`).

/**
 * @param {{ state: string, epoch: number, directive: { hash: string } | null, problem?: string }} reading
 * @param {ReadonlySet<number>} acked - العهودُ التي أقرَّت بها العقدةُ
 * @returns {{ epoch: number, directiveHash: string } | null} ما يُقَرُّ به، أو `null` للانتظار
 */
export function ackTarget(reading, acked) {
  if (reading.state !== 'halted' || acked.has(reading.epoch)) return null;
  if (reading.directive === null || reading.problem !== undefined) return null;
  return { epoch: reading.epoch, directiveHash: reading.directive.hash };
}

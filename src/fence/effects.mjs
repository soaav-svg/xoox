/**
 * إيقافُ الآثارِ خارجَ قاعدةِ البيانات (`WL-532`، §9). `DB_FENCED` لا يكفي: عمليةٌ ابنةٌ
 * يتيمةٌ أو طلبُ HTTPS جارٍ أو رسالةُ Outbox قديمةٌ أثرٌ دائمٌ لا يراه زنادُ القاعدة.
 *
 * ما هنا:
 *  - `CgroupScope` — نطاقُ cgroup v2 لكلِّ إقلاع: كلُّ عمليةٍ ابنةٍ تُطلَقُ داخلَه، والإيقافُ
 *    `cgroup.kill` ثمّ **تحقُّقٌ** أنّ `cgroup.procs` فارغ (لا يُفترَضُ الموت). (E6)
 *  - `HaltFencedTransport` — ناقلٌ يُركَّبُ في `EgressGate` القائمة (لا بوّابةَ موازية): يُغلَقُ
 *    فيُجهِضُ الجاري ويرفضُ الجديد، ودليلُه عددُ الجاري صفراً. (E9، E10)
 *  - `fencingToken`/`FencingReceiver` — كلُّ رسالةٍ خارجةٍ تحملُ عهدَها ومفتاحَ تكرارٍ، والمستقبِلُ
 *    يرفضُ عهداً غيرَ الجاري أو أقدمَ مما رأى، ويرفضُ الإعادة. (E15، E16)
 *  - `buildEffectsStopper` — يجمعُ ما سبق في خطوةِ الإيقافِ 11 ويُخرجُ دليلاً يُختَمُ في القاعدة.
 *
 * حدودٌ معلنة: نطاقُ cgroup يتطلّبُ تفويضاً (`Delegate=yes` أو ما يعادله)؛ بلا تفويضٍ يُعلَنُ
 * `CGROUP_UNAVAILABLE` ولا يُدّعى الإيقاف. وعمليةٌ بالـUID نفسِه خارجَ النطاق — أو root —
 * خارجَ ما يضمنُه هذا الملف.
 *
 * @module fence/effects
 */

import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const EFFECTS_ERRORS = Object.freeze({
  CGROUP_UNAVAILABLE: 'EFFECTS_CGROUP_UNAVAILABLE',
  SCOPE_CLOSED: 'EFFECTS_SCOPE_CLOSED',
  EGRESS_CLOSED: 'EFFECTS_EGRESS_CLOSED',
  STALE_EPOCH: 'EFFECTS_STALE_EPOCH',
  NOT_RUNNING: 'EFFECTS_NOT_RUNNING',
  REPLAY: 'EFFECTS_REPLAY',
  GUARD_INVALID: 'EFFECTS_GUARD_INVALID',
});

export class EffectsError extends Error {
  /** @param {string} code @param {string} message */
  constructor(code, message) {
    super(message);
    this.name = 'EffectsError';
    this.code = code;
  }
}

// ‏`F-06`: مراجعُ intrinsics تُلتقَطُ وقتَ التحميل، فلا يُغيّرُها كودٌ عدائيٌّ لاحقاً (‏لا `.call` ولا
// `then` من كائنٍ عائد). تُستعملُ فقط لتعليقِ معالِجِ رفضٍ على وعدٍ عائدٍ من الحارس.
const promiseThen = Promise.prototype.then;
const reflectApply = Reflect.apply;
/** معالِجٌ لا يفعلُ شيئاً: القرارُ رفضٌ مغلقٌ، والوعدُ العائدُ لا يُنتظَر. */
const swallowVerdict = () => {};

// ── E6: العمليات الابنة ──────────────────────────────────────────────────────

/**
 * @param {string} parent - مسارُ cgroup مفوَّضٍ (يملكُه المستخدمُ ويستطيعُ نقلَ العملياتِ إليه)
 * @returns {{ ok: boolean, reason?: string }}
 */
export function cgroupDelegated(parent) {
  try {
    if (!existsSync(join(parent, 'cgroup.procs'))) return { ok: false, reason: 'لا cgroup.procs' };
    const probe = join(parent, `.probe-${process.pid}-${Date.now()}`);
    mkdirSync(probe);
    const hasKill = existsSync(join(probe, 'cgroup.kill'));
    rmdirSync(probe);
    return hasKill ? { ok: true } : { ok: false, reason: 'لا cgroup.kill (نواةٌ أقدمُ من 5.14)' };
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message : String(error) };
  }
}

export class CgroupScope {
  /**
   * @param {string} parent - cgroup مفوَّض
   * @param {string} bootId
   */
  constructor(parent, bootId) {
    const delegated = cgroupDelegated(parent);
    if (!delegated.ok) {
      throw new EffectsError(
        EFFECTS_ERRORS.CGROUP_UNAVAILABLE,
        `cgroup v2 غيرُ مفوَّض في ${parent}: ${delegated.reason}`,
      );
    }
    this.path = join(parent, `boot-${bootId}`);
    mkdirSync(this.path);
    this.closed = false;
  }

  /**
   * يُطلقُ عمليةً **داخلَ** النطاقِ قبلَ أن تُنفَّذَ أوّلُ تعليمةٍ منها: الغلافُ يكتبُ معرّفَه
   * في `cgroup.procs` ثمّ `exec` — فلا نافذةَ تفرُّ فيها ذريّتُه قبلَ الانضمام.
   * @param {string} command
   * @param {string[]} args
   * @param {import('node:child_process').SpawnOptions} [options]
   */
  spawn(command, args, options = {}) {
    if (this.closed)
      throw new EffectsError(EFFECTS_ERRORS.SCOPE_CLOSED, 'النطاقُ مغلق — لا إطلاقَ بعدَ الإيقاف');
    return spawn(
      '/bin/sh',
      ['-c', 'echo $$ > "$0" && exec "$@"', join(this.path, 'cgroup.procs'), command, ...args],
      options,
    );
  }

  /** @returns {number[]} */
  procs() {
    return readFileSync(join(this.path, 'cgroup.procs'), 'utf8')
      .split('\n')
      .filter(Boolean)
      .map(Number);
  }

  /** @returns {boolean} */
  populated() {
    return /populated 1/.test(readFileSync(join(this.path, 'cgroup.events'), 'utf8'));
  }

  /**
   * يغلقُ النطاق ويقتلُ كلَّ ما فيه (ومنه اليتامى والأحفاد) ويتحقّقُ من الخلوّ.
   * @param {{ timeoutMs?: number }} [options]
   * @returns {Promise<{ ok: boolean, path: string, procsBefore: number[], procsAfter: number[], populated: boolean }>}
   */
  async kill(options = {}) {
    this.closed = true;
    const procsBefore = this.procs();
    writeFileSync(join(this.path, 'cgroup.kill'), '1');
    const deadline = Date.now() + (options.timeoutMs ?? 5_000);
    let procsAfter = this.procs();
    while ((procsAfter.length > 0 || this.populated()) && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 20));
      procsAfter = this.procs();
    }
    const populated = this.populated();
    return {
      ok: procsAfter.length === 0 && !populated,
      path: this.path,
      procsBefore,
      procsAfter,
      populated,
    };
  }

  /** يحذفُ النطاقَ الفارغ (بعدَ الدليل). */
  remove() {
    rmdirSync(this.path);
  }
}

// ── E9/E10: الخروج الشبكيّ ────────────────────────────────────────────────────
//
// `LIVE-83` (‏`WL-704`): الضابطُ كانَ (١) يضعُ إشارةَ الإجهاضِ في `record.signal` وناقلُ `https` يقرأُ
// `envelope.signal` وحدَه، فلا يُجهَضُ طلبٌ جارٍ ويُعلِنُ `close()` «أُجهِض» كذباً؛ (٢) لا يلفُّ مقبضاً مختوماً
// (‏`EGRESS-R8`) لأنَّ `inner` يُنادى دالّةً؛ (٣) يكشفُ `inner` و`transport` دالّتَين تنقلانِ بلا بوابة.
// **العلاج:** لا دالّةَ نقلٍ على الضابطِ أصلاً — حالتُه كلُّها حقولٌ خاصّة. والدخولُ من موضعَين لا ثالثَ لهما:
//  - خيارُ `fence` في مصنعِ ناقلِ `https`: الناقلُ المختومُ نفسُه يلفُّ دالّتَه بـ`runHaltFenced` **قبلَ** ختمِها،
//    فلا تخرجُ دالّتُه إلى الضابطِ ولا إلى غيرِه.
//  - `runHaltFenced(fence, impl, record)` داخلَ دالّةٍ يختمُها **مالكُها** بـ`sealEgressTransport` في طبقةِ الخروج.
// **والضابطُ لا يختمُ بنفسِه** ولا يستوردُ `egress-gate`: الختمُ لطبقةِ الخروجِ وحدَها (‏`EGRESS-R8`)، واستيرادُه
// هنا جعلَ `src/egress` مبلوغاً من نصوصِ `scripts/` فكذَّبَ تصنيفَه «غيرَ مركَّب» (‏`LIVE-81`، مقيسٌ بـ`unmounted-libraries`).
// والإشارةُ تُدمَجُ في `envelope.signal` (‏مع إشارةِ المُنادي إن وُجدت: `AbortSignal.any`، وبديلٌ مقيسٌ لما قبلَ Node 20.3). و`close()` لا يُعلِنُ
// الإيقافَ قبلَ أن يستقرَّ كلُّ جارٍ، ويُعدُّ «اكتملَ بعدَ الإجهاض» إخفاقاً لا نجاحاً.

/**
 * يدمجُ إشارتَي إجهاض. ‏`AbortSignal.any` أُضيفت في Node ‏20.3.0 والمحرّكُ المعلَنُ `>=20 <21` (‏مراجعةُ `#4`)، فعلى
 * ما قبلَها يُدمَجُ بمستمعَين يُزالانِ بـ`dispose` عندَ الاستقرار، فلا تتراكمُ المستمعاتُ على إشارةِ مُنادٍ طويلةِ العمر.
 * والسببُ سببُ الإشارةِ التي أُجهِضَت أوّلاً، كما في `AbortSignal.any`.
 * @param {AbortSignal} a
 * @param {AbortSignal} b
 * @returns {{ signal: AbortSignal, dispose: () => void }}
 */
function mergeAbortSignals(a, b) {
  const any = /** @type {any} */ (globalThis.AbortSignal).any;
  if (typeof any === 'function') {
    return { signal: any.call(globalThis.AbortSignal, [a, b]), dispose: () => {} };
  }
  const merged = new AbortController();
  for (const s of [a, b]) {
    if (s.aborted) {
      merged.abort(s.reason);
      return { signal: merged.signal, dispose: () => {} };
    }
  }
  const onA = () => merged.abort(a.reason);
  const onB = () => merged.abort(b.reason);
  a.addEventListener('abort', onA, { once: true });
  b.addEventListener('abort', onB, { once: true });
  return {
    signal: merged.signal,
    dispose: () => {
      a.removeEventListener('abort', onA);
      b.removeEventListener('abort', onB);
    },
  };
}

/** @typedef {(record: Record<string, unknown> & { envelope?: Record<string, unknown> }) => Promise<unknown>} FencedTransportFn */

/** @type {(candidate: unknown) => boolean} */
let isFence;
/** @type {(fence: HaltFencedTransport, impl: FencedTransportFn, record: Record<string, unknown>) => Promise<unknown>} */
let runFence;

/**
 * ضابطُ الإيقافِ للخروجِ الشبكيّ: يقرأُ الحارسَ قبلَ كلِّ نقل، ويُغلَقُ في الخطوة 11 فيُجهِضُ الجاريَ
 * (‏`envelope.signal`) ويرفضُ الجديد. يُركَّبُ **داخلَ** الناقلِ المختومِ لبوابةِ `EgressGate` القائمة — لا بوّابةَ
 * موازية، والتفويضُ والسجلُّ والمعدّلُ للبوابة.
 */
export class HaltFencedTransport {
  /** @type {{ assertOperational(): void }} */
  #guard;
  #open = true;
  /** @type {Map<AbortController, Promise<unknown>>} */
  #inflight = new Map();
  #refused = 0;
  #aborted = 0;
  #lateCompleted = 0;

  /** @param {{ assertOperational(): void }} haltGuard */
  constructor(haltGuard) {
    if (typeof haltGuard?.assertOperational !== 'function') {
      throw new TypeError(
        'ضابطُ الإيقافِ يحتاجُ حارساً بـassertOperational(): بلا حارسٍ لا شرطَ إيقاف.',
      );
    }
    if (arguments.length > 1) {
      throw new TypeError(
        'HaltFencedTransport لا يأخذُ ناقلاً داخليّاً (‏LIVE-83): استعملْ خيارَ `fence` في مصنعِ ناقلِ https أو runHaltFenced داخلَ ناقلٍ مختوم.',
      );
    }
    this.#guard = haltGuard;
    Object.freeze(this);
  }

  static {
    isFence = (c) => typeof c === 'object' && c !== null && #guard in c;
    runFence = async (fence, impl, record) => {
      if (!fence.#open) {
        fence.#refused++;
        throw new EffectsError(EFFECTS_ERRORS.EGRESS_CLOSED, 'الناقلُ مغلقٌ بالإيقاف — لا نقل');
      }
      /** @type {unknown} */
      let verdict;
      try {
        verdict = /** @type {unknown} */ (fence.#guard.assertOperational());
      } catch (error) {
        fence.#refused++;
        throw error;
      }
      // ‏`F-06`: `assertOperational` عقدُه أن يُعيدَ `undefined` أو يرمي. وأيُّ قيمةٍ
      // عائدةٍ — ولو وعداً محلولاً — تعني أنّ الحارسَ لم يُقَرِّرْ بعد، فالمضِيُّ
      // يفتحُ نقلاً بلا قرارِ إيقاف. نرفضُ رفضاً مغلقاً ولا ننتظرُ الوعدَ: الانتظارُ
      // يُؤجِّلُ النقلَ بلا حدٍّ ويُحوِّلُ الحارسَ إلى طابورٍ لا حاجز.
      if (verdict !== undefined) {
        fence.#refused++;
        // ‏`F-06`: الحارسُ قد يُعيدُ وعداً مرفوضاً — وبلا معالِجٍ يصيرُ رفضاً غيرَ معالَجٍ قد
        // يُسقِطُ العمليةَ. نُعلِّقُ معالِجاً بـ`Promise.prototype.then` المأخوذِ وقتَ التحميل عبرَ
        // `Reflect.apply`، لا بـ`then` من الكائنِ العائد؛ وفحصُ العلامةِ نفسُه يرمي `TypeError`
        // لغيرِ الوعدِ، فلا يُشغَّلُ getter عدائيّ. النتيجةُ تُهمَلُ: الحكمُ رفضٌ مغلق.
        try {
          reflectApply(promiseThen, verdict, [swallowVerdict, swallowVerdict]);
        } catch {
          // ليس وعداً: لا شيءَ يُعالَج.
        }
        throw new EffectsError(
          EFFECTS_ERRORS.GUARD_INVALID,
          'حارسُ الإيقافِ أعادَ قيمةً بدلَ `undefined` — لا نقلَ بلا قرارٍ صريح (‏LIVE-83).',
        );
      }
      const controller = new AbortController();
      const envelope = /** @type {Record<string, unknown> | undefined} */ (record.envelope);
      const callerSignal = envelope?.signal;
      const merged =
        callerSignal instanceof globalThis.AbortSignal
          ? mergeAbortSignals(callerSignal, controller.signal)
          : { signal: controller.signal, dispose: () => {} };
      const signal = merged.signal;
      // ‏N-2 (‏مراجعةُ `#4`): يُسجَّلُ الجاري **قبلَ** أن يبدأَ `impl`، فإغلاقٌ متزامنٌ من داخلِه (‏معالجُ حدثٍ أو إيقاف)
      // يراه ويُجهِضُه. وإن أُجهِضَ قبلَ البدءِ فلا يبدأُ النقلُ أصلاً.
      /** @type {() => void} */
      let start = () => {};
      const started = new Promise((resolve) => {
        start = () => resolve(undefined);
      });
      const run = started.then(() => {
        if (controller.signal.aborted) {
          throw new EffectsError(
            EFFECTS_ERRORS.EGRESS_CLOSED,
            'أُجهِضَ بالإيقافِ قبلَ أن يبدأَ النقل',
          );
        }
        return impl({ ...record, envelope: Object.freeze({ ...envelope, signal }) });
      });
      fence.#inflight.set(controller, run);
      start();
      try {
        const result = await run;
        if (controller.signal.aborted) {
          // ناقلٌ تجاهلَ الإشارة: الأثرُ ربّما وقع، فلا يُعادُ نجاحاً ويُعدُّ في دليلِ الإيقاف.
          fence.#lateCompleted++;
          throw new EffectsError(
            EFFECTS_ERRORS.EGRESS_CLOSED,
            'اكتملَ النقلُ بعدَ الإجهاض — ربّما وصلَ، ولا يُعَدُّ نجاحاً',
          );
        }
        return result;
      } finally {
        fence.#inflight.delete(controller);
        merged.dispose();
      }
    };
  }

  /** @returns {{ open: boolean, inflight: number, aborted: number, refused: number, lateCompleted: number }} */
  stats() {
    return {
      open: this.#open,
      inflight: this.#inflight.size,
      aborted: this.#aborted,
      refused: this.#refused,
      lateCompleted: this.#lateCompleted,
    };
  }

  /**
   * يغلقُ ويُجهِضُ كلَّ جارٍ ثمّ **ينتظرُ استقرارَه** (‏حتّى `timeoutMs`). `ok` لا يكونُ صادقاً إلا إن لم يبقَ جارٍ
   * ولم يكتملْ نقلٌ بعدَ إجهاضِه.
   * @param {{ timeoutMs?: number }} [options]
   * @returns {Promise<{ ok: boolean, inflight: number, aborted: number, refused: number, lateCompleted: number }>}
   */
  async close(options = {}) {
    this.#open = false;
    const pending = [...this.#inflight];
    for (const [controller] of pending) {
      // ‏N-1 (‏مراجعةُ `#4`): إغلاقٌ مكرَّرٌ لا يُجهِضُ مُجهَضاً ولا يعدُّه مرّتين — `aborted` دليلٌ لا عدّادُ نداءات.
      if (controller.signal.aborted) continue;
      controller.abort(new EffectsError(EFFECTS_ERRORS.EGRESS_CLOSED, 'أُجهِضَ بالإيقاف'));
      this.#aborted++;
    }
    /** @type {ReturnType<typeof setTimeout> | undefined} */
    let timer;
    await Promise.race([
      Promise.allSettled(pending.map(([, run]) => run)),
      new Promise((resolve) => {
        timer = setTimeout(resolve, options.timeoutMs ?? 5_000);
      }),
    ]);
    clearTimeout(timer);
    // ‏`finally` في `runFence` يحذفُ بعدَ استقرارِ الوعد؛ دورةٌ صغيرةٌ تسمحُ بها.
    await new Promise((resolve) => globalThis.setImmediate(resolve));
    const stats = this.stats();
    return {
      ok: stats.inflight === 0 && stats.lateCompleted === 0,
      inflight: stats.inflight,
      aborted: stats.aborted,
      refused: stats.refused,
      lateCompleted: stats.lateCompleted,
    };
  }
}
Object.freeze(HaltFencedTransport.prototype);
Object.freeze(HaltFencedTransport);

/**
 * هل المُرشَّحُ ضابطٌ صادرٌ عن هذا الصنف؟ (‏علامةُ حقلٍ خاصّ، لا شكل.)
 * @param {unknown} candidate
 */
export function isHaltFencedTransport(candidate) {
  return isFence(candidate);
}

/**
 * يُشغِّلُ دالّةَ نقلٍ عبرَ الضابط. للناقلِ المختومِ يلفُّ به دالّتَه **قبلَ** ختمِها (‏`https-transport.mjs`)؛
 * الدالّةُ يملكُها المُنادي فلا قدرةَ تُكتسَب، والضابطُ لا يرى الدالّةَ ولا يحفظُها.
 *
 * **ليست مسارَ خروجٍ (‏مراجعةُ `#4`):** لا تفتحُ مِقبساً ولا تُصدِرُ مقبضاً مختوماً ولا تمرُّ ببوابة؛ تُنادي `impl`
 * مرّةً واحدةً بالسجلِّ نفسِه بعدَ أن تقيِّدَه (‏مغلقٌ ⇐ رفض، إيقافٌ ⇐ رفض، وإشارةُ إجهاض). فمَن يملكُ `impl`
 * يملكُ نداءَها مباشرةً بلا هذه الدالّة، ومن يملكُ `node:https` يملكُ المِقبسَ بلا ضابط. وهذه الوحدةُ لا تستوردُ
 * وحدةَ شبكةٍ ولا `egress-gate` (‏`L83-11` مقيس). وحصرُ مَن يبني ناقلاً ومَن يُصدِرُ المقبضَ في جذرِ التركيبِ باقي
 * `EGRESS-R8` و`LIVE-81`، لا هنا.
 * @param {unknown} fence
 * @param {FencedTransportFn} impl
 * @param {Record<string, unknown>} record
 */
export function runHaltFenced(fence, impl, record) {
  if (!isFence(fence)) {
    return Promise.reject(new TypeError('ليس ضابطَ إيقافٍ صادراً عن HaltFencedTransport.'));
  }
  if (typeof impl !== 'function') {
    return Promise.reject(new TypeError('runHaltFenced يأخذُ دالّةَ نقلٍ يملكُها المُنادي.'));
  }
  return runFence(/** @type {HaltFencedTransport} */ (fence), impl, record);
}

// ── E15/E16: Outbox والطوابير ─────────────────────────────────────────────────

/**
 * رمزُ سياجٍ لرسالةٍ خارجة.
 * @param {{ epoch: number, workerId: string, bootId: string, idempotencyKey: string }} fields
 */
export function fencingToken(fields) {
  if (!Number.isInteger(fields.epoch) || fields.epoch < 1) throw new TypeError('epoch');
  if (typeof fields.idempotencyKey !== 'string' || fields.idempotencyKey.length < 8)
    throw new TypeError('idempotencyKey');
  return Object.freeze({
    epoch: fields.epoch,
    worker_id: fields.workerId,
    boot_id: fields.bootId,
    idempotency_key: fields.idempotencyKey,
  });
}

/**
 * المستقبِلُ الخارجيُّ المرجعيّ: يقبلُ الرسالةَ فقط إن كان عهدُها هو العهدَ الجاريَ في
 * حالِ RUNNING (يُقرأُ من مصدرِ السياجِ لا من الرسالة)، ولم يرَ عهداً أعلى، ولم يرَ مفتاحَ
 * التكرار. المستقبِلُ الحقيقيُّ خارجَ المستودعِ يجبُ أن يُطبّقَ القاعدةَ نفسَها — وذلك
 * يتطلّبُ تعاونَه (حدٌّ معلن).
 */
export class FencingReceiver {
  /** @param {() => Promise<{ state: string, epoch: number }> | { state: string, epoch: number }} currentFence */
  constructor(currentFence) {
    this.currentFence = currentFence;
    this.highestEpoch = 0;
    /** @type {Set<string>} */
    this.seen = new Set();
    /** @type {unknown[]} */
    this.accepted = [];
  }

  /** @param {ReturnType<typeof fencingToken>} token @param {unknown} message */
  async accept(token, message) {
    const fence = await this.currentFence();
    if (fence.state !== 'RUNNING')
      throw new EffectsError(EFFECTS_ERRORS.NOT_RUNNING, `المصدرُ ${fence.state}`);
    if (token.epoch !== Number(fence.epoch) || token.epoch < this.highestEpoch) {
      throw new EffectsError(
        EFFECTS_ERRORS.STALE_EPOCH,
        `عهدُ الرسالة ${token.epoch} والجاري ${fence.epoch}`,
      );
    }
    if (this.seen.has(token.idempotency_key))
      throw new EffectsError(EFFECTS_ERRORS.REPLAY, 'مفتاحُ تكرارٍ مُستعمَل');
    this.seen.add(token.idempotency_key);
    this.highestEpoch = Math.max(this.highestEpoch, token.epoch);
    this.accepted.push({ token, message });
    return true;
  }
}

// ── الخطوة 11 ────────────────────────────────────────────────────────────────

/**
 * @param {{ scopes?: CgroupScope[], egress?: HaltFencedTransport[], extra?: Array<() => Promise<{ name: string, ok: boolean, detail?: unknown }>> }} parts
 * @returns {{ stop(): Promise<{ ok: boolean, detail: Record<string, unknown> }> }}
 */
export function buildEffectsStopper(parts) {
  return {
    async stop() {
      // ‏`LIVE-83`: الإغلاقُ ينتظرُ استقرارَ الجاري، فدليلُ الإيقافِ لا يسبقُ الإجهاض.
      const egress = await Promise.all((parts.egress ?? []).map((gate) => gate.close()));
      const scopes = [];
      for (const scope of parts.scopes ?? []) scopes.push(await scope.kill());
      const extra = [];
      for (const fn of parts.extra ?? []) extra.push(await fn());
      const ok =
        egress.every((e) => e.ok) &&
        scopes.every((s) => s.ok) &&
        extra.every((e) => e.ok) &&
        (parts.scopes ?? []).length + (parts.egress ?? []).length + (parts.extra ?? []).length > 0;
      return { ok, detail: { egress, scopes, extra } };
    },
  };
}

// ─── WL-539: مدقّقُ قدراتِ العاملِ الدائمة ─────────────────────────────────────────────────────────
// المصدرُ: fence.worker_capabilities() (كتالوجاتُ PG الحيّة — الصلاحياتُ الفعليةُ للعاملِ والهويّات،
// مباشرةً وموروثةً ولـPUBLIC). التصنيفُ: config/fence-effects.yaml ‹capabilities›. كلُّ قدرةٍ لا تقعُ
// في صنفٍ صريحٍ ⇒ unclassified ⇒ ok=false. لا شيءَ يُعَدُّ آمناً لأنّه «غيرُ مألوف» أو لتعذّرِ الدخول.

/** @typedef {{ axis: string, object: string, privilege: string, detail?: Record<string, any> }} Capability */

const READ_PRIVILEGES = new Set(['SELECT', 'USAGE', 'REFERENCES']);
const STATE_WRITE = new Set(['INSERT', 'UPDATE', 'DELETE']);
const EXPECTED_MEMBERSHIPS = new Set([
  'identity -> xuux_worker:INHERIT', // الهويّةُ ترثُ صلاحياتِ xuux_worker (WL-532)
  'xf_owner -> identity:ADMIN', // المالكُ يديرُ الهويّةَ ولا يرثُها (ADMIN فقط)
  'xf_owner -> xuux_worker:ADMIN',
]);

/**
 * يصنّفُ قدرةً واحدة. يُعيدُ { class, rule } أو null إن لم تُصنَّف.
 * @param {Capability} c
 * @param {Record<string, any>} policy
 * @returns {{ class: string, rule: string } | null}
 */
export function classifyCapability(c, policy) {
  const d = c.detail ?? {};
  const builtins = policy.builtins ?? {};
  switch (c.axis) {
    case 'function': {
      if ((policy.fence_api ?? []).includes(c.object))
        return { class: 'FENCE_API', rule: 'fence_api' };
      if (d.schema === 'pg_catalog' || d.schema === 'information_schema') {
        if (d.secdef) return null;
        for (const [cls, names] of Object.entries(builtins)) {
          const list = Array.isArray(names) ? names : Object.keys(names);
          if (list.includes(d.name)) return { class: cls, rule: `builtins.${cls}` };
        }
        if (Object.hasOwn(policy.internal_check ?? {}, d.name))
          return { class: 'INTERNAL_CHECK', rule: `internal_check.${d.name}` };
        for (const prefix of Object.keys(policy.internal_check_prefix ?? {}))
          if (d.name.startsWith(prefix))
            return { class: 'INTERNAL_CHECK', rule: `internal_check_prefix.${prefix}` };
        return null;
      }
      // دالّةُ مستدعٍ (لا SECURITY DEFINER) بلغةٍ موثوقةٍ في مخطّطٍ مُعلَن: تنفّذُ بصلاحياتِ العاملِ نفسِه.
      if (
        (policy.invoker_schemas ?? []).includes(d.schema) &&
        !d.secdef &&
        ['sql', 'plpgsql'].includes(d.language)
      )
        return { class: 'INVOKER', rule: 'invoker_schemas' };
      return null;
    }
    case 'relation': {
      const explicit =
        (policy.relations ?? {})[
          `${d.schema}.${c.object.replace(/^[^.]*\./, '')}:${c.privilege}`
        ] ?? (policy.relations ?? {})[`${d.schema}.${c.object}:${c.privilege}`];
      if (explicit) return { class: explicit, rule: 'relations' };
      // WL-544: القراءةُ مصنّفةٌ في read_schemas وحدَها ولعلاقةٍ لا تشتقُّ من fence (‏reads_fence === false صراحةً —
      // جردٌ بلا الحقلِ لا يُفترَضُ سليماً). مشهدٌ فوقَ fence يقرأُ بصلاحياتِ مالكِه: قراءةُ داخليّاتِ السياج.
      if (READ_PRIVILEGES.has(c.privilege))
        return (policy.read_schemas ?? []).includes(d.schema) && d.reads_fence === false
          ? { class: 'READ_ONLY', rule: 'relation_read' }
          : null;
      // كتابةٌ في state مقبولةٌ فقط على جدولٍ يحرسُه زنادُ السياج (E1)؛ TRUNCATE/TRIGGER/MAINTAIN ليست منها.
      if (
        STATE_WRITE.has(c.privilege) &&
        d.guarded === true &&
        ['r', 'p'].includes(d.relkind) &&
        d.schema === 'state'
      )
        return { class: 'GUARDED_WRITE', rule: 'E1' };
      return null;
    }
    case 'sequence':
      // WL-544: قراءةُ تسلسلٍ (‏last_value) مصنّفةٌ في read_schemas وحدَها؛ تسلسلاتُ fence تكشفُ عددَ الأحداثِ والأدلّة.
      return c.privilege === 'SELECT' && (policy.read_schemas ?? []).includes(d.schema)
        ? { class: 'READ_ONLY', rule: 'sequence_read' }
        : null;
    case 'schema':
      return c.privilege === 'USAGE' && (policy.schemas_usage ?? []).includes(c.object)
        ? { class: 'READ_ONLY', rule: 'schemas_usage' }
        : null;
    case 'database':
      if (c.object === 'current')
        return c.privilege === 'CONNECT' ? { class: 'FENCE_API', rule: 'connect' } : null;
      // WL-540: الدخولُ إلى قاعدةٍ أخرى أو TEMP فيها انحرافٌ (‏check_fenced: worker_database_reach) — إلا قاعدةً لا
      // يُدخَلُ إليها أصلاً (‏ALLOW_CONNECTIONS false، template0): الصلاحيةُ بلا أثر.
      if ((c.privilege === 'CONNECT' || c.privilege === 'TEMPORARY') && d.allowconn === false)
        return { class: 'EFFECT_DISABLED', rule: 'privilege_free.CAP-CROSS-DB' };
      return null;
    case 'language':
      // trusted: تنفّذُ بصلاحياتِ المستدعي؛ untrusted: لا يُنشئُ بها إلا superuser (CREATE FUNCTION يرفض).
      return c.privilege === 'USAGE' ? { class: 'READ_ONLY', rule: 'language_usage' } : null;
    case 'membership':
      return EXPECTED_MEMBERSHIPS.has(`${c.object}:${c.privilege}`)
        ? { class: 'FENCE_API', rule: 'membership' }
        : null;
    case 'role_attribute':
      return c.privilege === '' ? { class: 'FENCE_API', rule: 'role_attribute_none' } : null;
    case 'shared_dependency':
      // ACL لـxuux_worker: الصلاحيةُ نفسُها مجرودةٌ ومصنّفةٌ في محورِها هنا. في قاعدةٍ أخرى: لا أثرَ دون CONNECT
      // هناك — وCONNECT هناك مجرودٌ في محورِ database وغيرُ مصنَّف (‏WL-540)، فالاعتمادُ وحدَه بلا أثر.
      if (d.role === 'xuux_worker' && c.privilege === 'a')
        return d.local
          ? { class: 'FENCE_API', rule: 'acl_local' }
          : { class: 'EFFECT_DISABLED', rule: 'privilege_free.CAP-CROSS-DB' };
      return null;
    default:
      // ownership/parameter/default_acl/large_object/tablespace/foreign/role_setting/catalog_privilege_drift:
      // لا وجهَ مشروعاً لها في العامل — كلُّها غيرُ مصنّفة.
      return null;
  }
}

/**
 * @param {Capability[]} inventory
 * @param {Record<string, any>} policy  قسمُ capabilities من fence-effects.yaml
 */
export function auditWorkerCapabilities(inventory, policy) {
  /** @type {Record<string, number>} */
  const byClass = {};
  /** @type {Capability[]} */
  const unclassified = [];
  /** @type {Array<Capability & { class: string, rule: string }>} */
  const classified = [];
  const usedBuiltins = new Set();
  for (const c of inventory) {
    const r = classifyCapability(c, policy);
    if (r === null) {
      unclassified.push(c);
      continue;
    }
    byClass[r.class] = (byClass[r.class] ?? 0) + 1;
    classified.push({ ...c, ...r });
    if (c.axis === 'function') usedBuiltins.add(c.detail?.name);
  }
  // قيودٌ في السياسةِ لا مقابلَ لها في الجرد: لا تُفشِلُ (اختلافُ إصدارِ PG) لكنها تُعلَن.
  const declared = [
    ...Object.values(policy.builtins ?? {}).flatMap((v) => (Array.isArray(v) ? v : Object.keys(v))),
    ...Object.keys(policy.internal_check ?? {}),
  ];
  const stale = declared.filter((n) => !usedBuiltins.has(n)).sort();
  const residual = classified.filter((c) => c.class === 'RESIDUAL');
  const key = (/** @type {Capability} */ c) => `${c.axis}|${c.object}|${c.privilege}`;
  unclassified.sort((a, b) => key(a).localeCompare(key(b)));
  return {
    ok: unclassified.length === 0,
    total: inventory.length,
    byClass,
    unclassified,
    residual,
    stale,
    classified,
  };
}

/**
 * يقرأُ الجردَ من القاعدةِ ويدقّقُه. client: اتصالٌ بدورٍ يملكُ EXECUTE على fence.worker_capabilities().
 * @param {{ query: (sql: string) => Promise<{ rows: any[] }> }} client
 * @param {Record<string, any>} policy
 */
export async function auditWorkerCapabilitiesLive(client, policy) {
  const { rows } = await client.query('SELECT fence.worker_capabilities() AS inv');
  return auditWorkerCapabilities(rows[0].inv ?? [], policy);
}

/** يقرأُ قسمَ capabilities من config/fence-effects.yaml. */
export async function loadCapabilityPolicy(
  path = new URL('../../config/fence-effects.yaml', import.meta.url),
) {
  const { default: YAML } = await import('yaml');
  return YAML.parse(readFileSync(path, 'utf8')).capabilities;
}

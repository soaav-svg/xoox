/**
 * حذفُ فرعِ العملِ بعدَ دمجِه — وحدةُ القرارِ النقيّةُ والتنفيذُ بعميلٍ مُمرَّرٍ (‏`WL-329`).
 *
 * **العيبُ:** فروعٌ مدموجةٌ تبقى فتُضلِّلُ الوكيلَ التالي («هل هذا عملٌ جارٍ؟»). وإعدادُ
 * المستودعِ `delete_branch_on_merge` يُطفأُ بلا أثرٍ في الشفرةِ ولا يُتحقَّقُ من نتيجتِه.
 * فهذه الوحدةُ تُقرِّرُ **ولا تحذفُ إلّا ما ثبتَ دمجُه**، ثمّ **تتحقّقُ أنّ الفرعَ زالَ**،
 * وتُعلِنُ الفشلَ ولا تدّعي الإتمام.
 *
 * @module lib/merged-branch
 */

/**
 * @typedef {{
 *   merged: boolean,
 *   sameRepo: boolean,
 *   headRef: string,
 *   prHeadSha: string,
 *   defaultBranch: string,
 *   currentRefSha: string | null,
 *   isProtected: boolean,
 *   otherOpenPrs: number,
 *   openPrsOnBase: number,
 * }} BranchFacts
 * @typedef {{ action: 'delete' | 'keep' | 'already-gone', reason: string }} BranchDecision
 */

/**
 * القرارُ: يُحذَفُ الفرعُ إن — وفقط إن — دُمِجَ طلبُه، ومن المستودعِ نفسِه، وليس الافتراضيَّ
 * ولا `main` ولا محميّاً، ورأسُه الآنَ هو رأسُ الطلبِ عندَ الدمجِ (‏لا عملَ بعدَه)، ولا طلبَ
 * مفتوحاً آخرَ يستعملُه رأساً، ولا طلبَ مفتوحاً يستعملُه **أساساً** (‏`WL-740`).
 *
 * @param {BranchFacts} f
 * @returns {BranchDecision}
 */
export function decideBranchDeletion(f) {
  if (!f.merged)
    return {
      action: 'keep',
      reason: 'NOT-MERGED: الطلبُ أُغلِقَ بلا دمجٍ — الفرعُ عملٌ لم يَنتهِ.',
    };
  if (!f.sameRepo)
    return { action: 'keep', reason: 'FORK: فرعٌ في مستودعٍ آخرَ لا يملكُه هذا المستودع.' };
  if (f.headRef === '' || f.headRef === f.defaultBranch || f.headRef === 'main') {
    return {
      action: 'keep',
      reason: `DEFAULT: \`${f.headRef}\` هو الفرعُ الافتراضيُّ — لا يُحذَفُ أبداً.`,
    };
  }
  if (f.currentRefSha === null)
    return { action: 'already-gone', reason: 'GONE: الفرعُ غيرُ موجودٍ أصلاً.' };
  if (f.isProtected)
    return { action: 'keep', reason: `PROTECTED: \`${f.headRef}\` محميٌّ — لا يُحذَف.` };
  if (f.currentRefSha !== f.prHeadSha) {
    return {
      action: 'keep',
      reason: `MOVED: رأسُ \`${f.headRef}\` (${f.currentRefSha.slice(0, 12)}) ليس رأسَ الطلبِ المدموجِ (${f.prHeadSha.slice(0, 12)}) — فيه عملٌ لم يُدمَج.`,
    };
  }
  // ‏`WL-740`: فرعٌ هو **أساسُ** طلبٍ مفتوحٍ (‏طلبٌ مكدَّسٌ عليه) لا يُحذَف. ‏(‏تصحيحُ ‏`WL-740` بعدَ مراجعةِ #13:)
  // وثائقُ GitHub: حذفُ فرعِ **رأسٍ بعدَ دمجِ طلبِه** يُعيدُ توجيهَ التابعِ إلى أساسِ المدموج (‏retarget، منذ
  // 2020-05-19)، وحذفُ فرعٍ مرتبطٍ بطلبٍ مفتوحٍ خارجَ ذلك المسارِ يُغلِقُه. في الحالتينِ يتغيّرُ نطاقُ التابعِ بلا
  // مراجعة (‏إعادةُ التوجيهِ تُبدِّلُ فرقَه وتُسقِطُ موافقتَه)، فالإبقاءُ صحيحٌ أيّاً كانَ السلوك. ولا نعتمدُ أنّ واجهةَ
  // REST ‏(‏`DELETE /git/refs`) تُطابقُ الواجهةَ الرسوميّةَ: لم يُقَس ذلك هنا. وعددٌ لا يُقرأُ عدداً صحيحاً غيرَ سالبٍ ليس «صفراً»: يُبقى الفرعُ (‏إبقاءٌ محافظ).
  if (!Number.isInteger(f.openPrsOnBase) || f.openPrsOnBase < 0) {
    return {
      action: 'keep',
      reason: `UNKNOWN-DEPENDENTS: عددُ الطلباتِ المفتوحةِ على \`${f.headRef}\` أساساً غيرُ مُثبَت (${String(f.openPrsOnBase)}) — لا حذفَ بلا إثباتِ غيابِ التابعين.`,
    };
  }
  if (f.openPrsOnBase > 0) {
    return {
      action: 'keep',
      reason: `BASE-OF-OPEN-PR: ${f.openPrsOnBase} طلبٌ مفتوحٌ أساسُه \`${f.headRef}\` — حذفُه يُغيِّرُ أساسَ التابعِ بلا مراجعة (‏يُعيدُ GitHub توجيهَه، أو يُغلِقُه خارجَ مسارِ الدمج).`,
    };
  }
  if (!Number.isInteger(f.otherOpenPrs) || f.otherOpenPrs < 0) {
    return {
      action: 'keep',
      reason: `UNKNOWN-DEPENDENTS: عددُ الطلباتِ المفتوحةِ برأسِ \`${f.headRef}\` غيرُ مُثبَت (${String(f.otherOpenPrs)}).`,
    };
  }
  if (f.otherOpenPrs > 0) {
    return {
      action: 'keep',
      reason: `IN-USE: ${f.otherOpenPrs} طلبٌ مفتوحٌ آخرُ رأسُه \`${f.headRef}\`.`,
    };
  }
  return {
    action: 'delete',
    reason: `MERGED: \`${f.headRef}\` مدموجٌ ورأسُه رأسُ الطلبِ (${f.prHeadSha}) — يُحذَف؛ الاستردادُ بهذا الـSHA.`,
  };
}

/**
 * @typedef {{
 *   isMerged: (pr: number) => Promise<boolean>,
 *   getRefSha: (ref: string) => Promise<string | null>,
 *   isProtected: (ref: string) => Promise<boolean>,
 *   countOpenPrsWithHead: (ref: string, exceptPr: number) => Promise<number>,
 *   countOpenPrsWithBase: (ref: string) => Promise<number>,
 *   deleteRef: (ref: string) => Promise<void>,
 * }} BranchApi
 */

/**
 * يُنفِّذُ القرارَ ثمّ يتحقّقُ: بعدَ الحذفِ يُقرأُ المرجعُ ثانيةً، فإن بقيَ فالنتيجةُ فشلٌ.
 *
 * @param {{ pr: number, headRef: string, prHeadSha: string, sameRepo: boolean, defaultBranch: string }} event
 * @param {BranchApi} api
 * @returns {Promise<{ ok: boolean, decision: BranchDecision, verified: string }>}
 */
export async function cleanupMergedBranch(event, api) {
  /** @returns {Promise<BranchFacts>} */
  const gather = async () => {
    // الدمجُ يُقرأُ من الواجهةِ لا من حمولةِ الحدثِ وحدَها.
    const merged = await api.isMerged(event.pr);
    const currentRefSha = await api.getRefSha(event.headRef);
    const present = currentRefSha !== null;
    return {
      merged,
      sameRepo: event.sameRepo,
      headRef: event.headRef,
      prHeadSha: event.prHeadSha,
      defaultBranch: event.defaultBranch,
      currentRefSha,
      isProtected: present ? await api.isProtected(event.headRef) : false,
      otherOpenPrs: present ? await api.countOpenPrsWithHead(event.headRef, event.pr) : 0,
      openPrsOnBase: present ? await api.countOpenPrsWithBase(event.headRef) : 0,
    };
  };
  // ‏`WL-740`: فشلُ أيِّ قراءةٍ (‏شبكةٌ، صلاحيةٌ، بياناتٌ ناقصة) ⇒ لا حذفَ، وفشلٌ مُعلَنٌ أحمرُ لا «إبقاءٌ» صامت.
  /** @type {BranchFacts} */
  let facts;
  try {
    facts = await gather();
  } catch (error) {
    return {
      ok: false,
      decision: {
        action: 'keep',
        reason: `FACTS-UNAVAILABLE: ${error instanceof Error ? error.message : String(error)} — لا حذفَ بلا إثبات.`,
      },
      verified: 'kept',
    };
  }
  const decision = decideBranchDeletion(facts);
  if (decision.action === 'keep')
    return { ok: !decision.reason.startsWith('UNKNOWN'), decision, verified: 'kept' };
  if (decision.action === 'already-gone') return { ok: true, decision, verified: 'absent' };
  // ‏`WL-740` — السباقُ بينَ الفحصِ والحذف: تُعادُ قراءةُ الحقائقِ كلِّها قبيلَ الحذفِ مباشرةً، فإن تغيّرَ
  // القرارُ (‏طلبٌ جديدٌ على الفرعِ أساساً أو رأساً، أو تقدَّمَ رأسُه، أو حُمِيَ) يُبقى. وGitHub لا يعرضُ حذفاً
  // مشروطاً بحالِ الطلبات، فنافذةٌ ضيّقةٌ بينَ هذه القراءةِ والحذفِ تبقى — معلَنةٌ لا مُدّعى إغلاقُها.
  /** @type {BranchFacts} */
  let recheck;
  try {
    recheck = await gather();
  } catch (error) {
    return {
      ok: false,
      decision: {
        action: 'keep',
        reason: `FACTS-UNAVAILABLE: إعادةُ القراءةِ قبلَ الحذفِ فشلت — ${error instanceof Error ? error.message : String(error)}`,
      },
      verified: 'kept',
    };
  }
  const second = decideBranchDeletion(recheck);
  if (second.action !== 'delete') {
    return {
      ok: second.action !== 'keep' || !second.reason.startsWith('UNKNOWN'),
      decision: { action: second.action, reason: `RECHECK: ${second.reason}` },
      verified: second.action === 'already-gone' ? 'absent' : 'kept',
    };
  }
  try {
    await api.deleteRef(event.headRef);
  } catch (error) {
    return {
      ok: false,
      decision,
      verified: `DELETE-FAILED: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
  const after = await api.getRefSha(event.headRef);
  if (after !== null)
    return { ok: false, decision, verified: `STILL-PRESENT: ${after.slice(0, 12)}` };
  return { ok: true, decision, verified: 'absent' };
}

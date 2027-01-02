// src/root-of-trust/strict-instant.mts
//
// قارئُ اللحظةِ الصارمُ — دالةٌ واحدةٌ مشتركةٌ لكلِّ حكمٍ على زمنٍ موقَّعٍ أو مُسترجَع (‏`XIR-022`، `WL-796`).
//
// لماذا لا `Date.parse`: قارئُ المحرّكِ متساهلٌ بتعريفِ اللغة — يقرأُ `YYYY-MM-DDTHH:mm:ss` بلا منطقةٍ
// **بتوقيتِ العمليّةِ المحلّيّ**، فيتوقّفُ حكمُ الأمرِ الموقَّعِ نفسِه على `TZ` المضيف (‏قبولٌ في UTC،
// و`EXPIRED` في الرياض، و`FUTURE` في GMT+12). ويقبلُ RFC-1123 والتاريخَ وحدَه والسنةَ وحدَها،
// ويُدحرِجُ `2027-02-30` إلى مارس و`24:00:00` إلى اليومِ التالي، ويقبلُ السنةَ الموسَّعةَ `+002027`.
//
// فالعقدُ هنا:
//   ١ — الصيغةُ وحدَها `YYYY-MM-DDTHH:mm:ss(.s{1,3})?(Z|±HH:MM)` — المنطقةُ **إلزاميّة**.
//   ٢ — فحصُ الرجوع: المكوّناتُ تُبنى لحظةً بتوقيتِ UTC ثمّ تُقرأُ منها، فإن لم تُطابِقِ المكتوبَ
//       (‏30 فبراير، `24:00`، `23:59:60`، إزاحةٌ فوقَ `23:59`) فالطابعُ مرفوض.
//   ٣ — كلُّ ما عدا ذلك `NaN`، فيبقى المستدعي على فحصِه القائمِ `Number.isFinite` ورموزِ رفضِه.
//
// ولا يُستعمَلُ `Date.parse` ولا `new Date(string)` هنا أصلاً، فلا يبقى للمنطقةِ المحلّيّةِ طريقٌ إلى الحكم.

/**
 * النمطُ الصارمُ للّحظة: المنطقةُ إلزاميّةٌ (‏`Z` أو `±HH:MM`)، والكسرُ حتّى ثلاثِ خانات.
 * مُثبَّتٌ من البدايةِ إلى النهايةِ، فلا مسافةَ محيطةً ولا سنةَ موسَّعة.
 */
export const STRICT_INSTANT_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?(Z|[+-]\d{2}:\d{2})$/;

/** خياراتُ القارئ. */
export interface StrictInstantOptions {
  /**
   * اشتراطُ `Z` وحدَها (‏صيغةُ `toISOString`). يستعملُه الأمرُ الملكيُّ على halt/resume
   * الذي كانت صيغتُه UTC وحدَها قبلَ هذا التوحيد، فلا يتّسعُ ما يقبلُه.
   */
  readonly utcOnly?: boolean;
}

/**
 * يقرأُ لحظةً بالصيغةِ الصارمةِ ويُعيدُ ملّي ثانيتَها منذُ الحقبة، أو `NaN` لكلِّ ما عداها.
 * الحكمُ واحدٌ في كلِّ منطقةٍ زمنيّة: لا شيءَ هنا يقرأُ توقيتَ المضيف.
 * @param value - القيمةُ المفحوصة (‏غيرُ النصِّ `NaN`)
 * @param options - `utcOnly` لاشتراطِ `Z`
 * @returns ملّي الثانية، أو `NaN`
 */
export function parseStrictInstant(value: unknown, options: StrictInstantOptions = {}): number {
  if (typeof value !== 'string') return Number.NaN;
  const m = STRICT_INSTANT_PATTERN.exec(value);
  if (m === null) return Number.NaN;
  const zone = m[8] as string;
  if (options.utcOnly === true && zone !== 'Z') return Number.NaN;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const hour = Number(m[4]);
  const minute = Number(m[5]);
  const second = Number(m[6]);
  const millis = m[7] === undefined ? 0 : Number((m[7] + '00').slice(0, 3));

  // البناءُ بـ`setUTCFullYear` لا `Date.UTC`: الأخيرُ يُحوِّلُ السنواتِ 0–99 إلى 1900–1999.
  const d = new Date(0);
  d.setUTCFullYear(year, month - 1, day);
  d.setUTCHours(hour, minute, second, millis);
  // فحصُ الرجوع: ما دحرجَه المحرّكُ (‏30 فبراير ⇒ 2 مارس، 24:00 ⇒ اليومُ التالي) لا يُطابِقُ المكتوب.
  if (
    d.getUTCFullYear() !== year ||
    d.getUTCMonth() !== month - 1 ||
    d.getUTCDate() !== day ||
    d.getUTCHours() !== hour ||
    d.getUTCMinutes() !== minute ||
    d.getUTCSeconds() !== second ||
    d.getUTCMilliseconds() !== millis
  ) {
    return Number.NaN;
  }

  let offsetMinutes = 0;
  if (zone !== 'Z') {
    const sign = zone[0] === '-' ? -1 : 1;
    const oh = Number(zone.slice(1, 3));
    const om = Number(zone.slice(4, 6));
    if (oh > 23 || om > 59) return Number.NaN;
    offsetMinutes = sign * (oh * 60 + om);
  }
  const ms = d.getTime() - offsetMinutes * 60_000;
  return Number.isFinite(ms) ? ms : Number.NaN;
}

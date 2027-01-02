// ‏WL-794 · ‏XIR-017: الحزمةُ تُجري عمليّاتٍ هدّامة، فلا تُشغَّلُ إلّا على خدمةِ `postgres` المحلّيّةِ في compose
// ‏(‏`127.0.0.1:5432`، لأنّ `app` يشاركُها مساحةَ الشبكة). كان الحارسُ نمطَ glob ‏`*@127.0.0.1:5432/*` فمرَّ به
// ‏عنوانٌ وجهتُه خارجيّة (‏`…@db.example/x?x=@127.0.0.1:5432/` و`…@127.0.0.1:5432/state?host=db.example`).
// ‏الحكمُ هنا بالمحلِّلِ نفسِه الذي يستعملُه `pg` (‏`pg-connection-string`) وبـ`URL`، ويجبُ أن يتّفقا.
// ‏العنوانُ من `DATABASE_URL` في البيئة، ولا يُطبَعُ أبداً (‏قد يحملُ كلمةَ سرّ). الخروج: 0 قبول، 2 رفض.

import { createRequire } from 'node:module';
import process from 'node:process';
import { URL } from 'node:url';

const require = createRequire(import.meta.url);

const FORBIDDEN_QUERY_KEYS = new Set([
  'host',
  'hostaddr',
  'port',
  'service',
  'servicefile',
  'options',
  'target_session_attrs',
]);

function reject(why) {
  process.stderr.write(
    `::error::XUUX_LOCAL_DATABASE_URL لا تشيرُ إلى خدمةِ postgres المحلّيّة (‏127.0.0.1:5432): ${why} — رفضٌ قبلَ أيِّ عمليّةٍ هدّامة\n`,
  );
  process.exit(2);
}

const raw = process.env.DATABASE_URL;
if (typeof raw !== 'string' || raw === '') reject('فارغة');

let url;
try {
  url = new URL(raw);
} catch {
  reject('ليست عنواناً صالحاً');
}
if (url.protocol !== 'postgres:' && url.protocol !== 'postgresql:')
  reject('البروتوكولُ ليس postgres');
if (url.hostname !== '127.0.0.1' || url.port !== '5432')
  reject('المضيفُ أو المنفذُ ليسا 127.0.0.1:5432');
for (const key of url.searchParams.keys()) {
  if (FORBIDDEN_QUERY_KEYS.has(key.toLowerCase()))
    reject(`معاملُ الاستعلامِ «${key}» يغيّرُ الوجهة`);
}

let parse;
try {
  const pgEntry = require.resolve('pg');
  ({ parse } = require(require.resolve('pg-connection-string', { paths: [pgEntry] })));
} catch {
  reject(
    '‏pg-connection-string غيرُ متاح (‏`npm ci` لم يجرِ؟) — لا حكمَ بلا المحلِّلِ الذي يستعملُه pg',
  );
}
const parsed = parse(raw);
if (parsed.host !== '127.0.0.1' || String(parsed.port) !== '5432') {
  reject('‏pg يحلّلُه إلى وجهةٍ أخرى');
}
if (parsed.hostaddr !== undefined && parsed.hostaddr !== null && parsed.hostaddr !== '') {
  reject('‏hostaddr مضبوط');
}
process.exit(0);

// tests/operations/systemd-production-unit.test.mjs — حارسُ قالبِ وحدةِ systemd الإنتاجيّة (‏WL-703)
//
// يقيسُ أنّ `operations/systemd/xuux-production.service` يُنفِّذُ قرارَي المالكِ م3 (‏أسرارُ العاملِ
// الثاني ملفُّ اعتمادٍ مشفَّرٌ تديرُه systemd) وم6 (‏حسابٌ مخصَّصٌ ليس root وتشغيلٌ عبرَ systemd)
// **نصّاً مربوطاً بالشيفرة** لا وصفاً: كلُّ متغيّرٍ مُعلَنٍ يُقرأُ فعلاً في `src/` أو `scripts/`،
// وكلُّ `factorRef` في `config/king-authentication.yaml` له اعتمادٌ مشفَّر، والـPIN لا يمرُّ بالبيئة.
//
// ولكلِّ قاعدةٍ طفرةٌ تُثبِتُ أنّ الفاحصَ يرفضُ القالبَ إن انكسرت (‏فلا حارسَ يمرُّ على كلِّ شيء).
//
// **حدٌّ معلَن:** فحصٌ ثابتٌ للنصّ. لا يُشغِّلُ systemd ولا يُثبِتُ تأهيلَ عقدةٍ أو توكنٍ حقيقيّ.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = new URL('../../', import.meta.url).pathname;
const UNIT_PATH = join(ROOT, 'operations/systemd/xuux-production.service');
const ENV_PATH = join(ROOT, 'operations/systemd/xuux-production.env.example');

/**
 * يحلّلُ ملفَّ وحدةٍ إلى أقسامٍ ومفاتيحَ متعدّدةِ القيم.
 * @param {string} text
 * @returns {Map<string, Map<string, string[]>>}
 */
function parseUnit(text) {
  /** @type {Map<string, Map<string, string[]>>} */
  const sections = new Map();
  /** @type {string | null} */
  let current = null;
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (line === '' || line.startsWith('#') || line.startsWith(';')) continue;
    const sec = /^\[(.+)\]$/.exec(line);
    if (sec) {
      const name = /** @type {string} */ (sec[1]);
      current = name;
      if (!sections.has(name)) sections.set(name, new Map());
      continue;
    }
    const eq = line.indexOf('=');
    if (current === null || eq < 1) throw new Error(`سطرٌ غيرُ مفهوم: ${line}`);
    const key = line.slice(0, eq);
    const value = line.slice(eq + 1);
    const map = /** @type {Map<string, string[]>} */ (sections.get(current));
    const list = map.get(key) ?? [];
    list.push(value);
    map.set(key, list);
  }
  return sections;
}

/**
 * @param {string} text
 * @returns {Map<string, string>}
 */
function parseEnvFile(text) {
  /** @type {Map<string, string>} */
  const out = new Map();
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (line === '' || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq < 1) throw new Error(`سطرُ بيئةٍ غيرُ مفهوم: ${line}`);
    out.set(line.slice(0, eq), line.slice(eq + 1));
  }
  return out;
}

/**
 * @param {string} dir
 * @param {string[]} [acc]
 * @returns {string[]}
 */
function walk(dir, acc = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, acc);
    else if (/\.(mjs|mts|js|ts)$/.test(name)) acc.push(p);
  }
  return acc;
}

const SOURCE_TEXT = [...walk(join(ROOT, 'src')), ...walk(join(ROOT, 'scripts'))]
  .map((p) => readFileSync(p, 'utf8'))
  .join('\n');

const FACTOR_REFS = [
  ...readFileSync(join(ROOT, 'config/king-authentication.yaml'), 'utf8').matchAll(
    /^\s*factorRef:\s*([A-Z0-9_]+)\s*$/gm,
  ),
].map((m) => /** @type {string} */ (m[1]));

/** متغيّراتٌ سرّيّةٌ لا تُوضَعُ في البيئةِ أبداً (‏`XUUX_FACTOR_SECRETS` مُحدِّدُ مصدرٍ لا سرّ، و`*_FILE` مسار). */
const SECRET_ENV = /^(.*_(SECRET|PASSWORD|PASSPHRASE|PRIVATE_KEY|PIN|API_KEY))$/;

const REQUIRED_HARDENING = {
  NoNewPrivileges: 'yes',
  CapabilityBoundingSet: '',
  AmbientCapabilities: '',
  ProtectSystem: 'strict',
  ProtectHome: 'yes',
  PrivateTmp: 'yes',
  ProtectKernelTunables: 'yes',
  ProtectKernelModules: 'yes',
  ProtectControlGroups: 'yes',
  RestrictSUIDSGID: 'yes',
  RestrictNamespaces: 'yes',
  LockPersonality: 'yes',
  UMask: '0077',
  StateDirectoryMode: '0700',
};

/**
 * يُعيدُ قائمةَ الخروقات؛ الفارغةُ قبول.
 * @param {string} unitText
 * @param {string} envText
 * @returns {string[]}
 */
function checkUnit(unitText, envText) {
  /** @type {string[]} */
  const v = [];
  let unit;
  let env;
  try {
    unit = parseUnit(unitText);
    env = parseEnvFile(envText);
  } catch (e) {
    return [`تحليل: ${e instanceof Error ? e.message : String(e)}`];
  }
  const svc = unit.get('Service');
  if (!svc) return ['قسمُ [Service] غائب'];
  const one = (/** @type {string} */ k) => (svc.get(k) ?? []).at(-1);

  // م6: حسابٌ مخصَّصٌ ثابتٌ ليس root.
  const user = one('User');
  if (!user || user === 'root' || user === '0')
    v.push(`R1 User=${user ?? '∅'} ليس حساباً مخصَّصاً`);
  if (one('DynamicUser') === 'yes') v.push('R1 DynamicUser يناقضُ UID الثابتَ في م6');
  const group = one('Group');
  if (!group || group === 'root' || group === '0') v.push(`R1 Group=${group ?? '∅'}`);

  // نقطةُ الدخولِ الحقيقيّةُ الموجودةُ في المستودع.
  const exec = one('ExecStart') ?? '';
  if (!/\/scripts\/production-entry\.mjs$/.test(exec)) v.push(`R2 ExecStart=${exec}`);
  if (!existsSync(join(ROOT, 'scripts/production-entry.mjs')))
    v.push('R2 scripts/production-entry.mjs غائب');

  // البيئة: لا سرَّ، وكلُّ مفتاحٍ يُقرأُ فعلاً في الشيفرة.
  const envPairs = (svc.get('Environment') ?? []).map((/** @type {string} */ s) => {
    const eq = s.indexOf('=');
    return /** @type {[string, string]} */ ([s.slice(0, eq), s.slice(eq + 1)]);
  });
  const declared = new Map([...envPairs, ...env]);
  for (const [k] of declared) {
    if (SECRET_ENV.test(k)) v.push(`R3 سرٌّ في البيئة: ${k}`);
    if (!SOURCE_TEXT.includes(k)) v.push(`R4 مفتاحٌ لا تقرؤه الشيفرة: ${k}`);
  }
  for (const [k, val] of env) {
    if (k === 'XUUX_ROOT_OF_TRUST_MODE') {
      if (val !== 'hsm') v.push(`R5 XUUX_ROOT_OF_TRUST_MODE=${val} (‏الإنتاج hsm)`);
    } else if (val !== '') v.push(`R5 قيمةٌ مسبقةٌ في المثال: ${k}=${val} (‏المالكُ يملؤها)`);
  }
  for (const [k, val] of envPairs) {
    if (k === 'NODE_ENV' && val !== 'production') v.push('R5 NODE_ENV');
    if (k === 'STATE_ENV' && val !== 'production') v.push('R5 STATE_ENV');
  }
  if (!(svc.get('EnvironmentFile') ?? []).includes('/etc/xuux/production.env'))
    v.push('R5 EnvironmentFile ليس /etc/xuux/production.env (‏أو صار اختياريّاً بـ-)');

  // م3: أسرارٌ من اعتمادٍ مشفَّر، والـPIN ملفٌّ في دليلِ الاعتماد.
  if ((svc.get('LoadCredential') ?? []).length > 0)
    v.push('R6 LoadCredential= غيرُ مشفَّر (‏م3 يفضّلُ المشفَّر)');
  if ((svc.get('SetCredential') ?? []).length > 0)
    v.push('R6 SetCredential= يضعُ السرَّ نصّاً في الوحدة');
  const creds = new Map(
    (svc.get('LoadCredentialEncrypted') ?? []).map((/** @type {string} */ s) => {
      const c = s.indexOf(':');
      return /** @type {[string, string]} */ ([s.slice(0, c), s.slice(c + 1)]);
    }),
  );
  for (const [name, path] of creds) {
    if (!path.startsWith('/etc/credstore.encrypted/'))
      v.push(`R6 مسارُ اعتمادٍ خارجَ credstore.encrypted: ${name}`);
  }
  if (declared.get('XUUX_FACTOR_SECRETS') !== 'credential-dir')
    v.push('R6 XUUX_FACTOR_SECRETS ليس credential-dir');
  if (FACTOR_REFS.length === 0) v.push('R6 لا factorRef في config/king-authentication.yaml');
  for (const ref of FACTOR_REFS)
    if (!creds.has(ref)) v.push(`R6 factorRef بلا اعتمادٍ مشفَّر: ${ref}`);
  const pinFile = /^%d\/([A-Za-z0-9_.-]+)$/.exec(declared.get('XUUX_PKCS11_PIN_FILE') ?? '');
  if (!pinFile) v.push('R6 XUUX_PKCS11_PIN_FILE ليس داخلَ دليلِ الاعتماد %d');
  else if (!creds.has(/** @type {string} */ (pinFile[1])))
    v.push(`R6 ملفُّ الـPIN بلا اعتمادٍ مشفَّر: ${pinFile[1]}`);

  // التقوية.
  for (const [k, want] of Object.entries(REQUIRED_HARDENING)) {
    if (one(k) !== want)
      v.push(`R7 ${k}=${one(k) ?? '∅'} والمطلوب ${want === '' ? '(فارغ)' : want}`);
  }
  if (one('StateDirectory') !== 'xuux') v.push('R7 StateDirectory');
  if (declared.get('XUUX_STATE_ROOT') !== '/var/lib/xuux')
    v.push('R7 XUUX_STATE_ROOT ليس دليلَ الحالة');
  return v;
}

const UNIT = readFileSync(UNIT_PATH, 'utf8');
const ENV = readFileSync(ENV_PATH, 'utf8');

test('WL-703: قالبُ الوحدةِ ومثالُ البيئةِ يجتازان كلَّ القواعد', () => {
  assert.deepEqual(checkUnit(UNIT, ENV), []);
});

test('WL-703: كلُّ factorRef معلَنٌ وله اعتمادٌ مشفَّر', () => {
  assert.ok(FACTOR_REFS.length >= 1);
  for (const ref of FACTOR_REFS)
    assert.match(UNIT, new RegExp(`^LoadCredentialEncrypted=${ref}:`, 'm'));
});

/** @type {Array<[string, (u: string) => string, (e: string) => string]>} */
const MUTATIONS = [
  ['R1 root', (u) => u.replace(/^User=xuux$/m, 'User=root'), (e) => e],
  ['R1 بلا User', (u) => u.replace(/^User=xuux\n/m, ''), (e) => e],
  ['R1 DynamicUser', (u) => u.replace(/^User=xuux$/m, 'User=xuux\nDynamicUser=yes'), (e) => e],
  ['R2 ExecStart', (u) => u.replace(/production-entry\.mjs/, 'start.mjs'), (e) => e],
  [
    'R3 PIN في الوحدة',
    (u) => u.replace(/^Environment=NODE_ENV=production$/m, '$&\nEnvironment=XUUX_PKCS11_PIN=1234'),
    (e) => e,
  ],
  ['R3 PIN في المثال', (u) => u, (e) => `${e}XUUX_PKCS11_PIN=\n`],
  ['R4 مفتاحٌ مختلَق', (u) => u, (e) => `${e}XUUX_INVENTED_KNOB=\n`],
  ['R5 قيمةٌ مسبقة', (u) => u, (e) => e.replace(/^XUUX_KING_ID=$/m, 'XUUX_KING_ID=king:demo')],
  [
    'R5 وضعُ جذرٍ غيرُ hsm',
    (u) => u,
    (e) => e.replace(/^XUUX_ROOT_OF_TRUST_MODE=hsm$/m, 'XUUX_ROOT_OF_TRUST_MODE=dev'),
  ],
  [
    'R5 ملفُّ بيئةٍ اختياريّ',
    (u) => u.replace(/^EnvironmentFile=\//m, 'EnvironmentFile=-/'),
    (e) => e,
  ],
  [
    'R6 اعتمادٌ غيرُ مشفَّر',
    (u) =>
      u.replace(/^LoadCredentialEncrypted=xuux-pkcs11-pin:/m, 'LoadCredential=xuux-pkcs11-pin:'),
    (e) => e,
  ],
  [
    'R6 SetCredential',
    (u) => `${u.replace('[Install]', 'SetCredential=x:y\n\n[Install]')}`,
    (e) => e,
  ],
  [
    'R6 factorRef مفقود',
    (u) => u.replace(/^LoadCredentialEncrypted=KING_FACTOR_CONSOLE_PRIMARY:.*\n/m, ''),
    (e) => e,
  ],
  [
    'R6 PIN خارجَ %d',
    (u) =>
      u.replace('XUUX_PKCS11_PIN_FILE=%d/xuux-pkcs11-pin', 'XUUX_PKCS11_PIN_FILE=/etc/xuux/pin'),
    (e) => e,
  ],
  [
    'R6 مصدرُ أسرارٍ آخر',
    (u) => u.replace('XUUX_FACTOR_SECRETS=credential-dir', 'XUUX_FACTOR_SECRETS=env'),
    (e) => e,
  ],
  [
    'R7 NoNewPrivileges',
    (u) => u.replace(/^NoNewPrivileges=yes$/m, 'NoNewPrivileges=no'),
    (e) => e,
  ],
  [
    'R7 صلاحيّات',
    (u) => u.replace(/^CapabilityBoundingSet=$/m, 'CapabilityBoundingSet=CAP_SYS_ADMIN'),
    (e) => e,
  ],
  ['R7 ProtectSystem', (u) => u.replace(/^ProtectSystem=strict$/m, 'ProtectSystem=full'), (e) => e],
  ['R7 UMask', (u) => u.replace(/^UMask=0077$/m, 'UMask=0022'), (e) => e],
];

for (const [name, mu, me] of MUTATIONS) {
  test(`WL-703 طفرة: ${name} تُرفَض`, () => {
    const u = mu(UNIT);
    const e = me(ENV);
    assert.ok(u !== UNIT || e !== ENV, 'الطفرةُ لم تُغيِّرْ شيئاً');
    assert.notDeepEqual(checkUnit(u, e), [], `الفاحصُ قبِلَ الطفرة: ${name}`);
  });
}

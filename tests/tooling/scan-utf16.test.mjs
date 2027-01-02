// XIR-023 (‏`WL-797`) — الماسحانِ يكتشفانِ الأسرارَ والمفاتيحَ المكتوبةَ بـUTF-16.
//
// العيبُ (‏المراجعُ المستقلُّ `xuuux-voox`، توجيهُ XIR-8 §4.2): الماسحانِ كانا يقرآنِ البايتاتِ بـUTF-8
// وحدَه، فرمزُ `ghp_` أو مفتاحُ PEM بـUTF-16LE/BE مع BOM (‏ما يكتبُه PowerShell و«المفكّرة» افتراضاً)
// يعطي `[]` في `scanRepository` و`scanPathForKeys` معاً.
//
// المادّةُ كلُّها اصطناعيّةٌ تُولَّدُ لحظيّاً، والرؤوسُ تُركَّبُ من قطعٍ فلا يُبلِّغُ الماسحانِ عن هذا الملف.
// التشغيل: node --test tests/tooling/scan-utf16.test.mjs

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { registerTmpRoot } from '../helpers/tmp-roots.mjs';

import { scanRepository } from '../../scripts/scan-secrets.mjs';
import { scanPathForKeys } from '../../scripts/scan-private-keys.mjs';
import {
  decodeUtf16ForScan,
  detectUtf16,
  textsForScan,
  UTF16_NUL_RATIO,
} from '../../scripts/lib/scan-evidence.mjs';

const repoRoot = new URL('../..', import.meta.url).pathname;
const secretsCli = join(repoRoot, 'scripts', 'scan-secrets.mjs');
const keysCli = join(repoRoot, 'scripts', 'scan-private-keys.mjs');

const ALNUM = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
/** رمزُ GitHub اصطناعيٌّ: `ghp_` و36 محرفاً عشوائيّاً. */
const syntheticToken = () =>
  ['gh', 'p_'].join('') + [...randomBytes(36)].map((b) => ALNUM[b % ALNUM.length]).join('');
/** مفتاحُ Ed25519 خاصٌّ بصيغةِ PEM مولَّدٌ لحظيّاً. */
const syntheticPem = () =>
  generateKeyPairSync('ed25519').privateKey.export({ format: 'pem', type: 'pkcs8' }).toString();

/** @param {string} s */
const le = (s) => Buffer.from(s, 'utf16le');
/** @param {string} s */
const be = (s) => Buffer.from(s, 'utf16le').swap16();
/** @param {string} s */
const leBom = (s) => Buffer.concat([Buffer.from([0xff, 0xfe]), le(s)]);
/** @param {string} s */
const beBom = (s) => Buffer.concat([Buffer.from([0xfe, 0xff]), be(s)]);

/**
 * @param {Record<string, string | Buffer>} files
 * @returns {string}
 */
function fixture(files) {
  const root = registerTmpRoot(mkdtempSync(join(tmpdir(), 'scan-utf16-')));
  for (const [rel, content] of Object.entries(files)) {
    const full = join(root, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content);
  }
  return root;
}

/**
 * @param {Array<{ file: string, id: string }>} findings
 * @returns {string[]}
 */
const ids = (findings) => findings.map((f) => `${f.file}:${f.id}`).sort();

test('XIR-023: الحالاتُ الأربعُ في معيارِ المراجعِ مكتشفةٌ في الماسحين (‏كانت `[]`)', () => {
  const token = syntheticToken();
  const root = fixture({
    'tok.txt': leBom(`token = ${token}\n`),
    'tok.ps1': leBom(`$env:GH_TOKEN = "${token}"\n`),
    'key-le.txt': leBom(syntheticPem()),
    'key-be.txt': beBom(syntheticPem()),
  });
  const secrets = ids(scanRepository(root));
  assert.ok(secrets.includes('tok.txt:GITHUB_PAT_CLASSIC'), secrets.join(', '));
  assert.ok(secrets.includes('tok.ps1:GITHUB_PAT_CLASSIC'), secrets.join(', '));
  assert.ok(secrets.includes('key-le.txt:PRIVATE_KEY_BLOCK'), secrets.join(', '));
  assert.ok(secrets.includes('key-be.txt:PRIVATE_KEY_BLOCK'), secrets.join(', '));
  const keys = ids(scanPathForKeys(root));
  assert.ok(keys.includes('key-le.txt:PEM_PRIVATE_KEY'), keys.join(', '));
  assert.ok(keys.includes('key-be.txt:PEM_PRIVATE_KEY'), keys.join(', '));
  // لا فشلَ مغلقاً زائفاً على ما فُكَّ فعلاً.
  assert.ok(!secrets.some((s) => s.endsWith(':UNSCANNED')), secrets.join(', '));
  assert.ok(!keys.some((s) => s.endsWith(':UNSCANNED')), keys.join(', '));
});

test('XIR-023: UTF-16 بلا BOM يُكشَفُ بنمطِ NUL المتناوب (‏LE وBE)', () => {
  const root = fixture({
    'nobom-le.cfg': le(`GH=${syntheticToken()}\n`),
    'nobom-be.cfg': be(`GH=${syntheticToken()}\n`),
    'nobom-key.txt': le(syntheticPem()),
  });
  const secrets = ids(scanRepository(root));
  assert.ok(secrets.includes('nobom-le.cfg:GITHUB_PAT_CLASSIC'), secrets.join(', '));
  assert.ok(secrets.includes('nobom-be.cfg:GITHUB_PAT_CLASSIC'), secrets.join(', '));
  assert.ok(ids(scanPathForKeys(root)).includes('nobom-key.txt:PEM_PRIVATE_KEY'));
});

test('XIR-023: حشوُ الأصفارِ لكسرِ التناوبِ لا يُخفي السرّ (‏الفكُّ المتساهل)', () => {
  const token = syntheticToken();
  // نسبةُ NUL في الخانتين معاً فوقَ العتبةِ فلا يُكشَفُ UTF-16 صريحاً — ويُفَكُّ متساهلاً.
  const padded = Buffer.concat([le(`GH=${token}\n`), Buffer.alloc(4096)]);
  assert.equal(detectUtf16(padded), null);
  const pem = Buffer.concat([Buffer.alloc(4096), be(syntheticPem()), Buffer.alloc(4097)]);
  const root = fixture({ 'padded.bin': padded, 'padded-key.dat': pem });
  assert.ok(ids(scanRepository(root)).includes('padded.bin:GITHUB_PAT_CLASSIC'));
  assert.ok(ids(scanPathForKeys(root)).includes('padded-key.dat:PEM_PRIVATE_KEY'));
});

test('XIR-023: ما كُشِفَ UTF-16 ولم يُفَكَّ `UNSCANNED` في الماسحين (‏فشلٌ مغلقٌ كما في XIR-005)', () => {
  const lone = Buffer.concat([Buffer.from([0xff, 0xfe]), le('abc'), Buffer.from([0x00, 0xd8])]);
  const root = fixture({
    'odd.txt': Buffer.concat([leBom('abcdef'), Buffer.from([0x41])]),
    'lone.txt': lone,
  });
  const secrets = ids(scanRepository(root));
  assert.deepEqual(
    secrets.filter((s) => s.endsWith(':UNSCANNED')),
    ['lone.txt:UNSCANNED', 'odd.txt:UNSCANNED'],
  );
  const keys = scanPathForKeys(root).filter((f) => f.id === 'UNSCANNED');
  assert.deepEqual(keys.map((f) => f.file).sort(), ['lone.txt', 'odd.txt']);
  assert.ok(keys.every((f) => f.severity === 'error'));
  const r = spawnSync(process.execPath, [secretsCli, '--path', root], { encoding: 'utf8' });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stderr, /odd\.txt:0 {2}\[UNSCANNED\].*طولٌ فرديٌّ/u);
});

test('XIR-023: الضابطُ النظيفُ بخروجِ 0 — نصٌّ UTF-16 بلا سرٍّ وثنائيٌّ مملوءٌ أصفاراً في الخانتين', () => {
  // ثنائيٌّ بنمطِ ELF/حالةِ TPM: أصفارٌ في الخانتين معاً، وطولٌ فرديّ — ليس متناوباً فلا `UNSCANNED`.
  const elfLike = Buffer.alloc(4409);
  Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0x02, 0x01, 0x01]).copy(elfLike);
  for (let i = 64; i < elfLike.length; i += 7) elfLike[i] = i & 0xff;
  assert.equal(detectUtf16(elfLike), null);
  const root = fixture({
    'readme-utf16.txt': leBom('نصٌّ عربيٌّ نظيفٌ بـUTF-16\nsecond line\n'),
    'notes-be.txt': beBom('clean text\n'),
    'bin/tool': elfLike,
  });
  const s = spawnSync(process.execPath, [secretsCli, '--path', root], { encoding: 'utf8' });
  assert.equal(s.status, 0, s.stdout + s.stderr);
  const k = spawnSync(process.execPath, [keysCli, '--path', root], {
    encoding: 'utf8',
    env: { ...process.env, KING_KEY_DIR: '', XUUX_KEY_DIR: '' },
  });
  assert.equal(k.status, 0, k.stdout + k.stderr);
});

test('XIR-023: لا يُكسَرُ XIR-005 ولا XIR-012 — NUL بجوارِ سرٍّ ASCII، ورأسُ PEM بـUTF-16 في PNG حقيقيّ', () => {
  const token = syntheticToken();
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    randomBytes(64),
    le(syntheticPem()),
  ]);
  const root = fixture({
    'nul.bin': Buffer.concat([Buffer.from(`t=${token}\n`), Buffer.alloc(8), randomBytes(32)]),
    'img.png': png,
  });
  const secrets = ids(scanRepository(root));
  assert.ok(secrets.includes('nul.bin:GITHUB_PAT_CLASSIC'), secrets.join(', '));
  assert.ok(secrets.includes('img.png:PRIVATE_KEY_BLOCK'), secrets.join(', '));
  assert.ok(!secrets.includes('img.png:UNSCANNED'));
  assert.ok(ids(scanPathForKeys(root)).includes('img.png:PEM_PRIVATE_KEY'));
});

test('XIR-023: وحدةُ الكشفِ والفكّ', () => {
  assert.equal(UTF16_NUL_RATIO, 0.3);
  assert.deepEqual(detectUtf16(leBom('x')), { encoding: 'utf-16le', bom: true });
  assert.deepEqual(detectUtf16(beBom('x')), { encoding: 'utf-16be', bom: true });
  assert.deepEqual(detectUtf16(le('hello world')), { encoding: 'utf-16le', bom: false });
  assert.deepEqual(detectUtf16(be('hello world')), { encoding: 'utf-16be', bom: false });
  assert.equal(detectUtf16(Buffer.from('plain ascii text')), null);
  assert.equal(detectUtf16(Buffer.from([0x00, 0x41])), null); // أقصرُ من 4 بلا BOM
  assert.deepEqual(decodeUtf16ForScan(beBom('مرحبا')), { encoding: 'utf-16be', text: 'مرحبا' });
  assert.deepEqual(decodeUtf16ForScan(leBom('abc')), { encoding: 'utf-16le', text: 'abc' });
  assert.equal(decodeUtf16ForScan(Buffer.from('plain')), null);
  assert.ok('error' in (decodeUtf16ForScan(Buffer.from([0xff, 0xfe, 0x41])) ?? {}));
  // الخامُّ يبقى النصَّ الأوّلَ دائماً، والمفكوكُ بجانبِه لا بدلاً منه.
  const { texts } = textsForScan(leBom('abc'));
  assert.equal(texts.length, 2);
  assert.equal(texts[1], 'abc');
  assert.deepEqual(textsForScan(Buffer.from('ascii only')).texts, ['ascii only']);
});

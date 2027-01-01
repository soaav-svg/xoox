// اختبارات انحدار عيوب المراجع المستقل XIR-003..XIR-008 في الماسحين — WL-786.
//
// كل حالة هنا تكرار لحالة أثبتها المراجع xuuux-voox (audit/DEFECT-REGISTER.md)
// على الكود الحقيقي. المادة كلها اصطناعية تُولَّد لحظياً في العملية، ولا شيء منها
// حرفيّ في هذا الملف: الرؤوس والأسماء تُركَّب من قطع حتى لا يُبلّغ الماسحان عن
// هذا الملف نفسه (وهو **غير** مستثنى منهما عمداً).
// التشغيل: node --test tests/tooling/scan-xir-regressions.test.mjs

import test from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { registerTmpRoot } from '../helpers/tmp-roots.mjs';

import { scanRepository, scanText } from '../../scripts/scan-secrets.mjs';
import { scanPathForKeys, scanTextForKeys } from '../../scripts/scan-private-keys.mjs';

const repoRoot = new URL('../..', import.meta.url).pathname;
const secretsCli = join(repoRoot, 'scripts', 'scan-secrets.mjs');
const keysCli = join(repoRoot, 'scripts', 'scan-private-keys.mjs');
const isRoot = typeof process.getuid === 'function' && process.getuid() === 0;

/** رمز GitHub اصطناعي بشكل صحيح وقيمة عشوائية. */
const syntheticToken = () =>
  ['gh', 'p_'].join('') +
  randomBytes(27)
    .toString('base64')
    .replace(/[^A-Za-z0-9]/g, 'A')
    .slice(0, 36);

/** مفتاح Ed25519 خاص بصيغة PEM مولَّد لحظياً. */
const syntheticPem = () =>
  generateKeyPairSync('ed25519').privateKey.export({ format: 'pem', type: 'pkcs8' }).toString();

/** قيمة حرفية عشوائية طويلة من الأبجدية المقبولة للأنماط. */
const syntheticValue = (bytes = 36) => randomBytes(bytes).toString('base64url');

/**
 * مجلد مؤقت بملفات.
 * @param {Record<string, string | Buffer>} files - مسار نسبي ← محتوى
 * @returns {string}
 */
function makeTree(files) {
  const root = registerTmpRoot(mkdtempSync(join(tmpdir(), 'scan-xir-')));
  for (const [rel, content] of Object.entries(files)) {
    const full = join(root, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content);
  }
  return root;
}

/**
 * @param {string} root
 * @param {(root: string) => void} body
 */
function withTree(root, body) {
  try {
    body(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

// ── XIR-003: تخطّي المجلدات بالاسم في أي عمق ──

test('XIR-003: رمز في src/build و config/tmp و docs/dist يُكتشف', () => {
  withTree(
    makeTree({
      'src/build/a.txt': `t=${syntheticToken()}\n`,
      'config/tmp/b.txt': `t=${syntheticToken()}\n`,
      'docs/dist/c.txt': `t=${syntheticToken()}\n`,
    }),
    (root) => {
      const files = scanRepository(root)
        .filter((f) => f.id === 'GITHUB_PAT_CLASSIC')
        .map((f) => f.file)
        .sort();
      assert.deepEqual(files, ['config/tmp/b.txt', 'docs/dist/c.txt', 'src/build/a.txt']);
    },
  );
});

test('XIR-003: مفتاح PEM في keys/tmp و state/build و keys/.cache يُكتشف', () => {
  withTree(
    makeTree({
      'keys/tmp/k.txt': syntheticPem(),
      'state/build/k.txt': syntheticPem(),
      'keys/.cache/k.txt': syntheticPem(),
    }),
    (root) => {
      const files = scanPathForKeys(root)
        .filter((f) => f.id === 'PEM_PRIVATE_KEY')
        .map((f) => f.file)
        .sort();
      assert.deepEqual(files, ['keys/.cache/k.txt', 'keys/tmp/k.txt', 'state/build/k.txt']);
    },
  );
});

test('XIR-003: التخطّي يبقى للجذر وحده (./dist و./node_modules لا يُفحصان)', () => {
  withTree(
    makeTree({
      'dist/a.txt': `t=${syntheticToken()}\n`,
      'node_modules/x/a.txt': `t=${syntheticToken()}\n`,
    }),
    (root) => {
      assert.deepEqual(scanRepository(root), []);
    },
  );
});

test('XIR-003: مسار تشغيل (repo:false) لا يُتخطّى فيه شيء ولو في جذره', () => {
  withTree(makeTree({ 'tmp/k.txt': syntheticPem(), 'build/k.txt': syntheticPem() }), (root) => {
    assert.equal(scanPathForKeys(root).length, 0, 'وضع المستودع يتخطّى ./tmp و./build');
    const found = scanPathForKeys(root, { repo: false }).filter((f) => f.id === 'PEM_PRIVATE_KEY');
    assert.equal(found.length, 2);
  });
});

// ── XIR-004: استثناء الملفات باسمها في أي مكان ──

test('XIR-004: src/lib/scan-secrets.mjs و src/lib/package-lock.json لا يُستثنيان', () => {
  withTree(
    makeTree({
      'src/lib/scan-secrets.mjs': `t=${syntheticToken()}\n`,
      'src/lib/package-lock.json': `{"t":"${syntheticToken()}"}\n`,
    }),
    (root) => {
      const files = scanRepository(root)
        .map((f) => f.file)
        .sort();
      assert.deepEqual(files, ['src/lib/package-lock.json', 'src/lib/scan-secrets.mjs']);
    },
  );
});

test('XIR-004: مفتاح PEM في keys/package-lock.json يُكتشف', () => {
  withTree(makeTree({ 'keys/package-lock.json': syntheticPem() }), (root) => {
    const ids = scanPathForKeys(root).map((f) => f.id);
    assert.ok(ids.includes('PEM_PRIVATE_KEY'), `المكتشف: ${ids.join(',')}`);
  });
});

test('XIR-004: package-lock.json في الجذر يبقى مستثنى', () => {
  withTree(makeTree({ 'package-lock.json': `{"t":"${syntheticToken()}"}\n` }), (root) => {
    assert.deepEqual(scanRepository(root), []);
  });
});

// ── XIR-005: الفشل المفتوح الصامت ──

test('XIR-005: رمز في ملف أكبر من 2 MiB يُكتشف', () => {
  const padding = 'a'.repeat(2 * 1024 * 1024 + 10);
  withTree(makeTree({ 'big.txt': `${padding}\nt=${syntheticToken()}\n` }), (root) => {
    assert.deepEqual(
      scanRepository(root).map((f) => f.id),
      ['GITHUB_PAT_CLASSIC'],
    );
  });
});

test('XIR-005: مفتاح PEM في ملف أكبر من 4 MiB يُكتشف', () => {
  const padding = 'a'.repeat(4 * 1024 * 1024 + 10);
  withTree(makeTree({ 'big.txt': `${padding}\n${syntheticPem()}` }), (root) => {
    assert.ok(scanPathForKeys(root).some((f) => f.id === 'PEM_PRIVATE_KEY'));
  });
});

test('XIR-005: رمز أو مفتاح PEM مع بايت NUL واحد يُكتشف', () => {
  withTree(
    makeTree({
      'nul-token.txt': `\u0000\nt=${syntheticToken()}\n`,
      'nul-pem.txt': `\u0000\n${syntheticPem()}`,
    }),
    (root) => {
      assert.ok(scanRepository(root).some((f) => f.file === 'nul-token.txt'));
      assert.ok(
        scanPathForKeys(root).some((f) => f.file === 'nul-pem.txt' && f.id === 'PEM_PRIVATE_KEY'),
      );
    },
  );
});

test(
  'XIR-005: ملف ومجلد بصلاحية 000 يُسجَّلان UNSCANNED ويخرج الماسحان بغير 0',
  {
    skip: isRoot ? 'الجذر يقرأ ما صلاحيته 000؛ الحالة تحتاج مستخدماً غير جذري' : false,
  },
  () => {
    const root = makeTree({ 'locked-dir/a.txt': 'x\n', 'locked.txt': 'x\n', 'ok.txt': 'x\n' });
    chmodSync(join(root, 'locked-dir'), 0o000);
    chmodSync(join(root, 'locked.txt'), 0o000);
    try {
      const secretIds = scanRepository(root).map((f) => `${f.id}:${f.file}`);
      assert.deepEqual(secretIds.sort(), ['UNSCANNED:locked-dir', 'UNSCANNED:locked.txt']);
      const keyIds = scanPathForKeys(root).map((f) => `${f.id}:${f.file}`);
      assert.deepEqual(keyIds.sort(), ['UNSCANNED:locked-dir', 'UNSCANNED:locked.txt']);

      const s = spawnSync(process.execPath, [secretsCli, '--path', root], { encoding: 'utf8' });
      assert.notEqual(s.status, 0);
      assert.match(s.stderr, /locked\.txt/);
      const k = spawnSync(process.execPath, [keysCli, '--path', root], {
        encoding: 'utf8',
        cwd: root,
      });
      assert.notEqual(k.status, 0);
      assert.match(k.stderr, /locked-dir/);
    } finally {
      chmodSync(join(root, 'locked-dir'), 0o755);
      chmodSync(join(root, 'locked.txt'), 0o644);
      rmSync(root, { recursive: true, force: true });
    }
  },
);

test('XIR-005: الجذر الملف يُفحص فعلاً (كان يعود فارغاً بصمت)', () => {
  withTree(makeTree({ 'dump.txt': syntheticPem(), 'clean.txt': 'x\n' }), (root) => {
    assert.ok(scanPathForKeys(join(root, 'dump.txt')).some((f) => f.id === 'PEM_PRIVATE_KEY'));
    assert.deepEqual(scanPathForKeys(join(root, 'clean.txt')), []);
  });
});

test('XIR-005: الرابط الرمزي إلى ملف يُفحص هدفه، وإلى مجلد يُسجَّل غير مفحوص', () => {
  withTree(makeTree({ 'outside/k.txt': syntheticPem(), 'scan/ok.txt': 'x\n' }), (root) => {
    symlinkSync(join(root, 'outside', 'k.txt'), join(root, 'scan', 'link.txt'));
    symlinkSync(join(root, 'outside'), join(root, 'scan', 'dirlink'));
    const got = scanPathForKeys(join(root, 'scan')).map((f) => `${f.id}:${f.file}`);
    assert.ok(got.includes('PEM_PRIVATE_KEY:link.txt'), got.join(','));
    assert.ok(got.includes('UNSCANNED:dirlink'), got.join(','));
  });
});

// ── XIR-006: مفاتيح DER الثنائية ──

test('XIR-006: مفاتيح Ed25519 و RSA-2048 بصيغة DER في king.der و rsa.der و king.bin تُكتشف', () => {
  const ed = generateKeyPairSync('ed25519').privateKey.export({ format: 'der', type: 'pkcs8' });
  const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
    format: 'der',
    type: 'pkcs8',
  });
  withTree(makeTree({ 'keys/king.der': ed, 'keys/rsa.der': rsa, 'keys/king.bin': ed }), (root) => {
    const files = [...new Set(scanPathForKeys(root).map((f) => f.file))].sort();
    assert.deepEqual(files, ['keys/king.bin', 'keys/king.der', 'keys/rsa.der']);
    const bin = scanPathForKeys(root).find((f) => f.file === 'keys/king.bin');
    assert.equal(bin?.id, 'DER_PRIVATE_KEY_BINARY');
  });
});

test('XIR-006: DER لصيغ PKCS1 و EC (PKCS8 و SEC1) يُكتشف بلا امتداد مفتاح', () => {
  const rsa1 = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
    format: 'der',
    type: 'pkcs1',
  });
  const ec = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey;
  const ec384 = generateKeyPairSync('ec', { namedCurve: 'P-384' }).privateKey;
  withTree(
    makeTree({
      'a.bin': rsa1,
      'b.bin': ec.export({ format: 'der', type: 'pkcs8' }),
      'c.bin': ec.export({ format: 'der', type: 'sec1' }),
      'd.bin': ec384.export({ format: 'der', type: 'sec1' }),
    }),
    (root) => {
      const files = scanPathForKeys(root)
        .filter((f) => f.id === 'DER_PRIVATE_KEY_BINARY')
        .map((f) => f.file)
        .sort();
      assert.deepEqual(files, ['a.bin', 'b.bin', 'c.bin', 'd.bin']);
    },
  );
});

test('XIR-006: المفتاح العام DER لا يُنذر (لا إنذار كاذب)', () => {
  const pub = generateKeyPairSync('ed25519').publicKey.export({ format: 'der', type: 'spki' });
  withTree(makeTree({ 'pub.bin': pub, 'rand.bin': randomBytes(1 << 16) }), (root) => {
    assert.deepEqual(scanPathForKeys(root), []);
  });
});

// ── XIR-007: أسماء المتغيرات ذات البادئة ──

test('XIR-007: DB_PASSWORD و OPENAI_API_KEY و KING_PRIVATE_KEY تُكتشف في فاحص الأسرار', () => {
  const names = [
    ['DB', 'PASSWORD'],
    ['OPENAI', 'API', 'KEY'],
    ['KING', 'PRIVATE', 'KEY'],
  ].map((parts) => parts.join('_'));
  for (const [i, name] of names.entries()) {
    const sep = i === 0 ? ': ' : ' = ';
    const line = `${name}${sep}"${syntheticValue(18)}"`;
    assert.deepEqual(
      scanText(line).map((f) => f.id),
      ['GENERIC_SECRET_ASSIGNMENT'],
      name,
    );
  }
});

test('XIR-007: KING_PRIVATE_KEY و king_signing_key و XUUX_KEY_SEED تُكتشف في فاحص المفاتيح', () => {
  const lines = [
    `${['KING', 'PRIVATE', 'KEY'].join('_')} = "${syntheticValue(34)}"`,
    `${['king', 'signing', 'key'].join('_')}: "${syntheticValue()}"`,
    `${['XUUX', 'KEY', 'SEED'].join('_')}="${syntheticValue()}"`,
  ];
  for (const line of lines) {
    assert.ok(
      scanTextForKeys(line).some((f) => f.id === 'RAW_PRIVATE_MATERIAL_ASSIGNMENT'),
      line.split(/[=:]/)[0],
    );
  }
});

test('XIR-007: لا إنذار على أسماء تحتوي الكلمة داخل كلمة أطول', () => {
  const v = syntheticValue();
  for (const name of ['passwordHash', 'secretary', 'apiKeyEnv', 'privateKeyPath']) {
    assert.deepEqual(scanText(`${name} = "${v}"`), [], name);
  }
});

// ── XIR-008: كتلة PGP ──

test('XIR-008: رأس كتلة مفتاح PGP خاص يُكتشف في الماسحين', () => {
  const header = ['-----BEGIN PGP', 'PRIVATE KEY BLOCK-----'].join(' ');
  assert.deepEqual(
    scanText(header).map((f) => f.id),
    ['PRIVATE_KEY_BLOCK'],
  );
  assert.deepEqual(
    scanTextForKeys(header).map((f) => f.id),
    ['PGP_PRIVATE_KEY_BLOCK'],
  );
});

test('XIR-006: امتداد .der ممنوع بذاته ولو لم يكن محتواه مفتاحاً خاصاً', () => {
  const pub = generateKeyPairSync('ed25519').publicKey.export({ format: 'der', type: 'spki' });
  withTree(makeTree({ 'keys/king-pub.der': pub }), (root) => {
    assert.deepEqual(
      scanPathForKeys(root).map((f) => f.id),
      ['FORBIDDEN_KEY_FILE'],
    );
  });
});

// ── XIR-012: الامتداد لا يُعفي من الفحص (WL-789) ──

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

for (const name of ['x.png', 'x.woff2']) {
  test(`XIR-012: مفتاح PEM نصّيّ باسم ${name} يُكتشف في الماسحين`, () => {
    withTree(makeTree({ [`assets/${name}`]: syntheticPem() }), (root) => {
      assert.ok(
        scanRepository(root).some((f) => f.id === 'PRIVATE_KEY_BLOCK'),
        `scan-secrets فوّت ${name}`,
      );
      assert.ok(
        scanPathForKeys(root).some((f) => f.id === 'PEM_PRIVATE_KEY'),
        `scan-private-keys فوّت ${name}`,
      );
    });
  });
}

test('XIR-012: PNG حقيقيّ التوقيع يحمل رأس PEM لا يُعفى', () => {
  const buf = Buffer.concat([PNG_MAGIC, randomBytes(64), Buffer.from(`\n${syntheticPem()}`)]);
  withTree(makeTree({ 'a/real.png': buf }), (root) => {
    assert.ok(scanRepository(root).some((f) => f.id === 'PRIVATE_KEY_BLOCK'));
    assert.ok(scanPathForKeys(root).some((f) => f.id === 'PEM_PRIVATE_KEY'));
  });
});

test('XIR-012: PNG حقيقيّ لا يُفحص بالكواشف العامّة (لا ضجيج)، والمموَّه يُفحص بها', () => {
  const v = syntheticValue();
  const assignment = Buffer.from(`\napi_key = "${v}"\n`);
  withTree(
    makeTree({
      'a/real.png': Buffer.concat([PNG_MAGIC, assignment]),
      'a/fake.png': assignment,
    }),
    (root) => {
      const ids = scanRepository(root).map((f) => `${f.file}:${f.id}`);
      assert.deepEqual(ids, ['a/fake.png:GENERIC_SECRET_ASSIGNMENT']);
    },
  );
});

// ── XIR-012 (متابعةُ XIR-3، WL-791): الرموزُ ذاتُ البادئةِ الثابتةِ داخلَ وسائطَ حقيقيّة ──

/** @param {number} n @param {string} alphabet */
const randomFrom = (n, alphabet) =>
  [...randomBytes(n)].map((b) => alphabet[b % alphabet.length]).join('');
const UPPER_DIGITS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const ALNUM = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

/** رموزٌ اصطناعيّةٌ تُبنى وقتَ التشغيل بالبادئةِ مقطَّعةً، فلا يحملُ المصدرُ رمزاً. */
const prefixedTokens = () => ({
  GITHUB_PAT_CLASSIC: syntheticToken(),
  GITHUB_PAT_FINE_GRAINED: ['github', '_pat_'].join('') + randomFrom(82, ALNUM),
  GITHUB_OTHER_TOKEN: ['gh', 'o_'].join('') + randomFrom(36, ALNUM),
  AWS_ACCESS_KEY_ID: ['AK', 'IA'].join('') + randomFrom(16, UPPER_DIGITS),
  SLACK_TOKEN: ['xo', 'xb-'].join('') + randomFrom(24, ALNUM),
  OPENAI_KEY: ['s', 'k-'].join('') + randomFrom(40, ALNUM),
  GOOGLE_API_KEY: ['AI', 'za'].join('') + randomFrom(35, ALNUM),
  AWS_SECRET_ACCESS_KEY: `${['aws_secret', '_access_key'].join('')} = ${randomFrom(40, ALNUM)}`,
  JWT:
    ['ey', 'J'].join('') +
    randomFrom(20, ALNUM) +
    '.' +
    ['ey', 'J'].join('') +
    randomFrom(20, ALNUM) +
    '.' +
    randomFrom(20, ALNUM),
});

for (const [id, token] of Object.entries(prefixedTokens())) {
  test(`XIR-012: ${id} بعدَ توقيعِ PNG حقيقيٍّ يُكتشف (‏كاشفٌ بنيويّ)`, () => {
    const buf = Buffer.concat([PNG_MAGIC, Buffer.from(`\n${token}\n`)]);
    withTree(makeTree({ 'a/real.png': buf }), (root) => {
      assert.deepEqual(
        scanRepository(root).map((f) => `${f.file}:${f.id}`),
        [`a/real.png:${id}`],
      );
    });
  });
}

test('XIR-012: isGenuineMedia — ملفٌّ أقصرُ من موضعِ التوقيعِ ليس وسائطَ حقيقيّة (‏.tar عند 257 و.eot عند 34)', async () => {
  const { isGenuineMedia } = await import('../../scripts/lib/scan-evidence.mjs');
  assert.equal(isGenuineMedia('.tar', Buffer.alloc(261)), false);
  assert.equal(isGenuineMedia('.eot', Buffer.alloc(35)), false);
  const tar = Buffer.alloc(512);
  tar.write('ustar', 257, 'latin1');
  assert.equal(isGenuineMedia('.tar', tar), true, 'التوقيعُ في موضعِه ⇒ حقيقيّ');
});

test('XIR-012: .tar أقصرُ من 262 بايتاً يحملُ إسناداً سرّيّاً يُفحص كاملاً', () => {
  const body = Buffer.from(`api_key = "${syntheticValue()}"\n`);
  assert.ok(body.length < 262);
  withTree(makeTree({ 'a/short.tar': body }), (root) => {
    assert.deepEqual(
      scanRepository(root).map((f) => `${f.file}:${f.id}`),
      ['a/short.tar:GENERIC_SECRET_ASSIGNMENT'],
    );
  });
});

test('XIR-011: الاستثناءُ المثبَّتُ بالمسارِ الكاملِ لا بالاسمِ الأخير', async () => {
  const { sha256Hex } = await import('../../scripts/lib/scan-evidence.mjs');
  const body = Buffer.from(`# تقرير\nsmtp_password = "${syntheticValue()}"\n`);
  const config = JSON.stringify({
    files: [
      {
        path: 'docs/r.md',
        sha256: sha256Hex(body),
        bytes: body.length,
        pinnedBy: 'WL-TEST',
        scanAllow: [
          { scanner: 'secrets', line: 2, id: 'GENERIC_SECRET_ASSIGNMENT', reason: 'اختبار' },
        ],
      },
    ],
  });
  withTree(makeTree({ 'other/r.md': body, 'config/pinned-evidence.json': config }), (root) => {
    assert.deepEqual(
      scanRepository(root).map((f) => `${f.file}:${f.id}`),
      ['other/r.md:GENERIC_SECRET_ASSIGNMENT'],
      'البايتاتُ نفسُها في مسارٍ آخرَ بالاسمِ نفسِه لا يشملُها الاستثناء',
    );
  });
});

// ── XIR-011: استثناء الدليل المثبَّت بالإعدادات وبصمته (WL-789) ──

test('XIR-011: الاستثناء في config/pinned-evidence.json يسري بالبصمة ويسقط بتغيّر بايت', async () => {
  const { sha256Hex } = await import('../../scripts/lib/scan-evidence.mjs');
  const v = syntheticValue();
  const body = Buffer.from(`# تقرير\nsmtp_password = "${v}"\n`);
  /** @param {string} sha */
  const config = (sha) =>
    JSON.stringify({
      files: [
        {
          path: 'docs/r.md',
          sha256: sha,
          bytes: body.length,
          pinnedBy: 'WL-TEST',
          scanAllow: [
            { scanner: 'secrets', line: 2, id: 'GENERIC_SECRET_ASSIGNMENT', reason: 'اختبار' },
          ],
        },
      ],
    });
  withTree(
    makeTree({ 'docs/r.md': body, 'config/pinned-evidence.json': config(sha256Hex(body)) }),
    (root) => {
      assert.deepEqual(scanRepository(root), [], 'البصمة مطابقة ⇒ الاستثناء يسري');
    },
  );
  const edited = Buffer.concat([body, Buffer.from(' ')]);
  withTree(
    makeTree({ 'docs/r.md': edited, 'config/pinned-evidence.json': config(sha256Hex(body)) }),
    (root) => {
      assert.deepEqual(
        scanRepository(root).map((f) => f.id),
        ['GENERIC_SECRET_ASSIGNMENT'],
        'بايتٌ زائد ⇒ الاستثناء باطل',
      );
    },
  );
  // الاستثناء بالسطر والمعرّف لا بالملف: سرٌّ في سطرٍ آخر يُكتشف مع البصمة المطابقة.
  const two = Buffer.from(`# تقرير\nsmtp_password = "${v}"\ndb_password = "${syntheticValue()}"\n`);
  withTree(
    makeTree({ 'docs/r.md': two, 'config/pinned-evidence.json': config(sha256Hex(two)) }),
    (root) => {
      assert.deepEqual(
        scanRepository(root).map((f) => `${f.line}:${f.id}`),
        ['3:GENERIC_SECRET_ASSIGNMENT'],
      );
    },
  );
});

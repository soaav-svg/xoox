// مجسُّ XIR-022 — يُشغَّلُ في عمليّةٍ فرعيّةٍ بـ`TZ` محقونٍ من `tests/root-of-trust/xir-022-strict-instant.test.mjs`.
//
// يطبعُ سطراً واحداً JSON: لكلِّ موضعٍ يحكمُ على زمنٍ موقَّعٍ أو مُسترجَعٍ، حكمُه على كلِّ طابع.
// الطوابعُ المرتبطةُ بـ«الآن» تُبنى **بتوقيتِ UTC** هنا (‏`toISOString` ثمّ تحويلٌ نصّيّ)، فلا يدخلُ
// `TZ` العمليّةِ إلّا من طريقِ القارئِ المفحوصِ نفسِه — وذاك هو العيبُ المقيس.
//
// والمواضعُ (‏كلُّها عبرَ واجهاتِها العامّة، لا دالّةٌ داخليّةٌ مستخرَجة):
//   crown        — `CrownGateway.command` (‏`crown.mts`)
//   royalAuth    — `createRoyalAuthorization` بسجلِّ `{ append(){} }` (‏`royal-authorization.mts`)
//   console      — مسارُ التعافي في الديوان (‏`royal-console.mjs`) على `cmd:resume`
//   session      — فتحُ جلسةٍ بإثباتِ حيازةٍ موقَّعٍ (‏`session-store.mjs`)
//   certificate  — `CertificateAuthority.isValid` على شهادةٍ موقَّعةٍ بأجلٍ مُعطى (‏`identity.mts`)
//   grant        — `CapabilityGrantLedger.isActive` (‏`capability-grants.mjs`)
//   haltBody     — `isWellFormedRoyalCommandBody` (‏`royal-command.mts`، حارسُ `halt-switch.mts`)

import { generateKeyPairSync, randomBytes, randomUUID, sign } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { ApiGateway, loadApiPolicy } from '../../src/api/index.mjs';
import {
  KingAuthenticator,
  factorCodeForStep,
  loadKingAuthPolicy,
} from '../../src/authn/index.mjs';
import { RoyalConsole, loadConsolePolicy } from '../../src/console/index.mjs';
import { CapabilityGrantLedger } from '../../src/identity/capability-grants.mjs';
import { MonitorAgent, loadMonitoringPolicy } from '../../src/observability/index.mjs';
import { createMemoryRepositories } from '../../src/persistence/composition.mjs';
import {
  CertificateAuthority,
  CommandLedger,
  CrownGateway,
  EventLog,
  HaltSwitch,
  KingIdentity,
  PersistentEventLog,
  createRoyalCommand,
  royalCommandDigest,
} from '../../src/root-of-trust/index.mjs';
import { createRoyalAuthorization } from '../../src/root-of-trust/royal-authorization.mjs';
import { isWellFormedRoyalCommandBody } from '../../src/root-of-trust/royal-command.mjs';
import { enforcementPointFor } from './authorization.mjs';

const CONFIG_DIR = path.join(process.cwd(), 'config');

/** الطوابعُ المرفوضةُ في كلِّ `TZ` (‏معيارُ القبولِ في XIR-022) — ثابتةٌ لا ترتبطُ بالآن. */
export const FIXED_REJECTS = [
  '2027-01-02T04:34:40',
  '2027-01-02',
  '2027',
  'Sat, 02 Jan 2027 04:34:40 GMT',
  '2027-02-30T00:00:00Z',
  '2027-01-01T24:00:00Z',
  '+002027-01-01T00:00:00Z',
  ' 2027-01-02T04:34:40Z ',
];

/**
 * طوابعُ مرتبطةٌ بلحظةٍ: ثلاثةٌ مقبولةٌ وواحدٌ بلا منطقةٍ (‏العيب).
 * @param {number} ms
 */
export function relativeStamps(ms) {
  const z = new Date(ms).toISOString(); // 2027-01-02T04:34:40.123Z
  const noMs = z.replace(/\.\d{3}Z$/, 'Z');
  const plus3 = new Date(ms + 3 * 3600_000).toISOString().replace(/Z$/, '+03:00');
  const naive = z.replace(/\.\d{3}Z$/, '');
  return { z, noMs, plus3, naive };
}

/** @param {unknown} e */
const codeOf = (e) =>
  e !== null && typeof e === 'object' && 'code' in e && e.code !== undefined
    ? String(/** @type {{code: unknown}} */ (e).code)
    : e instanceof Error
      ? e.message
      : String(e);

/**
 * @param {string[]} stamps
 * @param {(stamp: string) => Promise<string> | string} judge
 */
async function each(stamps, judge) {
  // أزواجٌ مرتّبةٌ لا كائن: مفتاحٌ مثلُ «2027» يُقدَّمُ في الكائنِ على غيرِه فيختلطُ الترتيب.
  /** @type {Array<[string, string]>} */
  const out = [];
  for (const s of stamps) {
    try {
      out.push([s, await judge(s)]);
    } catch (e) {
      out.push([s, codeOf(e)]);
    }
  }
  return out;
}

/** @param {string[]} stamps */
async function crownSite(stamps) {
  const king = new KingIdentity();
  const crown = new CrownGateway(king, new CertificateAuthority(king), new EventLog());
  const verdicts = await each(stamps, (s) => {
    const c = createRoyalCommand('change-policy', 'policy:retention', {});
    c.issuedAt = s;
    crown.command(c, king.sign(c));
    return 'accepted';
  });
  // الرفضُ قبلَ حرقِ المعرّف: معرّفٌ رُفِضَ طابعُه يُقبَلُ بعدَه بطابعٍ صالح.
  const c = createRoyalCommand('change-policy', 'policy:retention', {});
  c.issuedAt = '2027-02-30T00:00:00Z';
  let idReusable = false;
  try {
    crown.command(c, king.sign(c));
  } catch {
    c.issuedAt = new Date().toISOString();
    try {
      crown.command(c, king.sign(c));
      idReusable = true;
    } catch {
      idReusable = false;
    }
  }
  return { verdicts, idReusable };
}

/** @param {string[]} stamps */
async function royalAuthSite(stamps) {
  const king = new KingIdentity();
  const authorize = createRoyalAuthorization({
    king,
    clock: { now: () => Date.now() },
    commandLedger: { has: () => false },
    sovereignActions: ['change-policy'],
    log: { append() {} },
  });
  const verdicts = await each(stamps, async (s) => {
    const c = createRoyalCommand('change-policy', 'policy:retention', {});
    c.issuedAt = s;
    const v = await authorize({
      id: c.id,
      digest: royalCommandDigest(c),
      action: c.action,
      resource: c.target,
      command: c,
      signature: king.sign(c),
    });
    return v.ok ? 'accepted' : String(v.code);
  });
  return { verdicts };
}

/** @param {string[]} stamps */
async function consoleSite(stamps) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xir022-console-'));
  try {
    const log = new PersistentEventLog(path.join(dir, 'events.log'), { fsync: false });
    const king = new KingIdentity();
    const ledger = new CommandLedger(path.join(dir, 'commands.ledger'), { fsync: false });
    const haltSwitch = new HaltSwitch(path.join(dir, 'halt.directive'), king, {
      log,
      fsync: false,
      royalCommandVerifier: (command) => ledger.has(String(command.id)),
    });
    const crown = new CrownGateway(king, new CertificateAuthority(king), log, {
      commandLedger: ledger,
      haltSwitch,
    });
    const authPolicy = loadKingAuthPolicy({ dir: CONFIG_DIR });
    const secret = randomBytes(32).toString('hex');
    /** @type {Record<string, string>} */
    const vault = {};
    for (const d of authPolicy.devices) vault[d.factorRef] = secret;
    const kingAuth = new KingAuthenticator({
      policy: authPolicy,
      king,
      log,
      factorSecrets: { read: (/** @type {string} */ n) => vault[n] ?? null },
    });
    const { stepSeconds, digits, algorithm } = authPolicy.secondFactor;
    const device = /** @type {{ id: string }} */ (authPolicy.devices[0]);
    const session = await kingAuth.authenticate({
      actorId: king.id,
      deviceId: device.id,
      factorCode: factorCodeForStep({
        secret,
        step: Math.floor(Date.now() / 1000 / stepSeconds),
        digits,
        algorithm,
      }),
    });
    const royal = new RoyalConsole({
      policy: loadConsolePolicy({ dir: CONFIG_DIR }),
      gateway: realGateway(log),
      crown,
      haltSwitch,
      king,
      kingAuth,
      commandLedger: ledger,
      log,
    });
    /** @param {string} action @param {string} reason @param {string} [stamp] */
    const signed = (action, reason, stamp) => {
      const c = createRoyalCommand(action, 'state:sovereign', { reason });
      if (stamp !== undefined) c.issuedAt = stamp;
      return {
        royalCommand: /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (c)),
        signature: king.sign(c),
        sovereignSession: session.token,
      };
    };
    const halt = async () => {
      if (haltSwitch.read().state !== 'halted') {
        await royal.issue({ command: 'cmd:halt', ...signed('stop-state', 'إيقافٌ للقياس') });
      }
    };
    const verdicts = await each(stamps, async (s) => {
      await halt();
      const r = await royal.issue({
        command: 'cmd:resume',
        ...signed('resume-state', 'استئنافٌ للقياس', s),
      });
      return r.status === 'executed' && r.path === 'sovereign-recovery' ? 'accepted' : r.status;
    });
    log.close?.();
    return { verdicts };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** @param {PersistentEventLog} log */
function realGateway(log) {
  const monitoring = loadMonitoringPolicy({ dir: CONFIG_DIR });
  const AUDITOR = 'agent:xir022-auditor';
  const identity = {
    id: AUDITOR,
    kind: 'service',
    state: 'active',
    role: monitoring.role,
    capabilities: ['action:read-registry', 'action:read-memory', 'action:read-audit'],
  };
  const agents = { get: async (/** @type {string} */ id) => (id === AUDITOR ? identity : null) };
  const monitor = new MonitorAgent({
    policy: monitoring,
    repositories: createMemoryRepositories(),
    agents: /** @type {never} */ (agents),
    log: /** @type {never} */ (log),
  });
  return new ApiGateway({
    policy: loadApiPolicy({ dir: CONFIG_DIR }),
    log: /** @type {never} */ (log),
    agents: /** @type {never} */ (agents),
    monitor,
    enforcementPoint: enforcementPointFor(/** @type {never} */ (log)),
    requirePoP: false,
  });
}

/** @param {string[]} stamps */
async function sessionSite(stamps) {
  const monitoring = loadMonitoringPolicy({ dir: CONFIG_DIR });
  const ACTOR = 'agent:xir022-auditor';
  const agent = Object.freeze({
    role: monitoring.role,
    state: 'active',
    capabilities: Object.freeze([
      'action:read-registry',
      'action:read-memory',
      'action:read-audit',
    ]),
  });
  const agents = { get: async (/** @type {string} */ id) => (id === ACTOR ? agent : null) };
  const log = new EventLog();
  const gateway = new ApiGateway({
    policy: loadApiPolicy({ dir: CONFIG_DIR }),
    log: /** @type {never} */ (log),
    agents,
    monitor: new MonitorAgent({
      policy: monitoring,
      repositories: createMemoryRepositories(),
      agents: /** @type {never} */ (agents),
      log: /** @type {never} */ (log),
    }),
    enforcementPoint: enforcementPointFor(log),
    requirePoP: true,
  });
  const kp = generateKeyPairSync('ed25519');
  await gateway.registerPoPKey(
    ACTOR,
    kp.publicKey.export({ type: 'spki', format: 'pem' }).toString(),
  );
  const verdicts = await each(stamps, async (s) => {
    const nonce = randomUUID();
    const sig = sign(null, Buffer.from(`open:${ACTOR}|${s}|${nonce}`, 'utf8'), kp.privateKey);
    await gateway.openSession({
      actorId: ACTOR,
      popTimestamp: s,
      popNonce: nonce,
      popSignature: sig.toString('base64url'),
    });
    return 'accepted';
  });
  return { verdicts };
}

/** @param {string[]} stamps */
async function certificateSite(stamps) {
  const king = new KingIdentity();
  const ca = new CertificateAuthority(king);
  const base = ca.issue('agent:xir022', 'role:observer', []);
  const verdicts = await each(stamps, (s) => {
    const { signature: _omit, ...body } = base;
    const cert = { ...body, notAfter: s };
    const signedCert = { ...cert, signature: king.sign(cert) };
    return ca.isValid(signedCert) ? 'valid' : 'invalid';
  });
  return { verdicts };
}

/** @param {string[]} stamps */
async function grantSite(stamps) {
  const now = Date.now();
  const verdicts = await each(stamps, (s) =>
    CapabilityGrantLedger.isActive(/** @type {never} */ ({ revokedAt: null, expiresAt: s }), now)
      ? 'active'
      : 'inactive',
  );
  return { verdicts };
}

/** @param {string[]} stamps */
async function haltBodySite(stamps) {
  const verdicts = await each(stamps, (s) =>
    isWellFormedRoyalCommandBody({
      operation: 'halt',
      signerId: 'king:probe',
      commandId: 'probe-command-0000000001',
      targetEpoch: 0,
      reason: 'قياس',
      at: s,
    })
      ? 'well-formed'
      : 'malformed',
  );
  return { verdicts };
}

const now = Date.now();
const present = relativeStamps(now);
const ahead = relativeStamps(now + 3600_000); // أجلٌ بعدَ ساعةٍ بتوقيتِ UTC
const presentSet = [present.z, present.noMs, present.plus3, present.naive, ...FIXED_REJECTS];
const aheadSet = [ahead.z, ahead.noMs, ahead.plus3, ahead.naive, ...FIXED_REJECTS];

const only = process.argv[2];
/** @type {Record<string, (s: string[]) => Promise<unknown>>} */
const SITES = {
  crown: crownSite,
  royalAuth: royalAuthSite,
  console: consoleSite,
  session: sessionSite,
  certificate: certificateSite,
  grant: grantSite,
  haltBody: haltBodySite,
};
/** @type {Record<string, unknown>} */
const result = { tz: process.env.TZ ?? null, present, ahead, sites: {} };
for (const [name, site] of Object.entries(SITES)) {
  if (only !== undefined && only !== name) continue;
  const set = name === 'certificate' || name === 'grant' ? aheadSet : presentSet;
  /** @type {Record<string, unknown>} */ (result.sites)[name] = await site(set);
}
process.stdout.write(JSON.stringify(result) + '\n');

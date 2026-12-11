#!/usr/bin/env node
/**
 * End-to-end check of the seed node on a local DHT testnet (nothing touches
 * the public DHT or the relays):
 *   1. phone A connects and reports an incident;
 *   2. phone B connects later and must receive it on connection;
 *   3. two "gone" votes from A reach B through the node;
 *   4. a forged incident is refused and not forwarded;
 *   5. the node restarts and still holds the incident and its votes.
 * Signatures are made exactly like the app's (Schnorr over sha256 of the
 * NUL-joined payload).
 */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import createTestnet from 'hyperdht/testnet.js';
import Hyperswarm from 'hyperswarm';
import { schnorr } from '@noble/curves/secp256k1';
import { sha256 } from '@noble/hashes/sha256';
import { geohashEncode } from './envelopes.js';

const CELL = geohashEncode(47.0, 3.7, 4);
const STATUS_PORT = 18787;
const encoder = new TextEncoder();
const hex = (b) => Buffer.from(b).toString('hex');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function signPayload(fields, key) {
  return hex(schnorr.sign(sha256(encoder.encode(fields.map(String).join('\0'))), key));
}

function incident(key, reportedAt = Date.now()) {
  const pk = hex(schnorr.getPublicKey(key));
  const la = 47.0;
  const ln = 3.7;
  const g = geohashEncode(la, ln, 6);
  const ra = reportedAt;
  const msg = {
    t: 'i',
    i: `${pk.slice(0, 8)}-${ra.toString(36)}`,
    pk,
    la,
    ln,
    g,
    ty: 'accident',
    d: '',
    ra,
    ea: ra + 7_200_000,
  };
  msg.s = signPayload([msg.i, pk, la, ln, g, msg.ty, '', ra], key);
  return msg;
}

function vote(incidentId, kind) {
  const key = schnorr.utils.randomPrivateKey();
  const pk = hex(schnorr.getPublicKey(key));
  const at = Date.now();
  return {
    t: 'iv',
    i: incidentId,
    k: kind === 'still' ? 's' : 'g',
    pk,
    at,
    s: signPayload(['incident-vote', incidentId, kind, pk, at], key),
  };
}

async function phone(bootstrap, name) {
  const swarm = new Hyperswarm({ bootstrap });
  const received = [];
  let conn = null;
  const connected = new Promise((resolve) => {
    swarm.on('connection', (c) => {
      conn = c;
      c.on('data', (d) => received.push(JSON.parse(d.toString())));
      c.on('error', () => {});
      resolve();
    });
  });
  swarm.join(createHash('sha256').update(`polaris-traffic-v1-${CELL}`).digest(), {
    server: false,
    client: true,
  });
  await Promise.race([
    connected,
    sleep(20_000).then(() => Promise.reject(new Error(`${name}: no connection`))),
  ]);
  return { swarm, received, send: (m) => conn.write(Buffer.from(JSON.stringify(m))) };
}

function startSeed(bootstrapStr, dataFile) {
  const child = spawn(process.execPath, ['index.mjs'], {
    cwd: new URL('.', import.meta.url).pathname,
    env: {
      ...process.env,
      SEED_CELLS: CELL,
      SEED_BOOTSTRAP: bootstrapStr,
      SEED_DATA: dataFile,
      SEED_PORT: '0',
      SEED_STATUS: `127.0.0.1:${STATUS_PORT}`,
      SEED_RELAYS: 'ws://127.0.0.1:9', // no relay in the test
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  child.stdout.on('data', (d) => process.stdout.write(`  [seed] ${d}`));
  return child;
}

async function status() {
  return (await fetch(`http://127.0.0.1:${STATUS_PORT}`)).json();
}

async function waitFor(check, what, ms = 15_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await check()) return;
    await sleep(200);
  }
  throw new Error(`timed out: ${what}`);
}

let failures = 0;
function expect(ok, label) {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}`);
  if (!ok) failures++;
}

const testnet = await createTestnet(3);
const bootstrapStr = testnet.bootstrap.map((b) => `${b.host}:${b.port}`).join(',');
const dataFile = join(mkdtempSync(join(tmpdir(), 'seed-')), 'state.json');
let seed = startSeed(bootstrapStr, dataFile);
const phones = [];

try {
  await waitFor(async () => (await status().catch(() => null)) !== null, 'seed status page');

  const a = await phone(testnet.bootstrap, 'A');
  phones.push(a);
  const reported = incident(schnorr.utils.randomPrivateKey());
  a.send(reported);
  const forged = { ...incident(schnorr.utils.randomPrivateKey()), d: 'tampered' };
  a.send(forged);
  await waitFor(async () => (await status()).incidents === 1, 'incident stored');
  const s1 = await status();
  expect(s1.incidents === 1, 'node stores the signed incident');
  expect(s1.refused['incident:signature'] === 1, 'node refuses the forged incident');

  const b = await phone(testnet.bootstrap, 'B');
  phones.push(b);
  await waitFor(() => b.received.some((m) => m.i === reported.i), 'B greeted with the incident');
  expect(true, 'a phone connecting later receives the held incident');
  const s1b = await status();
  expect(s1b.peers === 2 && s1b.distinctIps === 1, 'connections are counted per remote IP');
  expect(!b.received.some((m) => m.i === forged.i), 'the forged incident is never forwarded');

  const gone1 = vote(reported.i, 'gone');
  const gone2 = vote(reported.i, 'gone');
  a.send(gone1);
  a.send(gone2);
  await waitFor(
    () => [gone1, gone2].every((v) => b.received.some((m) => m.t === 'iv' && m.pk === v.pk)),
    'B receives both votes',
  );
  expect(true, 'votes are forwarded to other phones');

  // Abuse: same key reporting twice within a minute, an oversized message,
  // and a connection flooding past its budget.
  const spammerKey = schnorr.utils.randomPrivateKey();
  a.send(incident(spammerKey));
  a.send(incident(spammerKey, Date.now() + 1_000));
  await waitFor(
    async () => (await status()).refused['incident:reporter-rate'] === 1,
    'reporter rate limit',
  );
  expect(true, 'a second report from one key within a minute is refused');

  const big = await phone(testnet.bootstrap, 'big');
  phones.push(big);
  big.send({ t: 'i', d: 'x'.repeat(20_000) });
  await waitFor(async () => (await status()).refused['peer:oversize'] === 1, 'oversize refused');
  expect(true, 'an oversized message is refused and its connection dropped');

  const flood = await phone(testnet.bootstrap, 'flood');
  phones.push(flood);
  for (let i = 0; i < 650; i++) flood.send({ t: 'x', n: i });
  await waitFor(async () => (await status()).refused['peer:flood'] >= 1, 'flood cut');
  expect(true, 'a connection past its message budget is dropped');
  const before = (await status()).incidents;
  expect(before === 2, 'abuse did not add or remove incidents');

  seed.kill('SIGTERM');
  await new Promise((r) => seed.once('exit', r));
  seed = startSeed(bootstrapStr, dataFile);
  await waitFor(async () => (await status().catch(() => null))?.incidents === 2, 'restored');
  const s2 = await status();
  expect(s2.incidents === 2 && s2.votes === 2, 'restart keeps the incidents and their votes');
} catch (error) {
  console.log(`FAIL ${error.message}`);
  failures++;
} finally {
  for (const p of phones) await p.swarm.destroy();
  seed.kill('SIGTERM');
  await testnet.destroy();
}

console.log(failures === 0 ? 'smoke test passed' : `${failures} failure(s)`);
process.exit(failures === 0 ? 0 : 1);

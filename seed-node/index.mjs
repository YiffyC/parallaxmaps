#!/usr/bin/env node
/**
 * Parallax seed node: an always-on peer of the traffic mesh, for a home
 * server (LXC). With few users, a report reaches only whoever listens at that
 * instant; this node keeps every incident and vote of its cells until their
 * hard expiry (2 h), hands them to every phone that connects, and forwards new
 * ones between phones. It also reads incidents published to Nostr relays
 * (phones use relays while the mesh has fewer than 3 peers) and hands those
 * to mesh peers too.
 *
 * It never relays probes: the per-connection budget in the app assumes a
 * connection carries one device's probes. Probes are only aggregated here,
 * with the app's own module, for the status page.
 *
 * Configuration (environment, see seed.env.example):
 *   SEED_CELLS     comma-separated geohash4 cells to serve (e.g. u0dt,u0dw)
 *   SEED_BBOX      or minLon,minLat,maxLon,maxLat: every geohash4 cell in it
 *   SEED_RELAYS    comma-separated Nostr relays to read (default: the app's)
 *   SEED_DATA      state file (default ./seed-state.json)
 *   SEED_PORT      DHT UDP port (default 49737; forward it on the router)
 *   SEED_STATUS    host:port of the JSON status page (default 127.0.0.1:8787)
 *   SEED_BOOTSTRAP host:port,... DHT bootstrap (tests only: a local testnet)
 */
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import Hyperswarm from 'hyperswarm';
import { ProbeAggregator } from '../backend/probe-aggregator.js';
import { checkIncident, checkVote, geohashEncode, hardExpiry } from './envelopes.js';
import { PEER_LIMITS, RateWindow, ReporterLimiter } from './limits.js';

const TOPIC_PREFIX = 'polaris-traffic-v1-';
const REPUBLISH_INTERVAL_MS = 5 * 60 * 1000;
const SWEEP_INTERVAL_MS = 60 * 1000;
const MAX_INCIDENTS = 500;
const MAX_VOTES_PER_INCIDENT = 16;
/** Incidents handed to a peer as it connects (newest first). */
const GREETING_INCIDENTS = 50;
const MAX_CELLS = 200;
const DEFAULT_RELAYS = ['wss://relay.damus.io', 'wss://nos.lol', 'wss://relay.nostr.band'];
const INCIDENT_KIND = 20101;

// ── Configuration ───────────────────────────────────────────────────

const env = process.env;
const cells = resolveCells(env.SEED_CELLS, env.SEED_BBOX);
const relays = (env.SEED_RELAYS || DEFAULT_RELAYS.join(','))
  .split(',')
  .map((r) => r.trim())
  .filter(Boolean);
const dataFile = env.SEED_DATA || './seed-state.json';
const dhtPort = Number(env.SEED_PORT) || 49737;
const [statusHost, statusPort] = (env.SEED_STATUS || '127.0.0.1:8787').split(':');

function resolveCells(list, bbox) {
  let out = [];
  if (list) {
    out = list
      .split(',')
      .map((c) => c.trim().toLowerCase())
      .filter((c) => /^[0-9b-hjkmnp-z]{4}$/.test(c));
  } else if (bbox) {
    const [minLon, minLat, maxLon, maxLat] = bbox.split(',').map(Number);
    if ([minLon, minLat, maxLon, maxLat].some((n) => !Number.isFinite(n))) {
      throw new Error('SEED_BBOX must be minLon,minLat,maxLon,maxLat');
    }
    const set = new Set();
    // geohash4 cells are 0.3515625° wide and 0.17578125° tall: step by half.
    for (let lat = minLat; lat <= maxLat + 0.09; lat += 0.08) {
      for (let lng = minLon; lng <= maxLon + 0.18; lng += 0.17) {
        set.add(geohashEncode(Math.min(lat, maxLat), Math.min(lng, maxLon), 4));
      }
    }
    out = [...set];
  }
  if (out.length === 0) throw new Error('Set SEED_CELLS or SEED_BBOX (see seed.env.example)');
  if (out.length > MAX_CELLS) {
    throw new Error(`${out.length} cells: more than ${MAX_CELLS}, narrow SEED_BBOX`);
  }
  return out;
}

// ── State ───────────────────────────────────────────────────────────

/** id → { msg, votes: Map<voterPk, voteMsg>, cell } */
const incidents = new Map();
const aggregator = new ProbeAggregator();
const stats = {
  startedAt: Date.now(),
  connectionsTotal: 0,
  incidentsAccepted: 0,
  incidentsFromNostr: 0,
  votesAccepted: 0,
  refused: {},
  probesSeen: 0,
  probesAccepted: 0,
  republishRounds: 0,
};
const peers = new Set();
const connectionsByIp = new Map();
const messagesByConn = new RateWindow(PEER_LIMITS.WINDOW_MS);
const newIncidentsByCell = new RateWindow(PEER_LIMITS.WINDOW_MS);
const reporters = new ReporterLimiter();

function refuse(reason) {
  stats.refused[reason] = (stats.refused[reason] || 0) + 1;
}

/** Store an incident envelope; true when it is new. */
function acceptIncident(msg, now = Date.now(), restoring = false) {
  if (incidents.has(msg.i)) return false;
  const reason = checkIncident(msg, now);
  if (reason) {
    refuse(`incident:${reason}`);
    return false;
  }
  const cell = msg.g.slice(0, 4);
  if (!cells.includes(cell)) {
    refuse('incident:outside');
    return false;
  }
  // Valid signatures are free to make with fresh keys: bound the rate too.
  if (!reporters.allow(msg.pk, msg.ra)) {
    refuse('incident:reporter-rate');
    return false;
  }
  // Restored incidents were already admitted once.
  if (!restoring && newIncidentsByCell.hit(cell, now) > PEER_LIMITS.CELL_NEW_INCIDENTS) {
    refuse('incident:cell-rate');
    return false;
  }
  incidents.set(msg.i, { msg, votes: new Map(), cell });
  if (incidents.size > MAX_INCIDENTS) {
    const oldest = [...incidents.values()].sort((a, b) => a.msg.ra - b.msg.ra)[0];
    incidents.delete(oldest.msg.i);
  }
  stats.incidentsAccepted++;
  return true;
}

/** Store a vote envelope; true when it is new. */
function acceptVote(msg, now = Date.now()) {
  const record = incidents.get(msg && msg.i);
  // Cheap duplicate check before the signature check.
  const known = record && typeof msg.pk === 'string' ? record.votes.get(msg.pk) : undefined;
  if (known && typeof msg.at === 'number' && known.at >= msg.at) return false;
  const reason = checkVote(msg, record && record.msg, now);
  if (reason) {
    refuse(`vote:${reason}`);
    return false;
  }
  const previous = record.votes.get(msg.pk);
  if (previous && previous.at >= msg.at) return false;
  record.votes.set(msg.pk, msg);
  if (record.votes.size > MAX_VOTES_PER_INCIDENT) {
    const oldest = [...record.votes.values()].sort((a, b) => a.at - b.at)[0];
    record.votes.delete(oldest.pk);
  }
  stats.votesAccepted++;
  return true;
}

function sweep(now = Date.now()) {
  for (const [id, record] of incidents) {
    if (hardExpiry(record.msg) <= now) incidents.delete(id);
  }
}

function save() {
  const data = [...incidents.values()].map((r) => ({ msg: r.msg, votes: [...r.votes.values()] }));
  const tmp = `${dataFile}.tmp`;
  writeFileSync(tmp, JSON.stringify(data));
  renameSync(tmp, dataFile);
}

function load() {
  let data;
  try {
    data = JSON.parse(readFileSync(dataFile, 'utf8'));
  } catch {
    return;
  }
  if (!Array.isArray(data)) return;
  for (const entry of data) {
    if (!entry || !acceptIncident(entry.msg, Date.now(), true)) continue;
    for (const vote of entry.votes || []) acceptVote(vote);
  }
  log(`restored ${incidents.size} incidents from ${dataFile}`);
}

// ── Mesh ────────────────────────────────────────────────────────────

function topicHash(cell) {
  return createHash('sha256')
    .update(TOPIC_PREFIX + cell)
    .digest();
}

function send(conn, msg) {
  try {
    conn.write(Buffer.from(JSON.stringify(msg)));
  } catch {
    // Closed meanwhile.
  }
}

/** Every held incident and its votes, newest first, to one connection. */
function sendHeld(conn, limit) {
  const now = Date.now();
  const held = [...incidents.values()]
    .filter((r) => hardExpiry(r.msg) > now)
    .sort((a, b) => b.msg.ra - a.msg.ra)
    .slice(0, limit);
  for (const record of held) {
    send(conn, record.msg);
    for (const vote of record.votes.values()) send(conn, vote);
  }
  return held.length;
}

function forward(msg, except) {
  for (const conn of peers) if (conn !== except) send(conn, msg);
}

function disconnect(conn) {
  try {
    conn.destroy();
  } catch {
    // Already closed.
  }
}

function onPeerData(conn, data) {
  if (data.length > PEER_LIMITS.MAX_MESSAGE_BYTES) {
    refuse('peer:oversize');
    disconnect(conn);
    return;
  }
  if (messagesByConn.hit(conn.__seedId, Date.now()) > PEER_LIMITS.MESSAGE_BUDGET) {
    refuse('peer:flood');
    disconnect(conn);
    return;
  }
  let msg;
  try {
    msg = JSON.parse(data.toString());
  } catch {
    return;
  }
  if (!msg || typeof msg !== 'object') return;
  if (msg.t === 'i') {
    if (acceptIncident(msg)) forward(msg, conn);
  } else if (msg.t === 'iv') {
    if (acceptVote(msg)) forward(msg, conn);
  } else if (msg.t === undefined && (msg.g6 || msg.sid)) {
    stats.probesSeen++;
    const result = aggregator.ingest(
      {
        segmentId: msg.sid || msg.g6,
        geohash6: msg.g6 || '',
        speedMph: Number(msg.spd),
        timestamp: Number(msg.ts),
        key: Array.isArray(msg.pid) ? msg.pid.join(',') : String(msg.pid || ''),
        source: `conn:${conn.__seedId}`,
        origin: 'mesh',
        version: Number(msg.v) || 1,
      },
      Math.floor(Date.now() / 1000),
    );
    if (result.accepted) stats.probesAccepted++;
  }
  // Condition and tile requests ('cr', 'tr') are left to phones.
}

const bootstrap = env.SEED_BOOTSTRAP
  ? env.SEED_BOOTSTRAP.split(',').map((hp) => {
      const [host, port] = hp.split(':');
      return { host, port: Number(port) };
    })
  : undefined;
const swarm = new Hyperswarm({ port: dhtPort, maxPeers: 256, bootstrap });
let nextConnId = 1;

/** Remote IP of a Hyperswarm connection (its UDX stream), or null. */
function remoteIp(conn) {
  try {
    return (conn.rawStream && conn.rawStream.remoteHost) || null;
  } catch {
    return null;
  }
}

swarm.on('connection', (conn) => {
  const ip = remoteIp(conn);
  if (ip && (connectionsByIp.get(ip) || 0) >= PEER_LIMITS.MAX_CONNECTIONS_PER_IP) {
    refuse('peer:ip-connections');
    disconnect(conn);
    return;
  }
  if (ip) connectionsByIp.set(ip, (connectionsByIp.get(ip) || 0) + 1);
  conn.__seedId = nextConnId++;
  stats.connectionsTotal++;
  peers.add(conn);
  conn.on('data', (data) => onPeerData(conn, data));
  let dropped = false;
  const drop = () => {
    if (dropped) return;
    dropped = true;
    peers.delete(conn);
    messagesByConn.delete(conn.__seedId);
    if (ip) {
      const left = (connectionsByIp.get(ip) || 1) - 1;
      if (left > 0) connectionsByIp.set(ip, left);
      else connectionsByIp.delete(ip);
    }
  };
  conn.on('close', drop);
  conn.on('error', drop);
  sendHeld(conn, GREETING_INCIDENTS);
});

// ── Nostr (read only) ───────────────────────────────────────────────

function watchRelay(url, attempt = 0) {
  let ws;
  try {
    ws = new WebSocket(url);
  } catch {
    return;
  }
  ws.addEventListener('open', () => {
    attempt = 0;
    const since = Math.floor((Date.now() - 2 * 60 * 60 * 1000) / 1000);
    ws.send(
      JSON.stringify(['REQ', 'parallax-seed', { kinds: [INCIDENT_KIND], '#g': cells, since }]),
    );
  });
  ws.addEventListener('message', (event) => {
    if (String(event.data).length > PEER_LIMITS.MAX_RELAY_FRAME_BYTES) {
      refuse('relay:oversize');
      return;
    }
    let frame;
    try {
      frame = JSON.parse(String(event.data));
    } catch {
      return;
    }
    if (!Array.isArray(frame) || frame[0] !== 'EVENT' || !frame[2]) return;
    let msg;
    try {
      msg = JSON.parse(frame[2].content);
    } catch {
      return;
    }
    // The envelope inside carries its own signature: that is what counts.
    if (msg && msg.t === 'i' && acceptIncident(msg)) {
      stats.incidentsFromNostr++;
      forward(msg, null);
    } else if (msg && msg.t === 'iv' && acceptVote(msg)) {
      forward(msg, null);
    }
  });
  ws.addEventListener('close', () => {
    const delay = Math.min(300_000, 5_000 * 2 ** attempt);
    setTimeout(() => watchRelay(url, attempt + 1), delay).unref();
  });
  ws.addEventListener('error', () => {
    try {
      ws.close();
    } catch {
      // Already closed.
    }
  });
}

// ── Status ──────────────────────────────────────────────────────────

function status() {
  return {
    uptimeS: Math.round((Date.now() - stats.startedAt) / 1000),
    cells,
    peers: peers.size,
    distinctIps: connectionsByIp.size,
    incidents: incidents.size,
    votes: [...incidents.values()].reduce((n, r) => n + r.votes.size, 0),
    segmentsConfirmed: aggregator.all().length,
    segmentsUnconfirmed: aggregator.unconfirmed().length,
    ...stats,
  };
}

function log(line) {
  console.log(`${new Date().toISOString()} ${line}`);
}

// ── Start ───────────────────────────────────────────────────────────

load();
for (const cell of cells) swarm.join(topicHash(cell), { server: true, client: true });
await swarm.flush();
log(`announced on ${cells.length} cells (UDP ${dhtPort}): ${cells.join(',')}`);
for (const url of relays) watchRelay(url);

setInterval(() => {
  sweep();
  newIncidentsByCell.prune(Date.now());
  save();
}, SWEEP_INTERVAL_MS).unref();

setInterval(() => {
  stats.republishRounds++;
  for (const conn of peers) sendHeld(conn, GREETING_INCIDENTS);
  const s = status();
  log(`peers=${s.peers} incidents=${s.incidents} votes=${s.votes} probes=${s.probesAccepted}`);
}, REPUBLISH_INTERVAL_MS).unref();

createServer((req, res) => {
  res.setHeader('content-type', 'application/json');
  res.end(JSON.stringify(status(), null, 2));
}).listen(Number(statusPort) || 8787, statusHost || '127.0.0.1');

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, async () => {
    log(`${signal}: saving and leaving`);
    save();
    await swarm.destroy();
    process.exit(0);
  });
}

/**
 * Incident and vote envelopes, validated the way the app does
 * (src/services/traffic/incidentWire.ts and incidentVotes.ts). Pure: a Jest
 * contract test signs envelopes with the app's code and checks them here, so
 * the two cannot drift silently.
 */
import { schnorr } from '@noble/curves/secp256k1';
import { sha256 } from '@noble/hashes/sha256';

export const LIMITS = Object.freeze({
  /** Hard life of an incident after its report (the app's MAX_LIFETIME_MS). */
  MAX_LIFETIME_MS: 2 * 60 * 60 * 1000,
  MAX_SKEW_MS: 5 * 60 * 1000,
  MAX_DESCRIPTION_LENGTH: 200,
});

const INCIDENT_TYPES = new Set([
  'accident',
  'road_closure',
  'hazard',
  'construction',
  // Not 'police': the app neither reports nor accepts police checks.
  'other',
]);
const BASE32 = '0123456789bcdefghjkmnpqrstuvwxyz';
const encoder = new TextEncoder();

function payload(...fields) {
  return fields.map(String).join('\0');
}

function hexToBytes(hex) {
  if (typeof hex !== 'string' || hex.length % 2 !== 0 || /[^0-9a-f]/i.test(hex)) return null;
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return bytes;
}

function verifySignature(message, signatureHex, pubkeyHex) {
  const sig = hexToBytes(signatureHex);
  if (!sig || sig.length !== 64 || typeof pubkeyHex !== 'string') return false;
  try {
    return schnorr.verify(sig, sha256(encoder.encode(message)), pubkeyHex);
  } catch {
    return false;
  }
}

export function geohashEncode(lat, lng, precision) {
  let latMin = -90;
  let latMax = 90;
  let lngMin = -180;
  let lngMax = 180;
  let hash = '';
  let bits = 0;
  let idx = 0;
  let isLng = true;
  while (hash.length < precision) {
    if (isLng) {
      const mid = (lngMin + lngMax) / 2;
      if (lng >= mid) {
        idx = idx * 2 + 1;
        lngMin = mid;
      } else {
        idx *= 2;
        lngMax = mid;
      }
    } else {
      const mid = (latMin + latMax) / 2;
      if (lat >= mid) {
        idx = idx * 2 + 1;
        latMin = mid;
      } else {
        idx *= 2;
        latMax = mid;
      }
    }
    isLng = !isLng;
    if (++bits === 5) {
      hash += BASE32[idx];
      bits = 0;
      idx = 0;
    }
  }
  return hash;
}

/** When an incident stops existing, whatever its votes say. */
export function hardExpiry(msg) {
  return Math.min(msg.ea, msg.ra + LIMITS.MAX_LIFETIME_MS);
}

/**
 * An incident envelope (`t: 'i'`), checked like the app's acceptIncident:
 * shape, signature, timing, geohash. Returns the reason it is refused, or null.
 */
export function checkIncident(msg, now) {
  if (!msg || msg.t !== 'i') return 'shape';
  if (typeof msg.i !== 'string' || typeof msg.pk !== 'string' || typeof msg.g !== 'string') {
    return 'shape';
  }
  if (![msg.la, msg.ln, msg.ra, msg.ea].every((n) => typeof n === 'number' && Number.isFinite(n))) {
    return 'shape';
  }
  if (!INCIDENT_TYPES.has(msg.ty)) return 'shape';
  const description = typeof msg.d === 'string' ? msg.d : '';
  if (description.length > LIMITS.MAX_DESCRIPTION_LENGTH) return 'shape';
  if (hardExpiry(msg) <= now) return 'expired';
  if (msg.ra > now + LIMITS.MAX_SKEW_MS) return 'future';
  if (geohashEncode(msg.la, msg.ln, 6) !== msg.g) return 'geohash';
  const message = payload(msg.i, msg.pk, msg.la, msg.ln, msg.g, msg.ty, description, msg.ra);
  if (!verifySignature(message, msg.s, msg.pk)) return 'signature';
  return null;
}

/** A vote envelope (`t: 'iv'`) on `incident`. Returns the refusal reason or null. */
export function checkVote(msg, incident, now) {
  if (!msg || msg.t !== 'iv') return 'shape';
  if (typeof msg.i !== 'string' || typeof msg.pk !== 'string' || typeof msg.s !== 'string') {
    return 'shape';
  }
  if (typeof msg.at !== 'number' || !Number.isFinite(msg.at)) return 'shape';
  if (msg.k !== 's' && msg.k !== 'g') return 'shape';
  if (!incident) return 'unknown';
  if (
    msg.at < incident.ra - LIMITS.MAX_SKEW_MS ||
    msg.at > now + LIMITS.MAX_SKEW_MS ||
    msg.at > incident.ra + LIMITS.MAX_LIFETIME_MS
  ) {
    return 'timing';
  }
  const kind = msg.k === 's' ? 'still' : 'gone';
  const message = payload('incident-vote', msg.i, kind, msg.pk, msg.at);
  if (!verifySignature(message, msg.s, msg.pk)) return 'signature';
  return null;
}

import { schnorr } from '@noble/curves/secp256k1';

/**
 * Throwaway signing keys for anonymous contributions.
 *
 * The permanent keypair (`keypair.ts`) is an author identity: it belongs on
 * what a user chooses to sign publicly (reviews, places they add). Signing
 * traffic probes, incident reports, traffic profiles or proof-of-presence with
 * it let any relay link every trip, every visited place and every review of
 * one person for life. Those now carry a key that lives in memory only, is
 * never written anywhere, and is replaced:
 *
 * - `traffic`: probes and incidents — renewed by the probe collector at each
 *   trip start and every 2.5 km or 10 min at a segment boundary (so one car is
 *   never two voters on a segment); 15 min is only the backstop when no trip
 *   is collecting;
 * - `profile`: weekly traffic profiles (stored relay events, replaced per key
 *   and `d` tag) — daily, so a day's republishes still replace each other;
 * - `contribution`: proof-of-presence and imagery — a fresh key per use.
 */

export type EphemeralScope = 'traffic' | 'profile' | 'contribution';

export const EPHEMERAL_ROTATION_MS: Record<EphemeralScope, number> = {
  traffic: 15 * 60_000,
  profile: 24 * 60 * 60_000,
  contribution: 0,
};

export interface EphemeralKeypair {
  privateKey: Uint8Array;
  /** x-only public key, hex (NIP-01 / BIP-340 form, like the permanent key). */
  publicKey: string;
}

interface Slot extends EphemeralKeypair {
  createdAt: number;
}

const slots = new Map<EphemeralScope, Slot>();
/** Recently minted public keys, so a relay echo of our own event is recognised. */
const RECENT_LIMIT = 64;
const recent: string[] = [];

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function mint(now: number): Slot {
  const privateKey = schnorr.utils.randomPrivateKey();
  const publicKey = toHex(schnorr.getPublicKey(privateKey));
  recent.push(publicKey);
  if (recent.length > RECENT_LIMIT) recent.shift();
  return { privateKey, publicKey, createdAt: now };
}

/** The current key of a scope, minting a new one once it is due. */
export function getEphemeralKeypair(
  scope: EphemeralScope,
  now: number = Date.now(),
): EphemeralKeypair {
  const current = slots.get(scope);
  const maxAge = EPHEMERAL_ROTATION_MS[scope];
  if (current && maxAge > 0 && now - current.createdAt < maxAge) {
    return { privateKey: current.privateKey, publicKey: current.publicKey };
  }
  const next = mint(now);
  if (maxAge > 0) slots.set(scope, next);
  return { privateKey: next.privateKey, publicKey: next.publicKey };
}

/** Drop a scope's key (all scopes when omitted): the next use mints a new one. */
export function rotateEphemeralKeys(scope?: EphemeralScope): void {
  if (scope) slots.delete(scope);
  else slots.clear();
}

/** True for one of this device's recent throwaway keys (own relay echoes). */
export function isOwnEphemeralKey(publicKey: string): boolean {
  return recent.includes(publicKey);
}

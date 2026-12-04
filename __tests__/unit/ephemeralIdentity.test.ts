import { schnorr } from '@noble/curves/secp256k1';
import {
  EPHEMERAL_ROTATION_MS,
  getEphemeralKeypair,
  isOwnEphemeralKey,
  rotateEphemeralKeys,
} from '../../src/services/identity/ephemeralIdentity';

const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');

beforeEach(() => rotateEphemeralKeys());

describe('getEphemeralKeypair', () => {
  it('returns a valid x-only key pair that signs and verifies', () => {
    const { privateKey, publicKey } = getEphemeralKeypair('traffic', 0);
    expect(publicKey).toMatch(/^[0-9a-f]{64}$/);
    expect(hex(schnorr.getPublicKey(privateKey))).toBe(publicKey);
    const msg = new Uint8Array(32).fill(7);
    expect(schnorr.verify(schnorr.sign(msg, privateKey), msg, publicKey)).toBe(true);
  });

  it('keeps a traffic key until it is due, then mints a new one', () => {
    const a = getEphemeralKeypair('traffic', 0).publicKey;
    expect(getEphemeralKeypair('traffic', EPHEMERAL_ROTATION_MS.traffic - 1).publicKey).toBe(a);
    expect(getEphemeralKeypair('traffic', EPHEMERAL_ROTATION_MS.traffic).publicKey).not.toBe(a);
  });

  it('separates scopes and mints a fresh contribution key every time', () => {
    const traffic = getEphemeralKeypair('traffic', 0).publicKey;
    const profile = getEphemeralKeypair('profile', 0).publicKey;
    expect(profile).not.toBe(traffic);
    const c1 = getEphemeralKeypair('contribution', 0).publicKey;
    const c2 = getEphemeralKeypair('contribution', 0).publicKey;
    expect(c1).not.toBe(c2);
  });

  it('rotates on demand, for one scope or all', () => {
    const traffic = getEphemeralKeypair('traffic', 0).publicKey;
    const profile = getEphemeralKeypair('profile', 0).publicKey;
    rotateEphemeralKeys('traffic');
    expect(getEphemeralKeypair('traffic', 1).publicKey).not.toBe(traffic);
    expect(getEphemeralKeypair('profile', 1).publicKey).toBe(profile);
    rotateEphemeralKeys();
    expect(getEphemeralKeypair('profile', 2).publicKey).not.toBe(profile);
  });
});

describe('isOwnEphemeralKey', () => {
  it('recognises recent own keys only', () => {
    const own = getEphemeralKeypair('traffic', 0).publicKey;
    expect(isOwnEphemeralKey(own)).toBe(true);
    expect(isOwnEphemeralKey('ab'.repeat(32))).toBe(false);
  });
});

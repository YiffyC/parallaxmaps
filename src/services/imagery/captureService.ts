import * as Location from 'expo-location';
import * as FileSystem from 'expo-file-system/legacy';
import * as Crypto from 'expo-crypto';
import { manipulateAsync } from 'expo-image-manipulator';
import { encode as geohashEncode } from '../../utils/geohash';
import { getEphemeralKeypair } from '../identity/ephemeralIdentity';
import { sign, createSigningPayload } from '../identity/signing';
import type { StreetImagery } from '../../models/imagery';

const CAPTURE_DIR = `${FileSystem.documentDirectory}captures/`;

interface CaptureResult {
  localUri: string;
  metadata: Omit<
    StreetImagery,
    'imageHash' | 'hypercoreFeedKey' | 'feedSeq' | 'blurred' | 'signature'
  >;
}

let captureInterval: ReturnType<typeof setInterval> | null = null;
// eslint-disable-next-line @typescript-eslint/no-unused-vars
let captureCallback: ((result: CaptureResult) => void) | null = null;
let captureCount = 0;

export async function initCaptureDir(): Promise<void> {
  const info = await FileSystem.getInfoAsync(CAPTURE_DIR);
  if (!info.exists) {
    await FileSystem.makeDirectoryAsync(CAPTURE_DIR, { intermediates: true });
  }
}

export async function captureImage(
  photoUri: string,
  width: number,
  height: number,
): Promise<CaptureResult> {
  const keypair = getEphemeralKeypair('contribution');
  const location = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
  const now = Math.floor(Date.now() / 1000);

  // A single shot can come before interval capture ever created the folder.
  await initCaptureDir();
  const id = Crypto.randomUUID();
  const destUri = `${CAPTURE_DIR}${id}.jpg`;
  // Re-encoding drops the camera's metadata block (device make and model,
  // lens, exact capture time…): only the signed fields below travel with it.
  const clean = await manipulateAsync(photoUri, [], { compress: 0.85, format: 'jpeg' as const });
  await FileSystem.moveAsync({ from: clean.uri, to: destUri });

  const geohash8 = geohashEncode(location.coords.latitude, location.coords.longitude, 8);
  const bearing = Math.round(location.coords.heading ?? 0) % 360;

  return {
    localUri: destUri,
    metadata: {
      id,
      authorPubkey: keypair.publicKey,
      lat: location.coords.latitude,
      lng: location.coords.longitude,
      geohash8,
      bearing,
      capturedAt: now,
      width,
      height,
    },
  };
}

export function startIntervalCapture(
  intervalMs: number,
  onCapture: (result: CaptureResult) => void,
): void {
  stopIntervalCapture();
  captureCallback = onCapture;
  captureCount = 0;
  // The actual camera trigger is driven by the UI component;
  // this interval just signals when to take the next shot.
  captureInterval = setInterval(() => {
    captureCount++;
    // The UI should check shouldCapture() and trigger capture
  }, intervalMs);
}

export function stopIntervalCapture(): void {
  if (captureInterval) {
    clearInterval(captureInterval);
    captureInterval = null;
  }
  captureCallback = null;
  captureCount = 0;
}

export function getCaptureCount(): number {
  return captureCount;
}

export async function signImageryMetadata(
  metadata: CaptureResult['metadata'],
  imageHash: string,
  feedKey: string,
  feedSeq: number,
  blurred: boolean,
): Promise<StreetImagery> {
  // Photo positions must not be linkable to one author: a fresh key per image,
  // which replaces the capture-time placeholder key.
  const keypair = getEphemeralKeypair('contribution');
  const payload = createSigningPayload(
    metadata.id,
    imageHash,
    String(metadata.lat),
    String(metadata.lng),
    String(metadata.capturedAt),
  );
  const signature = await sign(payload, keypair.privateKey);

  return {
    ...metadata,
    authorPubkey: keypair.publicKey,
    imageHash,
    hypercoreFeedKey: feedKey,
    feedSeq,
    blurred,
    signature,
  };
}

export async function getQueuedCaptures(): Promise<string[]> {
  const info = await FileSystem.getInfoAsync(CAPTURE_DIR);
  if (!info.exists) return [];
  const files = await FileSystem.readDirectoryAsync(CAPTURE_DIR);
  return files.filter((f) => f.endsWith('.jpg')).map((f) => `${CAPTURE_DIR}${f}`);
}

export async function deleteCapture(uri: string): Promise<void> {
  await FileSystem.deleteAsync(uri, { idempotent: true });
}

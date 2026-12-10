#!/usr/bin/env node
/**
 * Copy the marketing version from app.json (expo.version, bumped by
 * release-please) into the committed iOS project: Info.plist
 * CFBundleShortVersionString and every MARKETING_VERSION in project.pbxproj.
 *
 * Usage: node scripts/sync-ios-version.mjs [--check]
 *   --check  exit 1 when the iOS project does not match, change nothing.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const plistPath = resolve(root, 'ios/PolarisMaps/Info.plist');
const pbxPath = resolve(root, 'ios/PolarisMaps.xcodeproj/project.pbxproj');
const check = process.argv.includes('--check');

const version = JSON.parse(readFileSync(resolve(root, 'app.json'), 'utf8')).expo.version;
if (!/^\d+\.\d+(\.\d+)?$/.test(version)) {
  console.error(`app.json expo.version is not a valid iOS version: ${version}`);
  process.exit(1);
}

const plist = readFileSync(plistPath, 'utf8');
const nextPlist = plist.replace(
  /(<key>CFBundleShortVersionString<\/key>\s*<string>)[^<]*(<\/string>)/,
  `$1${version}$2`,
);
const pbx = readFileSync(pbxPath, 'utf8');
const nextPbx = pbx.replace(/MARKETING_VERSION = [^;]+;/g, `MARKETING_VERSION = ${version};`);

const changed = nextPlist !== plist || nextPbx !== pbx;
if (check) {
  console.log(
    changed ? `iOS version drift: expected ${version}` : `iOS version aligned: ${version}`,
  );
  process.exit(changed ? 1 : 0);
}
if (nextPlist !== plist) writeFileSync(plistPath, nextPlist);
if (nextPbx !== pbx) writeFileSync(pbxPath, nextPbx);
console.log(changed ? `iOS version set to ${version}` : `iOS version already ${version}`);

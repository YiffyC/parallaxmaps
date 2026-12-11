/**
 * Expo config plugin: the network-mode gate.
 *
 * Copies `PolarisNetworkGate.m` (URLProtocol + session-configuration swizzle,
 * RN module `PolarisNetworkGate`) into the iOS target and registers it, so a
 * `prebuild --clean` keeps the user's network mode enforced.
 *
 * Background: `src/services/network/networkMode.ts`.
 */
const { withDangerousMod, withXcodeProject } = require('expo/config-plugins');
const fs = require('fs');
const path = require('path');

const PLUGIN_DIR = path.dirname(__filename);
const IOS_DIR = 'ios';
const NATIVE_SRC = path.join(PLUGIN_DIR, 'native');
const SRC = path.join(NATIVE_SRC, 'PolarisMaps', 'PolarisNetworkGate.m');
const DEST = path.join(IOS_DIR, 'PolarisMaps', 'PolarisNetworkGate.m');

function withNetworkGate(config) {
  config = withDangerousMod(config, [
    'ios',
    (cfg) => {
      fs.mkdirSync(path.dirname(DEST), { recursive: true });
      fs.copyFileSync(SRC, DEST);
      console.log('[withNetworkGate] Copied ' + SRC + ' → ' + DEST);
      return cfg;
    },
  ]);

  config = withXcodeProject(config, (cfg) => {
    const project = cfg.modResults;
    const relativePath = DEST.replace(/^ios\//, '');
    if (!project.hasFile(relativePath)) {
      const groupUuid = project.findPBXGroupKey({ name: 'PolarisMaps' });
      project.addSourceFile(relativePath, { target: project.getFirstTarget().uuid }, groupUuid);
      console.log('[withNetworkGate] Registered PolarisNetworkGate.m in Xcode project');
    }
    return cfg;
  });

  return config;
}

module.exports = withNetworkGate;

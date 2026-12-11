import NetInfo from '@react-native-community/netinfo';
import { getNetworkMode } from './networkMode';

/** Non-profit captive-portal probe (answers 200 `success`), replacing NetInfo's Google default. */
export const REACHABILITY_URL = 'https://detectportal.firefox.com/success.txt';

/**
 * NetInfo checks "is the Internet reachable" every few seconds. Its default
 * probe is Google (`clients3.google.com/generate_204`): a commercial host the
 * `open` network mode blocks, which made the app believe it had no Internet
 * there. Use Mozilla's captive-portal probe instead, and do not probe at all in
 * the offline mode. Called once at bundle start (kept out of `networkMode` so
 * importing the policy never loads NetInfo's native module).
 */
export function configureReachability(): void {
  NetInfo.configure({
    reachabilityUrl: REACHABILITY_URL,
    reachabilityTest: async (response) => response.status === 200,
    reachabilityShouldRun: () => getNetworkMode() !== 'offline',
  });
}

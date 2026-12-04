const mockSpeak = jest.fn();
const mockPrompt = jest.fn();
jest.mock('expo-speech', () => ({
  speak: (...args: unknown[]) => mockSpeak(...args),
  stop: () => Promise.resolve(),
  isSpeakingAsync: () => Promise.resolve(false),
  getAvailableVoicesAsync: () => Promise.resolve([]),
}));
jest.mock('../../src/native/carplay', () => ({
  setVoicePromptActive: (active: boolean) => mockPrompt(active),
}));
jest.mock('react-native-mmkv', () => ({
  MMKV: jest.fn().mockImplementation(() => ({
    getString: () => undefined,
    getNumber: () => undefined,
    getBoolean: () => undefined,
    set: () => undefined,
    delete: () => undefined,
  })),
}));

import { refreshGuidanceVoice, speakInstruction } from '../../src/services/tts/ttsService';
import { useSettingsStore } from '../../src/stores/settingsStore';

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
type Callbacks = { onDone: () => void; onStopped: () => void; onError: () => void };
const callbacksOf = (call: number) => mockSpeak.mock.calls[call][1] as Callbacks;

beforeEach(() => {
  mockSpeak.mockReset();
  mockPrompt.mockReset();
  useSettingsStore.setState({ voiceGuidanceEnabled: true });
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  refreshGuidanceVoice();
});

it('ducks the music while a prompt plays and restores it when done', async () => {
  speakInstruction('Tournez à droite');
  await flush();
  expect(mockPrompt.mock.calls).toEqual([[true]]);
  callbacksOf(0).onDone();
  expect(mockPrompt.mock.calls).toEqual([[true], [false]]);
});

it('keeps the music ducked when a new prompt interrupts the first', async () => {
  speakInstruction('Premier message');
  await flush();
  speakInstruction('Second message');
  await flush();
  // The first prompt is stopped by the second: that must not unduck.
  callbacksOf(0).onStopped();
  expect(mockPrompt).not.toHaveBeenCalledWith(false);
  callbacksOf(1).onDone();
  expect(mockPrompt).toHaveBeenLastCalledWith(false);
});

it('restores the music when speech fails', async () => {
  speakInstruction('Erreur');
  await flush();
  callbacksOf(0).onError();
  expect(mockPrompt).toHaveBeenLastCalledWith(false);
});

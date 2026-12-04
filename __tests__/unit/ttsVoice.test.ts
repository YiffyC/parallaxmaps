const mockSpeak = jest.fn();
const mockVoices = jest.fn();
jest.mock('expo-speech', () => ({
  speak: (...args: unknown[]) => mockSpeak(...args),
  stop: () => Promise.resolve(),
  isSpeakingAsync: () => Promise.resolve(false),
  getAvailableVoicesAsync: () => mockVoices(),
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

import {
  refreshGuidanceVoice,
  resolveGuidanceVoice,
  speakInstruction,
} from '../../src/services/tts/ttsService';
import { useSettingsStore } from '../../src/stores/settingsStore';

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  mockSpeak.mockReset();
  mockVoices.mockReset();
  useSettingsStore.setState({ voiceGuidanceEnabled: true });
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  refreshGuidanceVoice();
});

it('speaks with the best installed voice', async () => {
  mockVoices.mockResolvedValue([
    {
      identifier: 'com.apple.voice.compact.en-US.Samantha',
      name: 'Samantha',
      language: 'en-US',
      quality: 'Default',
    },
    {
      identifier: 'com.apple.voice.premium.en-US.Zoe',
      name: 'Zoe',
      language: 'en-US',
      quality: 'Default',
    },
  ]);
  speakInstruction('Turn left', 'en-US');
  await flush();
  expect(mockSpeak).toHaveBeenCalledWith(
    'Turn left',
    expect.objectContaining({ voice: 'com.apple.voice.premium.en-US.Zoe', language: 'en-US' }),
  );
});

it('falls back to the system voice when the list fails', async () => {
  mockVoices.mockRejectedValue(new Error('no voices'));
  await expect(resolveGuidanceVoice('fr-FR')).resolves.toBeNull();
  speakInstruction('Tournez à gauche', 'fr-FR');
  await flush();
  const options = mockSpeak.mock.calls[0][1];
  expect(options).not.toHaveProperty('voice');
  expect(options.language).toBe('fr-FR');
});

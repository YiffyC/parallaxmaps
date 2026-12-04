import React, { useEffect, useState } from 'react';
import { Alert, AppState } from 'react-native';
import { SettingsRow } from '../common';
import { currentGuidanceVoice, refreshGuidanceVoice } from '../../services/tts/ttsService';
import { canUpgradeVoice, voiceTier, type SpeechVoice } from '../../services/tts/voiceSelection';
import { t } from '@/i18n';

function tierLabel(voice: SpeechVoice): string {
  const tier = voiceTier(voice);
  if (tier >= 4) return t('Premium');
  if (tier === 3) return t('Enhanced');
  return t('Basic');
}

/**
 * Shows the voice guidance speaks with and, when only a basic voice is
 * installed, how to download a natural one. Re-reads the installed voices when
 * the app comes back to the foreground (the user may have just downloaded one).
 */
export function GuidanceVoiceRow() {
  const [voice, setVoice] = useState<SpeechVoice | null | undefined>(undefined);

  useEffect(() => {
    let alive = true;
    const load = () =>
      currentGuidanceVoice().then((found) => {
        if (alive) setVoice(found);
      });
    load();
    const sub = AppState.addEventListener('change', (state) => {
      if (state !== 'active') return;
      refreshGuidanceVoice();
      load();
    });
    return () => {
      alive = false;
      sub.remove();
    };
  }, []);

  const value =
    voice === undefined ? '…' : voice ? `${voice.name} · ${tierLabel(voice)}` : t('System');

  const explain = () =>
    Alert.alert(
      t('More natural voice'),
      canUpgradeVoice(voice ?? null)
        ? t(
            'Download a Premium or Enhanced voice in iOS Settings → Accessibility → Spoken Content → Voices, then choose your language. Parallax uses the best installed voice automatically.',
          )
        : t('Parallax already uses the best voice installed for your language.'),
    );

  return <SettingsRow title={t('Voice')} value={value} onPress={explain} />;
}

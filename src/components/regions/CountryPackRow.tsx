import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { spacing, typography, borderRadius } from '../../constants/theme';
import { useTheme } from '../../contexts/ThemeContext';
import { useThemedStyles, type Theme } from '../../hooks/useThemedStyles';
import { formatBytes } from '../../utils/formatBytes';
import { t } from '@/i18n';

export interface CountryPackRowProps {
  /** Display name, already translated. */
  name: string;
  total: number;
  downloaded: number;
  /** Downloading now or waiting in the queue. */
  pending: number;
  /** Bytes still to download (packs not on the device yet). */
  remainingBytes: number;
  onDownload: () => void;
  onCancel: () => void;
}

/** One country: all its sub-region packs, downloaded one after another. */
export function CountryPackRow({
  name,
  total,
  downloaded,
  pending,
  remainingBytes,
  onDownload,
  onCancel,
}: CountryPackRowProps) {
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const complete = downloaded >= total;
  const busy = pending > 0;

  const status = complete
    ? t('{count} regions, all downloaded', { count: String(total) })
    : busy
      ? t('{done} of {count} regions downloaded, {pending} to go', {
          done: String(downloaded),
          count: String(total),
          pending: String(pending),
        })
      : t('{done} of {count} regions downloaded · {size} to download', {
          done: String(downloaded),
          count: String(total),
          size: formatBytes(remainingBytes),
        });

  return (
    <View style={styles.row}>
      <Ionicons name="flag-outline" size={18} color={colors.textSecondary} />
      <View style={styles.info}>
        <Text style={styles.name} numberOfLines={1}>
          {t('{country}: all regions', { country: name })}
        </Text>
        <Text style={styles.subtitle} numberOfLines={2}>
          {status}
        </Text>
      </View>
      {complete ? (
        <Ionicons name="checkmark-circle" size={20} color={colors.success ?? colors.primary} />
      ) : (
        <Pressable
          style={({ pressed }) => [styles.button, busy && styles.cancel, pressed && styles.pressed]}
          onPress={busy ? onCancel : onDownload}
          accessibilityRole="button"
          accessibilityLabel={
            busy
              ? t('Stop downloading {country}', { country: name })
              : t('Download all of {country}', { country: name })
          }
        >
          <Text style={[styles.buttonText, busy && styles.cancelText]}>
            {busy ? t('Stop') : t('Download all')}
          </Text>
        </Pressable>
      )}
    </View>
  );
}

const createStyles = ({ colors }: Theme) =>
  StyleSheet.create({
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
      paddingVertical: spacing.sm,
      paddingHorizontal: spacing.sm + 2,
      backgroundColor: colors.surface,
      borderRadius: borderRadius.md,
      borderWidth: 1,
      borderColor: colors.border,
      marginBottom: spacing.xs,
    },
    info: { flex: 1 },
    name: { ...typography.body, color: colors.text, fontWeight: '600' },
    subtitle: { ...typography.caption, color: colors.textSecondary, fontSize: 11 },
    button: {
      borderRadius: borderRadius.sm,
      paddingHorizontal: spacing.sm,
      paddingVertical: 5,
      backgroundColor: colors.primary,
    },
    cancel: { backgroundColor: 'transparent', borderWidth: 1, borderColor: colors.error },
    buttonText: { ...typography.caption, color: '#fff', fontWeight: '700' },
    cancelText: { color: colors.error },
    pressed: { opacity: 0.7 },
  });

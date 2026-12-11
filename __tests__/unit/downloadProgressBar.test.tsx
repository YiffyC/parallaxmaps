/**
 * The fill must carry a colour. A `backgroundColor: undefined` placed after
 * the base style replaced it when React Native flattened the array: the
 * percentage climbed while the bar stayed visually empty.
 */
jest.mock('react-native-mmkv', () => ({
  MMKV: jest.fn().mockImplementation(() => ({
    getString: jest.fn(),
    getNumber: jest.fn(),
    set: jest.fn(),
    delete: jest.fn(),
  })),
}));

import React from 'react';
import { StyleSheet } from 'react-native';
import { render } from '@testing-library/react-native';
import { ThemeProvider } from '../../src/contexts/ThemeContext';
import { DownloadProgressBar } from '../../src/components/regions/DownloadProgressBar';
import type { DownloadProgress } from '../../src/services/regions/downloadService';

const progress = (overrides: Partial<DownloadProgress>): DownloadProgress => ({
  regionId: 'europe-france-bourgogne',
  totalBytes: 100,
  downloadedBytes: 40,
  percent: 40,
  stage: 'tiles',
  ...overrides,
});

function fillStyle(p: DownloadProgress) {
  const { getByTestId } = render(
    <ThemeProvider>
      <DownloadProgressBar progress={p} />
    </ThemeProvider>,
  );
  return StyleSheet.flatten(getByTestId('download-progress-fill').props.style);
}

describe('DownloadProgressBar fill', () => {
  it('is coloured and as wide as the progress', () => {
    const style = fillStyle(progress({ percent: 40 }));
    expect(style.backgroundColor).toBeTruthy();
    expect(style.width).toBe('40%');
  });

  it('keeps a visible sliver at 0%', () => {
    expect(fillStyle(progress({ percent: 0 })).width).toBe('4%');
  });

  it('turns to the error colour on failure', () => {
    const ok = fillStyle(progress({ percent: 40 })).backgroundColor;
    const failed = fillStyle(progress({ stage: 'error', error: 'x' })).backgroundColor;
    expect(failed).toBeTruthy();
    expect(failed).not.toBe(ok);
  });
});

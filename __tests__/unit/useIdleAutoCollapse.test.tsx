import { act, renderHook } from '@testing-library/react-native';
import { useIdleAutoCollapse } from '../../src/hooks/useIdleAutoCollapse';

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

describe('useIdleAutoCollapse', () => {
  it('collapses after the delay without interaction', () => {
    const onCollapse = jest.fn();
    renderHook(() => useIdleAutoCollapse(true, onCollapse, 5000));

    act(() => jest.advanceTimersByTime(4999));
    expect(onCollapse).not.toHaveBeenCalled();
    act(() => jest.advanceTimersByTime(1));
    expect(onCollapse).toHaveBeenCalledTimes(1);
  });

  it('restarts the delay on each interaction', () => {
    const onCollapse = jest.fn();
    const { result } = renderHook(() => useIdleAutoCollapse(true, onCollapse, 5000));

    act(() => jest.advanceTimersByTime(4000));
    act(() => result.current());
    act(() => jest.advanceTimersByTime(4000));
    expect(onCollapse).not.toHaveBeenCalled();
    act(() => jest.advanceTimersByTime(1000));
    expect(onCollapse).toHaveBeenCalledTimes(1);
  });

  it('never collapses while disabled, and cancels when disabled mid-delay', () => {
    const onCollapse = jest.fn();
    const { rerender } = renderHook(
      ({ enabled }: { enabled: boolean }) => useIdleAutoCollapse(enabled, onCollapse, 5000),
      { initialProps: { enabled: false } },
    );
    act(() => jest.advanceTimersByTime(10_000));
    expect(onCollapse).not.toHaveBeenCalled();

    rerender({ enabled: true });
    act(() => jest.advanceTimersByTime(3000));
    rerender({ enabled: false }); // e.g. the user started typing
    act(() => jest.advanceTimersByTime(10_000));
    expect(onCollapse).not.toHaveBeenCalled();
  });
});

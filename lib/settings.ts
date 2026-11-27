import {useCallback} from 'react';
import {createSyncedStore} from './synced-store';
import {DEFAULT_SETTINGS, parseSettings, type Settings} from './prompt';

export * from './prompt';

// 서버(household)와 동기화되는 설정 스토어
export const settingsStore = createSyncedStore(DEFAULT_SETTINGS, parseSettings, {
  put: '/api/household/settings',
});

export function useSettings() {
  const [settings, set] = settingsStore.useValue();
  const update = useCallback(
    (patch: Partial<Settings>) => set({...settingsStore.read(), ...patch}),
    [set],
  );
  const reset = useCallback(() => set(DEFAULT_SETTINGS), [set]);
  return {settings, update, reset};
}

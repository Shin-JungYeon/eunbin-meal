import {useSyncExternalStore} from 'react';

// 이 기기가 속한 household의 코드. 동기화 대상이 아니므로(기기마다 다른 값) 스토어로 감싸지 않고
// localStorage를 직접 쓴다.
const HOUSEHOLD_CODE_KEY = 'eunbin-meal:household-code:v1';

export function getHouseholdCode(): string | null {
  try {
    return localStorage.getItem(HOUSEHOLD_CODE_KEY);
  } catch {
    return null;
  }
}

export function setHouseholdCode(code: string): void {
  try {
    localStorage.setItem(HOUSEHOLD_CODE_KEY, code);
  } catch {
    // 저장 실패해도 이번 세션 동안은 메모리에서 다시 읽지 못하므로 조용히 무시한다
  }
}

export function clearHouseholdCode(): void {
  try {
    localStorage.removeItem(HOUSEHOLD_CODE_KEY);
  } catch {
    // 위와 동일
  }
}

/** household 코드가 없으면 즉시 reject하고, 있으면 X-Household-Code 헤더를 붙여 fetch한다 */
export function householdFetch(path: string, init?: RequestInit): Promise<Response> {
  const code = getHouseholdCode();
  if (!code) return Promise.reject(new Error('household 코드가 없어요.'));
  return fetch(path, {...init, headers: {...init?.headers, 'X-Household-Code': code}});
}

// 백그라운드 동기화(PUT)가 실패했는지는 특정 컴포넌트가 아니라 모듈 전역에 둬서
// 어디서든(화면이 바뀌어도) 배너 같은 걸로 보여줄 수 있게 한다.
let syncFailed = false;
const syncFailedListeners = new Set<() => void>();

function setSyncFailed(next: boolean) {
  if (syncFailed === next) return;
  syncFailed = next;
  syncFailedListeners.forEach(listener => listener());
}

export function reportSyncFailure(): void {
  setSyncFailed(true);
}

export function reportSyncSuccess(): void {
  setSyncFailed(false);
}

/** 지금 백그라운드 동기화가 실패한 상태인지 */
export function useSyncFailed(): boolean {
  return useSyncExternalStore(
    listener => {
      syncFailedListeners.add(listener);
      return () => syncFailedListeners.delete(listener);
    },
    () => syncFailed,
    () => false,
  );
}

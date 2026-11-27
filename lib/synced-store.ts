import {useCallback, useSyncExternalStore} from 'react';
import {householdFetch, reportSyncFailure, reportSyncSuccess} from './household-client';

/**
 * 서버(household)와 동기화되는 값 하나를 들고 있는 스토어.
 * - localStorage에는 쓰지 않는다 (서버가 원본). read()는 메모리 캐시를 그대로 돌려준다.
 * - write()는 낙관적으로 메모리를 즉시 갱신하고, 같은 브라우저의 다른 탭에는 BroadcastChannel로,
 *   서버에는 백그라운드 PUT으로 알린다.
 * - 다른 기기의 변경사항을 받아오는 건 이 모듈의 일이 아니다 (onRefresh + 부트스트랩이 담당).
 */
export function createSyncedStore<T>(fallback: T, parse: (raw: unknown) => T, config: {put: string}) {
  let cached: T = fallback;
  const listeners = new Set<() => void>();
  const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('eunbin-meal-sync:' + config.put) : null;

  function notify() {
    listeners.forEach(listener => listener());
  }

  /** 다른 탭(브로드캐스트) 또는 부트스트랩에서 온 값을 반영한다. 서버로 다시 PUT하지 않는다 */
  function applyIncoming(raw: unknown) {
    cached = parse(raw);
    notify();
  }

  function read(): T {
    return cached;
  }

  /** 메모리 캐시를 즉시 갱신한다(항상 성공으로 반환). 다른 탭과 서버에는 비동기로 전파한다 */
  function write(next: T): boolean {
    cached = next;
    notify();
    channel?.postMessage(next);
    void (async () => {
      try {
        const res = await householdFetch(config.put, {
          method: 'PUT',
          headers: {'Content-Type': 'application/json'},
          body: JSON.stringify(next),
        });
        if (!res.ok) throw new Error(`동기화 실패 (${res.status})`);
        reportSyncSuccess();
      } catch {
        reportSyncFailure();
      }
    })();
    return true;
  }

  /** 부트스트랩 전용: 서버 초기값으로 메모리 캐시를 교체한다 (PUT은 보내지 않음) */
  function hydrate(next: T): void {
    applyIncoming(next);
  }

  function subscribe(listener: () => void) {
    listeners.add(listener);
    const onMessage = (e: MessageEvent) => applyIncoming(e.data);
    channel?.addEventListener('message', onMessage);
    return () => {
      listeners.delete(listener);
      channel?.removeEventListener('message', onMessage);
    };
  }

  function useValue() {
    const value = useSyncExternalStore(subscribe, read, () => fallback);
    const set = useCallback((next: T) => write(next), []);
    return [value, set] as const;
  }

  return {read, write, useValue, hydrate};
}

// 포커스/가시성 변화로 "다른 기기에서 바뀐 값"을 다시 받아오는 건 스토어마다가 아니라
// 모듈 전역에 리스너 하나만 둔다(부트스트랩이 한 번 구독해 모든 스토어를 한꺼번에 refetch).
const REFRESH_DEBOUNCE_MS = 10_000;
const refreshListeners = new Set<() => void>();
let refreshListenerAttached = false;
let lastFiredAt = 0;

function fireRefresh() {
  const now = Date.now();
  if (now - lastFiredAt < REFRESH_DEBOUNCE_MS) return;
  lastFiredAt = now;
  refreshListeners.forEach(listener => listener());
}

function ensureRefreshListenerAttached() {
  if (refreshListenerAttached) return;
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  refreshListenerAttached = true;
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') fireRefresh();
  });
  window.addEventListener('focus', fireRefresh);
}

/** visibilitychange/focus를 10초 디바운스로 구독한다. window엔 리스너를 하나만 단다 */
export function onRefresh(callback: () => void): () => void {
  ensureRefreshListenerAttached();
  refreshListeners.add(callback);
  return () => refreshListeners.delete(callback);
}

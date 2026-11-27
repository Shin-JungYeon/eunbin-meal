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
  // PUT 순서를 보장하기 위한 체인. write()가 연달아 호출돼도 서버에는 호출 순서대로 도착한다
  // (그래야 read-modify-write를 하는 settings.ts/ingredients.ts 같은 호출자가 먼저 보낸 변경을
  // 나중에 보낸 요청이 덮어쓰는 역전을 피할 수 있다).
  let pendingPut: Promise<void> = Promise.resolve();

  function notify() {
    listeners.forEach(listener => listener());
  }

  /** 다른 탭(브로드캐스트) 또는 부트스트랩에서 온 값을 반영한다. 서버로 다시 PUT하지 않는다 */
  function applyIncoming(raw: unknown) {
    cached = parse(raw);
    notify();
  }

  // 스토어는 모듈 생명주기 동안 하나뿐인 싱글톤이므로, 채널 메시지는 구독자(useValue)가
  // 있든 없든 항상 받아 cached에 반영해야 한다. subscribe() 안에서만 붙이면, 아무 컴포넌트도
  // 마운트돼 있지 않을 때 온 메시지를 놓쳐 read()가 오래된 값을 돌려주고, 그 상태에서
  // read-modify-write를 하면 다른 탭의 변경을 덮어쓰게 된다. 그래서 여기서(스토어 생성 시) 한 번만 단다.
  channel?.addEventListener('message', (e: MessageEvent) => applyIncoming(e.data));

  function read(): T {
    return cached;
  }

  async function putToServer(next: T) {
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
  }

  /** 메모리 캐시를 즉시 갱신한다(항상 성공으로 반환). 다른 탭과 서버에는 비동기로 전파한다 */
  function write(next: T): boolean {
    cached = next;
    notify();
    channel?.postMessage(next);
    // 이전 PUT이 아직 끝나지 않았어도 이번 PUT은 그 뒤에 이어 붙여서, 응답이 도착하는 순서가
    // 요청을 보낸 순서와 어긋나지 않게 한다(먼저 보낸 변경이 나중에 보낸 것 위에 덮어써지는 걸 방지).
    pendingPut = pendingPut.then(() => putToServer(next));
    return true;
  }

  /** 부트스트랩 전용: 서버 초기값으로 메모리 캐시를 교체한다 (PUT은 보내지 않음) */
  function hydrate(next: T): void {
    applyIncoming(next);
  }

  function subscribe(listener: () => void) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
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

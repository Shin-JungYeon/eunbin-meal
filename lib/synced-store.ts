import {useCallback, useSyncExternalStore} from 'react';
import {householdFetch, reportSyncFailure, reportSyncSuccess} from './household-client';

// write()가 연달아 불려도(예: 입력창 onChange마다) 서버 PUT은 마지막 호출 뒤 이만큼 조용할 때
// 한 번만 보낸다. 메모리 캐시 갱신(낙관적 업데이트)은 디바운스하지 않는다.
const WRITE_DEBOUNCE_MS = 500;

// 디바운스 중인 값이 있는 채로 탭이 숨겨지거나 닫히면(모바일에서 앱 전환 등) 그 값을 잃지 않도록
// 즉시 보낸다. 스토어마다가 아니라 모듈 전역에 리스너 하나만 둔다.
const flushers = new Set<() => void>();
let flushListenerAttached = false;

function ensureFlushListenerAttached() {
  if (flushListenerAttached) return;
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  flushListenerAttached = true;
  const flushAll = () => flushers.forEach(flush => flush());
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushAll();
  });
  window.addEventListener('pagehide', flushAll);
}

/**
 * 서버(household)와 동기화되는 값 하나를 들고 있는 스토어.
 * - localStorage에는 쓰지 않는다 (서버가 원본). read()는 메모리 캐시를 그대로 돌려준다.
 * - write()는 낙관적으로 메모리를 즉시 갱신하고, 같은 브라우저의 다른 탭에는 BroadcastChannel로,
 *   서버에는 (디바운스 + 합치기를 거친) 백그라운드 PUT으로 알린다.
 * - 다른 기기의 변경사항을 받아오는 건 이 모듈의 일이 아니다 (onRefresh + 부트스트랩이 담당).
 *   단, 아직 서버에 반영되지 않은 로컬 변경이 있으면(dirty) hydrate()가 그 변경을 덮어쓰지 않는다.
 */
export function createSyncedStore<T>(fallback: T, parse: (raw: unknown) => T, config: {put: string}) {
  let cached: T = fallback;
  const listeners = new Set<() => void>();
  const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('eunbin-meal-sync:' + config.put) : null;
  // PUT 순서를 보장하기 위한 체인. 디바운스로 합쳐진 PUT이 여러 번 나가더라도 서버에는 호출 순서대로
  // 도착한다(그래야 read-modify-write를 하는 settings.ts/ingredients.ts 같은 호출자가 먼저 보낸 변경을
  // 나중에 보낸 요청이 덮어쓰는 역전을 피할 수 있다). 한 번에 PUT 하나만 진행된다.
  let pendingPut: Promise<void> = Promise.resolve();

  // --- 디바운스/dirty 상태 ---
  // 디바운스 타이머가 돌고 있는(아직 보내지 않은) 최신 값. 없으면 null.
  let queued: {value: T} | null = null;
  let debounceTimer: ReturnType<typeof setTimeout> | null = null;
  // 체인에 올라가 있거나 진행 중인(아직 응답이 오지 않은) PUT 개수.
  let inFlight = 0;
  // 마지막으로 끝난 PUT이 실패했는지. 실패한 값은 서버에 없으므로 성공할 때까지 dirty로 본다.
  let lastPutFailed = false;
  // write()가 불릴 때마다 증가. 부트스트랩이 GET을 보내기 전에 값을 찍어 두고, 응답이 왔을 때 그 사이
  // write가 있었으면(= GET 응답이 로컬 변경 이전의 서버 상태일 수 있으면) hydrate를 건너뛴다.
  let version = 0;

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

  /** 아직 서버에 반영되지 않은 로컬 변경이 있는지(보낼 대기 중 / 진행 중 / 마지막 PUT 실패) */
  function isDirty(): boolean {
    return queued !== null || inFlight > 0 || lastPutFailed;
  }

  async function putToServer(next: T, keepalive: boolean) {
    try {
      const res = await householdFetch(config.put, {
        method: 'PUT',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify(next),
        keepalive,
      });
      if (!res.ok) throw new Error(`동기화 실패 (${res.status})`);
      lastPutFailed = false;
      reportSyncSuccess();
    } catch {
      lastPutFailed = true;
      reportSyncFailure();
    } finally {
      inFlight--;
    }
  }

  /** 디바운스 중인 값을 지금 바로 PUT 체인에 올린다(앞선 PUT이 끝난 뒤 이어서 나간다) */
  function flush(keepalive = false) {
    if (debounceTimer !== null) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
    if (!queued) return;
    const {value} = queued;
    queued = null;
    inFlight++;
    pendingPut = pendingPut.then(() => putToServer(value, keepalive));
  }

  flushers.add(() => flush(true));
  ensureFlushListenerAttached();

  /** 메모리 캐시를 즉시 갱신한다(항상 성공으로 반환). 다른 탭에는 즉시, 서버에는 디바운스 후 전파한다 */
  function write(next: T): boolean {
    cached = next;
    version++;
    notify();
    channel?.postMessage(next);
    // 연달은 write는 하나로 합친다: 대기 중인 값만 최신으로 바꾸고 타이머를 다시 건다.
    queued = {value: next};
    if (debounceTimer !== null) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => flush(), WRITE_DEBOUNCE_MS);
    return true;
  }

  /** 부트스트랩이 GET을 보내기 직전에 찍어 두는 값. hydrate(next, 이 값)으로 넘긴다 */
  function snapshotVersion(): number {
    return version;
  }

  /**
   * 부트스트랩/포커스 재조회 전용: 서버 값으로 메모리 캐시를 교체한다 (PUT은 보내지 않음).
   * 단, 아직 서버에 반영되지 않은 로컬 변경이 있거나(dirty), GET을 보낸 뒤 write가 있었으면
   * (sinceVersion과 다르면) 그 서버 값은 로컬보다 오래된 것이므로 버리고 로컬 값을 유지한다.
   * 마지막 PUT이 실패한 채로 멈춰 있었다면 이 기회에 로컬 값을 다시 보낸다.
   */
  function hydrate(next: T, sinceVersion?: number): void {
    if (isDirty()) {
      if (queued === null && inFlight === 0 && lastPutFailed) {
        queued = {value: cached};
        flush();
      }
      return;
    }
    if (sinceVersion !== undefined && sinceVersion !== version) return;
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

  return {read, write, useValue, hydrate, snapshotVersion, isDirty};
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

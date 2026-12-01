// 장보기 목록에서 "샀음"으로 체크한 재료 이름(정규화 키) — 이 기기에만 저장된다.
// createLocalStore가 React(useSyncExternalStore)에 의존하므로, 서버 라우트도 import하는
// lib/shopping.ts(React 비의존)와는 분리해 둔다.
import {createLocalStore} from './local-store';

export const checkedStore = createLocalStore<string[]>('eunbin-meal:shopping-checked:v1', [], raw =>
  Array.isArray(raw) ? raw.filter((v): v is string => typeof v === 'string') : [],
);

// 장보기 목록에서 "샀음"으로 체크한 재료 이름(정규화 키) — 이 기기에만 저장된다.
// createLocalStore가 React(useSyncExternalStore)에 의존하므로, 서버 라우트도 import하는
// lib/shopping.ts(React 비의존)와는 분리해 둔다.
import {useEffect} from 'react';
import {createLocalStore} from './local-store';

export const checkedStore = createLocalStore<string[]>('eunbin-meal:shopping-checked:v1', [], raw =>
  Array.isArray(raw) ? raw.filter((v): v is string => typeof v === 'string') : [],
);

// 장보기 목록이 이제 이번 주+다음 주를 한 목록으로 합쳐 보여주고, 체크는 재료 이름으로만
// 저장돼 어느 주 것인지 구분이 없다. 그래서 "다음 주"에 체크해 둔 재료가, 실제 달력이 넘어가
// 그 주가 "이번 주"가 된 뒤에도 그대로 체크된 채 남아 "아직 안 샀는데 샀음"으로 보일 수 있다.
// 체크를 기록할 당시의 실제 "이번 주"를 함께 저장해 뒀다가, 그 뒤로 실제 이번 주가 달라지면
// (달력이 넘어갔으면) 체크를 통째로 비운다.
const checkedWeekStore = createLocalStore<string>('eunbin-meal:shopping-checked-week:v1', '', raw =>
  typeof raw === 'string' ? raw : '',
);

/** 저장된 "체크 당시 이번 주"가 currentWeekStart와 다르면 체크를 비우고 저장된 주를 갱신한다 */
export function resetCheckedIfWeekChanged(currentWeekStart: string): void {
  if (checkedWeekStore.read() === currentWeekStart) return;
  checkedStore.write([]);
  checkedWeekStore.write(currentWeekStart);
}

/** 장보기 목록 화면에서 호출한다: 실제 이번 주를 아직 모르면(서버 렌더/하이드레이션 전) 아무것도
 *  하지 않고, 알게 되면 그 시점에 한 번 비교해 필요하면 비운다. */
export function useResetCheckedOnWeekChange(currentWeekStart: string | null): void {
  useEffect(() => {
    if (currentWeekStart !== null) resetCheckedIfWeekChanged(currentWeekStart);
  }, [currentWeekStart]);
}

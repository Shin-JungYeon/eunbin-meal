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

// 장보기 목록에서 "삭제"한(완전히 숨긴) 재료 이름(정규화 키) — 이 기기에만 저장된다.
// AI가 같은 재료를 "감자전분"/"감자전분 또는 쌀가루"/"전분가루"처럼 매번 다르게 표현하면
// normalizeIngredientName로도 하나로 안 묶여 목록에 거의 같은 줄이 여러 개 생길 수 있다 —
// 이 경우 사용자가 직접 "이 표현은 필요 없다"고 지워 둘 수 있게 한다. 체크(샀음)와 달리
// 주가 바뀌어도 비우지 않는다: 같은 표현이 다음에 또 나와도 계속 숨기는 게 이 기능의 목적이라서,
// 매주 다시 지워야 한다면 애초에 만든 이유가 없어진다. 체크처럼 냉장고 재료에는 영향을 주지 않는다
// (삭제 ≠ "샀음" — 그냥 이 줄을 보고 싶지 않다는 뜻일 뿐).
export const dismissedStore = createLocalStore<string[]>('eunbin-meal:shopping-dismissed:v1', [], raw =>
  Array.isArray(raw) ? raw.filter((v): v is string => typeof v === 'string') : [],
);

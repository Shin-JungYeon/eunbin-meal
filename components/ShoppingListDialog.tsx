'use client';

import {Fragment, useRef} from 'react';
import {BottomSheet} from '@astryxdesign/core/BottomSheet';
import {Dialog, DialogHeader} from '@astryxdesign/core/Dialog';
import {useMediaQuery} from '@astryxdesign/core/hooks';
import {VStack} from '@astryxdesign/core/VStack';
import {StackItem} from '@astryxdesign/core/Stack';
import {Heading} from '@astryxdesign/core/Heading';
import {Text} from '@astryxdesign/core/Text';
import {List, ListItem} from '@astryxdesign/core/List';
import {CheckboxInput} from '@astryxdesign/core/CheckboxInput';
import {Button} from '@astryxdesign/core/Button';
import {IconButton} from '@astryxdesign/core/IconButton';
import {Icon} from '@astryxdesign/core/Icon';
import {SparklesIcon, TrashIcon} from '@heroicons/react/24/outline';
import {SHEET_QUERY} from '@/components/RecipeDialog';
import {checkedStore, dismissedStore, useResetCheckedOnWeekChange} from '@/lib/shopping-checked';
import {useCachedRecipes, useBulkFetchStatus, fetchMissingRecipes} from '@/lib/recipe';
import {useIngredients} from '@/lib/ingredients';
import {displayIngredientName, ingredientStatus, normalizeIngredientName} from '@/lib/shopping';
import {MEAL_SLOTS, type DayPlan, type Meal} from '@/lib/sample-data';
import type {AiRecipe} from '@/lib/recipe-schema';
import {mondayOf, toLocalIso, useTodayIso} from '@/lib/date';

// weekIndex: 0 = 이번 주, 1 = 다음 주. "이번 주/다음 주" 문구를 붙이면 한 줄이 너무 길어지므로
// 끼니 표시("월요일 아침")의 글자 색으로 어느 주인지 구분한다.
type WeekMeal = {meal: Meal; when: string; weekIndex: number};

const WEEK_COLOR = ['secondary', 'accent'] as const;
const WEEK_NAME = ['이번 주', '다음 주'] as const;

function flattenWeeks(weeks: DayPlan[][]): WeekMeal[] {
  return weeks.flatMap((days, weekIndex) =>
    days.flatMap(day =>
      MEAL_SLOTS.map(slot => ({meal: day[slot.key], when: `${day.weekday}요일 ${slot.label}`, weekIndex})),
    ),
  );
}

type ShoppingGroup = {
  key: string;
  displayName: string;
  items: {when: string; amount: string; weekIndex: number}[];
};

function buildShoppingGroups(
  weekMeals: WeekMeal[],
  recipes: (AiRecipe | null)[],
  fridge: string[],
  pantry: string[],
  checked: Set<string>,
  dismissed: Set<string>,
): ShoppingGroup[] {
  const groups = new Map<string, ShoppingGroup>();
  weekMeals.forEach(({when, weekIndex}, i) => {
    const recipe = recipes[i];
    if (!recipe) return;
    for (const item of recipe.ingredients) {
      const key = normalizeIngredientName(item.name);
      // 사용자가 목록에서 지운 표현(AI가 같은 재료를 다르게 표현해 거의 같은 줄이 또 생기는 경우)은
      // 샀음/구매 필요 여부와 상관없이 항상 숨긴다. 냉장고 재료에는 영향을 주지 않는다.
      if (dismissed.has(key)) continue;
      // 체크해서 냉장고로 넘어간 재료는 상태가 바뀌어도 (샀다는 표시로) 계속 보여 준다.
      if (ingredientStatus(item.name, fridge, pantry) !== 'buy' && !checked.has(key)) continue;
      const displayName = displayIngredientName(item.name);
      const group = groups.get(key) ?? {key, displayName, items: []};
      group.items.push({when, amount: item.amount, weekIndex});
      groups.set(key, group);
    }
  });
  return [...groups.values()].sort((a, b) => a.displayName.localeCompare(b.displayName, 'ko'));
}

export function ShoppingListDialog({
  isOpen,
  onOpenChange,
  weeks,
}: {
  isOpen: boolean;
  onOpenChange: (next: boolean) => void;
  /** [이번 주, 다음 주] 순서. 다음 주가 아직 AI로 짜이지 않았으면 이번 주만 넘긴다. */
  weeks: DayPlan[][];
}) {
  const useSheet = useMediaQuery(SHEET_QUERY);
  const title = '장보기 목록';
  // 닫혀 있을 때는 계산하지 않는다 (레시피 캐시 키 계산에 현재 시각이 들어가 prerender와 안 맞음)
  const body = isOpen ? <ShoppingListBody weeks={weeks} /> : null;

  if (useSheet) {
    return (
      <BottomSheet isOpen={isOpen} onOpenChange={onOpenChange} label={title} height="tall">
        <VStack gap={4}>
          <Heading level={2}>{title}</Heading>
          {body}
        </VStack>
      </BottomSheet>
    );
  }

  return (
    <Dialog isOpen={isOpen} onOpenChange={onOpenChange} width={480} maxHeight="85dvh">
      <DialogHeader title={title} onOpenChange={onOpenChange} />
      <StackItem size="fill" isScrollable>
        <VStack padding={4}>{body}</VStack>
      </StackItem>
    </Dialog>
  );
}

function ShoppingListBody({weeks}: {weeks: DayPlan[][]}) {
  const today = useTodayIso();
  // 체크는 재료 이름으로만 저장돼 어느 주 것인지 구분이 없다 — 실제 "이번 주"가 바뀌면(달력이
  // 넘어가면) 체크를 통째로 비워서, 지난주에 산 재료가 새 주 목록에서도 "샀음"으로 남지 않게 한다.
  useResetCheckedOnWeekChange(today ? toLocalIso(mondayOf(today)) : null);
  const {fridge, pantry, setFridge} = useIngredients();
  const [checkedKeys, setCheckedKeys] = checkedStore.useValue();
  const checked = new Set(checkedKeys);
  const [dismissedKeys, setDismissedKeys] = dismissedStore.useValue();
  const dismissed = new Set(dismissedKeys);
  const bulkFetchStatus = useBulkFetchStatus();

  const weekMeals = flattenWeeks(weeks);
  const recipes = useCachedRecipes(weekMeals.map(w => w.meal));
  const openedCount = recipes.filter(Boolean).length;
  const groups = buildShoppingGroups(weekMeals, recipes, fridge, pantry, checked, dismissed);

  // 안 열어본 끼니의 레시피를 차례로 불러온다. 팝업을 닫아도 끝까지 진행되고,
  // 하나씩 끝날 때마다 캐시에 반영돼 (열려 있다면) 목록이 바로 갱신된다.
  const fetchAll = () => {
    const missing = weekMeals.filter((_, i) => !recipes[i]).map(w => w.meal);
    fetchMissingRecipes(missing);
  };

  // 체크하면 냉장고 재료에 더하고, 체크 해제하면 방금 더했던 그 이름을 다시 뺀다.
  // 이미 기본 재료 등으로 커버되는 재료(장보기 필요가 아님)는 냉장고에 중복으로 넣지 않는다.
  const toggle = (group: ShoppingGroup, isChecked: boolean) => {
    setCheckedKeys(
      isChecked
        ? [...new Set([...checkedKeys, group.key])]
        : checkedKeys.filter(k => k !== group.key),
    );
    if (isChecked) {
      const alreadyCovered = ingredientStatus(group.displayName, fridge, pantry) !== 'buy';
      if (!alreadyCovered) setFridge([...fridge, group.displayName]);
    } else {
      setFridge(fridge.filter(name => name !== group.displayName));
    }
  };

  // 냉장고에는 손대지 않고 목록에서만 영구히 숨긴다(체크=샀음과는 다른, 별개의 동작).
  const dismiss = (group: ShoppingGroup) => {
    setDismissedKeys([...new Set([...dismissedKeys, group.key])]);
  };

  return (
    <VStack gap={3}>
      <Text type="supporting">
        {openedCount}/{weekMeals.length}끼 레시피 확인함
      </Text>

      {weeks.length > 1 && (
        <Text type="supporting">
          {WEEK_NAME.map((name, i) => (
            <Fragment key={name}>
              {i > 0 && ' · '}
              <Text type="inherit" color={WEEK_COLOR[i]} weight={i > 0 ? 'semibold' : undefined}>
                ● {name}
              </Text>
            </Fragment>
          ))}
        </Text>
      )}

      {openedCount < weekMeals.length && (
        <Button
          label={
            bulkFetchStatus
              ? `레시피 불러오는 중 (${bulkFetchStatus.done}/${bulkFetchStatus.total})`
              : `나머지 ${weekMeals.length - openedCount}끼 레시피 한 번에 불러오기`
          }
          variant="secondary"
          size="sm"
          icon={<Icon icon={SparklesIcon} />}
          onClick={fetchAll}
          isLoading={!!bulkFetchStatus}
          isDisabled={!!bulkFetchStatus}
        />
      )}

      {groups.length > 0 ? (
        <List density="compact" hasDividers>
          {groups.map(group => (
            <ShoppingListRow
              key={group.key}
              group={group}
              // 재료 관리에서 이 재료를 지워 더 이상 냉장고·기본 재료로 안 잡히면 체크도 자동으로 풀린다.
              isChecked={
                checked.has(group.key) &&
                ingredientStatus(group.displayName, fridge, pantry) !== 'buy'
              }
              onToggle={isChecked => toggle(group, isChecked)}
              onDismiss={() => dismiss(group)}
            />
          ))}
        </List>
      ) : (
        <Text type="supporting">
          {openedCount === 0
            ? '아직 연 레시피가 없어요. 메뉴를 눌러 레시피를 열어 보세요.'
            : '장볼 재료가 없어요. 냉장고 재료와 기본 재료로 충분해요.'}
        </Text>
      )}
    </VStack>
  );
}

function ShoppingListRow({
  group,
  isChecked,
  onToggle,
  onDismiss,
}: {
  group: ShoppingGroup;
  isChecked: boolean;
  onToggle: (isChecked: boolean) => void;
  onDismiss: () => void;
}) {
  const checkboxRef = useRef<HTMLInputElement>(null);

  return (
    <ListItem
      interactiveRef={checkboxRef}
      startContent={
        <CheckboxInput
          ref={checkboxRef}
          label={`${group.displayName} 샀음`}
          isLabelHidden
          value={isChecked}
          onChange={onToggle}
        />
      }
      endContent={
        <IconButton
          label={`'${group.displayName}' 목록에서 삭제`}
          icon={<Icon icon={TrashIcon} />}
          variant="ghost"
          size="sm"
          onClick={onDismiss}
        />
      }
      label={
        <Text weight="semibold" hasStrikethrough={isChecked} color={isChecked ? 'disabled' : undefined}>
          {group.displayName}
        </Text>
      }
      description={
        <Text type="supporting" textWrap="pretty" hasStrikethrough={isChecked}>
          {group.items.map((item, i) => (
            <Fragment key={i}>
              {i > 0 && ', '}
              <Text
                type="inherit"
                color={WEEK_COLOR[item.weekIndex]}
                weight={item.weekIndex > 0 ? 'semibold' : undefined}>
                {item.when} {item.amount}
              </Text>
            </Fragment>
          ))}
        </Text>
      }
    />
  );
}

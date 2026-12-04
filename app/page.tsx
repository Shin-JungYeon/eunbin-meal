'use client';

import {useEffect, useMemo, useRef, useState} from 'react';
import {useRouter} from 'next/navigation';
import {VStack} from '@astryxdesign/core/VStack';
import {HStack} from '@astryxdesign/core/HStack';
import {StackItem} from '@astryxdesign/core/Stack';
import {Grid} from '@astryxdesign/core/Grid';
import {Card} from '@astryxdesign/core/Card';
import {SelectableCard} from '@astryxdesign/core/SelectableCard';
import {ClickableCard} from '@astryxdesign/core/ClickableCard';
import {Text} from '@astryxdesign/core/Text';
import {Heading} from '@astryxdesign/core/Heading';
import {Icon} from '@astryxdesign/core/Icon';
import {Banner} from '@astryxdesign/core/Banner';
import {Button} from '@astryxdesign/core/Button';
import {Spinner} from '@astryxdesign/core/Spinner';
import {Carousel, type CarouselHandle} from '@astryxdesign/core/Carousel';
import {useSnapPaging} from '@astryxdesign/core/SnapPaging';
import {Pagination} from '@astryxdesign/core/Pagination';
import {Center} from '@astryxdesign/core/Center';
import {
  SunIcon,
  MoonIcon,
  SparklesIcon,
  ArrowPathIcon,
  CursorArrowRaysIcon,
  ShoppingCartIcon,
  CheckCircleIcon,
  ClipboardDocumentListIcon,
} from '@heroicons/react/24/outline';
import {useMealPlan, useGenerateMealPlan, type MealTarget} from '@/lib/meal-plan';
import {ingredientsStore} from '@/lib/ingredients';
import {useIsRecipeCached, useBulkFetchStatus} from '@/lib/recipe';
import {NoIngredientsDialog} from '@/components/NoIngredientsDialog';
import {RecipeDialog, type OpenMeal} from '@/components/RecipeDialog';
import {ShoppingListDialog} from '@/components/ShoppingListDialog';
import {TodoDialog} from '@/components/TodoDialog';
import {MEAL_SLOTS, buildSampleWeek, type DayPlan, type Meal} from '@/lib/sample-data';
import {SLOT_LABEL, type SlotKey, type Weekday} from '@/lib/meal-plan-schema';
import {addDays, mondayOf, toLocalIso, useTodayIso} from '@/lib/date';

const SLOT_ICON = {breakfast: SunIcon, dinner: MoonIcon} as const;
const DAY_COLUMN_WIDTH = 44;
const SSR_FALLBACK_TODAY = '2026-11-09'; // 기존 lib/sample-data.ts에 있던 값 그대로 이전
const WEEK_LABELS = ['이번 주', '다음 주'] as const;

const targetKey = (weekday: string, slot: SlotKey) => `${weekday}|${slot}`;

function formatMonthDay(iso: string) {
  const [, m, d] = iso.split('-').map(Number);
  return `${m}.${d}`;
}

function formatCreatedAt(iso: string) {
  const d = new Date(iso);
  return `${d.getMonth() + 1}월 ${d.getDate()}일 ${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export default function WeeklyPlanPage() {
  const today = useTodayIso();
  const router = useRouter();
  const [isNoIngredientsOpen, setIsNoIngredientsOpen] = useState(false);
  const [openMeal, setOpenMeal] = useState<OpenMeal | null>(null);
  const [isShoppingListOpen, setIsShoppingListOpen] = useState(false);
  const bulkFetchStatus = useBulkFetchStatus();
  const [isTodoOpen, setIsTodoOpen] = useState(false);

  const weekStarts = useMemo(() => {
    const monday = mondayOf(today ?? SSR_FALLBACK_TODAY);
    return [toLocalIso(monday), addDays(monday, 7)] as const;
  }, [today]);

  const carouselRootRef = useRef<HTMLDivElement | null>(null);
  const carouselHandleRef = useRef<CarouselHandle>(null);
  const snapPaging = useSnapPaging();
  const [pageWidth, setPageWidth] = useState(0);
  const [activeIndex, setActiveIndex] = useState(0);

  useEffect(() => {
    const root = carouselRootRef.current;
    if (!root) return;
    const ro = new ResizeObserver(entries => {
      const width = entries[0]?.contentRect.width;
      if (width) setPageWidth(Math.round(width));
    });
    ro.observe(root);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const root = carouselRootRef.current;
    // Carousel의 ref는 바깥 root에 붙는다(버튼은 Layer로 포탈되므로 DOM 자식이 아님) —
    // 실제 스크롤 컨테이너는 root의 유일한 직계 자식이다. 캐러셀이 onIndexChange 같은
    // prop을 제공하지 않아 DOM에서 직접 추적한다. scrollsnapchange(Chrome 129+)는
    // 실측 결과 이 캐러셀의 버튼 기반 스크롤에서 snapTargetInline이 한 박자 어긋난
    // 값을 보고해(수동 확인 완료) IntersectionObserver만 쓴다 — 실제로 보이는 비율을
    // 재므로 타이밍에 흔들리지 않고, 모든 브라우저에서 동일하게 동작한다.
    const scroller = root?.firstElementChild as HTMLElement | undefined;
    if (!scroller) return;

    const observer = new IntersectionObserver(
      entries => {
        const visible = entries.find(e => e.isIntersecting && e.intersectionRatio >= 0.5);
        if (visible) {
          const idx = Array.prototype.indexOf.call(scroller.children, visible.target);
          if (idx >= 0) setActiveIndex(idx);
        }
      },
      {root: scroller, threshold: 0.5},
    );
    Array.from(scroller.children).forEach(child => observer.observe(child));
    return () => observer.disconnect();
  }, []);

  const hasFridge = () => {
    if (ingredientsStore.read().fridge.length > 0) return true;
    setIsNoIngredientsOpen(true);
    return false;
  };

  // 장보기 목록은 보고 있는 카드와 무관하게 두 주를 한 목록으로 합쳐 보여준다(어느 주 끼니인지는
  // 목록 안에서 색으로 구분). 이번 주는 지금처럼 샘플이어도 포함하고, 다음 주는 AI로 짠 식단이
  // 있을 때만 넣는다 — 아직 안 짠 주의 샘플 메뉴 재료까지 장보기에 섞이면 안 되므로.
  const thisWeekPlan = useMealPlan(weekStarts[0]);
  const nextWeekPlan = useMealPlan(weekStarts[1]);
  const shoppingWeeks = [
    thisWeekPlan?.days ?? buildSampleWeek(weekStarts[0]),
    ...(nextWeekPlan ? [nextWeekPlan.days] : []),
  ];

  return (
    <VStack gap={4}>
      <VStack gap={2}>
        <Carousel
          ref={carouselRootRef}
          handleRef={carouselHandleRef}
          gap={0}
          hasEdgeFade={false}
          hasSnap={snapPaging}
          aria-label="주간 식단 페이지">
          {weekStarts.map((weekStart, i) => (
            // weekStart가 아니라 고정 인덱스를 key로 쓴다: 앱을 켜 둔 채 날짜가 바뀌어 weekStarts가
            // 밀리면(자정을 넘겨 포커스 재조회) weekStart를 key로 쓸 경우 두 슬라이드가 리마운트돼
            // 아래 IntersectionObserver가 떨어져 나간 옛 DOM 노드만 관찰하게 된다(활성 카드 추적이
            // 멈춤). 인덱스를 key로 고정하면 같은 슬라이드 엘리먼트가 유지되고 WeekCard는 새 props로
            // 갱신만 된다.
            <VStack key={i} width={pageWidth > 0 ? pageWidth : '100%'} gap={4}>
              <WeekCard
                // WeekCard 자체는 weekStart로 키를 준다: 날짜가 바뀌어 같은 인덱스가 다른 주를
                // 가리키게 되면(자정을 넘김) "골라서 다시 짜기" 선택·에러 배너·"메뉴를 새로
                // 짰어요" 안내 같은 카드 내부 state가 새 주로 넘어가지 않고 깨끗이 초기화된다.
                // 바깥 VStack(슬라이드 래퍼)은 key={i}를 유지해 IntersectionObserver가 관찰하는
                // DOM 노드 자체는 안 바뀐다.
                key={weekStart}
                weekStart={weekStart}
                weekLabel={WEEK_LABELS[i]}
                today={today}
                hasFridge={hasFridge}
                onOpenMeal={(meal, when) => setOpenMeal({meal, when})}
              />
            </VStack>
          ))}
        </Carousel>
        <Center>
          <Pagination
            variant="dots"
            page={activeIndex + 1}
            totalPages={weekStarts.length}
            onChange={page => carouselHandleRef.current?.scrollTo(page - 1)}
            label="주 선택"
          />
        </Center>
      </VStack>

      <Button
        label={
          bulkFetchStatus
            ? `장보기 목록 레시피 불러오는 중 (${bulkFetchStatus.done}/${bulkFetchStatus.total})`
            : '장보기 목록'
        }
        variant="secondary"
        width="100%"
        icon={bulkFetchStatus ? <Spinner size="sm" /> : <Icon icon={ShoppingCartIcon} />}
        onClick={() => setIsShoppingListOpen(true)}
      />

      <Button
        label="할 일"
        variant="secondary"
        width="100%"
        icon={<Icon icon={ClipboardDocumentListIcon} />}
        onClick={() => setIsTodoOpen(true)}
      />

      <ShoppingListDialog
        isOpen={isShoppingListOpen}
        onOpenChange={setIsShoppingListOpen}
        weeks={shoppingWeeks}
      />
      <TodoDialog isOpen={isTodoOpen} onOpenChange={setIsTodoOpen} />
      <RecipeDialog open={openMeal} onClose={() => setOpenMeal(null)} />
      <NoIngredientsDialog
        isOpen={isNoIngredientsOpen}
        onOpenChange={setIsNoIngredientsOpen}
        actionLabel="재료 추가하러 가기"
        onAction={() => router.push('/ingredients')}
      />
    </VStack>
  );
}

function WeekCard({
  weekStart,
  weekLabel,
  today,
  hasFridge,
  onOpenMeal,
}: {
  weekStart: string;
  weekLabel: string;
  today: string | null;
  hasFridge: () => boolean;
  onOpenMeal: (meal: Meal, when: string) => void;
}) {
  const plan = useMealPlan(weekStart);
  const {generate, regenerate, isGenerating, error} = useGenerateMealPlan();

  // 고른 끼니만 다시 짜기
  const [isSelecting, setIsSelecting] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [lastReplaced, setLastReplaced] = useState<string[]>([]);

  const handleGenerate = async () => {
    if (!hasFridge()) return;
    setLastReplaced([]);
    await generate(weekStart);
  };

  const toggle = (key: string, isOn: boolean) =>
    setSelected(prev => {
      const next = new Set(prev);
      if (isOn) next.add(key);
      else next.delete(key);
      return next;
    });

  const exitSelecting = () => {
    setIsSelecting(false);
    setSelected(new Set());
  };

  const handleRegenerateSelected = async () => {
    if (selected.size === 0 || !hasFridge()) return;
    const targets: MealTarget[] = [...selected].map(key => {
      const [weekday, slot] = key.split('|');
      return {weekday: weekday as Weekday, slot: slot as SlotKey};
    });
    if (await regenerate(targets, weekStart)) {
      setLastReplaced(targets.map(t => `${t.weekday} ${SLOT_LABEL[t.slot]}`));
      exitSelecting();
    }
  };

  const week = plan?.days ?? buildSampleWeek(weekStart);
  const first = week[0];
  const last = week[week.length - 1];
  const [, firstMonth, firstDay] = first.date.split('-').map(Number);
  const [, lastMonth, lastDay] = last.date.split('-').map(Number);
  const range =
    firstMonth === lastMonth
      ? `${firstMonth}월 ${firstDay}일 – ${lastDay}일`
      : `${firstMonth}월 ${firstDay}일 – ${lastMonth}월 ${lastDay}일`;

  const regenerateSelectedButton = (
    <Button
      label={selected.size > 0 ? `선택한 ${selected.size}끼 다시 짜기` : '다시 짤 끼니를 골라 주세요'}
      variant="primary"
      width="100%"
      icon={<Icon icon={SparklesIcon} />}
      onClick={handleRegenerateSelected}
      isDisabled={selected.size === 0}
      isLoading={isGenerating}
    />
  );

  return (
    <VStack gap={4}>
      <VStack gap={1}>
        <Text type="label" color="secondary">
          {weekLabel}
        </Text>
        <Heading level={2}>{range}</Heading>
        <Text type="supporting">
          {week.length}일 · 아침/저녁 {week.length * MEAL_SLOTS.length}끼
        </Text>
      </VStack>

      {plan ? (
        <Banner
          status="success"
          title={`AI가 짠 식단 · ${formatCreatedAt(plan.createdAt)}`}
          description={plan.tip}
        />
      ) : (
        <Banner
          status="info"
          title="샘플 식단이에요"
          description="재료 관리에서 재료를 확인하고 AI로 이 주 식단을 짜 보세요."
        />
      )}

      {plan && plan.warnings.length > 0 && (
        <Banner
          status="warning"
          title="못 먹는 재료가 들어간 것 같아요"
          description={`${plan.warnings.join(' / ')} — 해당 끼니를 골라 다시 짜 보세요.`}
        />
      )}

      <VStack gap={2}>
        {isSelecting ? (
          <>
            <Text type="supporting">
              바꾸고 싶은 끼니를 눌러 고르세요. 고른 끼니만 새 메뉴로 바뀌고 나머지는 그대로예요.
            </Text>
            <HStack gap={2}>
              <StackItem size="fill">{regenerateSelectedButton}</StackItem>
              <Button label="취소" variant="ghost" onClick={exitSelecting} isDisabled={isGenerating} />
            </HStack>
          </>
        ) : plan ? (
          <Grid columns={2} gap={2}>
            <Button
              label="골라서 다시 짜기"
              variant="primary"
              width="100%"
              icon={<Icon icon={CursorArrowRaysIcon} />}
              onClick={() => {
                setLastReplaced([]);
                setIsSelecting(true);
              }}
              isDisabled={isGenerating}
            />
            <Button
              label="전체 다시 짜기"
              variant="secondary"
              width="100%"
              icon={<Icon icon={ArrowPathIcon} />}
              onClick={handleGenerate}
              isLoading={isGenerating}
            />
          </Grid>
        ) : (
          <Button
            label={`AI로 ${weekLabel} 식단 짜기`}
            variant="primary"
            width="100%"
            icon={<Icon icon={SparklesIcon} />}
            onClick={handleGenerate}
            isLoading={isGenerating}
          />
        )}
        {isGenerating && (
          <Text type="supporting" justify="center">
            AI가 식단을 짜고 있어요. 30초~1분 정도 걸릴 수 있어요.
          </Text>
        )}
        {!isGenerating && lastReplaced.length > 0 && (
          <Text type="supporting" justify="center">
            {lastReplaced.join(', ')} 메뉴를 새로 짰어요.
          </Text>
        )}
        {error && <Banner status="error" title="식단을 짜지 못했어요" description={error} />}
      </VStack>

      <VStack gap={2}>
        <WeekColumnHeader />
        {week.map(day => (
          <DayRow
            key={day.date}
            day={day}
            isToday={day.date === today}
            onOpenMeal={(slot, slotLabel) => onOpenMeal(day[slot], `${day.weekday}요일 ${slotLabel}`)}
            selection={
              isSelecting
                ? {
                    isSelected: slot => selected.has(targetKey(day.weekday, slot)),
                    onToggle: (slot, isOn) => toggle(targetKey(day.weekday, slot), isOn),
                    isDisabled: isGenerating,
                  }
                : undefined
            }
          />
        ))}
      </VStack>

      {/* 아래까지 내려가며 고른 경우를 위해 맨 아래에도 같은 버튼 */}
      {isSelecting && regenerateSelectedButton}
    </VStack>
  );
}

/** 그리드 열 제목: (요일) | 아침 | 저녁 */
function WeekColumnHeader() {
  return (
    <HStack gap={3} paddingInline={3} vAlign="center">
      <VStack width={DAY_COLUMN_WIDTH}>
        <Text type="label" color="secondary">
          요일
        </Text>
      </VStack>
      <StackItem size="fill">
        <Grid columns={2} gap={3}>
          {MEAL_SLOTS.map(slot => (
            <HStack key={slot.key} gap={1} vAlign="center">
              <Icon icon={SLOT_ICON[slot.key]} size="sm" color="secondary" />
              <Text type="label" color="secondary">
                {slot.label}
              </Text>
            </HStack>
          ))}
        </Grid>
      </StackItem>
    </HStack>
  );
}

type Selection = {
  isSelected: (slot: SlotKey) => boolean;
  onToggle: (slot: SlotKey, isOn: boolean) => void;
  isDisabled: boolean;
};

function DayRow({
  day,
  isToday,
  selection,
  onOpenMeal,
}: {
  day: DayPlan;
  isToday: boolean;
  selection?: Selection;
  onOpenMeal: (slot: SlotKey, slotLabel: string) => void;
}) {
  return (
    <Card padding={3} variant={isToday ? 'yellow' : 'default'} aria-current={isToday ? 'date' : undefined}>
      <HStack gap={3}>
        <VStack width={DAY_COLUMN_WIDTH} gap={0.5} hAlign="start">
          <Text type="large" weight="bold">
            {day.weekday}
          </Text>
          <Text type="supporting" hasTabularNumbers>
            {formatMonthDay(day.date)}
          </Text>
          {isToday && (
            <Text type="supporting" weight="bold" color="primary">
              오늘
            </Text>
          )}
        </VStack>
        <StackItem size="fill">
          <Grid columns={2} gap={2}>
            {MEAL_SLOTS.map(slot =>
              selection ? (
                <SelectableCard
                  key={slot.key}
                  label={`${day.weekday} ${slot.label}: ${day[slot.key].menu}`}
                  isSelected={selection.isSelected(slot.key)}
                  onChange={isOn => selection.onToggle(slot.key, isOn)}
                  isDisabled={selection.isDisabled}
                  variant="transparent"
                  padding={2}>
                  <MealCell meal={day[slot.key]} slotLabel={slot.label} />
                </SelectableCard>
              ) : (
                <ClickableCard
                  key={slot.key}
                  label={`${day.weekday} ${slot.label} ${day[slot.key].menu} 레시피 보기`}
                  onClick={() => onOpenMeal(slot.key, slot.label)}
                  variant="transparent"
                  padding={2}>
                  <MealCell meal={day[slot.key]} slotLabel={slot.label} />
                </ClickableCard>
              ),
            )}
          </Grid>
        </StackItem>
      </HStack>
    </Card>
  );
}

function MealCell({meal, slotLabel}: {meal: Meal; slotLabel: string}) {
  const isChecked = useIsRecipeCached(meal);
  return (
    <VStack gap={1} aria-label={`${slotLabel}: ${meal.menu}${isChecked ? ' (레시피 확인함)' : ''}`}>
      <HStack gap={1} vAlign="center">
        <Text type="body" weight="semibold" textWrap="pretty">
          {meal.menu}
        </Text>
        {isChecked && <Icon icon={CheckCircleIcon} size="sm" color="success" label="레시피 확인함" />}
      </HStack>
      <Text type="supporting" textWrap="pretty">
        {meal.sides.join(' · ')}
      </Text>
    </VStack>
  );
}

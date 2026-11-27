'use client';

import {useEffect, useRef, useState, useSyncExternalStore, type ReactNode} from 'react';
import {Center} from '@astryxdesign/core/Center';
import {VStack} from '@astryxdesign/core/VStack';
import {Card} from '@astryxdesign/core/Card';
import {Heading} from '@astryxdesign/core/Heading';
import {Text} from '@astryxdesign/core/Text';
import {Button} from '@astryxdesign/core/Button';
import {TextInput} from '@astryxdesign/core/TextInput';
import {SegmentedControl, SegmentedControlItem} from '@astryxdesign/core/SegmentedControl';
import {Spinner} from '@astryxdesign/core/Spinner';
import {Banner} from '@astryxdesign/core/Banner';
import {AlertDialog} from '@astryxdesign/core/AlertDialog';

import {getHouseholdCode, householdFetch, setHouseholdCode} from '@/lib/household-client';
import {retryBootstrap, startHouseholdSync, useBootstrapStatus} from '@/lib/household-bootstrap';
import {normalizeHouseholdCode} from '@/lib/household-code';
import {parseSettings} from '@/lib/prompt';
import {SAMPLE_AVOID, SAMPLE_FRIDGE} from '@/lib/sample-data';
import {DEFAULT_PANTRY, type Ingredients} from '@/lib/ingredients';
import type {GeneratedPlan} from '@/lib/meal-plan';
import type {Weekday} from '@/lib/meal-plan-schema';
import type {ReferenceRecipeEntry} from '@/lib/reference-recipe';
import type {CachedRecipe} from '@/lib/recipe';
import type {HouseholdImportRequest, HouseholdMealPlanBody} from '@/lib/household-schema';

// 서버 동기화로 바뀌기 전(lib/local-store.ts 시절)에 이 기기의 localStorage에 쌓인 데이터의 키.
// 이제 각 스토어는 서버가 원본이라 더 이상 이 키들에 쓰지 않지만, 예전부터 쓰던 기기에는 여전히
// 남아 있을 수 있어서 "새로 시작하기"로 새 household를 만들 때 한 번만 읽어 가져온다.
const SETTINGS_KEY = 'eunbin-meal:settings:v1';
const INGREDIENTS_KEY = 'eunbin-meal:ingredients:v1';
const MEAL_PLAN_KEY = 'eunbin-meal:meal-plan:v1';
const REFERENCE_RECIPES_KEY = 'eunbin-meal:reference-recipes:v1';
const RECIPES_KEY = 'eunbin-meal:recipes:v1';
const LEGACY_KEYS = [SETTINGS_KEY, INGREDIENTS_KEY, MEAL_PLAN_KEY, REFERENCE_RECIPES_KEY, RECIPES_KEY];

function hasRawKey(key: string): boolean {
  try {
    return localStorage.getItem(key) !== null;
  } catch {
    return false;
  }
}

/** 5개 키 중 단 하나도 기기에 쓰여 있지 않으면(완전히 새 기기) 가져올 게 없다고 바로 판단한다.
 *  파싱된 값을 DEFAULT_* 상수와 비교하는 방식은 쓰지 않는다 — 예를 들어 parseSettings(null)의
 *  birthDate는 null인데 DEFAULT_SETTINGS.birthDate는 '2025-03-15'(샘플 값)라서, 키가 전혀 없는
 *  새 기기에서도 "기본값과 다르다"고 잘못 판정해 매번 불필요한 import가 발생했었다. */
function hasAnyLegacyData(): boolean {
  return LEGACY_KEYS.some(hasRawKey);
}

function readJson(key: string): unknown {
  try {
    const raw = localStorage.getItem(key);
    return raw === null ? null : JSON.parse(raw);
  } catch {
    return null;
  }
}

function parseIngredients(raw: unknown): Ingredients {
  const data = (raw ?? {}) as Partial<Ingredients>;
  const strings = (value: unknown, fallback: string[]) =>
    Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : fallback;
  return {
    fridge: strings(data.fridge, SAMPLE_FRIDGE),
    avoid: strings(data.avoid, SAMPLE_AVOID),
    pantry: strings(data.pantry, DEFAULT_PANTRY),
  };
}

function parseMealPlan(raw: unknown): GeneratedPlan | null {
  const data = raw as GeneratedPlan | null;
  return data && Array.isArray(data.days) && data.days.length === 7 ? data : null;
}

/** GeneratedPlan.days[].weekday는 저장 당시 실제로는 항상 Weekday 값이지만 string으로 타입이
 *  풀려 있다 — household-import 스키마가 기대하는 모양으로 좁혀 준다(서버가 어차피 zod로 검증) */
function toHouseholdMealPlan(plan: GeneratedPlan | null): HouseholdMealPlanBody | null {
  if (!plan) return null;
  return {
    ...plan,
    days: plan.days.map(day => ({...day, weekday: day.weekday as Weekday})),
  };
}

function parseReferenceRecipes(raw: unknown): Record<string, ReferenceRecipeEntry> {
  return raw && typeof raw === 'object' ? (raw as Record<string, ReferenceRecipeEntry>) : {};
}

function parseRecipeCache(raw: unknown): Record<string, CachedRecipe> {
  return raw && typeof raw === 'object' ? (raw as Record<string, CachedRecipe>) : {};
}

/** 재료 목록을 서버 상한에 맞춘다: 항목 수는 max개까지, 각 항목은 40자까지 */
function clampItems(items: string[], max: number): string[] {
  return items.slice(0, max).map(item => item.slice(0, 40));
}

/**
 * 이 기기에 (서버 동기화 이전 시절의) 기존 데이터가 남아 있으면 household/import 요청 본문을
 * 만들어 돌려주고, 전부 기본값/빈 상태면 null을 돌려준다(가져오기 생략).
 */
function buildImportPayload(): HouseholdImportRequest | null {
  if (!hasAnyLegacyData()) return null;

  const settings = parseSettings(readJson(SETTINGS_KEY));
  const ingredients = parseIngredients(readJson(INGREDIENTS_KEY));
  const mealPlan = parseMealPlan(readJson(MEAL_PLAN_KEY));
  const referenceRecipes = Object.values(parseReferenceRecipes(readJson(REFERENCE_RECIPES_KEY)));
  const recipeCache = parseRecipeCache(readJson(RECIPES_KEY));

  // 가져오기는 전부-아니면-전무라(서버 zod 검증에서 필드 하나만 넘쳐도 전체가 400), 오래 쓰면서
  // 자연스럽게 길어졌을 가능성이 큰 필드는 서버 상한(lib/household-schema.ts)에 맞춰 미리 잘라 보낸다.
  return {
    settings: {
      childName: settings.childName.slice(0, 40),
      birthDate: settings.birthDate,
      conditions: settings.conditions.slice(0, 30).map(({id, label}) => ({id, label})),
      extraNote: settings.extraNote.slice(0, 300),
    },
    ingredients: {
      fridge: clampItems(ingredients.fridge, 80),
      avoid: clampItems(ingredients.avoid, 40),
      pantry: clampItems(ingredients.pantry, 60),
    },
    mealPlan: toHouseholdMealPlan(mealPlan),
    referenceRecipes: referenceRecipes.map(entry => ({
      sourceType: entry.sourceType,
      sourceText: entry.sourceText,
      sourceUrl: entry.sourceUrl,
      imageDataUrls: entry.imageDataUrls,
      userNote: entry.userNote,
      extracted: entry.extracted,
      createdAt: entry.createdAt,
    })),
    recipeCache,
  };
}

// 구독할 외부 변화가 없는 값(이 컴포넌트가 setHouseholdCode로 바꾸는 시점은 직접 React 상태로
// 따로 들고 있다)이라, lib/recipe.ts의 useIsClient와 같은 패턴으로 "아직 하이드레이션 전"과
// "브라우저에서 읽은 값"을 구분한다 — effect 안에서 setState를 호출하지 않기 위함.
const noSubscription = () => () => {};

/** undefined=아직 서버 렌더/하이드레이션 전이라 모름, null=코드 없음, string=이 기기의 코드 */
function useStoredHouseholdCode(): string | null | undefined {
  return useSyncExternalStore(noSubscription, getHouseholdCode, () => undefined);
}

function toMessage(e: unknown, fallback: string): string {
  if (e instanceof TypeError) return '네트워크 오류가 발생했어요. 연결을 확인해 주세요.';
  return e instanceof Error ? e.message : fallback;
}

function LoadingScreen() {
  return (
    <Center axis="both" height="100%" padding={6}>
      <Spinner size="xl" label="불러오는 중이에요..." />
    </Center>
  );
}

function BootstrapErrorScreen() {
  return (
    <Center axis="both" height="100%" padding={6}>
      <Card padding={6} maxWidth={420} width="100%">
        <VStack gap={4} hAlign="center">
          <Banner
            status="error"
            title="데이터를 불러오지 못했어요"
            description="네트워크 상태를 확인한 뒤 다시 시도해 주세요."
            container="card"
            collapsible={false}
          />
          <Button label="다시 시도" variant="primary" size="lg" onClick={retryBootstrap} />
        </VStack>
      </Card>
    </Center>
  );
}

type OnReady = (code: string, didImportFail?: boolean) => void;

function OnboardingScreen({onReady}: {onReady: OnReady}) {
  const [mode, setMode] = useState<'create' | 'join'>('create');

  const [isCreating, setIsCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const [codeInput, setCodeInput] = useState('');
  const [isJoining, setIsJoining] = useState(false);
  const [joinError, setJoinError] = useState<string | null>(null);
  // 이 기기에 예전 데이터가 있을 때 "기존 코드로 참여하기"를 누르면, 그 데이터 대신 가족 데이터를
  // 보여주게 된다는 걸 먼저 확인받는다(참여 시엔 예전 데이터를 가져오지 않는다).
  const [isJoinConfirmOpen, setIsJoinConfirmOpen] = useState(false);

  async function handleCreate() {
    setCreateError(null);
    setIsCreating(true);
    try {
      const res = await fetch('/api/household', {method: 'POST'});
      const data = (await res.json().catch(() => null)) as {ok: true; code: string} | {ok: false; error?: string} | null;
      if (!data || !data.ok) throw new Error(data?.error ?? `가족 코드를 만들지 못했어요 (${res.status}).`);
      const newCode = data.code;
      setHouseholdCode(newCode);

      const importPayload = buildImportPayload();
      let didImportFail = false;
      if (importPayload) {
        try {
          const importRes = await householdFetch('/api/household/import', {
            method: 'POST',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify(importPayload),
          });
          if (!importRes.ok) {
            console.error('[household] 기존 데이터 가져오기 실패', importRes.status);
            didImportFail = true;
          }
        } catch (e) {
          // 가져오기가 실패해도 새 가족 코드 자체는 이미 만들어졌으니, 빈 상태로라도 계속 진행한다
          // (대신 didImportFail을 true로 넘겨 ready 화면에서 사용자에게 배너로 알린다).
          console.error('[household] 기존 데이터 가져오기 실패', e);
          didImportFail = true;
        }
      }

      onReady(newCode, didImportFail);
    } catch (e) {
      setCreateError(toMessage(e, '가족 코드를 만들지 못했어요.'));
    } finally {
      setIsCreating(false);
    }
  }

  function handleJoin() {
    const normalized = normalizeHouseholdCode(codeInput);
    if (!normalized) {
      setJoinError('가족 코드를 입력해 주세요.');
      return;
    }
    setJoinError(null);
    if (hasAnyLegacyData()) {
      setIsJoinConfirmOpen(true);
      return;
    }
    void join(normalized);
  }

  function handleConfirmJoin() {
    setIsJoinConfirmOpen(false);
    const normalized = normalizeHouseholdCode(codeInput);
    if (normalized) void join(normalized);
  }

  async function join(normalized: string) {
    setIsJoining(true);
    try {
      const res = await fetch('/api/household/join', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({code: normalized}),
      });
      const data = (await res.json().catch(() => null)) as {ok: true; code: string} | {ok: false; error?: string} | null;
      if (!data || !data.ok) throw new Error(data?.error ?? `코드를 찾을 수 없어요 (${res.status}).`);
      setHouseholdCode(data.code);
      onReady(data.code);
    } catch (e) {
      setJoinError(toMessage(e, '코드를 확인하지 못했어요.'));
    } finally {
      setIsJoining(false);
    }
  }

  return (
    <Center axis="both" height="100%" padding={6}>
      <VStack gap={6} hAlign="center">
        <VStack gap={1} hAlign="center">
          <Heading level={1}>은빈이 식단에 오신 걸 환영해요</Heading>
          <Text type="body" color="secondary" size="sm">
            가족이 함께 쓰는 식단 앱이에요. 새로 시작하거나, 가족이 이미 쓰고 있는 코드로 참여해 주세요.
          </Text>
        </VStack>

        <Card padding={6} maxWidth={420} width="100%">
          <VStack gap={4} hAlign="stretch">
            <SegmentedControl value={mode} onChange={value => setMode(value as 'create' | 'join')} label="시작 방법" layout="fill">
              <SegmentedControlItem value="create" label="새로 시작하기" />
              <SegmentedControlItem value="join" label="기존 코드로 참여하기" />
            </SegmentedControl>

            {mode === 'create' ? (
              <VStack gap={3} hAlign="stretch">
                <Text type="body" color="secondary" size="sm">
                  새 가족 코드를 만들어요. 이 기기에 저장돼 있던 데이터가 있으면 함께 가져와요.
                </Text>
                {createError && <Banner status="error" title={createError} container="card" />}
                <Button
                  label="새로 시작하기"
                  variant="primary"
                  size="lg"
                  isLoading={isCreating}
                  onClick={handleCreate}
                />
              </VStack>
            ) : (
              <VStack gap={3} hAlign="stretch">
                <TextInput
                  label="가족 코드"
                  value={codeInput}
                  onChange={setCodeInput}
                  placeholder="예: AB12CD34E5"
                  size="lg"
                  hasAutoFocus
                  onEnter={handleJoin}
                  status={joinError ? {type: 'error', message: joinError} : undefined}
                />
                <Button
                  label="참여하기"
                  variant="primary"
                  size="lg"
                  isLoading={isJoining}
                  onClick={handleJoin}
                />
              </VStack>
            )}
          </VStack>
        </Card>
      </VStack>
      <AlertDialog
        isOpen={isJoinConfirmOpen}
        onOpenChange={setIsJoinConfirmOpen}
        title="가족 코드로 연결할까요?"
        description="이 기기에 저장된 데이터가 있어요. 가족 코드로 연결하면 이 데이터 대신 가족 데이터를 보여드려요. 계속할까요?"
        actionLabel="연결하기"
        actionVariant="primary"
        cancelLabel="취소"
        onAction={handleConfirmJoin}
      />
    </Center>
  );
}

/**
 * 앱 전체를 가족 코드 뒤에 가둔다. 코드가 없으면 온보딩 화면을, 코드는 있지만 부트스트랩이 끝나지
 * 않았으면 로딩/에러 화면을 보여주고, 부트스트랩이 끝난 뒤에만 children을 렌더한다.
 */
export function HouseholdGate({children}: {children: ReactNode}) {
  const bootstrapStatus = useBootstrapStatus();
  const storedCode = useStoredHouseholdCode();
  // 온보딩에서 막 만들었거나 참여한 코드. storedCode(하이드레이션 후 localStorage 값)보다 우선한다.
  const [newCode, setNewCode] = useState<string | null>(null);
  const code = newCode ?? storedCode;
  const syncStartedFor = useRef<string | null>(null);

  // "새로 시작하기"에서 가져오기(import)를 시도했는데 실패했으면, ready 화면에서 한 번 배너로
  // 알려 준다(조용히 데이터가 사라지지 않도록) — 재시도 수단은 없고, 닫으면 그만이다.
  const [importFailed, setImportFailed] = useState(false);

  function handleReady(readyCode: string, didImportFail?: boolean) {
    setNewCode(readyCode);
    if (didImportFail) setImportFailed(true);
  }

  // 코드가 "생긴" 시점(마운트 시 이미 있었거나, 온보딩에서 막 만들었거나)에 정확히 한 번만
  // startHouseholdSync를 호출한다. React Strict Mode가 이 effect를 두 번 실행해도
  // syncStartedFor로 같은 코드에 대해서는 다시 부르지 않는다.
  useEffect(() => {
    if (typeof code === 'string' && syncStartedFor.current !== code) {
      syncStartedFor.current = code;
      startHouseholdSync();
    }
  }, [code]);

  if (code === undefined) {
    // 아직 서버 렌더/하이드레이션 전이라 이 기기에 코드가 있는지 모른다.
    return <LoadingScreen />;
  }

  if (code === null) {
    return <OnboardingScreen onReady={handleReady} />;
  }

  if (bootstrapStatus === 'error') {
    return <BootstrapErrorScreen />;
  }

  if (bootstrapStatus !== 'ready') {
    return <LoadingScreen />;
  }

  return (
    <>
      {importFailed && (
        <Banner
          status="warning"
          title="예전 데이터를 가져오지 못했어요"
          description="이 기기에 저장돼 있던 데이터를 새 가족 코드로 옮기지 못했어요."
          container="section"
          isDismissable
          onDismiss={() => setImportFailed(false)}
        />
      )}
      {children}
    </>
  );
}

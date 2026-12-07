'use client';

import {useState, type ReactNode} from 'react';
import {BottomSheet} from '@astryxdesign/core/BottomSheet';
import {Dialog, DialogHeader} from '@astryxdesign/core/Dialog';
import {useMediaQuery} from '@astryxdesign/core/hooks';
import {VStack} from '@astryxdesign/core/VStack';
import {StackItem} from '@astryxdesign/core/Stack';
import {Heading} from '@astryxdesign/core/Heading';
import {Text} from '@astryxdesign/core/Text';
import {Divider} from '@astryxdesign/core/Divider';
import {Banner} from '@astryxdesign/core/Banner';
import {Button} from '@astryxdesign/core/Button';
import {Icon} from '@astryxdesign/core/Icon';
import {List, ListItem} from '@astryxdesign/core/List';
import {Tab, TabList} from '@astryxdesign/core/TabList';
import {
  DocumentTextIcon,
  PhotoIcon,
  LinkIcon,
  PlayCircleIcon,
  PlusIcon,
  TrashIcon,
} from '@heroicons/react/24/outline';
import {SHEET_QUERY} from '@/components/RecipeDialog';
import {AddReferenceRecipeDialog} from '@/components/AddReferenceRecipeDialog';
import {ReferenceRecipeDialog} from '@/components/ReferenceRecipeDialog';
import {useReferenceRecipes, type ReferenceRecipeEntry} from '@/lib/reference-recipe';
import {unlikeMenu, useLikedMenus, type LikedMenuEntry} from '@/lib/liked-menu';
import type {SourceType} from '@/lib/reference-recipe-schema';

const SOURCE_ICON: Record<SourceType, typeof DocumentTextIcon> = {
  text: DocumentTextIcon,
  image: PhotoIcon,
  link: LinkIcon,
  youtube: PlayCircleIcon,
};

type RecipesTab = 'reference' | 'liked';

export default function RecipesPage() {
  // 참고 레시피를 기본 탭으로 둔다 — 기존 사용자 동선(이 화면을 열면 바로 참고 레시피가 보이던 것)을 지킨다.
  const [tab, setTab] = useState<RecipesTab>('reference');

  return (
    <VStack gap={4}>
      <TabList value={tab} onChange={next => setTab(next as RecipesTab)} aria-label="레시피 모음" hasDivider>
        <Tab value="reference" label="참고 레시피" />
        <Tab value="liked" label="좋아하는 메뉴" />
      </TabList>
      {tab === 'reference' ? <ReferenceRecipesTab /> : <LikedMenusTab />}
    </VStack>
  );
}

function ReferenceRecipesTab() {
  const entries = useReferenceRecipes();
  const [isAddOpen, setIsAddOpen] = useState(false);
  const [openEntry, setOpenEntry] = useState<ReferenceRecipeEntry | null>(null);

  return (
    <VStack gap={4}>
      <Button
        label="레시피 추가"
        variant="primary"
        width="100%"
        icon={<Icon icon={PlusIcon} />}
        onClick={() => setIsAddOpen(true)}
      />

      {entries.length === 0 ? (
        <Banner
          status="info"
          title="저장된 참고 레시피가 없어요"
          description="글, 사진, 링크, 유튜브에서 레시피를 가져와 저장해 보세요."
        />
      ) : (
        <List
          header={
            <Text type="label" color="secondary">
              저장된 레시피 {entries.length}개
            </Text>
          }
          hasDividers
        >
          {entries.map(entry => (
            <ListItem
              key={entry.id}
              label={entry.extracted.title}
              description={entry.extracted.summary}
              startContent={<Icon icon={SOURCE_ICON[entry.sourceType]} />}
              onClick={() => setOpenEntry(entry)}
            />
          ))}
        </List>
      )}

      <AddReferenceRecipeDialog isOpen={isAddOpen} onOpenChange={setIsAddOpen} />
      <ReferenceRecipeDialog entry={openEntry} onClose={() => setOpenEntry(null)} />
    </VStack>
  );
}

function LikedMenusTab() {
  const entries = useLikedMenus();
  const [openEntry, setOpenEntry] = useState<LikedMenuEntry | null>(null);

  return (
    <VStack gap={4}>
      {entries.length === 0 ? (
        <Banner
          status="info"
          title="좋아하는 메뉴가 없어요"
          description="식단표에서 레시피를 열어 메뉴나 곁들임 옆 하트를 눌러 보세요."
        />
      ) : (
        <List
          header={
            <Text type="label" color="secondary">
              좋아하는 메뉴 {entries.length}개
            </Text>
          }
          hasDividers
        >
          {entries.map(entry => (
            <ListItem
              key={entry.itemKey}
              label={entry.name}
              description={entry.summary}
              onClick={() => setOpenEntry(entry)}
            />
          ))}
        </List>
      )}

      <LikedMenuDialog entry={openEntry} onClose={() => setOpenEntry(null)} />
    </VStack>
  );
}

/** 줄바꿈되는 목록 항목 (문자열 label은 한 줄로 잘리므로 Text로 감싼다) */
const wrap = (text: string) => <Text textWrap="pretty">{text}</Text>;

function Section({title, children}: {title: string; children: ReactNode}) {
  return (
    <VStack gap={2}>
      <Heading level={3}>{title}</Heading>
      {children}
    </VStack>
  );
}

function LikedMenuBody({entry, onClose}: {entry: LikedMenuEntry; onClose: () => void}) {
  const handleDelete = () => {
    unlikeMenu(entry.itemKey);
    onClose();
  };

  return (
    <VStack gap={4}>
      {/* 곁들임은 summary와 steps[0]이 같은 문장(RecipeDialog.tsx에서 side.howTo를 그대로 둘 다에
          넣음)이라, 요약 줄을 또 보여주면 "만드는 법"과 같은 문장이 두 번 나온다. 메인 메뉴만 보여준다. */}
      {entry.kind === 'main' && <Text>{entry.summary}</Text>}

      {entry.ingredients.length > 0 && (
        <Section title="재료">
          <List density="compact" hasDividers>
            {entry.ingredients.map((ingredient, i) => (
              <ListItem key={i} label={wrap(ingredient.name)} endContent={<Text type="supporting">{ingredient.amount}</Text>} />
            ))}
          </List>
        </Section>
      )}

      {entry.steps.length > 0 && (
        <Section title="만드는 법">
          <List listStyle="decimal" density="compact">
            {entry.steps.map((step, i) => (
              <ListItem key={i} label={wrap(step)} />
            ))}
          </List>
        </Section>
      )}

      <Divider />

      <Button label="좋아요 취소" variant="destructive" icon={<Icon icon={TrashIcon} />} onClick={handleDelete} />
    </VStack>
  );
}

function LikedMenuDialog({entry, onClose}: {entry: LikedMenuEntry | null; onClose: () => void}) {
  const useSheet = useMediaQuery(SHEET_QUERY);
  const isOpen = entry !== null;
  const onOpenChange = (next: boolean) => {
    if (!next) onClose();
  };

  const title = entry?.name ?? '좋아하는 메뉴';
  const body = entry ? <LikedMenuBody entry={entry} onClose={onClose} /> : null;

  if (useSheet) {
    return (
      <BottomSheet isOpen={isOpen} onOpenChange={onOpenChange} label={`${title} 상세`} height="tall">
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

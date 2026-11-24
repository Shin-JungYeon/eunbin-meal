'use client';

import {useState, type ReactNode} from 'react';
import {BottomSheet} from '@astryxdesign/core/BottomSheet';
import {Dialog, DialogHeader} from '@astryxdesign/core/Dialog';
import {useMediaQuery} from '@astryxdesign/core/hooks';
import {VStack} from '@astryxdesign/core/VStack';
import {HStack} from '@astryxdesign/core/HStack';
import {StackItem} from '@astryxdesign/core/Stack';
import {Heading} from '@astryxdesign/core/Heading';
import {Text} from '@astryxdesign/core/Text';
import {List, ListItem} from '@astryxdesign/core/List';
import {Divider} from '@astryxdesign/core/Divider';
import {Banner} from '@astryxdesign/core/Banner';
import {Button} from '@astryxdesign/core/Button';
import {Icon} from '@astryxdesign/core/Icon';
import {Thumbnail} from '@astryxdesign/core/Thumbnail';
import {ClickableCard} from '@astryxdesign/core/ClickableCard';
import {AlertDialog} from '@astryxdesign/core/AlertDialog';
import {TrashIcon} from '@heroicons/react/24/outline';
import {SHEET_QUERY} from '@/components/RecipeDialog';
import {deleteReferenceRecipe, type ReferenceRecipeEntry} from '@/lib/reference-recipe';

/** 줄바꿈되는 텍스트 (문자열 label은 한 줄로 잘리므로 Text로 감싼다) */
const wrap = (text: string) => <Text textWrap="pretty">{text}</Text>;

function Section({title, children}: {title: string; children: ReactNode}) {
  return (
    <VStack gap={2}>
      <Heading level={3}>{title}</Heading>
      {children}
    </VStack>
  );
}

/** 원본 자료: sourceType에 따라 사진 묶음 / 원문 텍스트 / 링크 중 하나를 보여준다 */
function SourceSection({entry}: {entry: ReferenceRecipeEntry}) {
  switch (entry.sourceType) {
    case 'image':
      return entry.imageDataUrls && entry.imageDataUrls.length > 0 ? (
        <Section title="원본 사진">
          <HStack gap={2} wrap="wrap">
            {entry.imageDataUrls.map((src, i) => (
              <Thumbnail key={i} src={src} label={`원본 사진 ${i + 1}`} alt={`원본 사진 ${i + 1}`} />
            ))}
          </HStack>
        </Section>
      ) : null;
    case 'text':
      return entry.sourceText ? <Section title="원본 글">{wrap(entry.sourceText)}</Section> : null;
    case 'link':
    case 'youtube':
      return entry.sourceUrl ? (
        <Section title="원본 링크">
          <ClickableCard label="원본 레시피 링크 열기" href={entry.sourceUrl} target="_blank" variant="muted">
            <Text textWrap="pretty">{entry.sourceUrl}</Text>
          </ClickableCard>
        </Section>
      ) : null;
    default:
      return null;
  }
}

function ReferenceRecipeBody({entry, onClose}: {entry: ReferenceRecipeEntry; onClose: () => void}) {
  const [isDeleteOpen, setIsDeleteOpen] = useState(false);
  const {extracted} = entry;

  const handleDelete = () => {
    deleteReferenceRecipe(entry.id);
    setIsDeleteOpen(false);
    onClose();
  };

  return (
    <VStack gap={4}>
      <Text>{extracted.summary}</Text>

      {extracted.mainIngredients.length > 0 && (
        <Section title="주요 재료">
          <List density="compact" hasDividers>
            {extracted.mainIngredients.map((ingredient, i) => (
              <ListItem key={i} label={wrap(ingredient)} />
            ))}
          </List>
        </Section>
      )}

      {extracted.steps.length > 0 && (
        <Section title="만드는 법">
          <List listStyle="decimal" density="compact">
            {extracted.steps.map((step, i) => (
              <ListItem key={i} label={wrap(step)} />
            ))}
          </List>
        </Section>
      )}

      {extracted.note.length > 0 && <Banner status="info" title="참고" description={extracted.note} />}

      {entry.userNote && (
        <Section title="내 메모">
          <Text type="supporting" textWrap="pretty">
            {entry.userNote}
          </Text>
        </Section>
      )}

      <SourceSection entry={entry} />

      <Divider />

      <Button
        label="참고 레시피 삭제"
        variant="destructive"
        icon={<Icon icon={TrashIcon} />}
        onClick={() => setIsDeleteOpen(true)}
      />
      <AlertDialog
        isOpen={isDeleteOpen}
        onOpenChange={setIsDeleteOpen}
        title="참고 레시피를 삭제할까요?"
        description="삭제하면 되돌릴 수 없어요."
        actionLabel="삭제"
        cancelLabel="취소"
        onAction={handleDelete}
      />
    </VStack>
  );
}

export function ReferenceRecipeDialog({
  entry,
  onClose,
}: {
  entry: ReferenceRecipeEntry | null;
  onClose: () => void;
}) {
  const useSheet = useMediaQuery(SHEET_QUERY);
  const isOpen = entry !== null;
  const onOpenChange = (next: boolean) => {
    if (!next) onClose();
  };

  const title = entry?.extracted.title || '참고 레시피';
  const body = entry ? <ReferenceRecipeBody entry={entry} onClose={onClose} /> : null;

  if (useSheet) {
    return (
      <BottomSheet isOpen={isOpen} onOpenChange={onOpenChange} label={`${title} 참고 레시피`} height="tall">
        <VStack gap={4}>
          <Heading level={2}>{title}</Heading>
          {body}
        </VStack>
      </BottomSheet>
    );
  }

  return (
    <Dialog isOpen={isOpen} onOpenChange={onOpenChange} width={520} maxHeight="85dvh">
      <DialogHeader title={title} onOpenChange={onOpenChange} />
      {/* 팝업 높이(maxHeight)를 넘는 긴 레시피는 본문만 스크롤 (제목은 고정) */}
      <StackItem size="fill" isScrollable>
        <VStack padding={4}>{body}</VStack>
      </StackItem>
    </Dialog>
  );
}

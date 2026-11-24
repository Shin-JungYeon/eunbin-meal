'use client';

import {useState} from 'react';
import {VStack} from '@astryxdesign/core/VStack';
import {Text} from '@astryxdesign/core/Text';
import {Banner} from '@astryxdesign/core/Banner';
import {Button} from '@astryxdesign/core/Button';
import {Icon} from '@astryxdesign/core/Icon';
import {List, ListItem} from '@astryxdesign/core/List';
import {
  DocumentTextIcon,
  PhotoIcon,
  LinkIcon,
  PlayCircleIcon,
  PlusIcon,
} from '@heroicons/react/24/outline';
import {AddReferenceRecipeDialog} from '@/components/AddReferenceRecipeDialog';
import {ReferenceRecipeDialog} from '@/components/ReferenceRecipeDialog';
import {useReferenceRecipes, type ReferenceRecipeEntry} from '@/lib/reference-recipe';
import type {SourceType} from '@/lib/reference-recipe-schema';

const SOURCE_ICON: Record<SourceType, typeof DocumentTextIcon> = {
  text: DocumentTextIcon,
  image: PhotoIcon,
  link: LinkIcon,
  youtube: PlayCircleIcon,
};

export default function ReferenceRecipesPage() {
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

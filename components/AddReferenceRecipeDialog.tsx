'use client';

import {useEffect, useMemo, useState} from 'react';
import {Dialog, DialogHeader} from '@astryxdesign/core/Dialog';
import {VStack} from '@astryxdesign/core/VStack';
import {HStack} from '@astryxdesign/core/HStack';
import {StackItem} from '@astryxdesign/core/Stack';
import {SegmentedControl, SegmentedControlItem} from '@astryxdesign/core/SegmentedControl';
import {TextArea} from '@astryxdesign/core/TextArea';
import {TextInput} from '@astryxdesign/core/TextInput';
import {FileInput} from '@astryxdesign/core/FileInput';
import {Thumbnail} from '@astryxdesign/core/Thumbnail';
import {Button} from '@astryxdesign/core/Button';
import {Banner} from '@astryxdesign/core/Banner';
import {Spinner} from '@astryxdesign/core/Spinner';
import {Center} from '@astryxdesign/core/Center';
import {Text} from '@astryxdesign/core/Text';
import {addReferenceRecipe} from '@/lib/reference-recipe';
import {resizeImageToDataUrl} from '@/lib/image-resize';
import {SOURCE_TYPES, type SourceType, type ReferenceRecipeRequest} from '@/lib/reference-recipe-schema';

const SOURCE_LABELS: Record<SourceType, string> = {
  text: '텍스트',
  image: '사진',
  link: '링크',
  youtube: '유튜브',
};

const MAX_IMAGES = 4;
const WAITING_TEXT =
  '닫지 말고 기다려 주세요. AI가 레시피를 정리하고 있어요. 최대 1분 정도 걸릴 수 있어요.';

type Props = {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  onAdded?: () => void;
};

/** 선택된 이미지들의 미리보기 URL을 만들고, 선택이 바뀌거나 언마운트되면 정리한다 */
function useImagePreviewUrls(files: File[]): string[] {
  const urls = useMemo(() => files.map(file => URL.createObjectURL(file)), [files]);

  useEffect(() => {
    return () => urls.forEach(url => URL.revokeObjectURL(url));
  }, [urls]);

  return urls;
}

/** 현재 선택된 소스 타입에 맞는 요청 본문을 만든다 (이미지는 업로드 전 리사이즈까지 끝낸다) */
async function buildRequest(
  sourceType: SourceType,
  fields: {text: string; images: File[]; url: string; note: string},
): Promise<ReferenceRecipeRequest> {
  const note = fields.note.trim() || undefined;
  switch (sourceType) {
    case 'text':
      return {sourceType: 'text', text: fields.text.trim()};
    case 'image': {
      const imageDataUrls = await Promise.all(
        fields.images.map(file => resizeImageToDataUrl(file, 1024, 0.75)),
      );
      return {sourceType: 'image', imageDataUrls, note};
    }
    case 'link':
      return {sourceType: 'link', url: fields.url.trim(), note};
    case 'youtube':
      return {sourceType: 'youtube', url: fields.url.trim(), note};
  }
}

export function AddReferenceRecipeDialog({isOpen, onOpenChange, onAdded}: Props) {
  const [sourceType, setSourceType] = useState<SourceType>('text');
  const [text, setText] = useState('');
  const [images, setImages] = useState<File[]>([]);
  const [url, setUrl] = useState('');
  const [note, setNote] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const imageUrls = useImagePreviewUrls(images);

  // 소스 타입이 바뀌면 링크/유튜브/사진 탭이 공유하는 url, note를 비워 이전 탭 값이 새 탭으로 섞여 들어가지 않게 한다
  const handleSourceTypeChange = (next: SourceType) => {
    setSourceType(next);
    setUrl('');
    setNote('');
  };

  const resetFields = () => {
    setSourceType('text');
    setText('');
    setImages([]);
    setUrl('');
    setNote('');
    setError(null);
  };

  // 제출 중에는 배경/Esc로 닫지 못하게 막는다 (완료될 때까지 기다리는 블로킹 방식)
  const handleOpenChange = (next: boolean) => {
    if (isSubmitting) return;
    if (!next) resetFields();
    onOpenChange(next);
  };

  const isRequiredFilled =
    sourceType === 'text'
      ? text.trim().length > 0
      : sourceType === 'image'
        ? images.length > 0
        : url.trim().length > 0;

  const handleSubmit = async () => {
    if (!isRequiredFilled || isSubmitting) return;
    setIsSubmitting(true);
    setError(null);
    try {
      const input = await buildRequest(sourceType, {text, images, url, note});
      await addReferenceRecipe(input);
      setIsSubmitting(false);
      resetFields();
      onAdded?.();
      onOpenChange(false);
    } catch (e) {
      setIsSubmitting(false);
      setError(e instanceof Error ? e.message : '참고 레시피를 가져오지 못했어요.');
    }
  };

  return (
    <Dialog
      isOpen={isOpen}
      onOpenChange={handleOpenChange}
      width={480}
      maxHeight="85dvh"
      purpose={isSubmitting ? 'required' : 'form'}
    >
      <DialogHeader
        title="참고 레시피 추가"
        onOpenChange={isSubmitting ? undefined : handleOpenChange}
      />
      <StackItem size="fill" isScrollable>
        <VStack padding={4} gap={4}>
          {isSubmitting ? (
            <Center>
              <VStack gap={2} hAlign="center" paddingBlock={8}>
                <Spinner size="xl" />
                <Text type="supporting" justify="center">
                  {WAITING_TEXT}
                </Text>
              </VStack>
            </Center>
          ) : (
            <>
              <SegmentedControl
                label="참고 레시피 소스"
                value={sourceType}
                onChange={value => handleSourceTypeChange(value as SourceType)}
                layout="fill"
              >
                {SOURCE_TYPES.map(type => (
                  <SegmentedControlItem key={type} value={type} label={SOURCE_LABELS[type]} />
                ))}
              </SegmentedControl>

              {sourceType === 'text' && (
                <TextArea
                  label="레시피 내용"
                  value={text}
                  onChange={setText}
                  placeholder="레시피 내용을 적어주세요"
                  rows={6}
                  maxLength={4000}
                  isRequired
                />
              )}

              {sourceType === 'image' && (
                <VStack gap={3}>
                  <FileInput
                    label="사진 선택"
                    isMultiple
                    accept="image/*"
                    maxFiles={MAX_IMAGES}
                    value={images}
                    onChange={files =>
                      setImages(Array.isArray(files) ? files : files ? [files] : [])
                    }
                    description={`최대 ${MAX_IMAGES}장까지 선택할 수 있어요`}
                    isRequired
                  />
                  {images.length > 0 && (
                    <HStack gap={2} wrap="wrap">
                      {images.map((file, i) => (
                        <Thumbnail
                          key={`${file.name}-${file.size}-${i}`}
                          src={imageUrls[i]}
                          alt={file.name}
                          label={file.name}
                          onRemove={() => setImages(images.filter((_, idx) => idx !== i))}
                        />
                      ))}
                    </HStack>
                  )}
                  <TextArea
                    label="메모"
                    value={note}
                    onChange={setNote}
                    placeholder="메모를 적어주세요 (선택)"
                    rows={2}
                    maxLength={300}
                    isOptional
                  />
                </VStack>
              )}

              {sourceType === 'link' && (
                <VStack gap={3}>
                  <TextInput
                    label="레시피 링크"
                    type="url"
                    value={url}
                    onChange={setUrl}
                    placeholder="https://..."
                    hasClear
                    width="100%"
                    isRequired
                  />
                  <TextArea
                    label="메모"
                    value={note}
                    onChange={setNote}
                    placeholder="메모를 적어주세요 (선택)"
                    rows={2}
                    maxLength={300}
                    isOptional
                  />
                </VStack>
              )}

              {sourceType === 'youtube' && (
                <VStack gap={3}>
                  <TextInput
                    label="유튜브 링크"
                    type="url"
                    value={url}
                    onChange={setUrl}
                    placeholder="https://..."
                    hasClear
                    width="100%"
                    isRequired
                  />
                  <TextArea
                    label="메모"
                    value={note}
                    onChange={setNote}
                    placeholder="메모를 적어주세요 (선택)"
                    rows={2}
                    maxLength={300}
                    isOptional
                  />
                </VStack>
              )}

              {error && (
                <Banner status="error" title="참고 레시피를 추가하지 못했어요" description={error} />
              )}

              <Button
                label="추가하기"
                variant="primary"
                onClick={handleSubmit}
                isDisabled={!isRequiredFilled}
              />
            </>
          )}
        </VStack>
      </StackItem>
    </Dialog>
  );
}

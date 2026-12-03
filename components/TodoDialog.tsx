'use client';

import {useRef, useState} from 'react';
import {BottomSheet} from '@astryxdesign/core/BottomSheet';
import {Dialog, DialogHeader} from '@astryxdesign/core/Dialog';
import {useMediaQuery} from '@astryxdesign/core/hooks';
import {VStack} from '@astryxdesign/core/VStack';
import {HStack} from '@astryxdesign/core/HStack';
import {StackItem} from '@astryxdesign/core/Stack';
import {Heading} from '@astryxdesign/core/Heading';
import {Text} from '@astryxdesign/core/Text';
import {List, ListItem} from '@astryxdesign/core/List';
import {CheckboxInput} from '@astryxdesign/core/CheckboxInput';
import {TextInput} from '@astryxdesign/core/TextInput';
import {DateInput} from '@astryxdesign/core/DateInput';
import {Switch} from '@astryxdesign/core/Switch';
import {Button} from '@astryxdesign/core/Button';
import {IconButton} from '@astryxdesign/core/IconButton';
import {Banner} from '@astryxdesign/core/Banner';
import {Icon} from '@astryxdesign/core/Icon';
import type {ISODateString} from '@astryxdesign/core/utils';
import {TrashIcon, PencilSquareIcon, CheckIcon, XMarkIcon} from '@heroicons/react/24/outline';
import {SHEET_QUERY} from '@/components/RecipeDialog';
import {addTodo, deleteTodo, toggleTodo, updateDueDate, useAllTodosSorted, type TodoEntry} from '@/lib/todo';
import {toLocalIso, useTodayIso} from '@/lib/date';

const asISODate = (value: string) => value as ISODateString;

function formatMonthDay(iso: string) {
  const [, m, d] = iso.split('-').map(Number);
  return `${m}.${d}`;
}

const TITLE = '할 일 목록';

export function TodoDialog({
  isOpen,
  onOpenChange,
}: {
  isOpen: boolean;
  onOpenChange: (next: boolean) => void;
}) {
  const useSheet = useMediaQuery(SHEET_QUERY);
  const body = isOpen ? <TodoDialogBody /> : null;

  if (useSheet) {
    return (
      <BottomSheet isOpen={isOpen} onOpenChange={onOpenChange} label={TITLE} height="tall">
        <VStack gap={4}>
          <Heading level={2}>{TITLE}</Heading>
          {body}
        </VStack>
      </BottomSheet>
    );
  }

  return (
    <Dialog isOpen={isOpen} onOpenChange={onOpenChange} width={480} maxHeight="85dvh">
      <DialogHeader title={TITLE} onOpenChange={onOpenChange} />
      <StackItem size="fill" isScrollable>
        <VStack padding={4} gap={4}>
          {body}
        </VStack>
      </StackItem>
    </Dialog>
  );
}

function TodoDialogBody() {
  const today = useTodayIso() ?? toLocalIso(new Date());
  const [text, setText] = useState('');
  const [dueDate, setDueDate] = useState(today);
  const [includeDone, setIncludeDone] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const entries = useAllTodosSorted(includeDone);

  const handleSubmit = async () => {
    if (text.trim().length === 0 || isSubmitting) return;
    setIsSubmitting(true);
    setError(null);
    try {
      await addTodo({dueDate, text: text.trim()});
      setText('');
      setDueDate(today);
    } catch (e) {
      setError(e instanceof Error ? e.message : '할 일을 추가하지 못했어요.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <VStack gap={4}>
      <VStack gap={3}>
        <TextInput label="할 일" value={text} onChange={setText} isRequired />
        <DateInput
          label="해야 할 날짜"
          value={asISODate(dueDate)}
          onChange={value => value && setDueDate(value)}
          min={asISODate(today)}
        />
        {error && <Banner status="error" title="할 일을 추가하지 못했어요" description={error} />}
        <Button
          label="추가"
          variant="primary"
          onClick={handleSubmit}
          isDisabled={text.trim().length === 0}
          isLoading={isSubmitting}
        />
      </VStack>

      <Switch label="완료한 항목도 보기" value={includeDone} onChange={setIncludeDone} />

      {entries.length > 0 ? (
        <List density="compact" hasDividers>
          {entries.map(entry => (
            <TodoRow key={entry.id} entry={entry} today={today} />
          ))}
        </List>
      ) : (
        <Text type="supporting">아직 할 일이 없어요.</Text>
      )}
    </VStack>
  );
}

function TodoRow({entry, today}: {entry: TodoEntry; today: string}) {
  const checkboxRef = useRef<HTMLInputElement>(null);
  const [isEditing, setIsEditing] = useState(false);
  const [draftDueDate, setDraftDueDate] = useState(entry.dueDate);
  const isOverdue = !entry.done && entry.dueDate < today;

  const startEdit = () => {
    setDraftDueDate(entry.dueDate);
    setIsEditing(true);
  };

  const save = () => {
    if (draftDueDate !== entry.dueDate) updateDueDate(entry.id, draftDueDate);
    setIsEditing(false);
  };

  if (isEditing) {
    return (
      <ListItem
        label={
          <DateInput
            label={`'${entry.text}' 해야 할 날짜 수정`}
            isLabelHidden
            value={asISODate(draftDueDate)}
            onChange={value => value && setDraftDueDate(value)}
            min={asISODate(today)}
            width="100%"
          />
        }
        endContent={
          <HStack gap={1}>
            <IconButton label="수정 저장" icon={<Icon icon={CheckIcon} />} variant="primary" size="sm" onClick={save} />
            <IconButton
              label="수정 취소"
              icon={<Icon icon={XMarkIcon} />}
              variant="ghost"
              size="sm"
              onClick={() => setIsEditing(false)}
            />
          </HStack>
        }
      />
    );
  }

  return (
    <ListItem
      interactiveRef={checkboxRef}
      startContent={
        <CheckboxInput
          ref={checkboxRef}
          label={`${entry.text} 완료`}
          isLabelHidden
          value={entry.done}
          onChange={done => toggleTodo(entry.id, done)}
        />
      }
      label={
        <Text hasStrikethrough={entry.done} color={entry.done ? 'disabled' : undefined}>
          {entry.text}
        </Text>
      }
      description={
        <HStack gap={1} vAlign="center">
          {isOverdue && <Icon icon="warning" size="sm" color="error" label="날짜가 지났어요" />}
          <Text
            type="supporting"
            hasStrikethrough={entry.done}
            style={isOverdue ? {color: 'var(--color-error)'} : undefined}
          >
            {isOverdue
              ? `날짜가 지났어요 · 해야 할 날짜: ${formatMonthDay(entry.dueDate)}`
              : `해야 할 날짜: ${formatMonthDay(entry.dueDate)}`}
          </Text>
        </HStack>
      }
      endContent={
        <HStack gap={1}>
          <IconButton
            label={`'${entry.text}' 할 일 수정`}
            icon={<Icon icon={PencilSquareIcon} />}
            variant="ghost"
            size="sm"
            onClick={startEdit}
          />
          <IconButton
            label={`'${entry.text}' 할 일 삭제`}
            icon={<Icon icon={TrashIcon} />}
            variant="ghost"
            size="sm"
            onClick={() => deleteTodo(entry.id)}
          />
        </HStack>
      }
    />
  );
}

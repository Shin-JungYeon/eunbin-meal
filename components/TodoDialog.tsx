'use client';

import {useRef, useState} from 'react';
import {BottomSheet} from '@astryxdesign/core/BottomSheet';
import {Dialog, DialogHeader} from '@astryxdesign/core/Dialog';
import {useMediaQuery} from '@astryxdesign/core/hooks';
import {VStack} from '@astryxdesign/core/VStack';
import {StackItem} from '@astryxdesign/core/Stack';
import {Heading} from '@astryxdesign/core/Heading';
import {Text} from '@astryxdesign/core/Text';
import {List, ListItem} from '@astryxdesign/core/List';
import {CheckboxInput} from '@astryxdesign/core/CheckboxInput';
import {TextInput} from '@astryxdesign/core/TextInput';
import {DateInput} from '@astryxdesign/core/DateInput';
import {Selector} from '@astryxdesign/core/Selector';
import {Switch} from '@astryxdesign/core/Switch';
import {Button} from '@astryxdesign/core/Button';
import {IconButton} from '@astryxdesign/core/IconButton';
import {Banner} from '@astryxdesign/core/Banner';
import {Icon} from '@astryxdesign/core/Icon';
import type {ISODateString} from '@astryxdesign/core/utils';
import {TrashIcon} from '@heroicons/react/24/outline';
import {SHEET_QUERY} from '@/components/RecipeDialog';
import {addTodo, deleteTodo, sortTodos, toggleTodo, useAllTodosSorted, useTodosForDate, type TodoEntry} from '@/lib/todo';
import type {DayPlan} from '@/lib/sample-data';

const asISODate = (value: string) => value as ISODateString;

function formatMonthDay(iso: string) {
  const [, m, d] = iso.split('-').map(Number);
  return `${m}.${d}`;
}

export function TodoDialog({
  isOpen,
  onOpenChange,
  days,
  filterDate,
}: {
  isOpen: boolean;
  onOpenChange: (next: boolean) => void;
  days: DayPlan[];
  filterDate?: string;
}) {
  const useSheet = useMediaQuery(SHEET_QUERY);
  const filterDay = filterDate ? days.find(d => d.date === filterDate) : undefined;
  const title = filterDay ? `${filterDay.weekday}요일 (${formatMonthDay(filterDay.date)}) 할 일` : '할 일 목록';
  const body = isOpen ? <TodoDialogBody days={days} filterDate={filterDate} /> : null;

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
        <VStack padding={4} gap={4}>
          {body}
        </VStack>
      </StackItem>
    </Dialog>
  );
}

function TodoDialogBody({days, filterDate}: {days: DayPlan[]; filterDate?: string}) {
  const [text, setText] = useState('');
  const [linkedDate, setLinkedDate] = useState(() => filterDate ?? days[0]?.date ?? '');
  const [dueDate, setDueDate] = useState(() => filterDate ?? days[0]?.date ?? '');
  const [dueDateTouched, setDueDateTouched] = useState(false);
  const [includeDone, setIncludeDone] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const forDate = useTodosForDate(filterDate ?? '__none__');
  const all = useAllTodosSorted(includeDone);
  const entries = filterDate ? sortTodos(forDate, true) : all;

  const effectiveLinkedDate = filterDate ?? linkedDate;

  const handleLinkedDateChange = (value: string) => {
    setLinkedDate(value);
    if (!dueDateTouched) setDueDate(value);
  };

  const handleDueDateChange = (value: string | undefined) => {
    if (!value) return;
    setDueDate(value);
    setDueDateTouched(true);
  };

  const handleSubmit = async () => {
    if (text.trim().length === 0 || isSubmitting) return;
    setIsSubmitting(true);
    setError(null);
    try {
      await addTodo({linkedDate: effectiveLinkedDate, dueDate, text: text.trim()});
      setText('');
      setDueDateTouched(false);
      setDueDate(effectiveLinkedDate);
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
        {!filterDate && (
          <Selector
            label="연결할 요일"
            value={linkedDate}
            onChange={handleLinkedDateChange}
            options={days.map(day => ({value: day.date, label: `${day.weekday}요일 ${formatMonthDay(day.date)}`}))}
          />
        )}
        <DateInput label="해야 할 날짜" value={asISODate(dueDate)} onChange={value => handleDueDateChange(value)} />
        {error && <Banner status="error" title="할 일을 추가하지 못했어요" description={error} />}
        <Button
          label="추가"
          variant="primary"
          onClick={handleSubmit}
          isDisabled={text.trim().length === 0}
          isLoading={isSubmitting}
        />
      </VStack>

      {!filterDate && (
        <Switch label="완료한 항목도 보기" value={includeDone} onChange={setIncludeDone} />
      )}

      {entries.length > 0 ? (
        <List density="compact" hasDividers>
          {entries.map(entry => (
            <TodoRow key={entry.id} entry={entry} showLinkedDate={!filterDate} />
          ))}
        </List>
      ) : (
        <Text type="supporting">아직 할 일이 없어요.</Text>
      )}
    </VStack>
  );
}

function TodoRow({entry, showLinkedDate}: {entry: TodoEntry; showLinkedDate: boolean}) {
  const checkboxRef = useRef<HTMLInputElement>(null);
  const description = showLinkedDate
    ? `연결: ${formatMonthDay(entry.linkedDate)} · 해야 할 날짜: ${formatMonthDay(entry.dueDate)}`
    : `해야 할 날짜: ${formatMonthDay(entry.dueDate)}`;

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
        <Text type="supporting" hasStrikethrough={entry.done}>
          {description}
        </Text>
      }
      endContent={
        <IconButton
          label="할 일 삭제"
          icon={<Icon icon={TrashIcon} />}
          variant="destructive"
          onClick={() => deleteTodo(entry.id)}
        />
      }
    />
  );
}

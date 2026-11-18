import type { DailyCheckinResponse } from '@contracts/daily-checkin.contract';
import { zodResolver } from '@hookform/resolvers/zod';
import { dailyLogRepository } from '@entities/daily-log';
import { todayLocal } from '@shared/lib/date';
import { describeError } from '@shared/lib/errors';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { CHECKIN_MAX_LENGTH, CheckinFormSchema, type CheckinFormValues } from '../domain/checkin.schema';
import { reportDateFor } from '../domain/report-date';
import { useCheckinDraftStore } from './checkin-draft.store';
import { recoverOutcome } from './recoverOutcome';
import { useCheckinFiles } from './useCheckinFiles';
import { useSubmitCheckin } from './useSubmitCheckin';

/**
 * A report sent from a tab that was then closed or reloaded may well have
 * gone through. Coming back, its answer is looked up instead of asking for
 * the day again.
 */
function useResumedResult() {
  const queryClient = useQueryClient();
  const [resumed, setResumed] = useState<DailyCheckinResponse | null>(null);
  const [isResuming, setResuming] = useState(() => useCheckinDraftStore.getState().pending !== null);

  useEffect(() => {
    const pending = useCheckinDraftStore.getState().pending;
    if (!pending) return;
    let cancelled = false;
    void dailyLogRepository
      .fetchOutcome(pending.id)
      .then(async (outcome) => {
        if (outcome.state === 'succeeded') return outcome.result;
        if (outcome.state === 'processing') return recoverOutcome(pending.id);
        return null;
      })
      .then(async (result) => {
        if (cancelled || !result) return;
        useCheckinDraftStore.getState().reset();
        setResumed(result);
        await queryClient.invalidateQueries();
      })
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) setResuming(false);
      });
    return () => {
      cancelled = true;
    };
  }, [queryClient]);

  return { resumed, isResuming, clear: () => setResumed(null) };
}

export function useCheckinForm() {
  const initialDraft = useCheckinDraftStore((s) => s.draft);
  const setDraft = useCheckinDraftStore((s) => s.setDraft);
  const submit = useSubmitCheckin();
  const files = useCheckinFiles();
  const resume = useResumedResult();

  const form = useForm<CheckinFormValues>({
    resolver: zodResolver(CheckinFormSchema),
    defaultValues: { report: initialDraft },
    mode: 'onSubmit',
  });

  // Every keystroke goes into the kept draft.
  useEffect(
    () =>
      form.subscribe({
        formState: { values: true },
        callback: ({ values }) => setDraft(values.report),
      }),
    [form, setDraft],
  );

  const report = useWatch({ control: form.control, name: 'report' });
  const reportDate = reportDateFor();
  /** "/" in front: a command, read against the whole state — not a report of the day. */
  const isCommand = report.trimStart().startsWith('/');

  const setReport = (value: string) =>
    form.setValue('report', value.slice(0, CHECKIN_MAX_LENGTH), { shouldDirty: true, shouldValidate: false });

  const submitted = submit.data ?? null;
  const onSubmit = form.handleSubmit(({ report: text }) => submit.mutate({ report: text, files: files.files }));

  return {
    register: form.register,
    fieldError: form.formState.errors.report?.message ?? null,
    charCount: report.length,
    maxLength: CHECKIN_MAX_LENGTH,
    files,
    /** The day this report is filed under — the evening before, until the small hours are over. */
    reportDate,
    filedUnderYesterday: reportDate !== todayLocal(),
    isCommand,
    /** Turns what is written into a command — or starts one — by putting "/" in front. */
    startCommand: () => {
      const current = form.getValues('report').trimStart();
      if (!current.startsWith('/')) setReport(`/${current}`);
    },
    /** A suggested command replaces whatever command is being written. */
    pickCommand: (command: string) => setReport(command.startsWith('/') ? command : `/${command}`),
    /** Adds a ready-made sentence to the end of the report. */
    appendPhrase: (phrase: string) => {
      const current = form.getValues('report').trimEnd();
      if (phrase.startsWith('/')) {
        setReport(phrase);
        return;
      }
      setReport(current ? `${current.replace(/[.!?]?$/, (end) => end || '.')} ${phrase}` : phrase);
    },
    onSubmit,
    isSubmitting: submit.isPending,
    isResuming: resume.isResuming,
    submitError: submit.error ? describeError(submit.error) : null,
    /** The answer on screen: just sent, or found again after a reload. */
    result: submitted ?? resume.resumed,
    reset: () => {
      submit.reset();
      resume.clear();
      files.clear();
      form.reset({ report: '' });
    },
  };
}

export type CheckinFormController = ReturnType<typeof useCheckinForm>;

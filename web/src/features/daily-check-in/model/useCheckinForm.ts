import type { DailyCheckinAnswer } from '@contracts/daily-checkin.contract';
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
import { useCheckinApproval } from './useCheckinApproval';
import { useCheckinFiles } from './useCheckinFiles';
import { useSubmitCheckin } from './useSubmitCheckin';

/**
 * A report sent from a tab that was then closed or reloaded may well have
 * gone through, or been read and left waiting for a yes. Coming back, its
 * answer is looked up instead of asking for the day again; a list waiting from
 * another device is found too, unless something is being written here.
 */
function useResumedResult() {
  const queryClient = useQueryClient();
  const [resumed, setResumed] = useState<DailyCheckinAnswer | null>(null);
  /** The text of a report sent from another device, to go back to if its list is turned down. */
  const [report, setReport] = useState<string | null>(null);
  const [isResuming, setResuming] = useState(() => useCheckinDraftStore.getState().pending !== null);

  useEffect(() => {
    const { pending, draft } = useCheckinDraftStore.getState();
    let cancelled = false;
    if (!pending) {
      if (!draft.trim()) {
        void dailyLogRepository
          .waitingForApproval()
          .then((waiting) => {
            if (cancelled || !waiting || useCheckinDraftStore.getState().draft.trim()) return;
            setReport(waiting.report);
            setResumed(waiting.preview);
          })
          .catch(() => undefined);
      }
      return () => {
        cancelled = true;
      };
    }
    void dailyLogRepository
      .fetchOutcome(pending.id)
      .then(async (outcome) => {
        if (outcome.state === 'succeeded') return outcome.result;
        if (outcome.state === 'awaiting-approval') return outcome.preview;
        if (outcome.state === 'processing') return recoverOutcome(pending.id);
        return null;
      })
      .then(async (result) => {
        if (cancelled || !result) return;
        setResumed(result);
        if ('awaitingApproval' in result) return;
        useCheckinDraftStore.getState().reset();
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

  return { resumed, report, isResuming, clear: () => setResumed(null) };
}

export function useCheckinForm() {
  const initialDraft = useCheckinDraftStore((s) => s.draft);
  const setDraft = useCheckinDraftStore((s) => s.setDraft);
  const submit = useSubmitCheckin();
  const files = useCheckinFiles();
  const resume = useResumedResult();
  const approval = useCheckinApproval();
  const { approve, discard } = approval;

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

  /** The latest word on the report: an approval's, else just sent, else found again after a reload. */
  const answer = approval.answer ?? submit.data ?? resume.resumed;
  const preview = answer && 'awaitingApproval' in answer ? answer : null;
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
    /** The report applied. */
    result: answer && !('awaitingApproval' in answer) ? answer : null,
    /** Read from files and waiting for the student's yes: nothing applied yet. */
    preview,
    approve: () => {
      if (preview) approve.mutate({ dailyLogId: preview.dailyLogId, version: preview.version });
    },
    isApproving: approve.isPending,
    /** Not like this: back to the text as it was written, and the report is gone from the server. */
    discard: () => {
      if (!preview) return;
      discard.mutate(
        { dailyLogId: preview.dailyLogId },
        {
          onSuccess: () => {
            if (resume.report && !form.getValues('report').trim()) setReport(resume.report);
            approval.reset();
            submit.reset();
            resume.clear();
          },
        },
      );
    },
    isDiscarding: discard.isPending,
    approvalError: approve.error ? describeError(approve.error) : discard.error ? describeError(discard.error) : null,
    reset: () => {
      approval.reset();
      submit.reset();
      resume.clear();
      files.clear();
      form.reset({ report: '' });
    },
  };
}

export type CheckinFormController = ReturnType<typeof useCheckinForm>;

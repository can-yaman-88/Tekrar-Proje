import { MAS_ASSIST_TEXT_MAX, type MasAssistResponse, type MasProposal } from '@contracts/mas.contract';
import { useApplyMasProposals, useMasAssist } from '@entities/mas';
import { useToday } from '@shared/lib/date';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { useCallback, useState } from 'react';

/** A proposal on screen, with the id it will be written under and whether it is ticked. */
export interface ProposalRow {
  key: string;
  proposal: MasProposal;
  selected: boolean;
}

/**
 * The MAS command box: one question, one short answer, and proposals the
 * student ticks. Only MAS tasks are ever written — and only the ticked ones.
 */
export function useMasCommandBox() {
  const today = useToday();
  const [text, setText] = useState('');
  const [answer, setAnswer] = useState<MasAssistResponse | null>(null);
  const [rows, setRows] = useState<ProposalRow[]>([]);
  const ask = useMasAssist();
  const apply = useApplyMasProposals();

  const submit = useCallback(() => {
    const question = text.trim().slice(0, MAS_ASSIST_TEXT_MAX);
    if (!question || ask.isPending) return;
    ask.mutate(
      { text: question, today },
      {
        onSuccess: (result) => {
          setAnswer(result);
          setRows(result.proposals.map((proposal) => ({ key: crypto.randomUUID(), proposal, selected: true })));
          setText('');
        },
        onError: (error) => showToast(describeError(error).message, 'danger'),
      },
    );
  }, [ask, text, today]);

  const toggle = useCallback((key: string) => setRows((current) => current.map((row) => (row.key === key ? { ...row, selected: !row.selected } : row))), []);

  const accept = useCallback(() => {
    const chosen = rows.filter((row) => row.selected);
    if (chosen.length === 0) return;
    apply.mutate(
      chosen.map((row) => (row.proposal.kind === 'new_task' ? { ...row.proposal, newId: row.key } : row.proposal)),
      {
        onSuccess: () => showToast(`${chosen.length} öneri MAS listene işlendi.`, 'success'),
        onError: (error) => showToast(`${describeError(error).message} Değişiklik geri alındı.`, 'danger'),
      },
    );
    setRows((current) => current.filter((row) => !row.selected));
  }, [apply, rows]);

  const clear = useCallback(() => {
    setAnswer(null);
    setRows([]);
  }, []);

  return { text, setText, submit, answer, rows, toggle, accept, clear, isAsking: ask.isPending, isApplying: apply.isPending, today };
}

export type MasCommandBoxController = ReturnType<typeof useMasCommandBox>;

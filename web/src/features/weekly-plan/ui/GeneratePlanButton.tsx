import { OutsideAiButton } from '@entities/outside-ai';
import { assistantAskPath } from '@shared/config';
import { buttonStyles, type ButtonVariant } from '@shared/ui';
import { Sparkles } from 'lucide-react';
import { Link } from 'react-router';

export interface GeneratePlanButtonProps {
  variant?: ButtonVariant;
  week?: 'this' | 'next';
  label?: string;
}

const REQUEST = {
  this: 'Bu haftamı planla ve önizlemesini göster.',
  next: 'Gelecek haftamı planla ve önizlemesini göster.',
} as const;

/**
 * The other way to plan, for wishes in words ("cuma hafif olsun"); the plain
 * plan needs no AI (`PlanWeekButton`). Opens the assistant with the plan request already in the box: the student
 * can add their wishes before sending, and the plan comes back as a preview
 * that is applied — and undone — from the conversation.
 */
export function GeneratePlanButton({ variant = 'ghost', week = 'this', label = 'Asistanla planla' }: GeneratePlanButtonProps) {
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <Link to={assistantAskPath(REQUEST[week], undefined, { needs: 'write' })} className={buttonStyles({ variant })}>
        <Sparkles className="size-4" aria-hidden />
        {label}
      </Link>
      {/* The same request to an outside AI connected over MCP; its preview shows here, live. */}
      <OutsideAiButton text={REQUEST[week]} needs="write" variant="ghost" />
    </span>
  );
}

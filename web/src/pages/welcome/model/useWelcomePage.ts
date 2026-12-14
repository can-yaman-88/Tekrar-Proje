import { useSetupGuide } from '@entities/setup-guide';
import { useLlmApiKey } from '@features/llm-key';
import { paths } from '@shared/config';
import { useState } from 'react';
import { useNavigate } from 'react-router';

/** The welcome's three screens, in order. */
export const WELCOME_STEPS = ['Tekrar nasıl çalışır?', 'Kullandığın bölümler', 'Yapay zekâ anahtarın'] as const;

/**
 * İlk kurulum sihirbazı: three short screens on a new account's first visit.
 * Finishing it (or skipping it) marks the welcome as seen; finishing opens the
 * Kurulum list, which carries on from there.
 */
export function useWelcomePage() {
  const guide = useSetupGuide();
  const apiKey = useLlmApiKey();
  const navigate = useNavigate();
  const [step, setStep] = useState(0);
  const [isLeaving, setIsLeaving] = useState(false);

  const leave = (to: string) => {
    setIsLeaving(true);
    guide
      .markWelcomed()
      .then(() => navigate(to, { replace: true }))
      // The toast already says why; the student stays and can try again.
      .catch(() => setIsLeaving(false));
  };
  const isLast = step === WELCOME_STEPS.length - 1;

  return {
    isLoading: guide.isLoading,
    step,
    isLast,
    isLeaving,
    apiKey,
    onBack: () => setStep((current) => Math.max(0, current - 1)),
    onNext: () => (isLast ? leave(paths.setup) : setStep((current) => current + 1)),
    onSkip: () => leave(paths.home),
  };
}

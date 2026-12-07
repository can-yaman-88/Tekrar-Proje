import { type QuizSettings, useProfile, useSetQuizSettings } from '@entities/profile';
import { cn } from '@shared/lib/cn';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { Button, Card, CardBody, CardHeader, TextField } from '@shared/ui';
import { SlidersHorizontal } from 'lucide-react';
import { useState } from 'react';

/**
 * Settings → Sınav ve materyal tercihleri (`profiles.quiz_settings`, 7.4):
 * noSubParts, defaultQuestionCount, maxMinutes, language — injected into
 * create_quiz and create_study_material briefs automatically.
 */
export function QuizSettingsCard() {
  const profile = useProfile();
  const save = useSetQuizSettings();
  const current = profile.data?.quizSettings;
  const missing = profile.isSuccess && current === undefined;

  const [draftNoSubParts, setDraftNoSubParts] = useState<boolean | null>(null);
  const [draftCount, setDraftCount] = useState<string | null>(null);
  const [draftMinutes, setDraftMinutes] = useState<string | null>(null);
  const [draftLanguage, setDraftLanguage] = useState<'en' | 'tr' | null>(null);

  const noSubParts = draftNoSubParts ?? current?.noSubParts ?? true;
  const questionCount =
    draftCount ?? (current?.defaultQuestionCount !== undefined ? String(current.defaultQuestionCount) : '');
  const maxMinutes = draftMinutes ?? (current?.maxMinutes !== undefined ? String(current.maxMinutes) : '');
  const language = draftLanguage ?? current?.language ?? 'en';

  const onSave = () => {
    const next: QuizSettings = {
      noSubParts,
      language,
    };
    const parsedCount = questionCount.trim() ? Number(questionCount.trim()) : null;
    if (parsedCount !== null) {
      if (!Number.isInteger(parsedCount) || parsedCount < 3 || parsedCount > 24) {
        showToast('Varsayılan soru sayısı 3 ile 24 arasında tam sayı olmalı.', 'danger');
        return;
      }
      next.defaultQuestionCount = parsedCount;
    }
    const parsedMinutes = maxMinutes.trim() ? Number(maxMinutes.trim()) : null;
    if (parsedMinutes !== null) {
      if (!Number.isInteger(parsedMinutes) || parsedMinutes < 5 || parsedMinutes > 300) {
        showToast('Azami süre 5 ile 300 dakika arasında tam sayı olmalı.', 'danger');
        return;
      }
      next.maxMinutes = parsedMinutes;
    }

    save.mutate(next, {
      onSuccess: () => {
        setDraftNoSubParts(null);
        setDraftCount(null);
        setDraftMinutes(null);
        setDraftLanguage(null);
        showToast('Sınav ve materyal tercihleri kaydedildi.', 'success');
      },
      onError: (error) => showToast(describeError(error).message, 'danger'),
    });
  };

  return (
    <Card id="sinav-tercihleri">
      <CardHeader
        icon={SlidersHorizontal}
        title="Sınav ve materyal tercihleri"
        description={
          missing
            ? 'Bu ayar için veritabanı güncellemesi gerekiyor (supabase db push).'
            : 'Mini sınav, çalışma kâğıdı ve deneme sınavı yazım talimatlarına otomatik eklenen varsayılan tercihlerin.'
        }
      />
      <CardBody className="space-y-4">
        <label className="flex cursor-pointer items-start gap-3 rounded-lg bg-surface-muted p-3">
          <input
            type="checkbox"
            checked={noSubParts}
            disabled={profile.isPending || missing || save.isPending}
            onChange={(event) => setDraftNoSubParts(event.target.checked)}
            className="mt-1 size-4 accent-primary"
          />
          <span>
            <span className="block text-sm font-medium text-fg">Alt şık yok (a/b/c bölme)</span>
            <span className="block text-[13px] text-fg-muted">
              Sorular a/b/c alt parçalarına ayrılmaz; her soru tek bütün hâlinde yazılır.
            </span>
          </span>
        </label>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <TextField
            label="Varsayılan soru sayısı (3–24)"
            type="number"
            min={3}
            max={24}
            placeholder="10"
            disabled={profile.isPending || missing || save.isPending}
            value={questionCount}
            onChange={(event) => setDraftCount(event.target.value)}
          />
          <TextField
            label="Azami süre (dk, isteğe bağlı)"
            type="number"
            min={5}
            max={300}
            placeholder="örn. 50"
            disabled={profile.isPending || missing || save.isPending}
            value={maxMinutes}
            onChange={(event) => setDraftMinutes(event.target.value)}
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1">
            <span id="quiz-lang-label" className="block text-[13px] font-medium text-fg">
              Varsayılan belge dili
            </span>
            <div
              role="radiogroup"
              aria-labelledby="quiz-lang-label"
              className="inline-flex items-center gap-1 rounded-lg bg-surface-muted p-1"
            >
              {(
                [
                  { value: 'en', label: 'İngilizce' },
                  { value: 'tr', label: 'Türkçe' },
                ] as const
              ).map((option) => {
                const active = language === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    disabled={profile.isPending || missing || save.isPending}
                    onClick={() => setDraftLanguage(option.value)}
                    className={cn(
                      'rounded-md px-3 py-1 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-50',
                      active ? 'bg-surface text-fg shadow-xs' : 'text-fg-muted hover:text-fg',
                    )}
                  >
                    {option.label}
                  </button>
                );
              })}
            </div>
          </div>

          <Button
            type="button"
            disabled={profile.isPending || missing}
            loading={save.isPending}
            onClick={onSave}
          >
            Tercihleri kaydet
          </Button>
        </div>
      </CardBody>
    </Card>
  );
}

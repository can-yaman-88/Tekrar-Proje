import { AppText, Button, Card, makeStyles } from '@shared/ui';
import { Alert, View } from 'react-native';
import type { RunCardModel } from '../model/planViewModels';

export interface PlanHistoryProps {
  cards: readonly RunCardModel[];
  isLoading: boolean;
  revertingId: string | null;
  onRevert: (runId: string) => void;
}

/** Every plan written, with the words that steered it — and the way back. */
export function PlanHistory({ cards, isLoading, revertingId, onRevert }: PlanHistoryProps) {
  const styles = useStyles();

  return (
    <View style={styles.list}>
      <AppText variant="label" tone="muted" accessibilityRole="header">
        Plan geçmişi
      </AppText>
      {isLoading ? (
        <AppText variant="caption" tone="muted">
          Yükleniyor…
        </AppText>
      ) : cards.length === 0 ? (
        <AppText variant="caption" tone="muted">
          Henüz uygulanmış bir plan yok.
        </AppText>
      ) : (
        cards.map((card) => (
          <Card key={card.id} style={[styles.card, card.isReverted && styles.reverted]}>
            <View style={styles.header}>
              <AppText variant="label" style={styles.flex}>
                {card.title}
              </AppText>
              {card.isReverted ? (
                <AppText variant="caption" tone="muted">
                  Geri alındı
                </AppText>
              ) : null}
            </View>
            <AppText variant="caption">“{card.request}”</AppText>
            <AppText variant="caption" tone="muted">
              {card.countsLabel}
            </AppText>
            {card.lines.map((line) => (
              <AppText key={line} variant="caption" tone="muted">
                ✓ {line}
              </AppText>
            ))}
            {card.canRevert ? (
              <Button
                label="Geri al"
                variant="secondary"
                loading={revertingId === card.id}
                disabled={revertingId !== null}
                onPress={() => confirmRevert(card, onRevert)}
              />
            ) : null}
          </Card>
        ))
      )}
    </View>
  );
}

function confirmRevert(card: RunCardModel, onRevert: (runId: string) => void) {
  const later =
    card.laterRuns > 0
      ? `\n\nAynı günlere sonradan uyguladığın ${card.laterRuns} plan da onunla birlikte geri alınacak.`
      : '';
  Alert.alert(
    'Plan geri alınsın mı?',
    `Bu planın yazdığı ve senin dokunmadığın görevler kalkar; yerine kaldırdığı görevler geri gelir. Dokunduğun görevler olduğu gibi kalır.${later}`,
    [
      { text: 'Vazgeç', style: 'cancel' },
      { text: 'Geri al', style: 'destructive', onPress: () => onRevert(card.id) },
    ],
  );
}

const useStyles = makeStyles(({ spacing }) => ({
  list: { gap: spacing.sm },
  card: { gap: spacing.xs },
  reverted: { opacity: 0.6 },
  header: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  flex: { flex: 1 },
}));

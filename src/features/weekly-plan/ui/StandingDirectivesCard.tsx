import { AppText, Card, makeStyles } from '@shared/ui';
import { Alert, Pressable, View } from 'react-native';
import type { StandingDirective } from '../data/plan-runs.repository';

export interface StandingDirectivesCardProps {
  directives: readonly StandingDirective[];
  deletingId: string | null;
  onDelete: (id: string) => void;
}

/** What the student asked of every week: each plan, the Monday one too, honours these. */
export function StandingDirectivesCard({ directives, deletingId, onDelete }: StandingDirectivesCardProps) {
  const styles = useStyles();
  if (directives.length === 0) return null;

  return (
    <Card style={styles.card}>
      <AppText variant="label">Kalıcı talimatlar</AppText>
      <AppText variant="caption" tone="muted">
        Her plan — Pazartesi otomatik olanı da — bunlara uyar. Bu haftaya özel söylediklerin bunların önüne geçer.
      </AppText>
      {directives.map((directive) => (
        <View key={directive.id} style={styles.row}>
          <AppText variant="caption" style={styles.flex}>
            ↻ {directive.label}
          </AppText>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Kalıcı talimatı sil: ${directive.label}`}
            disabled={deletingId !== null}
            hitSlop={10}
            onPress={() =>
              Alert.alert('Kalıcı talimat silinsin mi?', directive.label, [
                { text: 'Vazgeç', style: 'cancel' },
                { text: 'Sil', style: 'destructive', onPress: () => onDelete(directive.id) },
              ])
            }
          >
            <AppText variant="caption" tone={deletingId === directive.id ? 'muted' : 'danger'}>
              {deletingId === directive.id ? 'Siliniyor…' : 'Sil'}
            </AppText>
          </Pressable>
        </View>
      ))}
    </Card>
  );
}

const useStyles = makeStyles(({ spacing }) => ({
  card: { gap: spacing.sm },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  flex: { flex: 1 },
}));

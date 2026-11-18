import { AppText, Card, makeStyles } from '@shared/ui';
import { Switch, View } from 'react-native';
import { GeneratePlanButton } from './GeneratePlanButton';

export interface WeeklyPlanCardProps {
  autoEnabled: boolean;
  isSaving: boolean;
  onToggleAuto: (enabled: boolean) => void;
}

/** Plan settings in one place: let it run itself, or drive it by hand. */
export function WeeklyPlanCard({ autoEnabled, isSaving, onToggleAuto }: WeeklyPlanCardProps) {
  const styles = useStyles();

  return (
    <Card style={styles.card}>
      <AppText variant="label">Haftalık plan</AppText>

      <View style={styles.row}>
        <View style={styles.rowText}>
          <AppText>Otomatik oluştur</AppText>
          <AppText variant="caption" tone="muted">
            {autoEnabled
              ? 'Pazartesi sabahları plan kendiliğinden üretilir; kalıcı talimatlarına uyar. Dokunduğun görevler korunur, her plan geri alınabilir.'
              : 'Kapalı. Planı aşağıdan kendin kurarsın; isteğini yazıp önce önizleyebilirsin.'}
          </AppText>
        </View>
        <Switch
          accessibilityLabel="Otomatik haftalık plan"
          value={autoEnabled}
          disabled={isSaving}
          onValueChange={onToggleAuto}
        />
      </View>

      <GeneratePlanButton variant="secondary" />
      <AppText variant="caption" tone="muted">
        Plan ekranında bu haftaya ya da gelecek haftaya isteğini yazar, önizler, uygular ve geçmiş planları geri alırsın.
      </AppText>
    </Card>
  );
}

const useStyles = makeStyles(({ spacing }) => ({
  card: { gap: spacing.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  rowText: { flex: 1, gap: spacing.xxs },
}));

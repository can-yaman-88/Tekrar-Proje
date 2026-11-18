import { AppText, Button, Card, SegmentedControl, TextField, makeStyles } from '@shared/ui';
import { View } from 'react-native';
import type { WeeklyPlanMode } from '@contracts/weekly-plan.contract';
import type { PlanScope, PlanTarget, WeeklyPlanController } from '../model/useWeeklyPlan';
import { Chip } from './Chip';
import { PlanRequestExamples } from './PlanRequestExamples';

const TARGETS = [
  { value: 'this', label: 'Bu hafta' },
  { value: 'next', label: 'Gelecek hafta' },
] as const satisfies readonly { value: PlanTarget; label: string }[];

const MODES = [
  { value: 'replace', label: 'Yeniden kur' },
  { value: 'add', label: 'Üstüne ekle' },
] as const satisfies readonly { value: WeeklyPlanMode; label: string }[];

const SCOPES = [
  { value: 'week', label: 'Tüm hafta' },
  { value: 'day', label: 'Tek gün' },
] as const satisfies readonly { value: PlanScope; label: string }[];

/** The usual asks, one tap each; they are added to what is written, never replacing it. */
const PRESETS: readonly string[] = [
  'bu hafta hafif geçsin',
  'bu hafta yoğun geçsin',
  'yeni konu açma, yarım kalanları bitir',
  'tekrarları öne al',
  'işleri hafta başına topla',
  'hafta sonu boş kalsın',
  'günde en fazla 2 saat',
  'ders günlerine bağlı kalma',
];

const WEEKDAY_SHORT = ['Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt', 'Paz'] as const;

export interface PlanComposerProps {
  plan: WeeklyPlanController;
  /** Requests written before, newest first. */
  recent: readonly string[];
}

export function PlanComposer({ plan, recent }: PlanComposerProps) {
  const styles = useStyles();
  const busy = plan.isPreviewing || plan.isApplying;

  return (
    <Card style={styles.card}>
      <SegmentedControl
        accessibilityLabel="Planlanacak hafta"
        options={TARGETS}
        value={plan.target}
        onChange={plan.setTarget}
        disabled={busy}
      />
      <SegmentedControl
        accessibilityLabel="Planın kapsamı"
        options={SCOPES}
        value={plan.scope}
        onChange={plan.setScope}
        disabled={busy}
      />

      <View style={styles.block}>
        <SegmentedControl
          accessibilityLabel="Plan nasıl yazılsın"
          options={MODES}
          value={plan.mode}
          onChange={plan.setMode}
          disabled={busy}
        />
        <AppText variant="caption" tone="muted">
          {plan.mode === 'add'
            ? 'Mevcut görevlere dokunulmaz; plan yalnızca günlerin boş kalan kısmına yeni iş ekler.'
            : 'Dokunmadığın plan görevleri yeni planla değişir; dokunduğun ve kendi eklediğin görevler kalır.'}
        </AppText>
      </View>

      {plan.scope === 'day' ? (
        <View style={styles.block}>
          <AppText variant="caption" tone="muted">
            Hangi gün yeniden kurulsun? Haftanın geri kalanına dokunulmaz.
          </AppText>
          <View style={styles.chips}>
            {plan.days.map((date, index) => (
              <Chip
                key={date}
                label={`${WEEKDAY_SHORT[index]} ${Number(date.slice(8, 10))}`}
                selected={plan.day === date}
                disabled={busy || date < plan.today}
                onPress={() => plan.setDay(date)}
              />
            ))}
          </View>
        </View>
      ) : null}

      <TextField
        label={plan.scope === 'day' ? 'O gün için isteğin (isteğe bağlı)' : 'Bu hafta için isteğin (isteğe bağlı)'}
        placeholder="ör. diferansiyele ağırlık ver, cuma hafif olsun, kimyayı bu hafta koyma"
        value={plan.request}
        onChangeText={plan.setRequest}
        multiline
        maxLength={1000}
        editable={!busy}
        hint="Boş bırakırsan plan her zamanki gibi kurulur. “her hafta” dediğin şeyler kalıcı talimat olarak saklanır."
      />

      <View style={styles.chips}>
        {[...recent, ...PRESETS.filter((preset) => !recent.includes(preset))].slice(0, 10).map((phrase) => (
          <Chip
            key={phrase}
            label={phrase}
            accessibilityLabel={`İsteğe ekle: ${phrase}`}
            disabled={busy}
            onPress={() => plan.appendRequest(phrase)}
          />
        ))}
      </View>

      <PlanRequestExamples />

      <Button
        label={plan.isPreviewing ? 'Plan hazırlanıyor…' : 'Önizle'}
        loading={plan.isPreviewing}
        disabled={!plan.canPreview || plan.isApplying}
        onPress={plan.preview}
      />
      {plan.scope === 'day' && plan.day === null ? (
        <AppText variant="caption" tone="muted" style={styles.center}>
          Önce bir gün seç.
        </AppText>
      ) : null}
    </Card>
  );
}

const useStyles = makeStyles(({ spacing }) => ({
  card: { gap: spacing.md },
  block: { gap: spacing.sm },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  center: { textAlign: 'center' },
}));

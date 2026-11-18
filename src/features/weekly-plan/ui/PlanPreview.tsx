import { AppText, Button, Card, ProgressBar, makeStyles } from '@shared/ui';
import { useState, type ReactNode } from 'react';
import { Pressable, View } from 'react-native';
import type { PreviewModel } from '../model/planViewModels';

export interface PlanPreviewProps {
  model: PreviewModel;
  isApplying: boolean;
  onApply: () => void;
  onDiscard: () => void;
}

/**
 * What the plan would do, before it does it: what was understood, where the
 * week's minutes go, every task with its reason, and what it replaces.
 */
export function PlanPreview({ model, isApplying, onApply, onDiscard }: PlanPreviewProps) {
  const styles = useStyles();
  const [showRemoved, setShowRemoved] = useState(false);
  const [showExisting, setShowExisting] = useState(false);
  const { interpretation } = model;

  return (
    <Card style={styles.card}>
      <View style={styles.block}>
        <AppText variant="subtitle" accessibilityRole="header">
          Önizleme
        </AppText>
        <AppText variant="caption" tone="muted">
          {model.headline}
        </AppText>
      </View>

      {interpretation.lines.length > 0 ? (
        <Section title="Anladığım">
          {interpretation.lines.map((line) => (
            <AppText key={line} variant="caption">
              ✓ {line}
            </AppText>
          ))}
        </Section>
      ) : null}

      {interpretation.standing.length > 0 ? (
        <Section title="Her hafta için saklanacak">
          {interpretation.standing.map((line) => (
            <AppText key={line} variant="caption" tone="primary">
              ↻ {line}
            </AppText>
          ))}
        </Section>
      ) : null}

      {interpretation.warnings.length > 0 ? (
        <Section title="Uygulanamayan">
          {interpretation.warnings.map((line) => (
            <AppText key={line} variant="caption" tone="warning">
              ⚠ {line}
            </AppText>
          ))}
        </Section>
      ) : null}

      {model.courseMinutes.length > 0 ? (
        <Section title="Dersler">
          {model.courseMinutes.map((row) => (
            <View key={row.label} style={styles.courseRow}>
              <View style={styles.courseLabel}>
                <AppText variant="caption">{row.label}</AppText>
                <AppText variant="caption" tone="muted">
                  {row.minutesLabel}
                </AppText>
              </View>
              <ProgressBar value={row.share} accessibilityLabel={`${row.label}: ${row.minutesLabel}`} />
            </View>
          ))}
        </Section>
      ) : null}

      {model.days.map((day) => (
        <Section key={day.date} title={day.title} aside={day.minutesLabel}>
          {day.tasks.map((task) => (
            <View key={task.key} style={styles.task}>
              <AppText variant="label">{task.title}</AppText>
              <AppText variant="caption" tone="muted">
                {[task.courseLabel, task.minutesLabel].filter(Boolean).join(' · ')}
              </AppText>
              {task.reason ? (
                <AppText variant="caption" tone="muted" style={styles.reason}>
                  Neden: {task.reason}
                </AppText>
              ) : null}
            </View>
          ))}
        </Section>
      ))}

      {model.removed.length > 0 ? (
        <View style={styles.block}>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: showRemoved }}
            onPress={() => setShowRemoved((value) => !value)}
            style={styles.toggle}
          >
            <AppText variant="label">Kalkacak {model.removed.length} eski görev</AppText>
            <AppText variant="caption" tone="primary">
              {showRemoved ? 'Gizle' : 'Göster'}
            </AppText>
          </Pressable>
          {showRemoved
            ? model.removed.map((task) => (
                <AppText key={task.key} variant="caption" tone="muted">
                  – {task.title} ({task.detail})
                </AppText>
              ))
            : null}
        </View>
      ) : null}

      {model.existing.length > 0 ? (
        <View style={styles.block}>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: showExisting }}
            onPress={() => setShowExisting((value) => !value)}
            style={styles.toggle}
          >
            <AppText variant="label">Haftada kalan {model.existing.length} görev</AppText>
            <AppText variant="caption" tone="primary">
              {showExisting ? 'Gizle' : 'Göster'}
            </AppText>
          </Pressable>
          <AppText variant="caption" tone="muted">
            Değerlendirmeden gelenler, ödevler, kendi eklediklerin ve dokunduğun plan görevleri: plan bunlara dokunmaz,
            günlerin kalan süresine göre kurulur.
          </AppText>
          {showExisting
            ? model.existing.map((task) => (
                <AppText key={task.key} variant="caption" tone="muted">
                  – {task.title} ({task.detail})
                </AppText>
              ))
            : null}
        </View>
      ) : null}
      {model.notes.map((note) => (
        <AppText key={note} variant="caption" tone="muted">
          • {note}
        </AppText>
      ))}

      <View style={styles.actions}>
        <Button
          label={isApplying ? 'Uygulanıyor…' : 'Uygula'}
          loading={isApplying}
          disabled={!model.canApply}
          onPress={onApply}
          style={styles.flex}
        />
        <Button label="Vazgeç" variant="ghost" disabled={isApplying} onPress={onDiscard} style={styles.flex} />
      </View>
      <AppText variant="caption" tone="muted" style={styles.center}>
        Uyguladıktan sonra da “Plan geçmişi”nden geri alabilirsin.
      </AppText>
    </Card>
  );
}

function Section({ title, aside, children }: { title: string; aside?: string; children: ReactNode }) {
  const styles = useStyles();
  return (
    <View style={styles.block}>
      <View style={styles.sectionHeader}>
        <AppText variant="label" tone="muted">
          {title}
        </AppText>
        {aside ? (
          <AppText variant="caption" tone="muted">
            {aside}
          </AppText>
        ) : null}
      </View>
      {children}
    </View>
  );
}

const useStyles = makeStyles(({ colors, spacing }) => ({
  card: { gap: spacing.lg },
  block: { gap: spacing.xs },
  sectionHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' },
  courseRow: { gap: spacing.xxs },
  courseLabel: { flexDirection: 'row', justifyContent: 'space-between' },
  task: {
    gap: spacing.xxs,
    paddingVertical: spacing.xs,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  reason: { fontStyle: 'italic' },
  toggle: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  actions: { flexDirection: 'row', gap: spacing.sm },
  flex: { flex: 1 },
  center: { textAlign: 'center' },
}));

import Ionicons from '@expo/vector-icons/Ionicons';
import { AppText, Button, Card, Skeleton, makeStyles, useTheme } from '@shared/ui';
import { Pressable, View } from 'react-native';
import { useExamTopicsEditor } from '../model/useExamTopicsEditor';

export interface ExamTopicsCardProps {
  examId: string;
  courseId: string;
}

/** "Kapsadığı konular": what the exam covers, and the place to change it. */
export function ExamTopicsCard({ examId, courseId }: ExamTopicsCardProps) {
  const editor = useExamTopicsEditor(examId, courseId);
  const styles = useStyles();
  const { colors } = useTheme();

  if (editor.isLoading) {
    return (
      <Card style={styles.card}>
        <AppText variant="subtitle">Kapsadığı konular</AppText>
        <Skeleton height={48} radius={10} />
      </Card>
    );
  }

  if (editor.error) {
    return (
      <Card style={styles.card}>
        <AppText variant="subtitle">Kapsadığı konular</AppText>
        <AppText tone="muted">{editor.error.message}</AppText>
        <Button label="Tekrar dene" variant="secondary" onPress={editor.retry} />
      </Card>
    );
  }

  if (!editor.hasCourseTopics) {
    return (
      <Card style={styles.card}>
        <AppText variant="subtitle">Kapsadığı konular</AppText>
        <AppText tone="muted">
          Bu derste henüz konu yok. İzlenceyi yükleyince sınavın kapsadığı konuları buradan seçebilirsin.
        </AppText>
      </Card>
    );
  }

  if (!editor.isEditing) {
    return (
      <Card style={styles.card}>
        <View style={styles.header}>
          <AppText variant="subtitle" style={styles.flex}>
            Kapsadığı konular
          </AppText>
          {editor.linkedCount > 0 ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Sınavın konularını düzenle"
              hitSlop={10}
              onPress={editor.onStart}
              style={({ pressed }) => (pressed ? styles.pressed : undefined)}
            >
              <AppText variant="label" tone="primary">
                Düzenle
              </AppText>
            </Pressable>
          ) : null}
        </View>
        {editor.linkedCount === 0 ? (
          <>
            <AppText tone="muted">
              Bu sınava henüz konu bağlanmadı. Sınavda hangi konuların çıkacağını seç: hazırlık durumu, sınav planı ve
              haftalık plandaki sınav önceliği bu listeden çıkar.
            </AppText>
            <Button label="Konuları seç" onPress={editor.onStart} />
          </>
        ) : (
          <>
            <AppText variant="caption" tone="muted">
              {[`${editor.linkedCount} konu`, editor.summary.weeks].filter(Boolean).join(' · ')}
            </AppText>
            {editor.summary.titles.map((title) => (
              <AppText key={title} variant="caption" numberOfLines={1}>
                · {title}
              </AppText>
            ))}
            {editor.summary.hiddenCount > 0 ? (
              <AppText variant="caption" tone="muted">
                +{editor.summary.hiddenCount} konu daha
              </AppText>
            ) : null}
          </>
        )}
      </Card>
    );
  }

  return (
    <Card style={styles.card}>
      <AppText variant="subtitle">Kapsadığı konular</AppText>
      <AppText variant="caption" tone="muted">
        Hafta başlığına dokunmak o haftanın bütün konularını seçer ya da bırakır.
      </AppText>
      <View style={styles.quick}>
        <Button label="Tümünü seç" variant="secondary" style={styles.quickButton} onPress={editor.onSelectAll} />
        <Button label="Temizle" variant="secondary" style={styles.quickButton} onPress={editor.onClear} />
      </View>

      {editor.groups.map((group) => {
        const ids = group.topics.map((topic) => topic.id);
        const state = editor.weekState(ids);
        return (
          <View key={group.key} style={styles.week}>
            <Pressable
              accessibilityRole="checkbox"
              accessibilityState={{ checked: state === 'all' ? true : state === 'some' ? 'mixed' : false }}
              accessibilityLabel={`${group.label}: bütün konular`}
              onPress={() => editor.onToggleWeek(ids)}
              style={({ pressed }) => [styles.row, pressed && styles.pressed]}
            >
              <Ionicons
                name={state === 'all' ? 'checkbox' : state === 'some' ? 'checkbox-outline' : 'square-outline'}
                size={20}
                color={state === 'none' ? colors.textMuted : colors.primary}
              />
              <AppText variant="label">{group.label}</AppText>
            </Pressable>
            {group.topics.map((topic) => {
              const checked = editor.isSelected(topic.id);
              return (
                <Pressable
                  key={topic.id}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked }}
                  accessibilityLabel={`${topic.title}${topic.inStudyCycle ? '' : ' (döngü dışı)'}`}
                  onPress={() => editor.onToggle(topic.id)}
                  style={({ pressed }) => [styles.row, styles.topicRow, pressed && styles.pressed]}
                >
                  <Ionicons
                    name={checked ? 'checkbox' : 'square-outline'}
                    size={20}
                    color={checked ? colors.primary : colors.textMuted}
                  />
                  <AppText style={styles.flex} numberOfLines={2} tone={topic.inStudyCycle ? 'default' : 'muted'}>
                    {topic.title}
                  </AppText>
                  {topic.inStudyCycle ? null : (
                    <AppText variant="caption" tone="muted">
                      döngü dışı
                    </AppText>
                  )}
                </Pressable>
              );
            })}
          </View>
        );
      })}

      <View style={styles.actions}>
        <Button
          label={editor.selectedCount === 0 ? 'Kaydet (konusuz)' : `Kaydet (${editor.selectedCount} konu)`}
          loading={editor.isSaving}
          onPress={editor.onSave}
        />
        <Button label="Vazgeç" variant="ghost" disabled={editor.isSaving} onPress={editor.onCancel} />
      </View>
    </Card>
  );
}

const useStyles = makeStyles(({ spacing }) => ({
  card: { gap: spacing.sm },
  header: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  flex: { flex: 1 },
  quick: { flexDirection: 'row', gap: spacing.sm },
  quickButton: { flex: 1, minHeight: 36 },
  week: { gap: spacing.xxs, marginTop: spacing.xs },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 40 },
  topicRow: { paddingLeft: spacing.lg },
  actions: { gap: spacing.xs, marginTop: spacing.sm },
  pressed: { opacity: 0.5 },
}));

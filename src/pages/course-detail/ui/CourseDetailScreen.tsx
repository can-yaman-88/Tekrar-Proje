import { TopicRow } from '@entities/topic';
import { ExamForm } from '@features/exam-edit';
import Ionicons from '@expo/vector-icons/Ionicons';
import { AppText, Button, Card, ErrorState, ProgressBar, Screen, Skeleton, makeStyles, useTheme } from '@shared/ui';
import { Stack, useLocalSearchParams } from 'expo-router';
import { Alert, Pressable, ScrollView, View } from 'react-native';
import { useCourseDetailScreen } from '../model/useCourseDetailScreen';
import { TermWeekCard } from '@features/term-week';

export function CourseDetailScreen() {
  const { courseId } = useLocalSearchParams<{ courseId: string }>();
  const {
    isLoading,
    error,
    retry,
    view,
    examEditor,
    term,
    onToggleAdvanced,
    isTogglingAdvanced,
    topicEditor,
    onDelete,
    isDeleting,
    onOpenExam,
    onOpenTopic,
  } =
    useCourseDetailScreen(courseId);
  const styles = useStyles();
  const { colors } = useTheme();

  if (error) {
    return (
      <Screen edges={['bottom']}>
        <ErrorState title={error.title} message={error.message} actionLabel="Tekrar dene" onAction={retry} />
      </Screen>
    );
  }

  if (isLoading || !view) {
    return (
      <Screen edges={['bottom']}>
        <View style={styles.content}>
          <Skeleton width="60%" height={24} />
          <Skeleton height={72} radius={16} />
          <Skeleton height={64} radius={10} />
          <Skeleton height={64} radius={10} />
        </View>
      </Screen>
    );
  }

  return (
    <Screen edges={['bottom']}>
      <Stack.Screen options={{ title: view.subtitle ?? view.title }} />
      <ScrollView contentContainerStyle={styles.content}>
        <AppText variant="title" accessibilityRole="header">
          {view.title}
        </AppText>

        <View style={styles.stats}>
          {view.stats.map((stat) => (
            <Card key={stat.label} style={styles.stat}>
              <AppText variant="title">{stat.value}</AppText>
              <AppText variant="caption" tone="muted">
                {stat.label}
              </AppText>
            </Card>
          ))}
        </View>

        <TermWeekCard term={term} />

        {view.study ? (
          <Card style={styles.studyCard}>
            <View style={styles.studyHeader}>
              <AppText variant="subtitle">Çalışma süresi</AppText>
              {view.study.hasAny ? (
                <AppText variant="caption" tone="muted">
                  toplam {view.study.totalLabel} · bu hafta {view.study.weekLabel}
                </AppText>
              ) : null}
            </View>
            {view.study.isLoading ? (
              <Skeleton height={40} radius={10} />
            ) : !view.study.hasAny ? (
              <AppText variant="caption" tone="muted">
                Henüz süre ölçülmedi. Görev ekranındaki zamanlayıcıyı ya da Focus Timer’ı (Ayarlar → Focus Timer)
                kullandığında konu konu burada görünür.
              </AppText>
            ) : (
              <>
                {view.study.rows.map((row) => (
                  <Pressable
                    key={row.key}
                    accessibilityRole={row.topicId ? 'button' : undefined}
                    disabled={!row.topicId}
                    onPress={() => (row.topicId ? onOpenTopic(row.topicId) : undefined)}
                    style={({ pressed }) => [styles.studyRow, pressed && styles.pressed]}
                  >
                    <View style={styles.studyLine}>
                      <AppText style={styles.flex} numberOfLines={1} tone={row.topicId ? 'default' : 'muted'}>
                        {row.title}
                      </AppText>
                      <AppText variant="label">{row.minutesLabel}</AppText>
                    </View>
                    <ProgressBar value={row.ratio} height={4} accessibilityLabel={`${row.title} ${row.minutesLabel}`} />
                    <AppText variant="caption" tone="muted">
                      {row.meta}
                    </AppText>
                  </Pressable>
                ))}
                {view.study.hiddenCount > 0 ? (
                  <AppText variant="caption" tone="muted">
                    +{view.study.hiddenCount} konu daha; süreleri aşağıdaki listede.
                  </AppText>
                ) : null}
              </>
            )}
          </Card>
        ) : null}

        <View style={styles.section}>
          <AppText variant="label" tone="muted">
            Sınavlar
          </AppText>
          {view.exams.length === 0 ? (
            <Card>
              <AppText tone="muted">
                Bu derste sınav yok. İzlenceden tarih çıkmadıysa aşağıdan elle ekleyebilirsin.
              </AppText>
            </Card>
          ) : (
            view.exams.map((exam) => (
              <Card key={exam.id} style={styles.examRow}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`${exam.title} sınav modunu aç`}
                  style={styles.flex}
                  onPress={() => onOpenExam(exam.id)}
                >
                  <AppText>{exam.title}</AppText>
                  <AppText variant="caption" tone={exam.hasTopics || exam.isPast ? 'muted' : 'warning'}>
                    {exam.kindLabel} · {exam.topicsLabel} · sınav modu ›
                  </AppText>
                </Pressable>
                <AppText variant="caption" tone={exam.isPast ? 'muted' : 'warning'}>
                  {exam.dateLabel} · {exam.countdown}
                </AppText>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`${exam.title} sınavını sil`}
                  hitSlop={10}
                  disabled={examEditor.isRemoving}
                  onPress={() => examEditor.onRemove(exam.id)}
                  style={({ pressed }) => (pressed || examEditor.isRemoving ? styles.pressed : undefined)}
                >
                  <Ionicons name="close" size={16} color={colors.textMuted} />
                </Pressable>
              </Card>
            ))
          )}
          <ExamForm form={examEditor} />
        </View>

        {view.weakTopics.length > 0 ? (
          <View style={styles.section}>
            <AppText variant="label" tone="danger">
              Zayıf konular
            </AppText>
            <AppText variant="caption" tone="muted">
              Takıldığın ya da tekrar aralığı kısalan konular. Haftalık plan bunlara öncelik verir.
            </AppText>
            {view.weakTopics.map((topic) => (
              <TopicRow key={topic.id} model={topic} onPress={onOpenTopic} />
            ))}
          </View>
        ) : null}

        <View style={styles.section}>
          <View style={styles.sectionHeader}>
            <AppText variant="label" tone="muted" style={styles.flex}>
              Tüm konular
            </AppText>
            {view.topics.length > 0 ? (
              <Pressable
                accessibilityRole="button"
                hitSlop={10}
                disabled={topicEditor.isSaving}
                onPress={topicEditor.isEditing ? topicEditor.onStop : topicEditor.onStart}
                style={({ pressed }) => (pressed ? styles.pressed : undefined)}
              >
                <AppText variant="label" tone="primary">
                  {topicEditor.isEditing ? 'Vazgeç' : 'Düzenle'}
                </AppText>
              </Pressable>
            ) : null}
          </View>
          {topicEditor.isEditing ? (
            <AppText variant="caption" tone="muted">
              İşlenecek bir şey içermeyen konuları (dersin tanıtımı, sınav haftası, tatil…) seç ve döngü dışı bırak.
              Onlar için plan, tekrar ve sınav hazırlığı görevi çıkmaz; istediğin zaman geri alabilirsin.
            </AppText>
          ) : view.outOfCycleCount > 0 ? (
            <AppText variant="caption" tone="muted">
              {view.outOfCycleCount} konu döngü dışı: plan ve tekrar görevi çıkmaz, ilerlemeye sayılmaz.
            </AppText>
          ) : null}
          {view.topics.length === 0 ? (
            <Card>
              <AppText tone="muted">Bu derste konu yok. İzlence yükleyerek ekleyebilirsin.</AppText>
            </Card>
          ) : (
            view.topics.map((topic) => (
              <TopicRow
                key={topic.id}
                model={topic}
                onPress={onOpenTopic}
                onToggleAdvanced={onToggleAdvanced}
                toggleDisabled={isTogglingAdvanced}
                selection={
                  topicEditor.isEditing
                    ? { selected: topicEditor.selected.has(topic.id), onToggle: topicEditor.onToggle }
                    : undefined
                }
              />
            ))
          )}
          {topicEditor.isEditing ? (
            <View style={styles.editActions}>
              <Button
                label={`Döngü dışı bırak (${topicEditor.selectedIn})`}
                disabled={topicEditor.selectedIn === 0 || topicEditor.isSaving}
                loading={topicEditor.isSaving}
                onPress={() =>
                  Alert.alert(
                    'Döngü dışı bırak',
                    `Seçtiğin ${topicEditor.selectedIn} konu için plan, tekrar ve sınav hazırlığı görevi çıkmayacak. ` +
                      'Bu konuların dokunulmamış plan görevleri silinir; kendin eklediğin ya da başladığın görevler kalır.',
                    [
                      { text: 'Vazgeç', style: 'cancel' },
                      { text: 'Döngü dışı bırak', onPress: () => topicEditor.onApply(false) },
                    ],
                  )
                }
              />
              {topicEditor.selectedOut > 0 ? (
                <Button
                  label={`Döngüye geri al (${topicEditor.selectedOut})`}
                  variant="secondary"
                  disabled={topicEditor.isSaving}
                  onPress={() => topicEditor.onApply(true)}
                />
              ) : null}
            </View>
          ) : null}
        </View>

        <Button
          label="Dersi sil"
          variant="ghost"
          loading={isDeleting}
          onPress={() =>
            Alert.alert(
              'Dersi sil',
              `${view.title} dersi, konuları, sınavları, görevleri ve ders programındaki saatleri kalıcı olarak silinecek.`,
              [
                { text: 'Vazgeç', style: 'cancel' },
                { text: 'Sil', style: 'destructive', onPress: onDelete },
              ],
            )
          }
        />
      </ScrollView>
    </Screen>
  );
}

const useStyles = makeStyles(({ spacing }) => ({
  content: { padding: spacing.lg, gap: spacing.md, paddingBottom: spacing.xxl },
  stats: { flexDirection: 'row', gap: spacing.sm },
  stat: { flex: 1, alignItems: 'center', gap: spacing.xxs, paddingHorizontal: spacing.sm },
  section: { gap: spacing.sm, marginTop: spacing.md },
  sectionHeader: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  editActions: { gap: spacing.sm, marginTop: spacing.xs },
  examRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingVertical: spacing.md },
  flex: { flex: 1, gap: spacing.xxs },
  pressed: { opacity: 0.5 },
  studyCard: { gap: spacing.sm },
  studyHeader: { gap: spacing.xxs },
  studyRow: { gap: spacing.xxs, paddingVertical: spacing.xxs },
  studyLine: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
}));

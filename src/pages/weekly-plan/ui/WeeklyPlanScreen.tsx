import { PlanComposer, PlanHistory, PlanPreview, StandingDirectivesCard } from '@features/weekly-plan';
import { Screen, makeStyles } from '@shared/ui';
import { useRef } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, View } from 'react-native';
import { useWeeklyPlanScreen } from '../model/useWeeklyPlanScreen';

export function WeeklyPlanScreen() {
  const vm = useWeeklyPlanScreen();
  const styles = useStyles();
  const scrollRef = useRef<ScrollView>(null);
  // A fresh preview is scrolled into view once; opening its lists later must not jump.
  const scrolledFor = useRef<string | null>(null);

  return (
    <Screen edges={['bottom']}>
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView ref={scrollRef} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <PlanComposer plan={vm.plan} recent={vm.recent} />

          {vm.preview ? (
            <View
              onLayout={(event) => {
                const key = vm.previewKey ?? 'empty';
                if (scrolledFor.current === key) return;
                scrolledFor.current = key;
                scrollRef.current?.scrollTo({ y: Math.max(0, event.nativeEvent.layout.y - 8), animated: true });
              }}
            >
              <PlanPreview
                model={vm.preview}
                isApplying={vm.plan.isApplying}
                onApply={vm.plan.apply}
                onDiscard={vm.plan.discard}
              />
            </View>
          ) : null}

          <StandingDirectivesCard {...vm.standing} />
          <PlanHistory {...vm.history} />
        </ScrollView>
      </KeyboardAvoidingView>
    </Screen>
  );
}

const useStyles = makeStyles(({ spacing }) => ({
  flex: { flex: 1 },
  content: { padding: spacing.lg, gap: spacing.lg, paddingBottom: spacing.xxl },
}));

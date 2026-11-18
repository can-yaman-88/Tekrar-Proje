import { Button } from '@shared/ui';
import { useRouter } from 'expo-router';
import type { StyleProp, ViewStyle } from 'react-native';

export interface GeneratePlanButtonProps {
  variant?: 'primary' | 'secondary' | 'ghost';
  style?: StyleProp<ViewStyle>;
}

/**
 * Opens the plan screen rather than writing a plan on the spot: a plan is now
 * previewed — and may be steered — before it replaces anything.
 */
export function GeneratePlanButton({ variant = 'primary', style }: GeneratePlanButtonProps) {
  const router = useRouter();
  return (
    <Button
      label="Haftalık planı oluştur"
      variant={variant}
      onPress={() => router.push('/weekly-plan')}
      style={style}
    />
  );
}

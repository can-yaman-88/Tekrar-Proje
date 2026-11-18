import { AppText, makeStyles } from '@shared/ui';
import { Pressable, View } from 'react-native';

/**
 * What a "/" command can be asked. Each is something a report could not do
 * well on its own: choosing the work needs the whole state.
 */
const COMMANDS: readonly string[] = [
  '/bugüne diferansiyel görevleri ekle',
  '/Laplace sınavını bugüne al, kapasiteyi aşabilirsin',
  '/bugün 2 saatim var, en gerideki dersten iş koy',
  '/yarına tekrar zamanı gelen konuları ekle',
  '/fizikte yarım kalan konuları bu haftaya yerleştir',
  '/bugünkü planı 1 saate indir, kalanı haftaya dağıt',
  '/vizeye kadar MATH 212 konularını tamamla',
];

export interface CommandPanelProps {
  disabled: boolean;
  onPick: (command: string) => void;
}

/** Shown while the message starts with "/": what is sent, and what can be asked. */
export function CommandPanel({ disabled, onPick }: CommandPanelProps) {
  const styles = useStyles();
  return (
    <View style={styles.box} accessibilityLabel="Komut modu">
      <AppText variant="label" tone="primary">
        Komut modu
      </AppText>
      <AppText variant="caption" tone="muted">
        Tüm durumun gönderilir: her konunun döngüde nerede olduğu, bekleyen adımlar, önümüzdeki 14 günün dolu ve boş
        dakikaları, ders günlerin ve sınavların. İsteğin buna göre yerine getirilir; komutta yazdıkların ilerleme olarak
        işlenmez. Sonuç beğenmezsen değerlendirme geçmişinden geri alabilirsin.
      </AppText>
      <View style={styles.commands}>
        {COMMANDS.map((command) => (
          <Pressable
            key={command}
            accessibilityRole="button"
            accessibilityHint="Komutu kutuya yazar"
            disabled={disabled}
            onPress={() => onPick(command)}
            style={({ pressed }) => [styles.command, pressed && styles.pressed]}
          >
            <AppText variant="caption">{command}</AppText>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

const useStyles = makeStyles(({ colors, radii, spacing }) => ({
  box: {
    backgroundColor: colors.primaryMuted,
    borderRadius: radii.md,
    padding: spacing.md,
    gap: spacing.sm,
  },
  commands: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
  command: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
    borderRadius: radii.pill,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  pressed: { opacity: 0.7 },
}));

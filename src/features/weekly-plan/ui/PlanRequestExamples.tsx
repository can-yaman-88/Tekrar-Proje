import { AppText, makeStyles } from '@shared/ui';
import { useState } from 'react';
import { Pressable, View } from 'react-native';

/**
 * Everything the request understands. A setting nobody has heard of is a
 * setting nobody uses; each group is something the planner really reads.
 */
const EXAMPLES: readonly { title: string; lines: readonly string[] }[] = [
  {
    title: 'Dersler ve konular',
    lines: [
      '“bu hafta diferansiyele ağırlık ver”',
      '“bu hafta kimyayı koyma”',
      '“sadece fizik ve matematik”',
      '“Gauss yasasını bu hafta mutlaka bitir”',
      '“Laplace’ı bu hafta koyma”',
    ],
  },
  {
    title: 'Yoğunluk',
    lines: [
      '“bu hafta hafif geçsin”',
      '“yoğun bir hafta olsun”',
      '“günde en fazla 90 dakika”',
      '“günde en fazla 3 görev”',
      '“yeni konu açma, yarım kalanları bitir”',
      '“işleri hafta başına topla”',
    ],
  },
  {
    title: 'Günler',
    lines: [
      '“çarşamba ve cumartesi yokum”',
      '“cuma hafif olsun, perşembe 3 saatim var”',
      '“ders günlerine bağlı kalma”',
    ],
  },
  {
    title: 'Adımlar ve sınavlar',
    lines: [
      '“fizik vizesine hazırlan”',
      '“tekrar ağırlıklı olsun” / “tekrarları ertele”',
      '“bu hafta quiz koyma”',
    ],
  },
  {
    title: 'İnce ayar',
    lines: ['“fizik %50, kimya %20”', '“bu hafta en fazla 6 konu”', '“en az 8 konu”'],
  },
  {
    title: 'Her hafta',
    lines: ['“her hafta pazartesileri hafif tut”', '“artık pazarları hiç çalışmayacağım”'],
  },
];

export function PlanRequestExamples() {
  const styles = useStyles();
  const [open, setOpen] = useState(false);

  return (
    <View style={styles.box}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen((value) => !value)}
        style={({ pressed }) => [styles.header, pressed && styles.pressed]}
      >
        <AppText variant="label">Neler yazabilirim?</AppText>
        <AppText variant="caption" tone="muted">
          {open ? 'Gizle' : 'Göster'}
        </AppText>
      </Pressable>
      {open
        ? EXAMPLES.map((group) => (
            <View key={group.title} style={styles.group}>
              <AppText variant="caption">{group.title}</AppText>
              <AppText variant="caption" tone="muted">
                {group.lines.join(' · ')}
              </AppText>
            </View>
          ))
        : null}
    </View>
  );
}

const useStyles = makeStyles(({ colors, radii, spacing }) => ({
  box: { backgroundColor: colors.surfaceMuted, borderRadius: radii.md, padding: spacing.md, gap: spacing.sm },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  group: { gap: spacing.xxs },
  pressed: { opacity: 0.7 },
}));

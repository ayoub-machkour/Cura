import { type AppearancePreference, setAppearance, useAppearance } from '@/lib/appearance';
import { useT } from '@/i18n';
import { AppText, Card } from '@/ui/components';
import { Segmented } from '@/ui/segmented';

const PREFERENCES: readonly AppearancePreference[] = ['light', 'dark', 'system'];

/** Profil : apparence de l'application sur ce téléphone. */
export function AppearanceSettings() {
  const preference = useAppearance();
  const t = useT();
  const options = PREFERENCES.map((value) => ({ value, label: t.appearance[value] }));
  return (
    <Card>
      <AppText variant="label">{t.appearance.title}</AppText>
      <Segmented label={t.appearance.title} options={options} value={preference} onChange={(v) => void setAppearance(v)} />
      <AppText variant="small">{t.appearance.hint}</AppText>
    </Card>
  );
}

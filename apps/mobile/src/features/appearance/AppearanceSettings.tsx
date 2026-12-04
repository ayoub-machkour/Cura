import { APPEARANCE_OPTIONS, setAppearance, useAppearance } from '@/lib/appearance';
import { AppText, Card } from '@/ui/components';
import { Segmented } from '@/ui/segmented';

/** Profil : apparence de l'application sur ce téléphone. */
export function AppearanceSettings() {
  const preference = useAppearance();
  return (
    <Card>
      <AppText variant="label">Apparence</AppText>
      <Segmented label="Apparence" options={APPEARANCE_OPTIONS} value={preference} onChange={(v) => void setAppearance(v)} />
      <AppText variant="small">« Système » suit le réglage clair ou sombre du téléphone.</AppText>
    </Card>
  );
}

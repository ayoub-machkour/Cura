import { LOCALE_NAMES, LOCALES } from '@cura/shared';
import { setLocale, useLocale, useT } from '@/i18n';
import { AppText, Card } from '@/ui/components';
import { Segmented } from '@/ui/segmented';

// Chaque langue écrite dans sa propre langue : reconnaissable même sans lire l'autre.
const OPTIONS = LOCALES.map((value) => ({ value, label: LOCALE_NAMES[value] }));

/** Choix compact (accueil, avant connexion). */
export function LanguageSwitch() {
  const locale = useLocale();
  const t = useT();
  return <Segmented label={t.language.title} options={OPTIONS} value={locale} onChange={(l) => void setLocale(l)} />;
}

/** Profil : langue de l'application sur ce téléphone. */
export function LanguageSettings() {
  const t = useT();
  return (
    <Card>
      <AppText variant="label">{t.language.title}</AppText>
      <LanguageSwitch />
      <AppText variant="small">{t.language.hint}</AppText>
    </Card>
  );
}

import { DOCUMENT_CATEGORIES, type DocumentMimeType, labelsFor, titleFromFileName, UploadDocumentQuery } from '@cura/shared';
import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useLocalSearchParams } from 'expo-router';
import { Image, View } from 'react-native';
import { useUploadDocument } from '@/features/documents/api';
import { useLocale, useT } from '@/i18n';
import { AppText, Card, Screen } from '@/ui/components';
import { ChoiceField, DateField, Form, SubmitButton, TextField, useZodForm } from '@/ui/form';
import { makeStyles, radius, space, useTheme } from '@/ui/theme';

type Params = { patientId: string; who: string; self?: string; uri: string; name: string; mimeType: DocumentMimeType };

/** Dernière étape de l'ajout : aperçu, titre, catégorie, date ; puis envoi au dossier. */
export default function NewDocumentScreen() {
  const { colors } = useTheme();
  const s = useS();
  const p = useLocalSearchParams<Params>();
  const t = useT();
  const labels = labelsFor(useLocale());
  const categories = DOCUMENT_CATEGORIES.map((c) => ({ value: c, label: labels.documentCategory[c] }));
  const upload = useUploadDocument(p.patientId);
  const isImage = p.mimeType !== 'application/pdf';
  const form = useZodForm(UploadDocumentQuery, {
    defaultValues: { title: isImage ? '' : titleFromFileName(p.name), category: isImage ? 'prescription' : 'lab_result', fileName: p.name },
  });

  return (
    <Screen>
      <AppText variant="muted">{t.health.documentIntro(p.self === '1' ? null : p.who)}</AppText>
      <View style={s.preview}>
        {isImage ? (
          <Image source={{ uri: p.uri }} style={s.image} resizeMode="contain" accessibilityLabel={t.health.preview} />
        ) : (
          <View style={s.pdf}>
            <Ionicons name="document-text-outline" size={36} color={colors.primary} />
            <AppText variant="label" numberOfLines={2} style={{ flex: 1 }}>
              {p.name}
            </AppText>
          </View>
        )}
      </View>
      <Card>
        <Form form={form}>
          <TextField
            name="title"
            label={t.health.docTitle}
            placeholder={t.health.docTitlePlaceholder}
            autoCapitalize="sentences"
            maxLength={120}
          />
          <ChoiceField name="category" label={t.health.category} options={categories} />
          <DateField name="documentDate" label={t.health.documentDate} hint={t.health.documentDateHint} />
          <SubmitButton
            form={form}
            title={t.health.send}
            onSubmit={async (meta) => {
              await upload.mutateAsync({ meta, file: { uri: p.uri, name: p.name, mimeType: p.mimeType, size: null } });
              router.back();
            }}
          />
        </Form>
      </Card>
    </Screen>
  );
}

const useS = makeStyles((colors) => ({
  preview: { borderRadius: radius.lg, overflow: 'hidden', backgroundColor: colors.surfaceMuted },
  image: { width: '100%', height: 220 },
  pdf: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.lg },
}));

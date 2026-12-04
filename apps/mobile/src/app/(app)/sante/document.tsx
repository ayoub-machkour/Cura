import { DOCUMENT_CATEGORIES, DOCUMENT_CATEGORY_LABELS, type DocumentMimeType, titleFromFileName, UploadDocumentQuery } from '@cura/shared';
import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useLocalSearchParams } from 'expo-router';
import { Image, View } from 'react-native';
import { useUploadDocument } from '@/features/documents/api';
import { AppText, Card, Screen } from '@/ui/components';
import { ChoiceField, DateField, Form, SubmitButton, TextField, useZodForm } from '@/ui/form';
import { makeStyles, radius, space, useTheme } from '@/ui/theme';

type Params = { patientId: string; who: string; uri: string; name: string; mimeType: DocumentMimeType };
const CATEGORIES = DOCUMENT_CATEGORIES.map((c) => ({ value: c, label: DOCUMENT_CATEGORY_LABELS[c] }));

/** Dernière étape de l'ajout : aperçu, titre, catégorie, date ; puis envoi au dossier. */
export default function NewDocumentScreen() {
  const { colors } = useTheme();
  const s = useS();
  const p = useLocalSearchParams<Params>();
  const upload = useUploadDocument(p.patientId);
  const isImage = p.mimeType !== 'application/pdf';
  const form = useZodForm(UploadDocumentQuery, {
    defaultValues: { title: isImage ? '' : titleFromFileName(p.name), category: isImage ? 'prescription' : 'lab_result', fileName: p.name },
  });

  return (
    <Screen>
      <AppText variant="muted">
        {p.who === 'Moi' ? 'Ajouté à votre dossier, visible par votre médecin.' : `Ajouté au dossier de ${p.who}, visible par son médecin.`}
      </AppText>
      <View style={s.preview}>
        {isImage ? (
          <Image source={{ uri: p.uri }} style={s.image} resizeMode="contain" accessibilityLabel="Aperçu du document" />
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
          <TextField name="title" label="Titre" placeholder="ex. Ordonnance du Dr Benali" autoCapitalize="sentences" maxLength={120} />
          <ChoiceField name="category" label="Catégorie" options={CATEGORIES} />
          <DateField name="documentDate" label="Date du document" hint="Facultatif : date de l’ordonnance, du bilan…" />
          <SubmitButton
            form={form}
            title="Envoyer"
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

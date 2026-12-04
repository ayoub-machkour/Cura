import Ionicons from '@expo/vector-icons/Ionicons';
import {
  DOCUMENT_CATEGORIES,
  DOCUMENT_CATEGORY_LABELS,
  type DocumentCategory,
  type DocumentDto,
  formatBirthDate,
  formatFileSize,
} from '@cura/shared';
import { router } from 'expo-router';
import { useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import type { Person } from '@/features/appointments/people';
import { pickDocument, pickPhoto, type PickedFile } from '@/lib/files';
import { useApi } from '@/lib/session';
import { AppText, Badge, Banner, Button, Card, EmptyState, Loading } from '@/ui/components';
import { errorText } from '@/ui/errors';
import { Chips } from '@/ui/segmented';
import { makeStyles, radius, space, TOUCH_MIN, useTheme } from '@/ui/theme';
import { openDocument, useDeleteDocument, useDocuments, useDocumentUsage } from './api';

const ALL = 'all';
const FILTERS = [{ value: ALL, label: 'Tous' }, ...DOCUMENT_CATEGORIES.map((c) => ({ value: c, label: DOCUMENT_CATEGORY_LABELS[c] }))];

/**
 * Documents d'une personne : ajout (photo d'une ordonnance, PDF, image) et consultation.
 * Ce que le patient ajoute est visible tout de suite par son médecin, jamais par le secrétariat.
 */
export function DocumentsSection({ person }: { person: Person }) {
  const s = useS();
  const api = useApi();
  const [filter, setFilter] = useState<string>(ALL);
  const [error, setError] = useState<string | null>(null);
  const [opening, setOpening] = useState<string | null>(null);
  const category = filter === ALL ? undefined : (filter as DocumentCategory);
  const docs = useDocuments(person.id, category);
  const usage = useDocumentUsage(person.id);
  const remove = useDeleteDocument(person.id);
  const items = docs.data?.pages.flatMap((p) => p.data) ?? [];

  const add = async (pick: () => Promise<PickedFile | null>) => {
    setError(null);
    try {
      const file = await pick();
      if (!file) return;
      const max = usage.data?.maxFileBytes;
      if (max !== undefined && file.size !== null && file.size > max) {
        setError(`Fichier trop volumineux : ${formatFileSize(max)} au plus.`);
        return;
      }
      router.push({
        pathname: '/sante/document',
        params: { patientId: person.id, who: person.name, uri: file.uri, name: file.name, mimeType: file.mimeType },
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : errorText(err));
    }
  };

  const open = async (doc: DocumentDto) => {
    setError(null);
    setOpening(doc.id);
    try {
      await openDocument(api, doc);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setOpening(null);
    }
  };

  const confirmRemove = (doc: DocumentDto) =>
    Alert.alert(`Supprimer « ${doc.title} » ?`, 'Votre médecin ne le verra plus.', [
      { text: 'Garder', style: 'cancel' },
      { text: 'Supprimer', style: 'destructive', onPress: () => remove.mutate(doc.id, { onError: (e) => setError(errorText(e)) }) },
    ]);

  return (
    <>
      <Card style={{ gap: space.md }}>
        <AppText variant="heading">Ajouter un document</AppText>
        <AppText variant="muted">Ordonnance, analyses, radio, compte rendu… PDF, JPG ou PNG. Votre médecin le voit aussitôt.</AppText>
        <Button title="Photographier un document" onPress={() => void add(() => pickPhoto('camera'))} />
        <View style={s.pair}>
          <View style={{ flex: 1 }}>
            <Button title="Fichier (PDF…)" variant="secondary" onPress={() => void add(pickDocument)} />
          </View>
          <View style={{ flex: 1 }}>
            <Button title="Mes photos" variant="secondary" onPress={() => void add(() => pickPhoto('library'))} />
          </View>
        </View>
        {usage.data && (
          <AppText variant="small">{`${formatFileSize(usage.data.usedBytes)} utilisés sur ${formatFileSize(usage.data.quotaBytes)}`}</AppText>
        )}
      </Card>

      {error && <Banner tone="danger" message={error} />}
      <Chips label="Catégorie" options={FILTERS} value={filter} onChange={setFilter} />

      {docs.isPending ? (
        <Loading />
      ) : docs.isError ? (
        <Banner tone="danger" message={errorText(docs.error)} />
      ) : items.length === 0 ? (
        <EmptyState
          title={category ? 'Aucun document dans cette catégorie' : 'Aucun document'}
          message="Ajoutez vos ordonnances et résultats : ils seront à portée de main, pour vous et votre médecin."
        />
      ) : (
        <Card style={{ paddingVertical: space.xs }}>
          {items.map((d, i) => (
            <DocumentRow
              key={d.id}
              doc={d}
              first={i === 0}
              opening={opening === d.id}
              onOpen={() => void open(d)}
              onRemove={d.uploadedByRole === 'patient' ? () => confirmRemove(d) : undefined}
            />
          ))}
          {docs.hasNextPage && (
            <Button title="Voir plus" variant="ghost" loading={docs.isFetchingNextPage} onPress={() => void docs.fetchNextPage()} />
          )}
        </Card>
      )}
    </>
  );
}

function DocumentRow({
  doc,
  first,
  opening,
  onOpen,
  onRemove,
}: {
  doc: DocumentDto;
  first: boolean;
  opening: boolean;
  onOpen: () => void;
  onRemove?: () => void;
}) {
  const { colors, text } = useTheme();
  const s = useS();
  const date = formatBirthDate(doc.documentDate ?? doc.createdAt.slice(0, 10));
  const meta = [date, formatFileSize(doc.sizeBytes), doc.uploadedByRole === 'patient' ? null : 'Ajouté par votre médecin']
    .filter(Boolean)
    .join(' · ');
  return (
    <View style={[s.row, !first && s.rowBorder]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Ouvrir ${doc.title}`}
        accessibilityState={{ busy: opening }}
        onPress={onOpen}
        style={({ pressed }) => [s.open, pressed && { opacity: 0.7 }]}
      >
        <View style={s.icon}>
          <Ionicons
            name={doc.mimeType === 'application/pdf' ? 'document-text-outline' : 'image-outline'}
            size={22}
            color={colors.primary}
          />
        </View>
        <View style={{ flex: 1, gap: 4 }}>
          <Text style={text.label} numberOfLines={2}>
            {doc.title}
          </Text>
          <Badge label={DOCUMENT_CATEGORY_LABELS[doc.category]} tone="info" />
          <AppText variant="small">{opening ? 'Ouverture…' : meta}</AppText>
        </View>
      </Pressable>
      {onRemove && (
        <Pressable accessibilityRole="button" accessibilityLabel={`Supprimer ${doc.title}`} hitSlop={8} onPress={onRemove} style={s.trash}>
          <Ionicons name="trash-outline" size={20} color={colors.inkMuted} />
        </Pressable>
      )}
    </View>
  );
}

const useS = makeStyles((colors) => ({
  pair: { flexDirection: 'row', gap: space.sm },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingVertical: space.md },
  rowBorder: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  open: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: TOUCH_MIN },
  icon: {
    width: 44,
    height: 44,
    borderRadius: radius.md,
    backgroundColor: colors.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  trash: { minWidth: TOUCH_MIN, minHeight: TOUCH_MIN, alignItems: 'center', justifyContent: 'center' },
}));

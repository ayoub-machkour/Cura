import Ionicons from '@expo/vector-icons/Ionicons';
import { DOCUMENT_CATEGORIES, type DocumentCategory, type DocumentDto, formatBirthDate, formatFileSize, labelsFor } from '@cura/shared';
import { router } from 'expo-router';
import { useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import type { Person } from '@/features/appointments/people';
import { useLocale, useT } from '@/i18n';
import { pickDocument, pickPhoto, type PickedFile } from '@/lib/files';
import { useApi } from '@/lib/session';
import { AppText, Badge, Banner, Button, Card, EmptyState, Loading } from '@/ui/components';
import { errorText } from '@/ui/errors';
import { Chips } from '@/ui/segmented';
import { makeStyles, radius, space, TOUCH_MIN, useTheme } from '@/ui/theme';
import { openDocument, useDeleteDocument, useDocuments, useDocumentUsage } from './api';

const ALL = 'all';

/**
 * Documents d'une personne : ajout (photo d'une ordonnance, PDF, image) et consultation.
 * Ce que le patient ajoute est visible tout de suite par son médecin, jamais par le secrétariat.
 */
export function DocumentsSection({ person }: { person: Person }) {
  const s = useS();
  const api = useApi();
  const t = useT();
  const labels = labelsFor(useLocale());
  const filters = [
    { value: ALL, label: t.documents.all },
    ...DOCUMENT_CATEGORIES.map((c) => ({ value: c, label: labels.documentCategory[c] })),
  ];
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
        setError(t.documents.tooLarge(formatFileSize(max)));
        return;
      }
      router.push({
        pathname: '/sante/document',
        params: {
          patientId: person.id,
          who: person.name,
          self: person.relation === null ? '1' : '',
          uri: file.uri,
          name: file.name,
          mimeType: file.mimeType,
        },
      });
    } catch (err) {
      setError(errorText(err));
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
    Alert.alert(t.documents.removeTitle(doc.title), t.documents.removeMessage, [
      { text: t.common.keep, style: 'cancel' },
      { text: t.common.remove, style: 'destructive', onPress: () => remove.mutate(doc.id, { onError: (e) => setError(errorText(e)) }) },
    ]);

  return (
    <>
      <Card style={{ gap: space.md }}>
        <AppText variant="heading">{t.documents.addTitle}</AppText>
        <AppText variant="muted">{t.documents.addHint}</AppText>
        <Button title={t.documents.photograph} onPress={() => void add(() => pickPhoto('camera'))} />
        <View style={s.pair}>
          <View style={{ flex: 1 }}>
            <Button title={t.documents.file} variant="secondary" onPress={() => void add(pickDocument)} />
          </View>
          <View style={{ flex: 1 }}>
            <Button title={t.documents.myPhotos} variant="secondary" onPress={() => void add(() => pickPhoto('library'))} />
          </View>
        </View>
        {usage.data && (
          <AppText variant="small">
            {t.documents.usage(formatFileSize(usage.data.usedBytes), formatFileSize(usage.data.quotaBytes))}
          </AppText>
        )}
      </Card>

      {error && <Banner tone="danger" message={error} />}
      <Chips label={t.health.category} options={filters} value={filter} onChange={setFilter} />

      {docs.isPending ? (
        <Loading />
      ) : docs.isError ? (
        <Banner tone="danger" message={errorText(docs.error)} />
      ) : items.length === 0 ? (
        <EmptyState title={category ? t.documents.emptyCategory : t.documents.empty} message={t.documents.emptyHint} />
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
            <Button title={t.common.seeMore} variant="ghost" loading={docs.isFetchingNextPage} onPress={() => void docs.fetchNextPage()} />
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
  const t = useT();
  const labels = labelsFor(useLocale());
  const date = formatBirthDate(doc.documentDate ?? doc.createdAt.slice(0, 10));
  const meta = [date, formatFileSize(doc.sizeBytes), doc.uploadedByRole === 'patient' ? null : t.documents.byDoctor]
    .filter(Boolean)
    .join(' · ');
  return (
    <View style={[s.row, !first && s.rowBorder]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t.documents.open(doc.title)}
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
          <Badge label={labels.documentCategory[doc.category]} tone="info" />
          <AppText variant="small">{opening ? t.documents.opening : meta}</AppText>
        </View>
      </Pressable>
      {onRemove && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t.documents.removeA11y(doc.title)}
          hitSlop={8}
          onPress={onRemove}
          style={s.trash}
        >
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

import {
  type DocumentDto,
  formatBirthDate,
  formatDayLong,
  formatTime,
  localDate,
  type MedicalDocumentDto,
  type VisitRecordDto,
} from '@cura/shared';
import { useState } from 'react';
import { View } from 'react-native';
import type { Person } from '@/features/appointments/people';
import { openDocument } from '@/features/documents/api';
import { ImageViewer } from '@/features/documents/DocumentsSection';
import { useTimezones, useWrittenName, WrittenDocumentViewer } from '@/features/medical-documents/WrittenDocuments';
import { useT } from '@/i18n';
import { discardFile } from '@/lib/files';
import { useApi } from '@/lib/session';
import { AppText, Badge, Banner, Button, Card, EmptyState, Loading } from '@/ui/components';
import { errorText } from '@/ui/errors';
import { space } from '@/ui/theme';
import { useVisitRecords } from './api';

/**
 * Consultations d'une personne, comme un suivi de colis : chaque visite avec ses étapes, le motif,
 * ce que le médecin a écrit POUR le patient et les documents remis. Le reste du compte rendu
 * (examen, diagnostic, conduite à tenir) reste au cabinet : l'API ne l'envoie pas.
 */
export function VisitsSection({ person }: { person: Person }) {
  const t = useT();
  const api = useApi();
  const records = useVisitRecords(person.id);
  const timezoneOf = useTimezones();
  const [error, setError] = useState<string | null>(null);
  const [opening, setOpening] = useState<string | null>(null);
  const [viewing, setViewing] = useState<{ uri: string; doc: DocumentDto } | null>(null);
  const [reading, setReading] = useState<MedicalDocumentDto | null>(null);
  const items = records.data?.pages.flatMap((p) => p.data) ?? [];

  const open = async (doc: DocumentDto) => {
    setError(null);
    setOpening(doc.id);
    try {
      const opened = await openDocument(api, doc);
      if (opened.kind === 'image') setViewing({ uri: opened.uri, doc });
    } catch (err) {
      setError(errorText(err));
    } finally {
      setOpening(null);
    }
  };
  const closeViewer = () => {
    if (viewing) void discardFile(viewing.uri);
    setViewing(null);
  };

  if (records.isPending) return <Loading />;
  if (records.isError) return <Banner tone="danger" message={errorText(records.error)} />;
  if (items.length === 0) return <EmptyState title={t.visits.empty} message={t.visits.emptyHint} />;
  return (
    <>
      {viewing && <ImageViewer uri={viewing.uri} doc={viewing.doc} onClose={closeViewer} />}
      {reading && <WrittenDocumentViewer document={reading} onClose={() => setReading(null)} />}
      {error && <Banner tone="danger" message={error} />}
      {items.map((item) => (
        <VisitCard
          key={item.key}
          item={item}
          timezone={timezoneOf(item.doctor.id)}
          opening={opening}
          onOpen={(d) => void open(d)}
          onRead={setReading}
        />
      ))}
      {records.hasNextPage && (
        <Button
          title={t.common.seeMore}
          variant="ghost"
          loading={records.isFetchingNextPage}
          onPress={() => void records.fetchNextPage()}
        />
      )}
    </>
  );
}

function VisitCard({
  item,
  timezone: tz,
  opening,
  onOpen,
  onRead,
}: {
  item: VisitRecordDto;
  timezone: string;
  opening: string | null;
  onOpen: (doc: DocumentDto) => void;
  onRead: (doc: MedicalDocumentDto) => void;
}) {
  const t = useT();
  const writtenName = useWrittenName();
  const { appointment: a, consultation: c } = item;
  const day = formatDayLong(item.at, tz);
  const what = a ? a.typeLabel : t.visits.withoutAppointment;
  const inProgress = a !== null && a.completedAt === null;
  return (
    <Card accessibilityLabel={`${day}, ${what}`} style={{ gap: space.md }}>
      <View style={{ gap: 2 }}>
        <AppText variant="heading">{day.charAt(0).toUpperCase() + day.slice(1)}</AppText>
        <AppText variant="muted">{`${what} · ${t.common.doctor(item.doctor.name)}`}</AppText>
        {inProgress && (
          <View style={{ flexDirection: 'row' }}>
            <Badge label={t.visits.inProgress} tone="info" />
          </View>
        )}
      </View>

      {a && <Steps appointment={a} timezone={tz} />}

      {c?.reason && (
        <View style={{ gap: 2 }}>
          <AppText variant="small">{t.visits.reason}</AppText>
          <AppText>{c.reason}</AppText>
        </View>
      )}
      <View style={{ gap: 2 }}>
        <AppText variant="small">{t.visits.summary}</AppText>
        {c?.patientSummary ? <AppText>{c.patientSummary}</AppText> : <AppText variant="muted">{t.visits.noSummary}</AppText>}
      </View>

      {item.documents.length + item.medicalDocuments.length > 0 && (
        <View style={{ gap: space.sm }}>
          <AppText variant="small">{t.visits.documents}</AppText>
          {item.medicalDocuments.map((d) => (
            <Button
              key={d.id}
              title={d.cancelled ? `${writtenName(d)} (${t.written.cancelledBadge})` : writtenName(d)}
              variant="secondary"
              icon="document-text-outline"
              accessibilityHint={t.written.open(writtenName(d))}
              onPress={() => onRead(d)}
            />
          ))}
          {item.documents.map((d) => (
            <Button
              key={d.id}
              title={opening === d.id ? t.documents.opening : d.title}
              variant="secondary"
              icon="document-text-outline"
              loading={opening === d.id}
              accessibilityHint={t.documents.open(d.title)}
              onPress={() => onOpen(d)}
            />
          ))}
        </View>
      )}
    </Card>
  );
}

function Steps({ appointment: a, timezone: tz }: { appointment: NonNullable<VisitRecordDto['appointment']>; timezone: string }) {
  const t = useT();
  const minutes =
    a.startedAt && a.completedAt ? Math.max(1, Math.round((Date.parse(a.completedAt) - Date.parse(a.startedAt)) / 60_000)) : null;
  const steps = [
    a.isWalkIn ? t.visits.walkIn : t.visits.booked(formatBirthDate(localDate(new Date(a.bookedAt), tz)), formatTime(a.startsAt, tz)),
    a.checkedInAt && t.visits.arrived(formatTime(a.checkedInAt, tz)),
    a.startedAt && t.visits.called(formatTime(a.startedAt, tz)),
    a.completedAt && t.visits.finished(formatTime(a.completedAt, tz), minutes),
  ].filter((s): s is string => Boolean(s));
  return (
    <View accessible accessibilityLabel={`${t.visits.steps} : ${steps.join(', ')}`} style={{ gap: 4 }}>
      {steps.map((step) => (
        <AppText key={step} variant="small">
          {step}
        </AppText>
      ))}
    </View>
  );
}

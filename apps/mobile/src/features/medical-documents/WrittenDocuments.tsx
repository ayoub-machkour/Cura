import Ionicons from '@expo/vector-icons/Ionicons';
import {
  ageFrom,
  formatBirthDate,
  formatDateShort,
  formatPhone,
  type LetterheadDto,
  type MedicalDocumentDto,
  patientDesignation,
  sickLeaveText,
} from '@cura/shared';
import { useState } from 'react';
import { Image, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { Person } from '@/features/appointments/people';
import { useDoctors } from '@/features/booking/api';
import { useT } from '@/i18n';
import { AppText, Badge, Banner, Button, Card, Loading } from '@/ui/components';
import { errorText } from '@/ui/errors';
import { space } from '@/ui/theme';
import { useLetterhead, useLetterheadLogo, useWrittenDocuments } from './api';

/** Fuseau du cabinet de chaque médecin (dates affichées comme au cabinet). */
export function useTimezones() {
  const doctors = useDoctors().data ?? [];
  const byId = new Map(doctors.map((d) => [d.id, d.timezone]));
  return (doctorId: string) => byId.get(doctorId) ?? 'UTC';
}

/** « Ordonnance du 12/03/2030 », dans la langue de l'application. */
export function useWrittenName() {
  const t = useT();
  return (d: MedicalDocumentDto) => t.written.of(t.written.kinds[d.kind], formatBirthDate(d.issuedOn));
}

/**
 * Ordonnances, arrêts, certificats et lettres que le médecin a rédigés dans Cura et envoyés au
 * patient, y compris ceux rédigés hors consultation. Un appui ouvre la copie numérique.
 */
export function WrittenDocumentsCard({ person }: { person: Person }) {
  const t = useT();
  const docs = useWrittenDocuments(person.id);
  const name = useWrittenName();
  const [viewing, setViewing] = useState<MedicalDocumentDto | null>(null);
  const items = docs.data?.pages.flatMap((p) => p.data) ?? [];
  return (
    <Card style={{ gap: space.md }}>
      <View style={{ gap: 2 }}>
        <AppText variant="heading">{t.written.title}</AppText>
        <AppText variant="muted">{t.written.hint}</AppText>
      </View>
      {docs.isPending ? (
        <Loading />
      ) : docs.isError ? (
        <Banner tone="danger" message={errorText(docs.error)} />
      ) : items.length === 0 ? (
        <AppText variant="small">{t.written.empty}</AppText>
      ) : (
        items.map((d) => (
          <View key={d.id} style={{ gap: 4 }}>
            <Button
              title={name(d)}
              variant="secondary"
              icon="document-text-outline"
              accessibilityHint={t.written.open(name(d))}
              onPress={() => setViewing(d)}
            />
            {d.cancelled && <Badge label={t.written.cancelledBadge} tone="danger" />}
          </View>
        ))
      )}
      {docs.hasNextPage && (
        <Button title={t.common.seeMore} variant="ghost" loading={docs.isFetchingNextPage} onPress={() => void docs.fetchNextPage()} />
      )}
      {viewing && <WrittenDocumentViewer document={viewing} onClose={() => setViewing(null)} />}
    </Card>
  );
}

/**
 * Copie numérique d'un document rédigé : même contenu que la feuille imprimée au cabinet, avec
 * l'en-tête et le logo du médecin, mais JAMAIS son cachet ni sa signature (elle ne vaut pas
 * original). Le texte du document reste en français, comme sur le papier.
 */
export function WrittenDocumentViewer({ document: d, onClose }: { document: MedicalDocumentDto; onClose: () => void }) {
  const t = useT();
  const name = useWrittenName();
  const timezoneOf = useTimezones();
  const letterhead = useLetterhead(d.doctorId);
  return (
    <Modal visible animationType="slide" onRequestClose={onClose}>
      <SafeAreaView style={styles.screen}>
        <View style={styles.bar}>
          <Text style={styles.barTitle} numberOfLines={1} accessibilityRole="header">
            {name(d)}
          </Text>
          <Pressable accessibilityRole="button" accessibilityLabel={t.written.close} hitSlop={8} onPress={onClose} style={styles.close}>
            <Ionicons name="close" size={28} color="#fff" />
          </Pressable>
        </View>
        <ScrollView contentContainerStyle={{ padding: space.md, gap: space.md }}>
          {d.cancelled && (
            <Banner
              tone="danger"
              message={t.written.cancelled(formatDateShort(d.cancelled.at, timezoneOf(d.doctorId)), d.cancelled.reason)}
            />
          )}
          <Banner tone="info" message={t.written.copyNotice} />
          {letterhead.isPending ? (
            <Loading />
          ) : letterhead.isError ? (
            <Banner tone="danger" message={errorText(letterhead.error)} />
          ) : (
            <Sheet letterhead={letterhead.data} document={d} />
          )}
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}

/** La feuille, comme imprimée (sans cachet ni signature). Toujours sur fond blanc, comme le papier. */
function Sheet({ letterhead: l, document: d }: { letterhead: LetterheadDto; document: MedicalDocumentDto }) {
  const logo = useLetterheadLogo(l.doctorId, l.hasLogo);
  const titular = `${l.firstName} ${l.lastName}`;
  const signer = d.author.asReplacement ? d.author.name : titular;
  const contact = [
    l.cabinet.address && [l.cabinet.address, l.cabinet.city].filter(Boolean).join(', '),
    l.cabinet.phone && `Tél. ${formatPhone(l.cabinet.phone)}`,
  ]
    .filter(Boolean)
    .join(' · ');
  const title = d.kind === 'certificate' ? d.content.title : FRENCH_TITLES[d.kind];
  return (
    <View style={styles.sheet} testID="written-sheet">
      <View style={styles.header}>
        {logo && <Image source={{ uri: logo }} style={styles.logo} resizeMode="contain" accessibilityIgnoresInvertColors />}
        <View style={{ flex: 1 }}>
          <Text style={[styles.ink, styles.bold, { fontSize: 17 }]}>Dr {titular}</Text>
          <Text style={styles.ink}>{l.specialty}</Text>
          {l.titleLines && <Text style={[styles.ink, styles.small]}>{l.titleLines}</Text>}
          <Text style={[styles.ink, styles.small]}>
            {l.inpe ? `INPE ${l.inpe} · ` : ''}Ordre {l.registrationNumber}
          </Text>
        </View>
      </View>
      {l.arabicLines && <Text style={[styles.ink, styles.small, { writingDirection: 'rtl', textAlign: 'right' }]}>{l.arabicLines}</Text>}

      <Text style={[styles.ink, { textAlign: 'right' }]}>
        {l.cabinet.city ? `${l.cabinet.city}, le ` : 'Le '}
        {formatBirthDate(d.issuedOn)}
      </Text>
      <Text style={styles.ink}>
        {patientDesignation(d.patient)}
        <Text style={styles.small}> · {ageFrom(d.patient.birthDate)} ans</Text>
      </Text>
      <Text style={[styles.ink, styles.bold, styles.title]}>{title.toUpperCase()}</Text>

      <Body document={d} signer={signer} />

      <View style={{ alignItems: 'flex-end' }}>
        <Text style={[styles.ink, styles.bold]}>Dr {signer}</Text>
        {d.author.asReplacement && <Text style={[styles.ink, styles.small]}>Médecin remplaçant du Dr {titular}</Text>}
      </View>
      {(contact || l.footer) && (
        <View style={styles.footer}>
          {contact ? <Text style={[styles.ink, styles.small, { textAlign: 'center' }]}>{contact}</Text> : null}
          {l.footer && <Text style={[styles.ink, styles.small, { textAlign: 'center' }]}>{l.footer}</Text>}
        </View>
      )}
    </View>
  );
}

/** Titres tels qu'imprimés sur le papier (le document lui-même est rédigé en français). */
const FRENCH_TITLES = {
  prescription: 'Ordonnance',
  sick_leave: 'Arrêt de travail',
  certificate: 'Certificat médical',
  referral: 'Lettre d’orientation',
} as const;

function Body({ document: d, signer }: { document: MedicalDocumentDto; signer: string }) {
  switch (d.kind) {
    case 'prescription':
      return (
        <View style={{ gap: space.sm }}>
          {d.content.items.map((item, i) => (
            <View key={i}>
              <Text style={[styles.ink, styles.bold]}>
                {item.medication}
                {item.dosage ? ` ${item.dosage}` : ''}
              </Text>
              <Text style={[styles.ink, { paddingStart: space.md }]}>
                {item.instructions}
                {item.duration ? `, pendant ${item.duration}` : ''}
              </Text>
            </View>
          ))}
          {d.content.notes && <Text style={[styles.ink, styles.italic]}>{d.content.notes}</Text>}
        </View>
      );
    case 'sick_leave':
      return (
        <View style={{ gap: space.sm }}>
          {sickLeaveText(d.content, d.patient, signer).map((p) => (
            <Text key={p} style={styles.ink}>
              {p}
            </Text>
          ))}
          {d.content.notes && <Text style={[styles.ink, styles.italic]}>{d.content.notes}</Text>}
        </View>
      );
    case 'certificate':
      return <Text style={styles.ink}>{d.content.body}</Text>;
    case 'referral':
      return (
        <View style={{ gap: space.sm }}>
          <Text style={[styles.ink, styles.bold]}>{d.content.recipient}</Text>
          <Text style={styles.ink}>{d.content.body}</Text>
        </View>
      );
  }
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#1f2933' },
  bar: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: space.md, paddingVertical: space.sm, gap: space.sm },
  barTitle: { flex: 1, color: '#fff', fontSize: 17, fontWeight: '600' },
  close: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  sheet: { backgroundColor: '#fff', borderRadius: 4, padding: space.md, gap: space.md },
  header: { flexDirection: 'row', gap: space.sm, borderBottomWidth: 1, borderColor: '#000', paddingBottom: space.sm },
  logo: { width: 64, height: 48 },
  ink: { color: '#000', fontSize: 15, lineHeight: 21 },
  bold: { fontWeight: '700' },
  italic: { fontStyle: 'italic' },
  small: { fontSize: 12, lineHeight: 17 },
  title: { textAlign: 'center', letterSpacing: 1, marginVertical: space.sm },
  footer: { borderTopWidth: 1, borderColor: '#000', paddingTop: space.sm },
});

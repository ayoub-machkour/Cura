import Ionicons from '@expo/vector-icons/Ionicons';
import { formatDateShort, formatDayLong, formatTime, type WaitlistEntryDto } from '@cura/shared';
import { router } from 'expo-router';
import { Alert, View } from 'react-native';
import { useDoctors } from '@/features/booking/api';
import { useT } from '@/i18n';
import { useUser } from '@/lib/session';
import { AppText, Button, Card } from '@/ui/components';
import { makeStyles, radius, space, useTheme } from '@/ui/theme';
import { useLeaveWaitlist, useMyWaitlist } from './api';

const day = (iso: string) => formatDateShort(`${iso}T12:00:00Z`, 'UTC').slice(0, 5);

/**
 * Accueil : une place libérée proposée passe EN PREMIER (réservée quelques minutes) ; sinon un rappel
 * discret des inscriptions en cours, avec leur rang et de quoi quitter la liste.
 */
export function WaitlistSection() {
  const t = useT();
  const entries = useMyWaitlist().data ?? [];
  if (entries.length === 0) return null;
  const offers = entries.filter((e) => e.offer);
  const waiting = entries.filter((e) => !e.offer);
  return (
    <View style={{ gap: space.md }}>
      {offers.map((e) => (
        <OfferCard key={e.id} entry={e} />
      ))}
      {waiting.length > 0 && (
        <View accessibilityLabel={t.waitlist.mine} style={{ gap: space.sm }}>
          <AppText variant="label">{t.waitlist.mine}</AppText>
          {waiting.map((e) => (
            <EntryCard key={e.id} entry={e} />
          ))}
        </View>
      )}
    </View>
  );
}

function useDoctorOf(entry: WaitlistEntryDto) {
  const t = useT();
  const doctor = useDoctors().data?.find((d) => d.id === entry.doctorId);
  return { label: doctor ? t.common.doctor(doctor.lastName) : '', tz: doctor?.timezone ?? 'Africa/Casablanca' };
}

function OfferCard({ entry }: { entry: WaitlistEntryDto }) {
  const t = useT();
  const s = useS();
  const { colors } = useTheme();
  const user = useUser();
  const doctor = useDoctorOf(entry);
  const offer = entry.offer!;
  const when = t.common.at(formatDayLong(offer.startsAt, doctor.tz).replace(/ \d{4}$/, ''), formatTime(offer.startsAt, doctor.tz));
  const forRelative = entry.patientId !== user.patientId;
  const take = () =>
    entry.appointmentTypeId
      ? router.push({
          pathname: '/reserver/confirmer',
          params: {
            doctorId: entry.doctorId,
            serviceId: entry.appointmentTypeId,
            slotId: offer.slotId,
            startsAt: offer.startsAt,
            patientId: entry.patientId,
          },
        })
      : router.push({ pathname: '/reserver/[doctorId]', params: { doctorId: entry.doctorId } });
  return (
    <View style={s.offer} accessibilityRole="alert">
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
        <Ionicons name="notifications" size={20} color={colors.onHero} />
        <AppText variant="heading" style={{ color: colors.onHero }}>
          {t.waitlist.offerTitle}
        </AppText>
      </View>
      <AppText style={{ color: colors.onHero }}>
        {[doctor.label, forRelative ? `${entry.patientFirstName}` : null].filter(Boolean).join(' · ')}
      </AppText>
      <AppText style={{ color: colors.onHero }}>{t.waitlist.offerDetail(when, formatTime(offer.expiresAt, doctor.tz))}</AppText>
      <Button title={t.waitlist.take} variant="secondary" onPress={take} />
    </View>
  );
}

function EntryCard({ entry }: { entry: WaitlistEntryDto }) {
  const t = useT();
  const user = useUser();
  const leave = useLeaveWaitlist();
  const doctor = useDoctorOf(entry);
  const who = entry.patientId === user.patientId ? null : entry.patientFirstName;
  const confirmLeave = () =>
    Alert.alert(t.waitlist.leaveConfirm, undefined, [
      { text: t.common.cancel, style: 'cancel' },
      { text: t.waitlist.leave, style: 'destructive', onPress: () => leave.mutate(entry.id) },
    ]);
  return (
    <Card>
      <AppText>
        {[who, t.waitlist.entry(doctor.label, t.waitlist.range(day(entry.fromDate), day(entry.toDate)))].filter(Boolean).join(' · ')}
      </AppText>
      <AppText variant="muted">{`${t.waitlist.periods[entry.dayPeriod]} · ${t.waitlist.position(entry.position)}`}</AppText>
      <Button title={t.waitlist.leave} variant="ghost" loading={leave.isPending} onPress={confirmLeave} />
    </Card>
  );
}

const useS = makeStyles((colors) => ({
  offer: { backgroundColor: colors.hero, borderRadius: radius.lg, padding: space.lg, gap: space.sm },
}));

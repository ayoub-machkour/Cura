import Ionicons from '@expo/vector-icons/Ionicons';
import { formatPhone, labelsFor } from '@cura/shared';
import { router, useLocalSearchParams } from 'expo-router';
import { View } from 'react-native';
import { useDoctorProfile } from '@/features/booking/api';
import { Directions, openExternal } from '@/features/doctors/Directions';
import { useLocale, useT } from '@/i18n';
import { AppText, Badge, Banner, Button, Card, Loading, Screen } from '@/ui/components';
import { errorText } from '@/ui/errors';
import { space, useTheme } from '@/ui/theme';

/**
 * Profil du médecin, tel qu'il l'a rempli sur le site : présentation, langues, couvertures,
 * parcours, cabinet et itinéraire. Informations factuelles, sans avis ni note.
 */
export default function DoctorProfile() {
  const { doctorId } = useLocalSearchParams<{ doctorId: string }>();
  const profile = useDoctorProfile(doctorId);
  const t = useT();
  const labels = labelsFor(useLocale());
  const { colors } = useTheme();
  if (profile.isPending) return <Loading />;
  if (profile.isError) {
    return (
      <Screen>
        <Banner tone="danger" message={errorText(profile.error)} />
      </Screen>
    );
  }
  const p = profile.data;
  const c = p.cabinet;
  const tp = t.doctorProfile;
  const hasCabinet = Boolean(c.address || c.city || c.phone || c.location);

  return (
    <Screen>
      <View style={{ gap: 2 }}>
        <AppText variant="title">{t.common.doctorFull(p.firstName, p.lastName)}</AppText>
        <AppText variant="muted">{p.specialty}</AppText>
      </View>
      {p.updatedAt === null && <Banner message={tp.empty} />}

      {p.bio && (
        <Card>
          <AppText variant="label">{tp.about}</AppText>
          <AppText>{p.bio}</AppText>
        </Card>
      )}

      {(p.languages.length > 0 || p.insurances.length > 0) && (
        <Card>
          {p.languages.length > 0 && (
            <>
              <AppText variant="label">{tp.languages}</AppText>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.xs }}>
                {p.languages.map((l) => (
                  <Badge key={l} label={labels.language[l]} tone="neutral" />
                ))}
              </View>
            </>
          )}
          {p.insurances.length > 0 && (
            <>
              <AppText variant="label">{tp.insurances}</AppText>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.xs }}>
                {p.insurances.map((i) => (
                  <Badge key={i} label={labels.insurance[i]} tone="success" />
                ))}
              </View>
            </>
          )}
        </Card>
      )}

      {p.credentials.length > 0 && (
        <Card>
          <AppText variant="label">{tp.career}</AppText>
          {p.credentials.map((cr, i) => (
            <View key={i} style={{ flexDirection: 'row', gap: space.sm }}>
              <Ionicons name={cr.kind === 'diploma' ? 'school-outline' : 'briefcase-outline'} size={20} color={colors.primary} />
              <View style={{ flex: 1 }}>
                <AppText style={{ fontWeight: '600' }}>{cr.title}</AppText>
                <AppText variant="small">
                  {[
                    cr.institution,
                    cr.kind === 'diploma'
                      ? cr.startYear
                      : cr.startYear && cr.endYear
                        ? tp.range(cr.startYear, cr.endYear)
                        : cr.startYear
                          ? tp.since(cr.startYear)
                          : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </AppText>
              </View>
            </View>
          ))}
        </Card>
      )}

      {hasCabinet && (
        <Card>
          <AppText variant="label">{tp.cabinet}</AppText>
          {(c.address || c.city) && <AppText>{[c.address, c.city].filter(Boolean).join(', ')}</AppText>}
          {c.accessInfo && <AppText variant="small">{c.accessInfo}</AppText>}
          {c.location && (
            <>
              <AppText variant="small">{tp.directions}</AppText>
              <Directions location={c.location} />
            </>
          )}
          {c.phone && (
            <Button title={`${tp.call} · ⁦${formatPhone(c.phone)}⁩`} variant="ghost" onPress={() => void openExternal(`tel:${c.phone}`)} />
          )}
        </Card>
      )}

      <Button
        title={tp.book}
        onPress={() =>
          router.canGoBack() ? router.back() : router.replace({ pathname: '/reserver/[doctorId]', params: { doctorId: p.doctorId } })
        }
      />
    </Screen>
  );
}

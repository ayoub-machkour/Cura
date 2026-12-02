import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { AppointmentCard } from '@/features/appointments/AppointmentCard';
import { type Scope, useAppointmentLabels, useMyAppointments, useMyRecord } from '@/features/appointments/api';
import { AppText, Banner, Button, EmptyState, Loading, Screen } from '@/ui/components';
import { errorText } from '@/ui/errors';
import { colors, radius, space, text } from '@/ui/theme';

/** Accueil : le prochain rendez-vous en grand, la file d'attente le jour J, puis le reste. */
export default function Home() {
  const me = useMyRecord();
  const [scope, setScope] = useState<Scope>('upcoming');
  const appointments = useMyAppointments(scope);
  const label = useAppointmentLabels(appointments.data ?? []);
  const items = appointments.data ?? [];
  const [next, ...rest] = scope === 'upcoming' ? items : [undefined, ...items];

  return (
    <Screen>
      <View style={{ gap: space.xs }}>
        <AppText variant="title">{me.data ? `Bonjour ${me.data.firstName}` : 'Bonjour'}</AppText>
        <AppText variant="muted">Vos rendez-vous et ceux de vos proches.</AppText>
      </View>

      <Button title="Prendre rendez-vous" onPress={() => router.navigate('/reserver')} />

      <View
        accessibilityRole="tablist"
        style={{ flexDirection: 'row', backgroundColor: colors.surfaceMuted, borderRadius: radius.md, padding: 3 }}
      >
        {(['upcoming', 'past'] as const).map((s) => (
          <Pressable
            key={s}
            accessibilityRole="tab"
            accessibilityLabel={s === 'upcoming' ? 'À venir' : 'Historique'}
            accessibilityState={{ selected: scope === s }}
            onPress={() => setScope(s)}
            style={{
              flex: 1,
              minHeight: 40,
              alignItems: 'center',
              justifyContent: 'center',
              borderRadius: radius.sm,
              backgroundColor: scope === s ? colors.surface : 'transparent',
            }}
          >
            <Text style={[text.small, { fontWeight: '600', color: scope === s ? colors.primary : colors.inkMuted }]}>
              {s === 'upcoming' ? 'À venir' : 'Historique'}
            </Text>
          </Pressable>
        ))}
      </View>

      {appointments.isPending ? (
        <Loading />
      ) : appointments.isError ? (
        <Banner tone="danger" message={errorText(appointments.error)} />
      ) : items.length === 0 ? (
        <EmptyState
          title={scope === 'upcoming' ? 'Aucun rendez-vous à venir' : 'Aucune visite pour le moment'}
          message={scope === 'upcoming' ? 'Réservez en quelques secondes, pour vous ou un proche.' : undefined}
        />
      ) : (
        <View style={{ gap: space.md }}>
          {next && <AppointmentCard appointment={next} labels={label(next)} highlight />}
          {rest.map((a) => a && <AppointmentCard key={a.id} appointment={a} labels={label(a)} />)}
        </View>
      )}
    </Screen>
  );
}

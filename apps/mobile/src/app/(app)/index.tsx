import type { AppointmentDto } from '@cura/shared';
import { router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { AppointmentCard, type AppointmentLabels } from '@/features/appointments/AppointmentCard';
import { type Scope, useAppointmentLabels, useMyAppointments, useMyRecord } from '@/features/appointments/api';
import { groupByPerson, type Person, peopleOf } from '@/features/appointments/people';
import { useFamily } from '@/features/booking/api';
import { useUser } from '@/lib/session';
import { AppText, Banner, Button, EmptyState, Loading, Screen } from '@/ui/components';
import { errorText } from '@/ui/errors';
import { Chips, Segmented } from '@/ui/segmented';
import { colors, radius, space } from '@/ui/theme';

const ALL = 'all';
const SCOPES = [
  { value: 'upcoming', label: 'À venir' },
  { value: 'past', label: 'Historique' },
] as const;

/**
 * Accueil : les rendez-vous de chaque personne de la famille dans SA section (jamais mélangés),
 * le prochain de chacun en évidence. Un filtre permet de n'afficher qu'une personne.
 */
export default function Home() {
  const user = useUser();
  const me = useMyRecord();
  const family = useFamily();
  const [scope, setScope] = useState<Scope>('upcoming');
  const [who, setWho] = useState<string>(ALL);
  const appointments = useMyAppointments(scope);
  const label = useAppointmentLabels(appointments.data ?? []);

  // Identité connue dès la session : ses propres rendez-vous ne passent jamais pour ceux d'un proche.
  const self = user.patientId ? { id: user.patientId, firstName: me.data?.firstName ?? 'Moi' } : null;
  const people = peopleOf(self, family.data ?? []);
  const hasFamily = people.length > 1;
  const selected = people.find((p) => p.id === who);
  const items = appointments.data ?? [];
  const groups = groupByPerson(selected ? items.filter((a) => a.patientId === selected.id) : items, people);

  return (
    <Screen>
      <View style={{ gap: space.xs }}>
        <AppText variant="title">{me.data ? `Bonjour ${me.data.firstName}` : 'Bonjour'}</AppText>
        <AppText variant="muted">{hasFamily ? 'Vos rendez-vous et ceux de vos proches.' : 'Vos rendez-vous.'}</AppText>
      </View>

      <Button title="Prendre rendez-vous" onPress={() => router.navigate('/reserver')} />

      {hasFamily && (
        <Chips
          label="Afficher les rendez-vous de"
          options={[{ value: ALL, label: 'Tout le monde' }, ...people.map((p) => ({ value: p.id, label: p.name }))]}
          value={selected ? who : ALL}
          onChange={setWho}
        />
      )}
      <Segmented options={SCOPES} value={scope} onChange={setScope} />

      {appointments.isPending ? (
        <Loading />
      ) : appointments.isError ? (
        <Banner tone="danger" message={errorText(appointments.error)} />
      ) : groups.length === 0 ? (
        <EmptyState
          title={emptyTitle(scope, selected)}
          message={scope === 'upcoming' ? 'Réservez en quelques secondes, pour vous ou un proche.' : undefined}
        />
      ) : (
        <View style={{ gap: space.xl }}>
          {groups.map((g) => (
            <PersonSection
              key={g.person.id}
              person={g.person}
              // Un seul compte sans proche, ou une seule personne choisie : pas d'en-tête redondant.
              showHeader={hasFamily && !selected}
              appointments={g.appointments}
              highlightFirst={scope === 'upcoming'}
              label={label}
            />
          ))}
        </View>
      )}
    </Screen>
  );
}

function emptyTitle(scope: Scope, person: Person | undefined): string {
  if (!person || person.relation === null) return scope === 'upcoming' ? 'Aucun rendez-vous à venir' : 'Aucune visite pour le moment';
  return scope === 'upcoming' ? `Aucun rendez-vous à venir pour ${person.firstName}` : `Aucune visite pour ${person.firstName}`;
}

function PersonSection({
  person,
  showHeader,
  appointments,
  highlightFirst,
  label,
}: {
  person: Person;
  showHeader: boolean;
  appointments: AppointmentDto[];
  highlightFirst: boolean;
  label: (a: AppointmentDto) => AppointmentLabels;
}) {
  return (
    <View accessibilityLabel={`Rendez-vous : ${person.name}`} style={{ gap: space.md }}>
      {showHeader && (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
          <View
            style={{
              width: 32,
              height: 32,
              borderRadius: radius.pill,
              backgroundColor: colors.primarySoft,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <AppText variant="label" style={{ color: colors.primary }}>
              {person.firstName.charAt(0).toUpperCase()}
            </AppText>
          </View>
          <View>
            <AppText variant="heading" accessibilityRole="header">
              {person.name}
            </AppText>
            {person.relation && <AppText variant="small">{person.relation}</AppText>}
          </View>
        </View>
      )}
      {appointments.map((a, i) => (
        // La section dit déjà pour qui : pas de « Pour Yasmine » répété sur chaque carte.
        <AppointmentCard key={a.id} appointment={a} labels={{ ...label(a), forWhom: null }} highlight={highlightFirst && i === 0} />
      ))}
    </View>
  );
}

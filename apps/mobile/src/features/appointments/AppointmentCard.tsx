import type { AppointmentDto, AppointmentStatus } from '@cura/shared';
import { formatDayLong, formatTime } from '@cura/shared';
import { Alert, View } from 'react-native';
import { AppText, Badge, Banner, Button, Card, type Tone } from '@/ui/components';
import { errorText } from '@/ui/errors';
import { space } from '@/ui/theme';
import { useAppointmentAction, useQueuePosition } from './api';

/** Statuts vus par le patient (formulés pour lui, pas pour le cabinet). */
export const PATIENT_STATUS: Record<AppointmentStatus, { label: string; tone: Tone }> = {
  scheduled: { label: 'À confirmer', tone: 'warning' },
  confirmed: { label: 'Confirmé', tone: 'success' },
  checked_in: { label: 'En salle d’attente', tone: 'info' },
  in_consultation: { label: 'En consultation', tone: 'primary' },
  completed: { label: 'Terminé', tone: 'neutral' },
  cancelled: { label: 'Annulé', tone: 'neutral' },
  no_show: { label: 'Absent', tone: 'danger' },
};

export interface AppointmentLabels {
  doctor: string;
  timezone: string;
  service: string;
  forWhom: string | null;
}

/** Le patient peut confirmer ou annuler tant qu'il n'est pas arrivé au cabinet (règle de l'API). */
const CAN_ACT: ReadonlySet<AppointmentStatus> = new Set(['scheduled', 'confirmed']);

export function AppointmentCard({
  appointment: a,
  labels,
  highlight = false,
}: {
  appointment: AppointmentDto;
  labels: AppointmentLabels;
  highlight?: boolean;
}) {
  const action = useAppointmentAction();
  const status = PATIENT_STATUS[a.status];
  const isToday = new Date(a.startsAt).toDateString() === new Date().toDateString();
  const inQueue = isToday && (a.status === 'checked_in' || a.status === 'confirmed' || a.status === 'scheduled');
  const queue = useQueuePosition(inQueue && a.status === 'checked_in' ? a.id : undefined);
  const pending = action.isPending && action.variables?.id === a.id;

  const cancel = () =>
    Alert.alert(
      'Annuler ce rendez-vous ?',
      `${labels.service} — ${formatDayLong(a.startsAt, labels.timezone)} à ${formatTime(a.startsAt, labels.timezone)}`,
      [
        { text: 'Garder', style: 'cancel' },
        {
          text: 'Annuler le rendez-vous',
          style: 'destructive',
          onPress: () => action.mutate({ id: a.id, action: 'cancel', version: a.version }),
        },
      ],
    );

  return (
    <Card
      accessibilityLabel={`Rendez-vous ${labels.service} le ${formatDayLong(a.startsAt, labels.timezone)} à ${formatTime(a.startsAt, labels.timezone)}`}
    >
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: space.sm }}>
        <AppText variant="small">{highlight ? 'Prochain rendez-vous' : formatDayLong(a.startsAt, labels.timezone)}</AppText>
        <Badge label={status.label} tone={status.tone} />
      </View>
      {highlight && <AppText variant="heading">{formatDayLong(a.startsAt, labels.timezone)}</AppText>}
      <AppText variant={highlight ? 'title' : 'label'}>{a.slotId ? formatTime(a.startsAt, labels.timezone) : 'Sans rendez-vous'}</AppText>
      <AppText>{`${labels.service} · ${labels.doctor}`}</AppText>
      {labels.forWhom && <AppText variant="muted">{`Pour ${labels.forWhom}`}</AppText>}

      {a.status === 'checked_in' && queue.data && (
        <Banner
          tone="info"
          title="Vous êtes en salle d’attente"
          message={
            queue.data.patientsAhead === 0
              ? 'C’est bientôt votre tour.'
              : `${queue.data.patientsAhead} patient${(queue.data.patientsAhead ?? 0) > 1 ? 's' : ''} avant vous.`
          }
        />
      )}
      {a.status === 'in_consultation' && <Banner tone="success" message="Le médecin vous reçoit." />}
      {action.isError && action.variables?.id === a.id && <Banner tone="danger" message={errorText(action.error)} />}

      {CAN_ACT.has(a.status) && (
        <View style={{ flexDirection: 'row', gap: space.sm, marginTop: space.xs }}>
          {a.status === 'scheduled' && (
            <View style={{ flex: 1 }}>
              <Button
                title="Confirmer"
                loading={pending && action.variables?.action === 'confirm'}
                onPress={() => action.mutate({ id: a.id, action: 'confirm', version: a.version })}
              />
            </View>
          )}
          <View style={{ flex: 1 }}>
            <Button title="Annuler" variant="secondary" disabled={pending} onPress={cancel} />
          </View>
        </View>
      )}
    </Card>
  );
}

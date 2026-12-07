import { addDays, type AppointmentDto, localDate, type SlotDto } from '@cura/shared';
import { act, screen, userEvent, waitFor, within } from '@testing-library/react-native';
import { Alert } from 'react-native';
import { fakeApi, nativeSession, PATIENT_RECORD, PATIENT_USER } from '@/test/fake-api';
import { renderApp } from '@/test/render';

jest.setTimeout(30_000);

const DOCTOR = {
  id: '11111111-1111-4111-8111-111111111111',
  firstName: 'Karim',
  lastName: 'Benali',
  specialty: 'Médecine générale',
  timezone: 'UTC',
};
const SERVICE = { id: '33333333-3333-4333-8333-333333333333', label: 'Consultation', durationMinutes: 30, priceCents: 25000 };
const page = <T,>(data: T[]) => ({ data, page: { limit: 50, nextCursor: null, hasMore: false } });

const appt = (over: Partial<AppointmentDto>): AppointmentDto => ({
  id: 'c0000000-0000-4000-8000-000000000001',
  doctorId: DOCTOR.id,
  patientId: PATIENT_USER.patientId,
  appointmentTypeId: SERVICE.id,
  slotId: 'a0000000-0000-4000-8000-000000000001',
  isWalkIn: false,
  startsAt: '2030-06-20T09:00:00.000Z',
  endsAt: '2030-06-20T09:30:00.000Z',
  status: 'scheduled',
  source: 'mobile',
  version: 1,
  checkedInAt: null,
  consultationStartedAt: null,
  completedAt: null,
  followUpOfId: null,
  ...over,
});

function signedIn() {
  return fakeApi()
    .on('POST /auth/native/refresh', { body: nativeSession(2) })
    .on('GET /auth/me', { body: PATIENT_USER })
    .on('GET /public/doctors', { body: page([DOCTOR]) })
    .on(`GET /public/doctors/${DOCTOR.id}/services`, { body: page([SERVICE]) });
}

describe('accueil', () => {
  it('prénom, prochain rendez-vous en grand (médecin, soin, statut), puis les suivants', async () => {
    const api = signedIn().on('GET /appointments/me', ({ query }) =>
      query.get('scope') === 'upcoming'
        ? {
            body: page([
              appt({}),
              appt({ id: 'c0000000-0000-4000-8000-000000000002', startsAt: '2030-06-25T14:00:00.000Z', status: 'confirmed' }),
            ]),
          }
        : { body: page([appt({ id: 'c0000000-0000-4000-8000-000000000003', startsAt: '2029-01-10T10:00:00.000Z', status: 'completed' })]) },
    );
    const user = userEvent.setup();
    await renderApp({ api, refreshToken: 'saved-refresh-token-0001' });

    expect(await screen.findByText('Bonjour Amina')).toBeOnTheScreen();
    expect(await screen.findByText('Prochain rendez-vous')).toBeOnTheScreen();
    expect(screen.getByText('09:00')).toBeOnTheScreen();
    expect(screen.getAllByText('Consultation · Dr Benali').length).toBe(2);
    expect(screen.getByText('À confirmer')).toBeOnTheScreen();
    expect(screen.getByText('Confirmé')).toBeOnTheScreen();

    await user.press(screen.getByRole('tab', { name: 'Historique' }));
    expect(await screen.findByText('Terminé')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Annuler' })).toBeNull(); // passé : aucune action
  });

  it('famille : une section par personne (jamais mélangées), puis filtre sur une seule personne', async () => {
    const YASMINE = 'bbbbbbbb-0000-4000-8000-000000000002';
    const ADAM = 'bbbbbbbb-0000-4000-8000-000000000003';
    const child = (id: string, firstName: string, birthDate: string) => ({
      patient: { ...PATIENT_RECORD, id, firstName, birthDate, nationalId: null, email: null },
      relationship: 'child',
    });
    const api = signedIn()
      .on('GET /me/family', { body: { data: [child(YASMINE, 'Yasmine', '2016-05-10'), child(ADAM, 'Adam', '2019-02-01')] } })
      .on('GET /appointments/me', ({ query }) =>
        query.get('scope') === 'upcoming'
          ? {
              // Ordre chronologique de l'API : les personnes y sont entremêlées.
              body: page([
                appt({ id: 'c0000000-0000-4000-8000-000000000011', patientId: YASMINE, startsAt: '2030-06-18T09:00:00.000Z' }),
                appt({ id: 'c0000000-0000-4000-8000-000000000012', startsAt: '2030-06-19T10:00:00.000Z', status: 'confirmed' }),
                appt({ id: 'c0000000-0000-4000-8000-000000000013', patientId: YASMINE, startsAt: '2030-06-21T11:00:00.000Z' }),
              ]),
            }
          : { body: page([]) },
      );
    const user = userEvent.setup();
    await renderApp({ api, refreshToken: 'saved-refresh-token-0001' });

    const mine = await screen.findByLabelText('Rendez-vous : Moi');
    const yasmine = screen.getByLabelText('Rendez-vous : Yasmine');
    expect(screen.queryByLabelText('Rendez-vous : Adam')).toBeNull(); // aucun rendez-vous : pas de section vide
    // Moi d'abord, puis les proches ; chacun son « prochain rendez-vous ».
    expect(within(mine).getByText('10:00')).toBeOnTheScreen();
    expect(within(mine).getByText('Prochain rendez-vous')).toBeOnTheScreen();
    expect(within(yasmine).getByText('votre enfant')).toBeOnTheScreen();
    expect(within(yasmine).getByText('Prochain rendez-vous')).toBeOnTheScreen();
    expect(within(yasmine).getByText('09:00')).toBeOnTheScreen();
    expect(within(yasmine).getAllByLabelText(/^Rendez-vous Consultation/)).toHaveLength(2);
    expect(screen.queryByText(/^Pour /)).toBeNull(); // la section dit déjà pour qui

    await user.press(screen.getByRole('radio', { name: 'Adam' }));
    expect(await screen.findByText('Aucun rendez-vous à venir pour Adam')).toBeOnTheScreen();
    await user.press(screen.getByRole('radio', { name: 'Yasmine' }));
    expect(await screen.findAllByLabelText(/^Rendez-vous Consultation/)).toHaveLength(2);
    expect(screen.queryByText('10:00')).toBeNull();
    await user.press(screen.getByRole('radio', { name: 'Tout le monde' }));
    expect(await screen.findAllByLabelText(/^Rendez-vous Consultation/)).toHaveLength(3);
  });

  it('compte sans proche : pas de filtre ni d’en-tête de section', async () => {
    await renderApp({ api: signedIn().on('GET /appointments/me', { body: page([appt({})]) }), refreshToken: 'saved-refresh-token-0001' });
    expect(await screen.findByText('Prochain rendez-vous')).toBeOnTheScreen();
    expect(screen.queryByRole('radio', { name: 'Tout le monde' })).toBeNull();
    expect(screen.queryByRole('header', { name: 'Moi' })).toBeNull();
  });

  it('aucun rendez-vous : invitation à réserver ; le bouton mène à la réservation', async () => {
    const user = userEvent.setup();
    await renderApp({ api: signedIn(), refreshToken: 'saved-refresh-token-0001' });
    expect(await screen.findByText('Aucun rendez-vous à venir')).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Prendre rendez-vous' }));
    // Un seul médecin : directement le choix du soin.
    expect(await screen.findByText('Pour quel motif ?')).toBeOnTheScreen();
  });

  it('confirmer sa présence envoie la version connue ; annuler demande d’abord une confirmation', async () => {
    let list = [appt({})];
    const calls: { route: string; body: unknown }[] = [];
    const api = signedIn()
      .on('GET /appointments/me', ({ query }) => ({ body: page(query.get('scope') === 'upcoming' ? list : []) }))
      .on('POST /appointments/:id/confirm', ({ body }) => {
        calls.push({ route: 'confirm', body });
        list = [appt({ status: 'confirmed', version: 2 })];
        return { body: list[0] };
      })
      .on('POST /appointments/:id/cancel', ({ body }) => {
        calls.push({ route: 'cancel', body });
        list = [];
        return { body: appt({ status: 'cancelled' }) };
      });
    const alert = jest.spyOn(Alert, 'alert');
    const user = userEvent.setup();
    await renderApp({ api, refreshToken: 'saved-refresh-token-0001' });

    await user.press(await screen.findByRole('button', { name: 'Confirmer' }));
    expect(await screen.findByText('Confirmé')).toBeOnTheScreen();
    expect(calls[0]).toEqual({ route: 'confirm', body: { expectedVersion: 1 } });

    await user.press(screen.getByRole('button', { name: 'Annuler' }));
    expect(alert).toHaveBeenCalledWith('Annuler ce rendez-vous ?', expect.stringContaining('Consultation'), expect.any(Array));
    expect(calls).toHaveLength(1); // rien n'est annulé sans confirmation
    const buttons = alert.mock.calls[0]![2]!;
    await act(async () => buttons.find((b) => b.style === 'destructive')!.onPress!());
    expect(await screen.findByText('Aucun rendez-vous à venir')).toBeOnTheScreen();
    expect(calls.at(-1)!.route).toBe('cancel');
  });

  it('changer de rendez-vous : nouvelle heure chez le même médecin ; pris entre-temps, les plus proches sont proposés', async () => {
    const tomorrow = addDays(localDate(new Date(), 'UTC'), 1);
    const slot = (id: string, time: string): SlotDto => ({
      id,
      doctorId: DOCTOR.id,
      startsAt: `${tomorrow}T${time}:00.000Z`,
      endsAt: `${tomorrow}T${time}:30.000Z`,
    });
    const current = slot(appt({}).slotId!, '08:00');
    const s10 = slot('a0000000-0000-4000-8000-000000000010', '10:00');
    const s11 = slot('a0000000-0000-4000-8000-000000000011', '11:00');
    const bodies: { slotId: string; idempotencyKey: string }[] = [];
    const api = signedIn()
      .on('GET /appointments/me', ({ query }) => ({ body: page(query.get('scope') === 'upcoming' ? [appt({})] : []) }))
      .on(`GET /doctors/${DOCTOR.id}/slots`, () => ({ body: page([current, s10, s11]) }))
      .on('POST /appointments/:id/reschedule', ({ body }) => {
        const b = body as { slotId: string; idempotencyKey: string };
        bodies.push(b);
        if (b.slotId === s10.id) return { status: 409, body: { code: 'SLOT_UNAVAILABLE', message: 'Pris', alternatives: [s11] } };
        return { body: appt({ id: 'c0000000-0000-4000-8000-000000000002', slotId: b.slotId, status: 'confirmed' }) };
      });
    const user = userEvent.setup();
    await renderApp({ api, refreshToken: 'saved-refresh-token-0001' });

    await user.press(await screen.findByRole('button', { name: 'Changer la date ou l’heure' }));
    expect(await screen.findByText('Votre rendez-vous actuel')).toBeOnTheScreen();
    // Son propre créneau n'est pas proposé.
    expect(await screen.findByRole('button', { name: 'Créneau de 10:00' })).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Créneau de 08:00' })).toBeNull();

    await user.press(screen.getByRole('button', { name: 'Créneau de 10:00' }));
    await user.press(screen.getByRole('button', { name: /^Déplacer au .*10:00$/ }));
    expect(await screen.findByText('Ce créneau vient d’être pris')).toBeOnTheScreen();

    await user.press(screen.getByRole('button', { name: /^Déplacer au .*11:00$/ }));
    expect(await screen.findByText('Rendez-vous déplacé')).toBeOnTheScreen();
    expect(bodies.map((b) => b.slotId)).toEqual([s10.id, s11.id]);
    expect(bodies[1]!.idempotencyKey).not.toBe(bodies[0]!.idempotencyKey);
  });

  it('historique : un rendez-vous passé resté « à confirmer » s’affiche « Passé », sans Confirmer ni Annuler', async () => {
    const api = signedIn().on('GET /appointments/me', ({ query }) =>
      query.get('scope') === 'past'
        ? { body: page([appt({ startsAt: '2020-01-10T10:00:00.000Z', status: 'scheduled' })]) }
        : { body: page([]) },
    );
    const user = userEvent.setup();
    await renderApp({ api, refreshToken: 'saved-refresh-token-0001' });
    await user.press(await screen.findByRole('tab', { name: 'Historique' }));
    expect(await screen.findByText('Passé')).toBeOnTheScreen();
    expect(screen.queryByText('À confirmer')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Confirmer' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Annuler' })).toBeNull();
  });

  it('les rendez-vous annulés n’apparaissent plus dans l’application ; le prochain est le premier rendez-vous actif', async () => {
    const api = signedIn().on('GET /appointments/me', ({ query }) =>
      query.get('scope') === 'upcoming'
        ? {
            body: page([
              appt({ id: 'c0000000-0000-4000-8000-000000000021', startsAt: '2030-06-18T09:00:00.000Z', status: 'cancelled' }),
              appt({ id: 'c0000000-0000-4000-8000-000000000023', startsAt: '2030-06-25T14:00:00.000Z', status: 'confirmed' }),
            ]),
          }
        : { body: page([appt({ id: 'c0000000-0000-4000-8000-000000000024', startsAt: '2029-01-10T10:00:00.000Z', status: 'cancelled' })]) },
    );
    const user = userEvent.setup();
    await renderApp({ api, refreshToken: 'saved-refresh-token-0001' });

    expect(await screen.findByText('Prochain rendez-vous')).toBeOnTheScreen();
    expect(screen.getByText('14:00')).toBeOnTheScreen();
    expect(screen.queryByText('Annulé')).toBeNull();
    expect(screen.getAllByLabelText(/^Rendez-vous Consultation/)).toHaveLength(1);
    await user.press(screen.getByRole('tab', { name: 'Historique' }));
    expect(await screen.findByText('Aucune visite pour le moment')).toBeOnTheScreen();
  });

  it('la cloche en haut de l’accueil indique les non lues et ouvre les notifications', async () => {
    const user = userEvent.setup();
    await renderApp({
      api: signedIn().on('GET /notifications/unread-count', { body: { count: 3 } }),
      refreshToken: 'saved-refresh-token-0001',
    });
    await user.press(await screen.findByRole('button', { name: 'Ouvrir les notifications (3 non lues)' }));
    expect(await screen.findByText('Aucune notification')).toBeOnTheScreen();
  });

  it('le jour J, en salle d’attente : nombre de patients avant soi, mis à jour en direct', async () => {
    let ahead = 2;
    const today = new Date();
    today.setHours(Math.min(today.getHours(), 22), 0, 0, 0);
    const api = signedIn()
      .on('GET /appointments/me', { body: page([appt({ status: 'checked_in', startsAt: today.toISOString() })]) })
      .on('GET /appointments/:id/queue-position', () => ({ body: { appointmentId: 'x', status: 'checked_in', patientsAhead: ahead } }));
    const { socket } = await renderApp({ api, refreshToken: 'saved-refresh-token-0001' });
    expect(await screen.findByText('Vous êtes en salle d’attente')).toBeOnTheScreen();
    expect(screen.getByText('2 patients avant vous.')).toBeOnTheScreen();

    ahead = 0;
    await act(async () => socket.fire('appointment.status_changed', { id: '1', type: 'appointment.status_changed', data: {} }));
    expect(await screen.findByText('C’est bientôt votre tour.')).toBeOnTheScreen();
  });
});

describe('profil', () => {
  it('affiche identité et coordonnées ; modifie le téléphone (normalisé) et efface l’email', async () => {
    let sent: unknown;
    const api = signedIn().on('PATCH /patients/me', ({ body }) => {
      sent = body;
      return { body: { ...PATIENT_RECORD, phone: '+212700112233', email: null, coverage: 'cnops' } };
    });
    const user = userEvent.setup();
    await renderApp({ api, refreshToken: 'saved-refresh-token-0001' });
    await user.press(await screen.findByRole('button', { name: /^Profil, tab/ }));

    expect(await screen.findByText('Amina El Amrani')).toBeOnTheScreen();
    expect(screen.getByText('12/04/1990 (', { exact: false })).toBeOnTheScreen();
    expect(screen.getByText('AB123456')).toBeOnTheScreen();
    expect(screen.getByText(/\+212 6 12 34 56 78/)).toBeOnTheScreen();

    await user.press(screen.getByRole('button', { name: 'Modifier mes coordonnées' }));
    await user.clear(screen.getByLabelText('Téléphone'));
    await user.type(screen.getByLabelText('Téléphone'), '07 00 11 22 33');
    await user.clear(screen.getByLabelText('Email de contact'));
    await user.press(screen.getByRole('radio', { name: 'CNOPS' }));
    await user.press(screen.getByRole('button', { name: 'Enregistrer' }));

    expect(await screen.findByText('Vos coordonnées sont à jour.')).toBeOnTheScreen();
    expect(sent).toEqual({ phone: '+212700112233', email: null, coverage: 'cnops' });
    expect(screen.getByText('CNOPS')).toBeOnTheScreen();
    expect(screen.getByText(/\+212 7 00 11 22 33/)).toBeOnTheScreen();
  });
});

describe('après une réservation', () => {
  it('« Voir mes rendez-vous » ramène à l’accueil', async () => {
    const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    const slot = {
      id: 'a0000000-0000-4000-8000-000000000009',
      doctorId: DOCTOR.id,
      startsAt: `${tomorrow}T09:00:00.000Z`,
      endsAt: `${tomorrow}T09:30:00.000Z`,
    };
    const api = signedIn()
      .on(`GET /doctors/${DOCTOR.id}/slots`, { body: page([slot]) })
      .on('POST /slots/:id/hold', {
        body: { slotId: slot.id, holdToken: 'hold-token-1234567890', expiresAt: new Date(Date.now() + 300_000).toISOString() },
      })
      .on('POST /appointments', { status: 201, body: { id: 'c9' } });
    const user = userEvent.setup();
    await renderApp({ api, refreshToken: 'saved-refresh-token-0001' });
    await user.press(await screen.findByRole('button', { name: 'Prendre rendez-vous' }));
    await user.press(await screen.findByRole('button', { name: /^Consultation, 30 min/ }));
    await user.press(await screen.findByRole('button', { name: 'Créneau de 09:00' }));
    await user.press(screen.getByRole('button', { name: /^Continuer/ }));
    await user.press(await screen.findByRole('button', { name: 'Confirmer le rendez-vous' }));
    await user.press(await screen.findByRole('button', { name: 'Voir mes rendez-vous' }));
    await waitFor(() => expect(screen.getByText('Bonjour Amina')).toBeOnTheScreen());
  });
});

import { ar } from '@/i18n/ar';
import { addDays, localDate, type WaitlistEntryDto } from '@cura/shared';
import { screen, userEvent } from '@testing-library/react-native';
import { fakeApi, nativeSession, PATIENT_USER } from '@/test/fake-api';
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
const today = localDate(new Date(), 'UTC');
const page = <T,>(data: T[]) => ({ data, page: { limit: 100, nextCursor: null, hasMore: false } });

const OFFER_START = `${addDays(today, 1)}T09:00:00.000Z`;
const ENTRY: WaitlistEntryDto = {
  id: 'eeeeeeee-0000-4000-8000-000000000001',
  patientId: PATIENT_USER.patientId!,
  patientFirstName: 'Amina',
  patientLastName: 'El Amrani',
  doctorId: DOCTOR.id,
  appointmentTypeId: SERVICE.id,
  fromDate: today,
  toDate: addDays(today, 13),
  dayPeriod: 'any',
  createdAt: new Date().toISOString(),
  position: 1,
  addedByPatient: true,
  offer: null,
};

function api(entries: WaitlistEntryDto[] = []) {
  return fakeApi()
    .on('POST /auth/native/refresh', { body: nativeSession(2) })
    .on('GET /auth/me', { body: PATIENT_USER })
    .on('GET /public/doctors', { body: page([DOCTOR]) })
    .on(`GET /public/doctors/${DOCTOR.id}/services`, { body: page([SERVICE]) })
    .on(`GET /doctors/${DOCTOR.id}/slots`, { body: page([]) })
    .on('GET /me/family', { body: { data: [] } })
    .on('GET /waitlist/mine', () => ({ body: { data: entries } }));
}

describe('liste d’attente', () => {
  it('aucun horaire libre : inscription en trois choix (délai, moment), prévenu ensuite', async () => {
    let sent: Record<string, unknown> | undefined;
    const user = userEvent.setup();
    await renderApp({
      api: api().on('POST /waitlist', ({ body }) => {
        sent = body as Record<string, unknown>;
        return { status: 201, body: { ...ENTRY, dayPeriod: 'morning' } };
      }),
      refreshToken: 'saved-refresh-token-0001',
    });
    await screen.findByText('Bonjour Amina');
    await user.press(screen.getByRole('button', { name: /^Réserver, tab/ }));
    await user.press(await screen.findByRole('button', { name: /^Consultation, 30 min/ }));
    await user.press(await screen.findByRole('button', { name: 'M’inscrire sur la liste d’attente' }));

    expect(await screen.findByText(/la place vous est proposée par notification/)).toBeOnTheScreen();
    await user.press(screen.getByRole('radio', { name: 'Ce mois-ci' }));
    await user.press(screen.getByRole('radio', { name: 'Le matin' }));
    await user.press(screen.getByRole('button', { name: 'M’inscrire' }));

    expect(await screen.findByText('Vous êtes sur la liste d’attente')).toBeOnTheScreen();
    expect(sent).toEqual({
      doctorId: DOCTOR.id,
      appointmentTypeId: SERVICE.id,
      fromDate: today,
      toDate: addDays(today, 29),
      dayPeriod: 'morning',
    });
  });

  it('place libérée : en tête de l’accueil, réservée en un geste', async () => {
    let booked: Record<string, unknown> | undefined;
    const offered: WaitlistEntryDto = {
      ...ENTRY,
      offer: {
        slotId: 'a0000000-0000-4000-8000-000000000001',
        startsAt: OFFER_START,
        endsAt: OFFER_START,
        expiresAt: new Date(Date.now() + 25 * 60_000).toISOString(),
      },
    };
    const user = userEvent.setup();
    await renderApp({
      api: api([offered])
        .on('POST /slots/:id/hold', {
          body: { slotId: 'x', holdToken: 'hold-token-1234567890', expiresAt: new Date(Date.now() + 300_000).toISOString() },
        })
        .on('POST /appointments', ({ body }) => {
          booked = body as Record<string, unknown>;
          return { status: 201, body: { id: 'c1' } };
        }),
      refreshToken: 'saved-refresh-token-0001',
    });
    expect(await screen.findByText('Une place s’est libérée')).toBeOnTheScreen();
    expect(screen.getByText(/09:00\. Réservée pour vous jusqu’à/)).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Réserver cette place' }));
    await user.press(await screen.findByRole('button', { name: 'Confirmer le rendez-vous' }));
    expect(await screen.findByText('Rendez-vous réservé')).toBeOnTheScreen();
    expect(booked).toMatchObject({ slotId: offered.offer!.slotId, appointmentTypeId: SERVICE.id });
  });

  it('inscription en cours : une phrase claire (rang, moment, jours), on peut quitter la liste', async () => {
    await renderApp({ api: api([{ ...ENTRY, position: 2 }]), refreshToken: 'saved-refresh-token-0001' });
    expect(await screen.findByText(/^Vous êtes 2e sur la liste, du \d{2}\/\d{2} au \d{2}\/\d{2}\.$/)).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Quitter la liste' })).toBeOnTheScreen();
  });
});

describe('phrase de la carte, en darija', () => {
  it('premier sur la liste : le moment de la journée et le jour, ou la période', () => {
    expect(ar.waitlist.standing(1, 'afternoon', '21/06', '21/06')).toBe('نتا اللول اللي غيجيه الخبار العشية ديال نهار 21/06.');
    expect(ar.waitlist.standing(1, 'morning', '21/06', '21/06')).toBe('نتا اللول اللي غيجيه الخبار الصباح ديال نهار 21/06.');
    expect(ar.waitlist.standing(1, 'any', '21/06', '25/06')).toBe('نتا اللول اللي غيجيه الخبار إلا ماجاش شي حد فالمدة من 21/06 حتى 25/06.');
    expect(ar.waitlist.standing(3, 'morning', '21/06', '25/06')).toBe('نتا الرقم 3 فاللائحة، الصباح، فالمدة من 21/06 حتى 25/06.');
  });
});

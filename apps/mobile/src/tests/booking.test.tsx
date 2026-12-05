import { addDays, localDate, type SlotDto } from '@cura/shared';
import { act, screen, userEvent, waitFor } from '@testing-library/react-native';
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

// Dates relatives à aujourd'hui : demain (3 créneaux) et après-demain + 2 (1 créneau).
const today = localDate(new Date(), 'UTC');
const D1 = addDays(today, 1);
const D3 = addDays(today, 3);
const slot = (id: string, date: string, time: string): SlotDto => ({
  id,
  doctorId: DOCTOR.id,
  startsAt: `${date}T${time}:00.000Z`,
  endsAt: `${date}T${time}:00.000Z`,
});
const S1 = slot('a0000000-0000-4000-8000-000000000001', D1, '09:00');
const S2 = slot('a0000000-0000-4000-8000-000000000002', D1, '10:30');
const S3 = slot('a0000000-0000-4000-8000-000000000003', D1, '15:00');
const S4 = slot('a0000000-0000-4000-8000-000000000004', D3, '11:00');
const page = <T,>(data: T[]) => ({ data, page: { limit: 100, nextCursor: null, hasMore: false } });

function bookingApi(slots: SlotDto[] = [S1, S2, S3, S4]) {
  return fakeApi()
    .on('POST /auth/native/refresh', { body: nativeSession(2) })
    .on('GET /auth/me', { body: PATIENT_USER })
    .on('GET /public/doctors', { body: page([DOCTOR]) })
    .on(`GET /public/doctors/${DOCTOR.id}/services`, { body: page([SERVICE]) })
    .on(`GET /doctors/${DOCTOR.id}/slots`, () => ({ body: page(slots) }))
    .on('GET /me/family', { body: { data: [] } })
    .on('POST /slots/:id/hold', {
      body: { slotId: 'x', holdToken: 'hold-token-1234567890', expiresAt: new Date(Date.now() + 300_000).toISOString() },
    });
}

async function openCalendar(api = bookingApi()) {
  const user = userEvent.setup();
  const app = await renderApp({ api, refreshToken: 'saved-refresh-token-0001' });
  await screen.findByText('Bonjour Amina');
  await user.press(screen.getByRole('button', { name: /^Réserver, tab/ }));
  // Un seul médecin : l'étape « médecin » est passée automatiquement.
  await user.press(await screen.findByRole('button', { name: /^Consultation, 30 min/ }));
  await screen.findByText('Quand souhaitez-vous venir ?');
  return { ...app, user };
}

describe('prise de rendez-vous', () => {
  it('parcours complet : soin → jour → heure → pré-réservation → confirmation', async () => {
    let booked: Record<string, unknown> | undefined;
    const api = bookingApi().on('POST /appointments', ({ body }) => {
      booked = body as Record<string, unknown>;
      return { status: 201, body: { id: 'c1' } };
    });
    const { user } = await openCalendar(api);

    // Bande de jours : demain présélectionné (premier jour avec de la place), jours complets grisés.
    expect(screen.getByRole('button', { name: /3 créneaux libres$/ })).toBeOnTheScreen();
    expect(screen.getAllByRole('button', { name: /complet$/ }).length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: 'Créneau de 09:00' })).toBeOnTheScreen();

    // Filtre après-midi : seul 15:00 reste.
    await user.press(screen.getByRole('radio', { name: 'Après-midi' }));
    expect(screen.queryByRole('button', { name: 'Créneau de 09:00' })).toBeNull();
    await user.press(screen.getByRole('button', { name: 'Créneau de 15:00' }));
    await user.press(screen.getByRole('button', { name: /^Continuer/ }));

    // Confirmation : créneau gardé pour le patient, récapitulatif clair.
    expect(await screen.findByText(/Créneau gardé pour vous pendant [0-9]:/)).toBeOnTheScreen();
    expect(screen.getByText('Consultation · 30 min')).toBeOnTheScreen();
    expect(screen.getByText(/Tarif indicatif : 250,00/)).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Confirmer le rendez-vous' }));

    expect(await screen.findByText('Rendez-vous réservé')).toBeOnTheScreen();
    expect(booked).toMatchObject({ slotId: S3.id, appointmentTypeId: SERVICE.id, holdToken: 'hold-token-1234567890' });
    expect(booked!.idempotencyKey).toMatch(/^[0-9a-f-]{36}$/);
    expect(booked).not.toHaveProperty('patientId'); // pour soi-même
  });

  it('en direct : un créneau pris par un autre patient disparaît aussitôt (même sélectionné)', async () => {
    let slots = [S1, S2, S3, S4];
    const api = bookingApi().on(`GET /doctors/${DOCTOR.id}/slots`, () => ({ body: page(slots) }));
    const { user, socket } = await openCalendar(api);
    expect(socket.sent).toContainEqual({ event: 'watch_availability', payload: { doctorId: DOCTOR.id } });

    await user.press(screen.getByRole('button', { name: 'Créneau de 10:30' }));
    expect(screen.getByRole('button', { name: /^Continuer/ })).toBeOnTheScreen();

    slots = [S1, S3, S4];
    await act(async () =>
      socket.fire('slot.availability', { doctorId: DOCTOR.id, slotId: S2.id, startsAt: S2.startsAt, available: false }),
    );
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Créneau de 10:30' })).toBeNull());
    expect(screen.queryByRole('button', { name: /^Continuer/ })).toBeNull();
    expect(screen.getByRole('button', { name: /2 créneaux libres$/ })).toBeOnTheScreen();
  });

  it('pris au dernier moment : l’API propose d’autres créneaux, réservés avec une nouvelle clé', async () => {
    const bodies: Record<string, unknown>[] = [];
    const api = bookingApi().on('POST /appointments', ({ body }) => {
      const b = body as Record<string, unknown>;
      bodies.push(b);
      if (b.slotId === S1.id) {
        return {
          status: 409,
          body: { code: 'SLOT_UNAVAILABLE', reason: 'ALREADY_BOOKED', message: 'Ce créneau vient d’être réservé.', alternatives: [S4] },
        };
      }
      return { status: 201, body: { id: 'c2' } };
    });
    const { user } = await openCalendar(api);
    await user.press(screen.getByRole('button', { name: 'Créneau de 09:00' }));
    await user.press(screen.getByRole('button', { name: /^Continuer/ }));
    await user.press(await screen.findByRole('button', { name: 'Confirmer le rendez-vous' }));

    expect(await screen.findByText('Ce créneau vient d’être pris')).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: /à 11:00$/ }));
    await user.press(await screen.findByRole('button', { name: 'Confirmer le rendez-vous' }));

    expect(await screen.findByText('Rendez-vous réservé')).toBeOnTheScreen();
    expect(bodies.map((b) => b.slotId)).toEqual([S1.id, S4.id]);
    expect(bodies[1]!.idempotencyKey).not.toBe(bodies[0]!.idempotencyKey);
  });

  it('pour un proche : le rendez-vous est pris au nom de l’enfant choisi', async () => {
    let booked: Record<string, unknown> | undefined;
    const child = { id: 'bbbbbbbb-0000-4000-8000-000000000002', firstName: 'Yasmine', lastName: 'El Amrani' };
    const api = bookingApi()
      .on('GET /me/family', {
        body: {
          data: [
            {
              relationship: 'child',
              patient: {
                ...child,
                birthDate: '2016-05-10',
                sex: 'F',
                phone: '+212600000001',
                email: null,
                nationalId: null,
                createdAt: '',
              },
            },
          ],
        },
      })
      .on('POST /appointments', ({ body }) => {
        booked = body as Record<string, unknown>;
        return { status: 201, body: { id: 'c3' } };
      });
    const { user } = await openCalendar(api);
    await user.press(screen.getByRole('button', { name: 'Créneau de 09:00' }));
    await user.press(screen.getByRole('button', { name: /^Continuer/ }));
    await user.press(await screen.findByRole('radio', { name: 'Yasmine El Amrani' }));
    await user.press(screen.getByRole('button', { name: 'Confirmer le rendez-vous' }));
    await screen.findByText('Rendez-vous réservé');
    expect(booked).toMatchObject({ patientId: child.id });
  });

  it('créneau refusé (retiré par de nouveaux horaires) : de retour au calendrier, la liste est à jour', async () => {
    let slots = [S1, S2, S3, S4];
    const api = bookingApi()
      .on(`GET /doctors/${DOCTOR.id}/slots`, () => ({ body: page(slots) }))
      .on('POST /slots/:id/hold', () => {
        slots = [S2, S3, S4]; // 09:00 n'existe plus
        return {
          status: 409,
          body: { code: 'SLOT_UNAVAILABLE', reason: 'NOT_FOUND', message: 'Ce créneau n’est plus disponible.', alternatives: [] },
        };
      });
    const { user } = await openCalendar(api);
    await user.press(screen.getByRole('button', { name: 'Créneau de 09:00' }));
    await user.press(screen.getByRole('button', { name: /^Continuer/ }));
    await user.press(await screen.findByRole('button', { name: 'Choisir un autre créneau' }));
    await screen.findByText('Quand souhaitez-vous venir ?');
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Créneau de 09:00' })).toBeNull());
    expect(screen.getByRole('button', { name: 'Créneau de 10:30' })).toBeOnTheScreen();
  });

  it('calendrier sur deux mois : un créneau le mois prochain est proposé', async () => {
    const later = addDays(today, 45);
    await openCalendar(bookingApi([S1, slot('a0000000-0000-4000-8000-000000000009', later, '09:00')]));
    const label = new RegExp(`(^| )${Number(later.slice(8, 10))} [^,]*, 1 créneau libre$`);
    expect(screen.getAllByRole('button', { name: label }).length).toBeGreaterThan(0);
  });

  it('créneau déjà gardé par un autre patient : message clair et retour au calendrier', async () => {
    const api = bookingApi().on('POST /slots/:id/hold', {
      status: 409,
      body: {
        code: 'SLOT_UNAVAILABLE',
        reason: 'HELD_BY_OTHER',
        message: 'Un autre patient est en train de réserver ce créneau.',
        alternatives: [],
      },
    });
    const { user } = await openCalendar(api);
    await user.press(screen.getByRole('button', { name: 'Créneau de 09:00' }));
    await user.press(screen.getByRole('button', { name: /^Continuer/ }));
    expect(await screen.findByText('Un autre patient est en train de réserver ce créneau.')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Confirmer le rendez-vous' })).toBeDisabled();
    await user.press(screen.getByRole('button', { name: 'Choisir un autre créneau' }));
    expect(await screen.findByText('Quand souhaitez-vous venir ?')).toBeOnTheScreen();
  });
});

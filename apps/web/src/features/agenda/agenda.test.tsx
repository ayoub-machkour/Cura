import type { AgendaEntryDto, AppointmentTypeDto, PatientDto, SlotDto } from '@cura/shared';
import { screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { api, DOCTOR, page, USERS } from '@/test/fixtures';
import { renderApp } from '@/test/render';
import { filterSlots } from './FreeSlotsView';

const DAY = '2030-06-20';
const CONSULT: AppointmentTypeDto = {
  id: '33333333-3333-4333-8333-333333333333',
  code: 'CONSULT',
  label: 'Consultation',
  durationMinutes: 20,
  colorHex: '#0F766E',
  bookableOnline: true,
  defaultPriceCents: 25000,
  isActive: true,
  doctorId: null,
};
const LONG: AppointmentTypeDto = {
  ...CONSULT,
  id: '55555555-5555-4555-8555-555555555555',
  code: 'BILAN',
  label: 'Bilan complet',
  durationMinutes: 60,
};

const slot = (id: string, time: string): SlotDto => ({
  id,
  doctorId: DOCTOR.id,
  startsAt: `${DAY}T${time}:00.000Z`,
  endsAt: new Date(new Date(`${DAY}T${time}:00.000Z`).getTime() + 30 * 60_000).toISOString(),
});
const FREE_10 = slot('a0000000-0000-4000-8000-000000000010', '10:00');
const FREE_11 = slot('a0000000-0000-4000-8000-000000000011', '11:00');
const ALT = slot('a0000000-0000-4000-8000-000000000015', '15:00');

const BOOKED: AgendaEntryDto = {
  id: 'c0000000-0000-4000-8000-000000000001',
  doctorId: DOCTOR.id,
  patientId: 'bbbbbbbb-0000-4000-8000-000000000001',
  appointmentTypeId: CONSULT.id,
  slotId: 'a0000000-0000-4000-8000-000000000009',
  isWalkIn: false,
  note: null,
  startsAt: `${DAY}T09:00:00.000Z`,
  endsAt: `${DAY}T09:30:00.000Z`,
  status: 'scheduled',
  source: 'phone',
  version: 2,
  checkedInAt: null,
  consultationStartedAt: null,
  completedAt: null,
  followUpOfId: null,
  patientFirstName: 'Youssef',
  patientLastName: 'Haddad',
  patientPhone: '+212612345678',
};

const AMINA: PatientDto = {
  id: 'bbbbbbbb-0000-4000-8000-000000000009',
  firstName: 'Amina',
  lastName: 'Amrani',
  birthDate: '1990-04-12',
  sex: 'F',
  phone: '+212612345679',
  email: null,
  nationalId: null,
  coverage: null,
  createdAt: '2030-01-01T00:00:00Z',
};

function agendaHandlers({
  appointments = [BOOKED],
  slots = [FREE_10, FREE_11],
}: { appointments?: AgendaEntryDto[]; slots?: SlotDto[] } = {}) {
  const requests: URL[] = [];
  return {
    requests,
    handlers: [
      http.get(api('/appointments'), ({ request }) => {
        requests.push(new URL(request.url));
        return HttpResponse.json(page(appointments));
      }),
      http.get(api(`/doctors/${DOCTOR.id}/slots`), () => HttpResponse.json(page(slots))),
      http.get(api('/appointment-types'), () => HttpResponse.json(page([CONSULT, LONG]))),
      http.get(api('/patients'), () => HttpResponse.json(page([AMINA]))),
    ],
  };
}

async function pickAmina(user: ReturnType<typeof renderApp>['user'], dialog: HTMLElement) {
  await user.type(within(dialog).getByRole('textbox', { name: 'Rechercher un patient' }), 'amina');
  await user.click(await within(dialog).findByRole('button', { name: /Amina Amrani/ }));
}

describe('agenda du jour', () => {
  it('fusionne rendez-vous et créneaux libres dans l’ordre, avec de quoi rappeler le patient', async () => {
    const { requests, handlers } = agendaHandlers();
    renderApp(`/agenda?jour=${DAY}`, { user: USERS.secretary, handlers });
    const day = await screen.findByRole('list', { name: 'Journée' });
    expect(
      within(day)
        .getAllByRole('listitem')
        .map((li) => li.getAttribute('aria-label')),
    ).toEqual(['Youssef Haddad', 'Libre 10:00', 'Libre 11:00']);

    const youssef = within(day).getByRole('listitem', { name: 'Youssef Haddad' });
    expect(youssef).toHaveTextContent('09:00');
    expect(youssef).toHaveTextContent('+212 6 12 34 56 78');
    expect(youssef).toHaveTextContent('Consultation');
    expect(youssef).toHaveTextContent('Téléphone');

    // La journée demandée est celle du cabinet (fuseau du médecin).
    expect(requests[0]!.searchParams.get('from')).toBe(`${DAY}T00:00:00.000Z`);
    expect(requests[0]!.searchParams.get('to')).toBe('2030-06-21T00:00:00.000Z');
  });

  it('jour suivant : nouvelle période demandée, adresse partageable', async () => {
    const { requests, handlers } = agendaHandlers();
    const { user, router } = renderApp(`/agenda?jour=${DAY}`, { user: USERS.secretary, handlers });
    await screen.findByRole('list', { name: 'Journée' });
    await user.click(screen.getByRole('button', { name: 'Jour suivant' }));
    await waitFor(() => expect(requests.at(-1)!.searchParams.get('from')).toBe('2030-06-21T00:00:00.000Z'));
    expect(router.state.location.search).toBe('?jour=2030-06-21');
  });

  it('réservation au guichet : patient, soin compatible avec la durée du créneau, clé d’idempotence', async () => {
    let body: Record<string, unknown> | undefined;
    const { handlers } = agendaHandlers();
    const { user } = renderApp(`/agenda?jour=${DAY}`, {
      user: USERS.secretary,
      handlers: [
        http.post(api('/appointments'), async ({ request }) => {
          body = (await request.json()) as Record<string, unknown>;
          return HttpResponse.json({}, { status: 201 });
        }),
        ...handlers,
      ],
    });
    await user.click(within(await screen.findByRole('listitem', { name: 'Libre 10:00' })).getByRole('button', { name: 'Réserver' }));
    const dialog = await screen.findByRole('dialog');
    await pickAmina(user, dialog);

    const service = within(dialog).getByRole('combobox', { name: /Soin/ });
    expect(within(service).getByRole('option', { name: /Bilan complet.*trop long/ })).toBeDisabled();
    await user.selectOptions(service, CONSULT.id);
    await user.click(within(dialog).getByRole('button', { name: 'Réserver' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(body).toMatchObject({ slotId: FREE_10.id, patientId: AMINA.id, appointmentTypeId: CONSULT.id });
    expect(body!.idempotencyKey).toMatch(/^[0-9a-f-]{36}$/);
    expect(body).not.toHaveProperty('note');
  });

  it('couverture du patient non acceptée par le médecin : l’accueil est prévenu à la réservation', async () => {
    const { handlers } = agendaHandlers();
    const { user } = renderApp(`/agenda?jour=${DAY}`, {
      user: USERS.secretary,
      handlers: [
        http.get(api('/patients'), () => HttpResponse.json(page([{ ...AMINA, coverage: 'cnss' }]))),
        http.get(api(`/public/doctors/:id/profile`), ({ params }) =>
          HttpResponse.json({
            doctorId: params.id,
            firstName: '',
            lastName: '',
            specialty: '',
            bio: null,
            languages: [],
            insurances: ['cnops'],
            credentials: [],
            cabinet: { address: null, city: null, accessInfo: null, phone: null, location: null },
            updatedAt: null,
          }),
        ),
        ...handlers,
      ],
    });
    await user.click(within(await screen.findByRole('listitem', { name: 'Libre 10:00' })).getByRole('button', { name: 'Réserver' }));
    const dialog = await screen.findByRole('dialog');
    await pickAmina(user, dialog);
    expect(await within(dialog).findByText(/CNSS \(AMO\) ne figure pas parmi les couvertures acceptées/)).toBeInTheDocument();
  });

  it('créneau pris entre-temps → alternatives proposées, réservation sur l’une d’elles avec une nouvelle clé', async () => {
    const bodies: Record<string, unknown>[] = [];
    const { handlers } = agendaHandlers();
    const { user } = renderApp(`/agenda?jour=${DAY}`, {
      user: USERS.secretary,
      handlers: [
        http.post(api('/appointments'), async ({ request }) => {
          const b = (await request.json()) as Record<string, unknown>;
          bodies.push(b);
          if (b.slotId === FREE_10.id) {
            return HttpResponse.json(
              { code: 'SLOT_UNAVAILABLE', reason: 'ALREADY_BOOKED', message: 'Ce créneau vient d’être réservé.', alternatives: [ALT] },
              { status: 409 },
            );
          }
          return HttpResponse.json({}, { status: 201 });
        }),
        ...handlers,
      ],
    });
    await user.click(within(await screen.findByRole('listitem', { name: 'Libre 10:00' })).getByRole('button', { name: 'Réserver' }));
    const dialog = await screen.findByRole('dialog');
    await pickAmina(user, dialog);
    await user.selectOptions(within(dialog).getByRole('combobox', { name: /Soin/ }), CONSULT.id);
    await user.click(within(dialog).getByRole('button', { name: 'Réserver' }));

    expect(await within(dialog).findByText('Ce créneau vient d’être pris')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: /à 15:00/ }));
    expect(within(dialog).getByText(/Nouveau créneau/)).toHaveTextContent('15:00');
    await user.click(within(dialog).getByRole('button', { name: 'Réserver' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(bodies.map((b) => b.slotId)).toEqual([FREE_10.id, ALT.id]);
    expect(bodies[1]!.idempotencyKey).not.toBe(bodies[0]!.idempotencyKey);
  });

  it('confirmer et annuler (avec motif) depuis l’agenda', async () => {
    const calls: { path: string; body: unknown }[] = [];
    const { handlers } = agendaHandlers();
    const { user } = renderApp(`/agenda?jour=${DAY}`, {
      user: USERS.secretary,
      handlers: [
        http.post(api('/appointments/:id/:action'), async ({ request, params }) => {
          calls.push({ path: `${params.id as string}/${params.action as string}`, body: await request.json() });
          return HttpResponse.json({});
        }),
        ...handlers,
      ],
    });
    const youssef = await screen.findByRole('listitem', { name: 'Youssef Haddad' });
    await user.click(within(youssef).getByRole('button', { name: 'Confirmer' }));
    await waitFor(() => expect(calls).toContainEqual({ path: `${BOOKED.id}/confirm`, body: { expectedVersion: 2 } }));

    await user.click(within(youssef).getByRole('button', { name: 'Annuler' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText(/^Motif/), 'Empêchement');
    await user.click(within(dialog).getByRole('button', { name: 'Annuler le rendez-vous' }));
    await waitFor(() => expect(calls).toContainEqual({ path: `${BOOKED.id}/cancel`, body: { reason: 'Empêchement' } }));
  });

  it('déplacer : un créneau libre du même médecin ; pris entre-temps, on en choisit un autre', async () => {
    const bodies: { slotId: string; idempotencyKey: string }[] = [];
    const { handlers } = agendaHandlers();
    const { user } = renderApp(`/agenda?jour=${DAY}`, {
      user: USERS.secretary,
      handlers: [
        http.post(api(`/appointments/${BOOKED.id}/reschedule`), async ({ request }) => {
          const body = (await request.json()) as { slotId: string; idempotencyKey: string };
          bodies.push(body);
          if (body.slotId === FREE_10.id)
            return HttpResponse.json({ code: 'SLOT_UNAVAILABLE', message: 'Pris', alternatives: [] }, { status: 409 });
          return HttpResponse.json({ ...BOOKED, id: 'c0000000-0000-4000-8000-000000000002', slotId: body.slotId });
        }),
        ...handlers,
      ],
    });
    const youssef = await screen.findByRole('listitem', { name: 'Youssef Haddad' });
    await user.click(within(youssef).getByRole('button', { name: 'Déplacer le rendez-vous de Youssef Haddad' }));
    const dialog = await screen.findByRole('dialog', { name: 'Déplacer le rendez-vous' });
    expect(within(dialog).getByText(/^Actuellement :/)).toHaveTextContent('09:00');

    await user.click(within(dialog).getByRole('button', { name: 'Déplacer à ce créneau' }));
    expect(within(dialog).getByText('Choisissez un créneau.')).toBeInTheDocument();
    expect(bodies).toEqual([]);

    const slots = await within(dialog).findByRole('region', { name: 'Créneaux libres' });
    await user.click(within(slots).getByRole('button', { name: /10:00/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Déplacer à ce créneau' }));
    expect(await within(dialog).findByText(/vient d’être pris/)).toBeInTheDocument();

    await user.click(within(slots).getByRole('button', { name: /11:00/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Déplacer à ce créneau' }));
    expect(await within(dialog).findByText('Rendez-vous déplacé')).toBeInTheDocument();
    expect(bodies.map((b) => b.slotId)).toEqual([FREE_10.id, FREE_11.id]);
    expect(bodies[1]!.idempotencyKey).not.toBe(bodies[0]!.idempotencyKey);
  });

  it('médecin : consulte, réserve et confirme (sans secrétaire, il fait l’accueil)', async () => {
    const { handlers } = agendaHandlers();
    renderApp(`/agenda?jour=${DAY}`, { user: USERS.doctor, handlers });
    const youssef = await screen.findByRole('listitem', { name: 'Youssef Haddad' });
    expect(within(youssef).getByRole('button', { name: 'Confirmer' })).toBeInTheDocument();
    expect(within(screen.getByRole('listitem', { name: 'Libre 10:00' })).getByRole('button', { name: 'Réserver' })).toBeInTheDocument();
  });

  it('jour passé : pas de créneaux libres ni d’annulation', async () => {
    const past = '2020-01-15';
    const { handlers } = agendaHandlers({ appointments: [{ ...BOOKED, startsAt: `${past}T09:00:00.000Z` }] });
    renderApp(`/agenda?jour=${past}`, { user: USERS.secretary, handlers });
    const youssef = await screen.findByRole('listitem', { name: 'Youssef Haddad' });
    expect(within(youssef).queryByRole('button', { name: 'Annuler' })).not.toBeInTheDocument();
    expect(within(youssef).queryByRole('button', { name: /^Déplacer/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Réserver' })).not.toBeInTheDocument();
  });
});

describe('affichages de l’agenda', () => {
  const OTHER_DAY: AgendaEntryDto = {
    ...BOOKED,
    id: 'c0000000-0000-4000-8000-000000000002',
    startsAt: '2030-06-18T14:00:00.000Z',
    endsAt: '2030-06-18T14:30:00.000Z',
    status: 'confirmed',
    patientFirstName: 'Salma',
    patientLastName: 'Idrissi',
    patientPhone: '+212612000222',
  };
  const CANCELLED: AgendaEntryDto = {
    ...OTHER_DAY,
    id: 'c0000000-0000-4000-8000-000000000003',
    status: 'cancelled',
    patientFirstName: 'Rachid',
  };

  it('« Semaine » en un clic : semaine du lundi au dimanche, rendez-vous et créneaux libres par jour ; un jour s’ouvre en vue « Jour »', async () => {
    const { requests, handlers } = agendaHandlers({ appointments: [BOOKED, OTHER_DAY, CANCELLED] });
    const { user, router } = renderApp(`/agenda?jour=${DAY}`, { user: USERS.secretary, handlers });
    await screen.findByRole('list', { name: 'Journée' });

    await user.click(screen.getByRole('tab', { name: 'Semaine' }));
    expect(router.state.location.search).toBe(`?jour=${DAY}&vue=semaine`);
    expect(screen.getByText(/Semaine du lundi 17 juin 2030 au dimanche 23 juin 2030/i)).toBeInTheDocument();
    await waitFor(() => expect(requests.at(-1)!.searchParams.get('from')).toBe('2030-06-17T00:00:00.000Z'));
    expect(requests.at(-1)!.searchParams.get('to')).toBe('2030-06-24T00:00:00.000Z');

    const tuesday = await screen.findByRole('region', { name: 'mar. 18 juin' });
    expect(within(tuesday).getByText('Salma Idrissi')).toBeInTheDocument();
    expect(within(tuesday).queryByText(/Rachid/)).not.toBeInTheDocument(); // annulé : pas dans la grille
    const thursday = screen.getByRole('region', { name: 'jeu. 20 juin' });
    expect(within(thursday).getByText('Youssef Haddad')).toBeInTheDocument();
    expect(within(thursday).getByText('À confirmer')).toBeInTheDocument();
    expect(within(thursday).getByText('1 RDV · 2 libres')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Ouvrir la journée du mar. 18 juin' }));
    expect(router.state.location.search).toBe('?jour=2030-06-18&vue=jour');
    expect(await screen.findByRole('list', { name: 'Journée' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Jour' })).toHaveAttribute('aria-selected', 'true');
  });

  it('« Liste » : tableau de la semaine avec téléphone et statut ; semaine suivante ; vue mémorisée sur le poste', async () => {
    const { requests, handlers } = agendaHandlers({ appointments: [BOOKED, OTHER_DAY, CANCELLED] });
    const { user, router, unmount } = renderApp(`/agenda?jour=${DAY}`, { user: USERS.secretary, handlers });
    await user.click(await screen.findByRole('tab', { name: 'Liste' }));

    const rows = within(await screen.findByRole('table'))
      .getAllByRole('row')
      .slice(1);
    expect(rows.map((r) => within(r).getAllByRole('cell')[2]!.textContent)).toEqual(['Salma Idrissi', 'Rachid Idrissi', 'Youssef Haddad']);
    expect(within(rows[0]!).getByText('+212 6 12 00 02 22')).toBeInTheDocument();
    expect(within(rows[1]!).getByText('Annulé')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Semaine suivante' }));
    await waitFor(() => expect(requests.at(-1)!.searchParams.get('from')).toBe('2030-06-24T00:00:00.000Z'));
    expect(router.state.location.search).toBe('?jour=2030-06-27&vue=liste');
    expect(localStorage.getItem(`cura.agenda.view.${USERS.secretary.id}`)).toBe('liste');

    // Retour sur l'agenda sans préciser la vue : la dernière choisie est reprise.
    unmount();
    renderApp(`/agenda?jour=${DAY}`, { user: USERS.secretary, handlers });
    expect(await screen.findByRole('table')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Liste' })).toHaveAttribute('aria-selected', 'true');
  });
});

describe('filtre par statut (guichet)', () => {
  const WALK_IN: AgendaEntryDto = {
    ...BOOKED,
    id: 'c0000000-0000-4000-8000-000000000004',
    slotId: null,
    isWalkIn: true,
    status: 'checked_in',
    patientFirstName: 'Karima',
    patientLastName: 'Sans',
  };
  const CANCELLED_TODAY: AgendaEntryDto = {
    ...BOOKED,
    id: 'c0000000-0000-4000-8000-000000000005',
    startsAt: `${DAY}T16:00:00.000Z`,
    status: 'cancelled',
    patientFirstName: 'Rachid',
    patientLastName: 'Annule',
  };

  it('« Annulés » sur la journée : seulement les annulés, sans créneaux libres ; nombre par statut ; garde le filtre en changeant de vue', async () => {
    const { handlers } = agendaHandlers({ appointments: [BOOKED, WALK_IN, CANCELLED_TODAY] });
    const { user, router } = renderApp(`/agenda?jour=${DAY}`, { user: USERS.secretary, handlers });
    await screen.findByRole('list', { name: 'Journée' });
    const bar = screen.getByRole('radiogroup', { name: 'Filtrer par statut' });
    expect(within(bar).getByRole('radio', { name: 'Tous (3)' })).toHaveAttribute('aria-checked', 'true');
    expect(within(bar).getByRole('radio', { name: 'Sans RDV (1)' })).toBeInTheDocument();

    await user.click(within(bar).getByRole('radio', { name: 'Annulés (1)' }));
    expect(router.state.location.search).toBe(`?jour=${DAY}&statut=cancelled`);
    const day = screen.getByRole('list', { name: 'Journée' });
    expect(
      within(day)
        .getAllByRole('listitem')
        .map((li) => li.getAttribute('aria-label')),
    ).toEqual(['Rachid Annule']);

    await user.click(within(bar).getByRole('radio', { name: 'Sans RDV (1)' }));
    expect(
      within(screen.getByRole('list', { name: 'Journée' }))
        .getAllByRole('listitem')
        .map((li) => li.getAttribute('aria-label')),
    ).toEqual(['Karima Sans']);

    await user.click(screen.getByRole('tab', { name: 'Liste' }));
    const rows = within(await screen.findByRole('table'))
      .getAllByRole('row')
      .slice(1);
    expect(rows.map((r) => within(r).getAllByRole('cell')[2]!.textContent)).toEqual(['Karima Sans']);
    expect(router.state.location.search).toContain('statut=walk_in');
  });

  it('filtre sans résultat : message clair', async () => {
    const { handlers } = agendaHandlers({ appointments: [BOOKED] });
    const { user } = renderApp(`/agenda?jour=${DAY}&statut=no_show`, { user: USERS.secretary, handlers });
    expect(await screen.findByText('Aucun rendez-vous pour ce filtre ce jour-là')).toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: 'Tous (1)' }));
    expect(await screen.findByRole('list', { name: 'Journée' })).toBeInTheDocument();
  });
});

describe('créneaux libres (question au guichet : « avez-vous quelque chose dans les 15 jours ? »)', () => {
  const at = (id: number, iso: string, minutes = 30): SlotDto => ({
    id: `a0000000-0000-4000-8000-0000000001${String(id).padStart(2, '0')}`,
    doctorId: DOCTOR.id,
    startsAt: iso,
    endsAt: new Date(new Date(iso).getTime() + minutes * 60_000).toISOString(),
  });
  const MORNING = at(1, '2030-06-24T09:00:00.000Z');
  const AFTERNOON = at(2, '2030-06-24T15:00:00.000Z');
  const LATER = at(3, '2030-07-01T10:00:00.000Z', 90);

  it('filtre pur : matin / après-midi (heure du cabinet) et durée du soin', () => {
    const all = [MORNING, AFTERNOON, LATER];
    expect(filterSlots(all, 'UTC', 'morning')).toEqual([MORNING, LATER]);
    expect(filterSlots(all, 'UTC', 'afternoon')).toEqual([AFTERNOON]);
    expect(filterSlots(all, 'UTC', 'all', 60)).toEqual([LATER]);
    // Heure du cabinet, pas UTC : 11:30 UTC = 13:30 à Paris en été.
    expect(filterSlots([at(4, '2030-06-24T11:30:00.000Z')], 'Europe/Paris', 'afternoon')).toHaveLength(1);
  });

  it('période en un clic, matin seulement, soin long ; réserver depuis la liste', async () => {
    const queries: URL[] = [];
    const { handlers } = agendaHandlers();
    const { user } = renderApp(`/agenda?jour=${DAY}&vue=libres`, {
      user: USERS.secretary,
      handlers: [
        http.get(api(`/doctors/${DOCTOR.id}/slots`), ({ request }) => {
          queries.push(new URL(request.url));
          return HttpResponse.json(page([MORNING, AFTERNOON, LATER]));
        }),
        ...handlers,
      ],
    });
    // 2 semaines par défaut, à partir du jour affiché.
    expect(await screen.findByRole('status', { name: 'Résultat de la recherche' })).toHaveTextContent('3 créneaux libres');
    expect(queries.at(-1)!.searchParams.get('from')).toBe('2030-06-20T00:00:00.000Z');
    expect(queries.at(-1)!.searchParams.get('to')).toBe('2030-07-04T00:00:00.000Z');

    await user.click(screen.getByRole('button', { name: '1 mois' }));
    await waitFor(() => expect(queries.at(-1)!.searchParams.get('to')).toBe('2030-07-21T00:00:00.000Z'));

    await user.click(screen.getByRole('button', { name: 'Matin' }));
    expect(screen.getByRole('status', { name: 'Résultat de la recherche' })).toHaveTextContent('2 créneaux libres');
    await user.selectOptions(screen.getByRole('combobox', { name: 'Soin' }), LONG.id);
    expect(screen.getByRole('status', { name: 'Résultat de la recherche' })).toHaveTextContent('1 créneau libre');
    expect(screen.getByRole('status', { name: 'Résultat de la recherche' })).toHaveTextContent('Premier : lundi 1 juillet 2030 à 10:00');

    await user.click(screen.getByRole('button', { name: 'Réserver lundi 1 juillet 2030 à 10:00' }));
    expect(await screen.findByRole('dialog', { name: 'Nouveau rendez-vous' })).toBeInTheDocument();
  });

  it('stagiaire : consulte les disponibilités sans pouvoir réserver', async () => {
    const { handlers } = agendaHandlers({ slots: [MORNING] });
    renderApp(`/agenda?jour=${DAY}&vue=libres`, { user: USERS.intern, handlers });
    expect(await screen.findByRole('status', { name: 'Résultat de la recherche' })).toHaveTextContent('1 créneau libre');
    expect(screen.queryByRole('button', { name: /^Réserver/ })).not.toBeInTheDocument();
  });
});

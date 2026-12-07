import type { AppointmentTypeDto, PatientDto, QueueDto, QueueEntryDto } from '@cura/shared';
import { screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { api, DOCTOR, page, USERS } from '@/test/fixtures';
import { renderApp } from '@/test/render';

const TYPE: AppointmentTypeDto = {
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
const OLD_TYPE: AppointmentTypeDto = { ...TYPE, id: '44444444-4444-4444-8444-444444444444', label: 'Ancien soin', isActive: false };

let n = 0;
function entry(over: Partial<QueueEntryDto>): QueueEntryDto {
  n++;
  return {
    appointmentId: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
    patientId: `00000000-0000-4000-9000-${String(n).padStart(12, '0')}`,
    patientFirstName: 'Patient',
    patientLastName: `N${n}`,
    appointmentTypeId: TYPE.id,
    startsAt: new Date().toISOString(),
    status: 'scheduled',
    version: 1,
    checkedInAt: null,
    consultationStartedAt: null,
    position: null,
    isLate: false,
    isWalkIn: false,
    note: null,
    group: null,
    ...over,
  };
}

const QUEUE: QueueDto = {
  doctorId: DOCTOR.id,
  date: '2030-01-20',
  inConsultation: entry({
    patientFirstName: 'Omar',
    patientLastName: 'Tazi',
    status: 'in_consultation',
    consultationStartedAt: new Date().toISOString(),
  }),
  waiting: [
    entry({
      patientFirstName: 'Amina',
      patientLastName: 'Amrani',
      status: 'checked_in',
      position: 1,
      group: 'due',
      checkedInAt: new Date().toISOString(),
    }),
    entry({
      patientFirstName: 'Driss',
      patientLastName: 'Fassi',
      status: 'checked_in',
      position: 2,
      group: 'walk_in',
      isWalkIn: true,
      note: 'Douleur au genou depuis hier',
      checkedInAt: new Date().toISOString(),
    }),
  ],
  expected: [entry({ patientFirstName: 'Leila', patientLastName: 'Berrada', status: 'confirmed', isLate: true, version: 3 })],
};

const queueHandlers = (getQueue: () => QueueDto = () => QUEUE) => [
  http.get(api('/queue'), ({ request }) => {
    expect(new URL(request.url).searchParams.get('doctorId')).toBe(DOCTOR.id);
    return HttpResponse.json(getQueue());
  }),
  http.get(api('/appointment-types'), () => HttpResponse.json(page([TYPE, OLD_TYPE]))),
];

const row = async (name: string) => screen.findByRole('listitem', { name });

describe('file d’attente', () => {
  it('affiche consultation, salle d’attente (ordre et priorité) et patients attendus', async () => {
    renderApp('/file', { user: USERS.secretary, handlers: queueHandlers() });
    expect(await screen.findByText('Omar Tazi')).toBeInTheDocument();

    const waiting = within(screen.getByRole('list', { name: 'Salle d’attente' })).getAllByRole('listitem');
    expect(waiting.map((li) => li.getAttribute('aria-label'))).toEqual(['Amina Amrani', 'Driss Fassi']);
    expect(within(waiting[0]!).getByText('À l’heure')).toBeInTheDocument();
    expect(within(waiting[1]!).getByText('Sans RDV')).toBeInTheDocument();
    // Le soin et la note de l'accueil sont lisibles par le médecin.
    expect(within(waiting[1]!).getByText(/Soin : /)).toBeInTheDocument();
    expect(within(waiting[1]!).getByText('Note du cabinet :').parentElement).toHaveTextContent(
      'Note du cabinet : Douleur au genou depuis hier',
    );

    const leila = await row('Leila Berrada');
    expect(within(leila).getByText('En retard')).toBeInTheDocument();
    expect(within(leila).getByText('Confirmé')).toBeInTheDocument();
  });

  it('programme du jour : tous les créneaux libres avec les attendus, dans l’ordre ; en cours → sans RDV, à venir → réserver', async () => {
    const at = (min: number) => new Date(Date.now() + min * 60_000).toISOString();
    const slot = (id: string, start: number) => ({ id, doctorId: DOCTOR.id, startsAt: at(start), endsAt: at(start + 20) });
    const queue = {
      ...QUEUE,
      expected: [entry({ patientFirstName: 'Leila', patientLastName: 'Berrada', status: 'confirmed', startsAt: at(30) })],
    };
    const { user } = renderApp('/file', {
      user: USERS.secretary,
      handlers: [
        ...queueHandlers(() => queue),
        http.get(api(`/doctors/${DOCTOR.id}/slots`), () =>
          HttpResponse.json(
            page([
              slot('a0000000-0000-4000-8000-000000000001', -30), // terminé : ignoré
              slot('a0000000-0000-4000-8000-000000000002', -5), // en cours
              slot('a0000000-0000-4000-8000-000000000003', 60),
            ]),
          ),
        ),
      ],
    });
    const program = await screen.findByRole('list', { name: 'Programme du jour' });
    await waitFor(() => expect(within(program).getAllByRole('listitem')).toHaveLength(3));
    const items = within(program).getAllByRole('listitem');
    expect(items[1]!.getAttribute('aria-label')).toBe('Leila Berrada');
    expect(within(items[0]!).getByText('Libre maintenant')).toBeInTheDocument();
    expect(within(items[0]!).getByText(/^\d{2}:\d{2} à \d{2}:\d{2}$/)).toBeInTheDocument();
    expect(within(items[0]!).getByText(/si un patient est venu sans rendez-vous, il peut le prendre/)).toBeInTheDocument();
    expect(within(items[2]!).getByText('Libre')).toBeInTheDocument();
    expect(screen.getByText(/2 créneaux libres/)).toBeInTheDocument();

    await user.click(within(items[0]!).getByRole('button', { name: 'Placer un patient sans RDV' }));
    const dialog = await screen.findByRole('dialog', { name: 'Patient sans rendez-vous' });
    expect(within(dialog).getByText(/^Créneau libre : \d{2}:\d{2} à \d{2}:\d{2}$/)).toBeInTheDocument();
    expect(within(dialog).getByText(/1\) Retrouvez sa fiche, ou créez-la/)).toBeInTheDocument();
    await user.keyboard('{Escape}');
    await user.click(within(items[2]!).getByRole('button', { name: 'Réserver ce créneau' }));
    expect(await screen.findByRole('dialog', { name: 'Nouveau rendez-vous' })).toBeInTheDocument();
  });

  it('secrétariat : enregistre les arrivées, mais n’appelle pas en consultation (réservé au médecin)', async () => {
    renderApp('/file', { user: USERS.secretary, handlers: queueHandlers() });
    const leila = await row('Leila Berrada');
    expect(within(leila).getByRole('button', { name: 'Arrivé' })).toBeInTheDocument();
    expect(within(leila).getByRole('button', { name: 'Absent' })).toBeInTheDocument();
    const amina = await row('Amina Amrani');
    expect(within(amina).queryByRole('button', { name: 'Appeler' })).not.toBeInTheDocument();
    // L'écran dit pourquoi : c'est le médecin qui appelle.
    expect(within(amina).getByText('Appel par le médecin')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Terminer la consultation' })).not.toBeInTheDocument();
  });

  it('deuxième RDV du jour d’un patient déjà en salle d’attente : « Arrivé » bloqué, raison affichée', async () => {
    const amina = QUEUE.waiting[0]!;
    const queue = {
      ...QUEUE,
      expected: [
        ...QUEUE.expected,
        entry({ patientId: amina.patientId, patientFirstName: 'Amina', patientLastName: 'Amrani', status: 'scheduled' }),
      ],
    };
    renderApp('/file', { user: USERS.secretary, handlers: queueHandlers(() => queue) });
    const expected = await screen.findByRole('list', { name: 'Programme du jour' });
    const second = within(expected).getByRole('listitem', { name: 'Amina Amrani' });
    expect(within(second).getByText('Déjà en salle d’attente')).toBeInTheDocument();
    expect(within(second).getByRole('button', { name: 'Arrivé' })).toBeDisabled();
    expect(within(await row('Leila Berrada')).getByRole('button', { name: 'Arrivé' })).toBeEnabled();
  });

  it('médecin : « Appeler » bloqué tant qu’un patient est en consultation, puis disponible', async () => {
    let queue = QUEUE;
    const { socket } = renderApp('/file', { user: USERS.doctor, handlers: queueHandlers(() => queue) });
    expect(within(await row('Amina Amrani')).getByRole('button', { name: 'Appeler' })).toBeDisabled();

    queue = { ...QUEUE, inConsultation: null };
    socket.serverConnect(); // reconnexion → la file est rechargée
    await waitFor(() =>
      expect(within(screen.getByRole('listitem', { name: 'Amina Amrani' })).getByRole('button', { name: 'Appeler' })).toBeEnabled(),
    );
  });

  it('« Arrivé » envoie la version connue (aucune action d’un collègue n’est écrasée)', async () => {
    let body: unknown;
    const { user } = renderApp('/file', {
      user: USERS.secretary,
      handlers: [
        ...queueHandlers(),
        http.post(api('/appointments/:id/check-in'), async ({ request, params }) => {
          body = { id: params.id, ...((await request.json()) as object) };
          return HttpResponse.json({});
        }),
      ],
    });
    await user.click(within(await row('Leila Berrada')).getByRole('button', { name: 'Arrivé' }));
    await waitFor(() => expect(body).toEqual({ id: QUEUE.expected[0]!.appointmentId, expectedVersion: 3 }));
  });

  it('conflit de version → explication claire et file rechargée', async () => {
    let loads = 0;
    const { user } = renderApp('/file', {
      user: USERS.secretary,
      handlers: [
        ...queueHandlers(() => {
          loads++;
          return QUEUE;
        }),
        http.post(api('/appointments/:id/check-in'), () =>
          HttpResponse.json({ code: 'STALE_VERSION', message: 'Version périmée' }, { status: 409 }),
        ),
      ],
    });
    await user.click(within(await row('Leila Berrada')).getByRole('button', { name: 'Arrivé' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('vient d’être modifié par un collègue');
    await waitFor(() => expect(loads).toBeGreaterThanOrEqual(2));
  });

  it('temps réel : s’abonne au médecin affiché et recharge à chaque événement le concernant', async () => {
    let loads = 0;
    const { socket } = renderApp('/file', {
      user: USERS.secretary,
      handlers: queueHandlers(() => {
        loads++;
        return QUEUE;
      }),
    });
    await screen.findByText('Omar Tazi');
    socket.serverConnect();
    expect(socket.sent).toContainEqual({ event: 'subscribe', payload: { doctorId: DOCTOR.id } });
    expect(await screen.findByText('En direct')).toBeInTheDocument();

    const before = loads;
    socket.fire('appointment.booked', { id: '1', type: 'appointment.booked', occurredAt: '', data: { doctorId: DOCTOR.id } });
    await waitFor(() => expect(loads).toBe(before + 1));

    socket.fire('appointment.booked', { id: '2', type: 'appointment.booked', occurredAt: '', data: { doctorId: 'autre-medecin' } });
    await new Promise((r) => setTimeout(r, 50));
    expect(loads).toBe(before + 1);
  });
});

describe('patient sans rendez-vous', () => {
  const amina: PatientDto = {
    id: 'bbbbbbbb-0000-4000-8000-000000000009',
    firstName: 'Amina',
    lastName: 'Amrani',
    birthDate: '1990-04-12',
    sex: 'F',
    phone: '+212612345678',
    email: null,
    nationalId: null,
    coverage: null,
    createdAt: '2030-01-01T00:00:00Z',
  };

  it('recherche le patient, choisit un soin actif, l’ajoute à la salle d’attente', async () => {
    let created: unknown;
    const { user } = renderApp('/file', {
      user: USERS.secretary,
      handlers: [
        ...queueHandlers(),
        http.get(api('/patients'), ({ request }) => {
          expect(new URL(request.url).searchParams.get('q')).toBe('amr');
          return HttpResponse.json(page([amina]));
        }),
        http.post(api('/walk-ins'), async ({ request }) => {
          created = await request.json();
          return HttpResponse.json({}, { status: 201 });
        }),
      ],
    });
    await user.click(await screen.findByRole('button', { name: 'Patient sans rendez-vous' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByRole('textbox', { name: 'Rechercher un patient' }), 'amr');
    await user.click(await within(dialog).findByRole('button', { name: /Amina Amrani/ }));

    const service = within(dialog).getByRole('combobox', { name: /Soin/ });
    expect(within(service).queryByRole('option', { name: /Ancien soin/ })).not.toBeInTheDocument();
    await user.selectOptions(service, TYPE.id);
    await user.click(within(dialog).getByRole('button', { name: 'Ajouter à la salle d’attente' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(created).toEqual({ patientId: amina.id, doctorId: DOCTOR.id, appointmentTypeId: TYPE.id });
  });

  it('patient déjà en salle d’attente → message de l’API, la fenêtre reste ouverte', async () => {
    const { user } = renderApp('/file', {
      user: USERS.secretary,
      handlers: [
        ...queueHandlers(),
        http.get(api('/patients'), () => HttpResponse.json(page([amina]))),
        http.post(api('/walk-ins'), () =>
          HttpResponse.json(
            { code: 'PATIENT_ALREADY_IN_QUEUE', message: 'Ce patient est déjà en salle d’attente ou en consultation' },
            { status: 409 },
          ),
        ),
      ],
    });
    await user.click(await screen.findByRole('button', { name: 'Patient sans rendez-vous' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByRole('textbox', { name: 'Rechercher un patient' }), 'amina');
    await user.click(await within(dialog).findByRole('button', { name: /Amina Amrani/ }));
    await user.selectOptions(within(dialog).getByRole('combobox', { name: /Soin/ }), TYPE.id);
    await user.click(within(dialog).getByRole('button', { name: 'Ajouter à la salle d’attente' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('déjà en salle d’attente');
  });

  it('nouveau patient : création du dossier sans quitter le parcours (règles de l’API)', async () => {
    let createdPatient: unknown;
    const { user } = renderApp('/file', {
      user: USERS.secretary,
      handlers: [
        ...queueHandlers(),
        http.get(api('/patients'), () => HttpResponse.json(page([]))),
        http.post(api('/patients'), async ({ request }) => {
          createdPatient = await request.json();
          return HttpResponse.json(amina, { status: 201 });
        }),
      ],
    });
    await user.click(await screen.findByRole('button', { name: 'Patient sans rendez-vous' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByRole('textbox', { name: 'Rechercher un patient' }), 'Amrani Amina');
    expect(await within(dialog).findByText('Aucun patient trouvé.')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Nouveau dossier patient' }));

    expect(within(dialog).getByLabelText(/^Nom/)).toHaveValue('Amrani');
    expect(within(dialog).getByLabelText(/^Prénom/)).toHaveValue('Amina');
    await user.type(within(dialog).getByLabelText(/^Date de naissance/), '1990-04-12');
    await user.type(within(dialog).getByLabelText(/^Téléphone/), '06 12 34 56 78');
    await user.click(within(dialog).getByRole('button', { name: 'Créer le dossier' }));

    expect(await within(dialog).findByRole('combobox', { name: /Soin/ })).toBeInTheDocument();
    expect(createdPatient).toEqual({ firstName: 'Amina', lastName: 'Amrani', birthDate: '1990-04-12', phone: '+212612345678' });
  });
});

describe('compte rendu depuis la file', () => {
  it('médecin : « Ouvrir le dossier et écrire le compte rendu » mène au suivi du patient en consultation ; pas pour le secrétariat', async () => {
    const { user, router } = renderApp('/file', { user: USERS.doctor, handlers: queueHandlers() });
    await user.click(within(await row('Omar Tazi')).getByRole('button', { name: 'Ouvrir le dossier et écrire le compte rendu' }));
    await waitFor(() => expect(router.state.location.pathname).toBe(`/patients/${QUEUE.inConsultation!.patientId}`));
    expect(router.state.location.hash).toBe('#suivi');
  });

  it('secrétariat : pas de bouton de compte rendu', async () => {
    renderApp('/file', { user: USERS.secretary, handlers: queueHandlers() });
    expect(
      within(await row('Omar Tazi')).queryByRole('button', { name: 'Ouvrir le dossier et écrire le compte rendu' }),
    ).not.toBeInTheDocument();
  });
});

describe('contrôle fixé par le médecin', () => {
  const slot = (id: number, startsAt: string) => ({
    id: `a0000000-0000-4000-8000-${String(id).padStart(12, '0')}`,
    doctorId: DOCTOR.id,
    startsAt,
    endsAt: new Date(new Date(startsAt).getTime() + 20 * 60_000).toISOString(),
  });
  const SLOTS = [slot(1, '2030-02-19T09:00:00.000Z'), slot(2, '2030-02-19T09:20:00.000Z'), slot(3, '2030-02-21T14:00:00.000Z')];

  it('depuis la consultation en cours : délai en un clic, créneau, même soin par défaut ; rattaché à la visite', async () => {
    const booked: Record<string, unknown>[] = [];
    const slotQueries: string[] = [];
    const { user } = renderApp('/file', {
      user: USERS.doctor,
      handlers: [
        http.get(api(`/doctors/${DOCTOR.id}/slots`), ({ request }) => {
          slotQueries.push(new URL(request.url).searchParams.get('from')!);
          return HttpResponse.json(page(SLOTS));
        }),
        http.post(api('/appointments'), async ({ request }) => {
          booked.push((await request.json()) as Record<string, unknown>);
          return HttpResponse.json({}, { status: 201 });
        }),
        ...queueHandlers(),
      ],
    });
    await user.click(within(await row('Omar Tazi')).getByRole('button', { name: 'Planifier un contrôle' }));
    const dialog = await screen.findByRole('dialog', { name: 'Planifier un contrôle' });
    expect(within(dialog).getByText('Pour Omar Tazi')).toBeInTheDocument();
    // « 1 mois » proposé par défaut ; « 3 mois » recharge les créneaux de la semaine visée.
    expect(within(dialog).getByRole('button', { name: '1 mois' })).toHaveAttribute('aria-pressed', 'true');
    await user.click(within(dialog).getByRole('button', { name: '3 mois' }));
    // Aujourd'hui (programme du jour de la file), puis les deux semaines visées par le contrôle.
    await waitFor(() => expect(new Set(slotQueries).size).toBe(3));

    // Créneaux groupés par jour.
    const slots = within(dialog).getByRole('region', { name: 'Créneaux libres' });
    expect(await within(slots).findAllByRole('button', { name: /mardi 19 février 2030 à/ })).toHaveLength(2);
    await user.click(within(dialog).getByRole('button', { name: 'Planifier le contrôle' }));
    expect(await within(dialog).findByText('Choisissez un créneau.')).toBeInTheDocument();
    expect(booked).toEqual([]);

    await user.click(within(slots).getByRole('button', { name: /jeudi 21 février 2030 à/ }));
    expect(within(dialog).getByRole('combobox', { name: /Soin/ })).toHaveValue(TYPE.id);
    await user.click(within(dialog).getByRole('button', { name: 'Planifier le contrôle' }));

    expect(await within(dialog).findByText('Contrôle planifié')).toBeInTheDocument();
    expect(within(dialog).getByText(/Omar Tazi le voit dans son application/)).toBeInTheDocument();
    expect(booked).toEqual([
      {
        slotId: SLOTS[2]!.id,
        patientId: QUEUE.inConsultation!.patientId,
        followUpOfId: QUEUE.inConsultation!.appointmentId,
        appointmentTypeId: TYPE.id,
        idempotencyKey: expect.any(String),
      },
    ]);
  });

  it('créneau pris entre-temps : explication, liste rechargée, rien n’est réservé à la place du médecin', async () => {
    const { user } = renderApp('/file', {
      user: USERS.doctor,
      handlers: [
        http.get(api(`/doctors/${DOCTOR.id}/slots`), () => HttpResponse.json(page(SLOTS))),
        http.post(api('/appointments'), () =>
          HttpResponse.json({ code: 'SLOT_UNAVAILABLE', message: 'Créneau pris', reason: 'TAKEN', alternatives: [] }, { status: 409 }),
        ),
        ...queueHandlers(),
      ],
    });
    await user.click(within(await row('Omar Tazi')).getByRole('button', { name: 'Planifier un contrôle' }));
    const dialog = await screen.findByRole('dialog', { name: 'Planifier un contrôle' });
    await user.click((await within(dialog).findAllByRole('button', { name: /mardi 19 février 2030 à/ }))[0]!);
    await user.click(within(dialog).getByRole('button', { name: 'Planifier le contrôle' }));
    expect(await within(dialog).findByText('Ce créneau vient d’être pris. Choisissez-en un autre.')).toBeInTheDocument();
    expect(within(dialog).queryByText('Contrôle planifié')).not.toBeInTheDocument();
  });

  it('stagiaire : pas de planification (consultation seulement)', async () => {
    renderApp('/file', { user: USERS.intern, handlers: queueHandlers() });
    expect(await screen.findByText('Omar Tazi')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Planifier un contrôle' })).not.toBeInTheDocument();
  });
  it('médecin : « Terminer la consultation » demande d’abord les actes réalisés, puis termine la visite', async () => {
    const calls: string[] = [];
    let invoice: unknown;
    const visit = QUEUE.inConsultation!;
    const { user } = renderApp('/file', {
      user: USERS.doctor,
      handlers: [
        ...queueHandlers(),
        http.get(api('/patients/:id/invoices'), () => HttpResponse.json(page([]))),
        http.post(api('/patients/:id/invoices'), async ({ request, params }) => {
          calls.push(`invoice:${params.id}`);
          invoice = await request.json();
          return HttpResponse.json({}, { status: 201 });
        }),
        http.post(api('/appointments/:id/:action'), ({ params }) => {
          calls.push(`${params.action}:${params.id}`);
          return HttpResponse.json({});
        }),
      ],
    });
    await screen.findByText('Omar Tazi');
    await user.click(screen.getByRole('button', { name: 'Terminer la consultation' }));
    const dialog = await screen.findByRole('dialog', { name: /Terminer la consultation/ });
    await user.click(within(dialog).getByRole('button', { name: 'Enregistrer les actes et terminer' }));
    await waitFor(() => expect(calls).toEqual([`invoice:${visit.patientId}`, `complete:${visit.appointmentId}`]));
    expect(invoice).toMatchObject({
      appointmentId: visit.appointmentId,
      items: [{ label: 'Consultation', quantity: 1, unitPriceCents: 25000 }],
    });
  });
});

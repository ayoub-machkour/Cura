import type { AppointmentDto, PatientDto } from '@cura/shared';
import { screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { api, DOCTOR, page, USERS } from '@/test/fixtures';
import { renderApp } from '@/test/render';

const patient = (n: number, over: Partial<PatientDto> = {}): PatientDto => ({
  id: `bbbbbbbb-0000-4000-8000-${String(n).padStart(12, '0')}`,
  firstName: 'Patient',
  lastName: `Nom${n}`,
  birthDate: '1990-04-12',
  sex: null,
  phone: `+21261234${String(n).padStart(4, '0')}`,
  email: null,
  nationalId: null,
  coverage: null,
  createdAt: '2030-01-01T00:00:00Z',
  ...over,
});
const AMINA = patient(1, { firstName: 'Amina', lastName: 'Amrani', sex: 'F', email: 'amina@mail.ma', nationalId: 'AB123456' });

const visit = (over: Partial<AppointmentDto>): AppointmentDto => ({
  id: 'c0000000-0000-4000-8000-000000000001',
  doctorId: DOCTOR.id,
  patientId: AMINA.id,
  appointmentTypeId: '33333333-3333-4333-8333-333333333333',
  slotId: null,
  isWalkIn: true,
  startsAt: '2030-06-20T09:00:00.000Z',
  endsAt: '2030-06-20T09:20:00.000Z',
  status: 'scheduled',
  source: 'desk',
  version: 1,
  checkedInAt: null,
  consultationStartedAt: null,
  completedAt: null,
  followUpOfId: null,
  ...over,
});

const recordHandlers = (p = AMINA) => [
  http.get(api(`/patients/${p.id}`), () => HttpResponse.json(p)),
  http.get(api(`/patients/${p.id}/appointments`), ({ request }) =>
    HttpResponse.json(
      page(
        new URL(request.url).searchParams.get('scope') === 'past'
          ? [visit({ id: 'c0000000-0000-4000-8000-000000000002', startsAt: '2029-03-02T10:00:00.000Z', status: 'completed' })]
          : [visit({})],
      ),
    ),
  ),
  http.get(api('/appointment-types'), () =>
    HttpResponse.json(
      page([
        {
          id: '33333333-3333-4333-8333-333333333333',
          code: 'CONSULT',
          label: 'Consultation',
          durationMinutes: 20,
          colorHex: '#0F766E',
          bookableOnline: true,
          defaultPriceCents: 0,
          isActive: true,
          doctorId: null,
        },
      ]),
    ),
  ),
];

describe('liste des patients', () => {
  it('recherche (adresse partageable) et pagination par curseur', async () => {
    const queries: URLSearchParams[] = [];
    const { user, router } = renderApp('/patients', {
      user: USERS.secretary,
      handlers: [
        http.get(api('/patients'), ({ request }) => {
          const q = new URL(request.url).searchParams;
          queries.push(q);
          if (q.get('cursor') === 'c2') return HttpResponse.json(page([patient(3)]));
          return HttpResponse.json(page(q.get('q') ? [AMINA] : [AMINA, patient(2)], q.get('q') ? null : 'c2'));
        }),
      ],
    });
    expect(await screen.findByRole('link', { name: 'Amina Amrani' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Afficher plus' }));
    expect(await screen.findByRole('link', { name: 'Patient Nom3' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Afficher plus' })).not.toBeInTheDocument();

    await user.type(screen.getByRole('textbox', { name: 'Rechercher un patient' }), '06 12');
    await waitFor(() => expect(queries.at(-1)!.get('q')).toBe('06 12'));
    expect(router.state.location.search).toBe('?q=06+12');
    await waitFor(() => expect(screen.queryByRole('link', { name: 'Patient Nom2' })).not.toBeInTheDocument());
  });

  it('nouveau patient (avec sa couverture) → ouvre directement son dossier', async () => {
    let created: Record<string, unknown> | undefined;
    const { user, router } = renderApp('/patients', {
      user: USERS.secretary,
      handlers: [
        http.get(api('/patients'), () => HttpResponse.json(page([]))),
        http.post(api('/patients'), async ({ request }) => {
          created = (await request.json()) as Record<string, unknown>;
          return HttpResponse.json({ ...AMINA, coverage: 'cnss' }, { status: 201 });
        }),
        ...recordHandlers(),
      ],
    });
    await user.click(await screen.findByRole('button', { name: 'Nouveau patient' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText(/^Prénom/), 'Amina');
    await user.type(within(dialog).getByLabelText(/^Nom/), 'Amrani');
    await user.type(within(dialog).getByLabelText(/^Date de naissance/), '1990-04-12');
    await user.type(within(dialog).getByLabelText(/^Téléphone/), '0612345678');
    await user.selectOptions(within(dialog).getByLabelText(/^Couverture/), 'CNSS (AMO)');
    await user.click(within(dialog).getByRole('button', { name: 'Créer le dossier' }));
    await waitFor(() => expect(router.state.location.pathname).toBe(`/patients/${AMINA.id}`));
    expect(created).toMatchObject({ coverage: 'cnss' });
    // Toujours de gauche à droite, même en darija (sinon « 01 00 34 12 6 212+ »).
    expect(await screen.findByText('+212 6 12 34 00 01')).toHaveAttribute('dir', 'ltr');
  });
});

describe('dossier patient', () => {
  it('identité, rendez-vous à venir puis historique', async () => {
    const { user } = renderApp(`/patients/${AMINA.id}`, { user: USERS.secretary, handlers: recordHandlers() });
    expect(await screen.findByText('Amina Amrani')).toBeInTheDocument();
    expect(screen.getByText(/ans · Femme/)).toBeInTheDocument();
    expect(screen.getByText('AB123456')).toBeInTheDocument();

    const upcoming = await screen.findByRole('list', { name: 'Rendez-vous à venir' });
    expect(upcoming).toHaveTextContent('20/06/2030');
    expect(upcoming).toHaveTextContent('Consultation');
    expect(upcoming).toHaveTextContent('Dr Alaoui');

    await user.click(screen.getByRole('tab', { name: 'Historique' }));
    const past = await screen.findByRole('list', { name: 'Historique des visites' });
    expect(past).toHaveTextContent('02/03/2029');
    expect(past).toHaveTextContent('Terminé');

    // Après une visite terminée : le cabinet fixe le contrôle suivant.
    await user.click(within(past).getByRole('button', { name: 'Planifier un contrôle' }));
    const dialog = await screen.findByRole('dialog', { name: 'Planifier un contrôle' });
    expect(within(dialog).getByText('Pour Amina Amrani')).toBeInTheDocument();
  });

  it('patient au téléphone : « Prendre rendez-vous » depuis son dossier, au plus tôt, créneau puis soin', async () => {
    const booked: Record<string, unknown>[] = [];
    const SLOT = {
      id: 'a0000000-0000-4000-8000-000000000001',
      doctorId: DOCTOR.id,
      startsAt: '2030-02-19T09:00:00.000Z',
      endsAt: '2030-02-19T09:30:00.000Z',
    };
    const { user } = renderApp(`/patients/${AMINA.id}`, {
      user: USERS.secretary,
      handlers: [
        http.get(api(`/doctors/${DOCTOR.id}/slots`), () => HttpResponse.json(page([SLOT]))),
        http.post(api('/appointments'), async ({ request }) => {
          booked.push((await request.json()) as Record<string, unknown>);
          return HttpResponse.json({}, { status: 201 });
        }),
        ...recordHandlers(),
      ],
    });
    await user.click(await screen.findByRole('button', { name: 'Prendre rendez-vous' }));
    const dialog = await screen.findByRole('dialog', { name: 'Nouveau rendez-vous' });
    expect(within(dialog).getByText('Pour Amina Amrani')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Au plus tôt' })).toHaveAttribute('aria-pressed', 'true');

    await user.click(await within(dialog).findByRole('button', { name: /mardi 19 février 2030 à/ }));
    await user.selectOptions(within(dialog).getByRole('combobox', { name: /Soin/ }), '33333333-3333-4333-8333-333333333333');
    await user.click(within(dialog).getByRole('button', { name: 'Réserver' }));

    expect(await within(dialog).findByText('Rendez-vous réservé')).toBeInTheDocument();
    expect(booked).toEqual([
      {
        slotId: SLOT.id,
        patientId: AMINA.id,
        appointmentTypeId: '33333333-3333-4333-8333-333333333333',
        idempotencyKey: expect.any(String),
      },
    ]);
  });

  it('stagiaire : pas de prise de rendez-vous', async () => {
    renderApp(`/patients/${AMINA.id}`, {
      user: USERS.intern,
      handlers: [
        http.get(api('/patients/:id/medical-profile'), () =>
          HttpResponse.json({ code: 'NOT_FOUND', message: 'Aucun profil' }, { status: 404 }),
        ),
        ...recordHandlers(),
      ],
    });
    await screen.findByText('Amina Amrani');
    expect(screen.queryByRole('button', { name: 'Prendre rendez-vous' })).not.toBeInTheDocument();
  });

  it('stagiaire : historique consultable, sans planification de contrôle', async () => {
    const { user } = renderApp(`/patients/${AMINA.id}`, {
      user: USERS.intern,
      handlers: [
        http.get(api('/patients/:id/medical-profile'), () =>
          HttpResponse.json({ code: 'NOT_FOUND', message: 'Aucun profil' }, { status: 404 }),
        ),
        ...recordHandlers(),
      ],
    });
    await user.click(await screen.findByRole('tab', { name: 'Historique' }));
    const past = await screen.findByRole('list', { name: 'Historique des visites' });
    expect(past).toHaveTextContent('Terminé');
    expect(within(past).queryByRole('button', { name: 'Planifier un contrôle' })).not.toBeInTheDocument();
  });

  it('modification : vider l’email l’efface réellement ; un champ obligatoire vide est refusé', async () => {
    let body: Record<string, unknown> | undefined;
    const { user } = renderApp(`/patients/${AMINA.id}`, {
      user: USERS.secretary,
      handlers: [
        http.patch(api(`/patients/${AMINA.id}`), async ({ request }) => {
          body = (await request.json()) as Record<string, unknown>;
          return HttpResponse.json({ ...AMINA, email: null });
        }),
        ...recordHandlers(),
      ],
    });
    await user.click(await screen.findByRole('button', { name: 'Modifier' }));
    const dialog = await screen.findByRole('dialog');
    await user.clear(within(dialog).getByLabelText(/^Prénom/));
    await user.click(within(dialog).getByRole('button', { name: 'Enregistrer' }));
    expect(within(dialog).getByLabelText(/^Prénom/)).toHaveAttribute('aria-invalid', 'true');
    expect(body).toBeUndefined();

    await user.type(within(dialog).getByLabelText(/^Prénom/), 'Amina');
    await user.clear(within(dialog).getByLabelText(/^Email/));
    await user.click(within(dialog).getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(body).toMatchObject({ firstName: 'Amina', email: null, nationalId: 'AB123456', sex: 'F', phone: AMINA.phone });
  });

  it('famille : qui gère ce dossier et qui ce patient gère, liens écrits en clair, liens vers les fiches', async () => {
    const PAPA = patient(7, { firstName: 'Youssef', lastName: 'Amrani' });
    const { user, router } = renderApp(`/patients/${AMINA.id}`, {
      user: USERS.intern,
      handlers: [
        http.get(api(`/patients/${AMINA.id}/family`), () =>
          HttpResponse.json({
            managedBy: [
              {
                userId: 'dddddddd-0000-4000-8000-000000000007',
                email: 'youssef@mail.ma',
                holder: { id: PAPA.id, firstName: 'Youssef', lastName: 'Amrani', birthDate: '1980-01-01' },
                relationship: 'child',
                since: '2030-01-01T00:00:00Z',
              },
            ],
            manages: [
              {
                patient: { id: 'bbbbbbbb-0000-4000-8000-000000000009', firstName: 'Lina', lastName: 'Amrani', birthDate: '2020-01-01' },
                relationship: 'child',
                since: '2030-01-01T00:00:00Z',
              },
            ],
          }),
        ),
        http.get(api('/patients/:id/medical-profile'), () =>
          HttpResponse.json({ code: 'NOT_FOUND', message: 'Aucun profil' }, { status: 404 }),
        ),
        ...recordHandlers(),
        ...recordHandlers(PAPA),
      ],
    });
    const managedBy = await screen.findByRole('region', { name: 'Comptes qui gèrent ce dossier' });
    expect(within(managedBy).getByText('Amina est son enfant.')).toBeInTheDocument();
    expect(within(managedBy).getByText('Compte : youssef@mail.ma')).toBeInTheDocument();
    const manages = screen.getByRole('region', { name: 'Proches gérés par ce patient' });
    expect(within(manages).getByText('Lina est son enfant.')).toBeInTheDocument();
    // Stagiaire : consultation seulement.
    expect(screen.queryByRole('button', { name: /Retirer/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Rattacher' })).not.toBeInTheDocument();

    await user.click(within(managedBy).getByRole('link', { name: 'Youssef Amrani' }));
    await waitFor(() => expect(router.state.location.pathname).toBe(`/patients/${PAPA.id}`));
  });

  it('famille : retirer un rattachement demande une confirmation', async () => {
    let linked = true;
    const deleted: string[] = [];
    const { user } = renderApp(`/patients/${AMINA.id}`, {
      user: USERS.secretary,
      handlers: [
        http.get(api(`/patients/${AMINA.id}/family`), () =>
          HttpResponse.json({
            managedBy: linked
              ? [
                  {
                    userId: 'dddddddd-0000-4000-8000-000000000007',
                    email: 'youssef@mail.ma',
                    holder: null,
                    relationship: 'spouse',
                    since: '2030-01-01T00:00:00Z',
                  },
                ]
              : [],
            manages: [],
          }),
        ),
        http.delete(api(`/patients/${AMINA.id}/guardians/:userId`), ({ params }) => {
          deleted.push(String(params.userId));
          linked = false;
          return new HttpResponse(null, { status: 204 });
        }),
        ...recordHandlers(),
      ],
    });
    expect(await screen.findByText('Amina est son conjoint ou sa conjointe.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Retirer le rattachement à youssef@mail.ma' }));
    expect(deleted).toEqual([]);
    await user.click(screen.getByRole('button', { name: 'Confirmer le retrait' }));
    expect(await screen.findByText('Aucun lien famille pour Amina.')).toBeInTheDocument();
    expect(deleted).toEqual(['dddddddd-0000-4000-8000-000000000007']);
  });

  it('compte famille : rattachement au guichet ; compte inconnu → message de l’API ; la liste se met à jour', async () => {
    const bodies: unknown[] = [];
    let linked = false;
    const { user } = renderApp(`/patients/${AMINA.id}`, {
      user: USERS.secretary,
      handlers: [
        http.get(api(`/patients/${AMINA.id}/family`), () =>
          HttpResponse.json({
            managedBy: linked
              ? [
                  {
                    userId: 'dddddddd-0000-4000-8000-000000000008',
                    email: 'papa@mail.ma',
                    holder: null,
                    relationship: 'child',
                    since: '2030-01-01T00:00:00Z',
                  },
                ]
              : [],
            manages: [],
          }),
        ),
        http.post(api(`/patients/${AMINA.id}/guardians`), async ({ request }) => {
          const b = (await request.json()) as { email: string };
          bodies.push(b);
          return b.email === 'inconnu@mail.ma'
            ? HttpResponse.json({ code: 'ACCOUNT_NOT_FOUND', message: 'Aucun compte patient avec cet email' }, { status: 404 })
            : ((linked = true), new HttpResponse(null, { status: 204 }));
        }),
        ...recordHandlers(),
      ],
    });
    const email = await screen.findByLabelText(/^Email du titulaire du compte/);
    await user.type(email, 'inconnu@mail.ma');
    await user.click(screen.getByRole('button', { name: 'Rattacher' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Aucun compte patient avec cet email');

    await user.clear(email);
    await user.type(email, 'papa@mail.ma');
    const relationship = screen.getByRole('combobox', { name: /^Amina est…/ });
    expect(within(relationship).getByRole('option', { name: 'Enfant du titulaire du compte' })).toBeInTheDocument();
    await user.selectOptions(relationship, 'child');
    await user.click(screen.getByRole('button', { name: 'Rattacher' }));
    expect(await screen.findByText('Dossier rattaché au compte papa@mail.ma.')).toBeInTheDocument();
    expect(bodies.at(-1)).toEqual({ email: 'papa@mail.ma', relationship: 'child' });
    // Visible tout de suite dans la carte, sans recharger.
    expect(await screen.findByText('Compte : papa@mail.ma')).toBeInTheDocument();
  });

  it('code d’activation : affiché une seule fois, avec sa date de validité', async () => {
    const { user } = renderApp(`/patients/${AMINA.id}`, {
      user: USERS.secretary,
      handlers: [
        http.post(api(`/patients/${AMINA.id}/invitations`), () =>
          HttpResponse.json({ code: 'K7QM-4XRP', expiresAt: '2030-07-01T12:00:00Z' }, { status: 201 }),
        ),
        ...recordHandlers(),
      ],
    });
    await user.click(await screen.findByRole('button', { name: 'Générer un code d’activation' }));
    expect(await screen.findByText('K7QM-4XRP')).toBeInTheDocument();
    expect(screen.getByText(/Valable jusqu’au 01\/07\/2030/)).toBeInTheDocument();
  });

  it('accès à l’application : qui, depuis quand, grâce à quel code ; le médecin retire un accès, le secrétariat ne peut pas', async () => {
    const INTRUDER = 'cccccccc-0000-4000-8000-000000000001';
    let entries = [
      {
        userId: INTRUDER,
        kind: 'own_account',
        email: 'in***@exemple.ma',
        relationship: null,
        since: '2030-06-20T10:00:00Z',
        lastLoginAt: null,
        blocked: null,
        code: { issuedBy: { label: 'Salma Idrissi', role: 'secretary' }, issuedAt: '2030-06-20T09:00:00Z' },
      },
    ];
    const revoked: string[] = [];
    const handlers = [
      http.get(api(`/patients/${AMINA.id}/app-access`), () =>
        HttpResponse.json({
          entries,
          pendingCode: null,
        }),
      ),
      http.delete(api(`/patients/${AMINA.id}/app-access/:userId`), ({ params }) => {
        revoked.push(String(params.userId));
        entries = [];
        return new HttpResponse(null, { status: 204 });
      }),
      ...recordHandlers(),
    ];

    const secretaryView = renderApp(`/patients/${AMINA.id}`, { user: USERS.secretary, handlers });
    expect(await screen.findByText('in***@exemple.ma')).toBeInTheDocument();
    expect(screen.getByText('code généré par Salma Idrissi (Secrétariat) le 20/06/2030')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Retirer l’accès/ })).not.toBeInTheDocument();
    secretaryView.unmount();

    const { user } = renderApp(`/patients/${AMINA.id}`, { user: USERS.doctor, handlers });
    await user.click(await screen.findByRole('button', { name: 'Retirer l’accès de in***@exemple.ma' }));
    await user.click(screen.getByRole('button', { name: 'Confirmer le retrait' }));
    expect(await screen.findByText('Accès retiré : ce compte ne voit plus le dossier.')).toBeInTheDocument();
    expect(await screen.findByText('Personne n’accède encore à ce dossier depuis l’application.')).toBeInTheDocument();
    expect(revoked).toEqual([INTRUDER]);
  });

  it('bloquer un compte qui abuse : motif obligatoire, documents envoyés supprimés sur demande ; débloquer', async () => {
    const ABUSER = 'cccccccc-0000-4000-8000-000000000002';
    let blocked: { at: string; reason: string } | null = null;
    const calls: unknown[] = [];
    const handlers = [
      http.get(api(`/patients/${AMINA.id}/app-access`), () =>
        HttpResponse.json({
          entries: [
            {
              userId: ABUSER,
              kind: 'own_account',
              email: 'am***@mail.ma',
              relationship: null,
              since: '2030-06-20T10:00:00Z',
              lastLoginAt: null,
              blocked,
              code: null,
            },
          ],
          pendingCode: null,
        }),
      ),
      http.post(api(`/patients/${AMINA.id}/app-access/:userId/block`), async ({ params, request }) => {
        calls.push({ userId: params.userId, ...((await request.json()) as object) });
        blocked = { at: '2030-06-21T09:00:00Z', reason: 'Images sans rapport avec le suivi' };
        return HttpResponse.json({ deletedDocuments: 3 });
      }),
      http.post(api(`/patients/${AMINA.id}/app-access/:userId/unblock`), ({ params }) => {
        calls.push({ unblock: params.userId });
        blocked = null;
        return new HttpResponse(null, { status: 204 });
      }),
      ...recordHandlers(),
    ];
    const { user } = renderApp(`/patients/${AMINA.id}`, { user: USERS.doctor, handlers });
    await user.click(await screen.findByRole('button', { name: 'Bloquer le compte am***@mail.ma' }));
    const dialog = await screen.findByRole('dialog', { name: 'Bloquer ce compte de l’application' });
    await user.click(within(dialog).getByRole('button', { name: 'Bloquer le compte' }));
    await waitFor(() => expect(within(dialog).getByLabelText(/^Motif/)).toHaveAttribute('aria-invalid', 'true'));
    expect(calls).toEqual([]);

    await user.type(within(dialog).getByLabelText(/^Motif/), 'Images sans rapport avec le suivi');
    await user.click(within(dialog).getByLabelText('Supprimer aussi les documents envoyés par ce compte'));
    await user.click(within(dialog).getByRole('button', { name: 'Bloquer le compte' }));
    expect(await screen.findByText('Compte bloqué. 3 documents supprimés.')).toBeInTheDocument();
    expect(calls).toEqual([{ userId: ABUSER, reason: 'Images sans rapport avec le suivi', deleteDocuments: true }]);
    expect(await screen.findByText('Bloqué le 21/06/2030 : Images sans rapport avec le suivi')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Débloquer le compte am***@mail.ma' }));
    expect(await screen.findByText('Compte débloqué : il peut de nouveau se connecter.')).toBeInTheDocument();
    expect(calls.at(-1)).toEqual({ unblock: ABUSER });
  });

  it('dossier introuvable → erreur claire', async () => {
    renderApp('/patients/bbbbbbbb-0000-4000-8000-999999999999', {
      user: USERS.secretary,
      handlers: [
        http.get(api('/patients/:id'), () => HttpResponse.json({ code: 'NOT_FOUND', message: 'Patient introuvable' }, { status: 404 })),
        http.get(api('/appointment-types'), () => HttpResponse.json(page([]))),
      ],
    });
    expect(await screen.findByRole('alert')).toHaveTextContent('Patient introuvable');
  });
});

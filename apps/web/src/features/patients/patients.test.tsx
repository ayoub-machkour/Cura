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

  it('nouveau patient → ouvre directement son dossier', async () => {
    const { user, router } = renderApp('/patients', {
      user: USERS.secretary,
      handlers: [
        http.get(api('/patients'), () => HttpResponse.json(page([]))),
        http.post(api('/patients'), () => HttpResponse.json(AMINA, { status: 201 })),
        ...recordHandlers(),
      ],
    });
    await user.click(await screen.findByRole('button', { name: 'Nouveau patient' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText(/^Prénom/), 'Amina');
    await user.type(within(dialog).getByLabelText(/^Nom/), 'Amrani');
    await user.type(within(dialog).getByLabelText(/^Date de naissance/), '1990-04-12');
    await user.type(within(dialog).getByLabelText(/^Téléphone/), '0612345678');
    await user.click(within(dialog).getByRole('button', { name: 'Créer le dossier' }));
    await waitFor(() => expect(router.state.location.pathname).toBe(`/patients/${AMINA.id}`));
    expect(await screen.findByText('+212 6 12 34 00 01')).toBeInTheDocument();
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

  it('compte famille : rattachement au guichet ; compte inconnu → message de l’API', async () => {
    const bodies: unknown[] = [];
    const { user } = renderApp(`/patients/${AMINA.id}`, {
      user: USERS.secretary,
      handlers: [
        http.post(api(`/patients/${AMINA.id}/guardians`), async ({ request }) => {
          const b = (await request.json()) as { email: string };
          bodies.push(b);
          return b.email === 'inconnu@mail.ma'
            ? HttpResponse.json({ code: 'ACCOUNT_NOT_FOUND', message: 'Aucun compte patient avec cet email' }, { status: 404 })
            : new HttpResponse(null, { status: 204 });
        }),
        ...recordHandlers(),
      ],
    });
    const email = await screen.findByLabelText(/^Email du compte du proche/);
    await user.type(email, 'inconnu@mail.ma');
    await user.click(screen.getByRole('button', { name: 'Rattacher' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Aucun compte patient avec cet email');

    await user.clear(email);
    await user.type(email, 'papa@mail.ma');
    await user.selectOptions(screen.getByRole('combobox', { name: /Amina est, pour ce proche/ }), 'child');
    await user.click(screen.getByRole('button', { name: 'Rattacher' }));
    expect(await screen.findByText('Dossier rattaché au compte papa@mail.ma.')).toBeInTheDocument();
    expect(bodies.at(-1)).toEqual({ email: 'papa@mail.ma', relationship: 'child' });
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

  it('dossier introuvable → erreur claire', async () => {
    renderApp('/patients/bbbbbbbb-0000-4000-8000-999999999999', {
      user: USERS.secretary,
      handlers: [
        http.get(api('/patients/:id'), () => HttpResponse.json({ code: 'NOT_FOUND', message: 'Patient introuvable' }, { status: 404 })),
      ],
    });
    expect(await screen.findByRole('alert')).toHaveTextContent('Patient introuvable');
  });
});

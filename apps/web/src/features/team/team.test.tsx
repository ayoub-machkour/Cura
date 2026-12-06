import type { ActivityDto, PatientDto, PracticeAccessDto, TeamDto } from '@cura/shared';
import { screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { api, page, USERS } from '@/test/fixtures';
import { renderApp } from '@/test/render';

const access = (over: Partial<PracticeAccessDto>): PracticeAccessDto => ({
  id: 'eeeeeeee-0000-4000-8000-000000000001',
  userId: 'aaaaaaaa-0000-4000-8000-000000000099',
  kind: 'replacement',
  firstName: 'Salma',
  lastName: 'Bennani',
  email: 'salma@cabinet.ma',
  startsOn: '2030-08-01',
  endsOn: '2030-08-15',
  revokedAt: null,
  status: 'active',
  ...over,
});

const team = (accesses: PracticeAccessDto[], secretaries: TeamDto['secretaries'] = []): TeamDto => ({
  titular: { id: '11111111-1111-4111-8111-111111111111', firstName: 'Karim', lastName: 'Alaoui', specialty: 'Médecine générale' },
  accesses,
  secretaries,
});

const secretary = (over: Partial<TeamDto['secretaries'][number]> = {}): TeamDto['secretaries'][number] => ({
  userId: 'dddddddd-0000-4000-8000-000000000002',
  email: 'nadia@cabinet.ma',
  firstName: 'Nadia',
  lastName: 'Alami',
  isActive: true,
  lastLoginAt: null,
  mustChangePassword: false,
  ...over,
});

describe('équipe', () => {
  it('titulaire, accès en cours / à venir / terminés avec leurs dates', async () => {
    renderApp('/equipe', {
      user: USERS.doctor,
      handlers: [
        http.get(api('/team'), () =>
          HttpResponse.json(
            team([
              access({}),
              access({
                id: 'e2',
                kind: 'intern',
                firstName: 'Yassine',
                lastName: 'Idrissi',
                status: 'upcoming',
                startsOn: '2030-09-01',
                endsOn: '2030-12-31',
              }),
              access({ id: 'e3', firstName: 'Omar', lastName: 'Tazi', status: 'ended', revokedAt: '2030-07-10T10:00:00Z' }),
            ]),
          ),
        ),
      ],
    });
    expect(await screen.findByText('Dr Karim Alaoui')).toBeInTheDocument();
    const salma = screen.getByRole('listitem', { name: 'Salma Bennani' });
    expect(salma).toHaveTextContent('Remplaçant');
    expect(salma).toHaveTextContent('En cours');
    expect(salma).toHaveTextContent('Du 01/08/2030 au 15/08/2030');
    expect(screen.getByRole('listitem', { name: 'Yassine Idrissi' })).toHaveTextContent('À venir');
    const omar = screen.getByRole('listitem', { name: 'Omar Tazi' });
    expect(omar).toHaveTextContent('arrêté avant la date prévue');
    expect(within(omar).queryByRole('button', { name: 'Mettre fin' })).not.toBeInTheDocument();
  });

  it('ajouter un remplaçant : identité, n° d’inscription, compte, période (règles partagées)', async () => {
    let body: Record<string, unknown> | undefined;
    const { user } = renderApp('/equipe', {
      user: USERS.doctor,
      handlers: [
        http.get(api('/team'), () => HttpResponse.json(team([]))),
        http.post(api('/team/replacements'), async ({ request }) => {
          body = (await request.json()) as Record<string, unknown>;
          return HttpResponse.json(access({}), { status: 201 });
        }),
      ],
    });
    await user.click(await screen.findByRole('button', { name: 'Ajouter un remplaçant' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText(/^Prénom/), 'Salma');
    await user.type(within(dialog).getByLabelText(/^Nom/), 'Bennani');
    await user.type(within(dialog).getByLabelText(/^Spécialité/), 'Médecine générale');
    await user.type(within(dialog).getByLabelText(/^N° d’inscription/), 'CNOM-9876');
    await user.type(within(dialog).getByLabelText(/^Email de connexion/), 'salma@cabinet.ma');
    await user.type(within(dialog).getByLabelText(/^Mot de passe provisoire/), 'mot-de-passe-solide');
    const from = within(dialog).getByLabelText(/^Du/);
    const to = within(dialog).getByLabelText(/^Au/);
    await user.clear(from);
    await user.type(from, '2030-08-15');
    await user.clear(to);
    await user.type(to, '2030-08-01');
    await user.click(within(dialog).getByRole('button', { name: 'Ajouter le remplaçant' }));
    expect(await within(dialog).findByText('La fin doit être le même jour ou après le début')).toBeInTheDocument();
    expect(body).toBeUndefined();

    await user.clear(to);
    await user.type(to, '2030-08-30');
    await user.click(within(dialog).getByRole('button', { name: 'Ajouter le remplaçant' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(body).toMatchObject({ firstName: 'Salma', registrationNumber: 'CNOM-9876', startsOn: '2030-08-15', endsOn: '2030-08-30' });
  });

  it('mettre fin à un accès : confirmation explicite, puis appel', async () => {
    let ended = false;
    const { user } = renderApp('/equipe', {
      user: USERS.doctor,
      handlers: [
        http.get(api('/team'), () => HttpResponse.json(team([access({ status: ended ? 'ended' : 'active' })]))),
        http.post(api('/team/:id/end'), () => {
          ended = true;
          return HttpResponse.json(access({ status: 'ended' }));
        }),
      ],
    });
    await user.click(within(await screen.findByRole('listitem', { name: 'Salma Bennani' })).getByRole('button', { name: 'Mettre fin' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('ses sessions ouvertes sont coupées immédiatement');
    expect(ended).toBe(false);
    await user.click(within(dialog).getByRole('button', { name: 'Mettre fin maintenant' }));
    await waitFor(() => expect(within(screen.getByRole('listitem', { name: 'Salma Bennani' })).getByText('Terminé')).toBeInTheDocument());
  });

  it('activité d’un remplaçant : ce qu’il a fait, quand, sur quel dossier ; page suivante', async () => {
    const entry = (over: Partial<ActivityDto>): ActivityDto => ({
      id: 'f0000000-0000-4000-8000-000000000001',
      at: '2030-08-02T09:30:00Z',
      action: 'appointment.started',
      asReplacement: true,
      patient: { id: 'bbbbbbbb-0000-4000-8000-000000000001', firstName: 'Amina', lastName: 'Tazi' },
      ...over,
    });
    const cursors: (string | null)[] = [];
    const { user } = renderApp('/equipe', {
      user: USERS.doctor,
      handlers: [
        http.get(api('/team'), () => HttpResponse.json(team([access({})]))),
        http.get(api('/team/:id/activity'), ({ request }) => {
          const cursor = new URL(request.url).searchParams.get('cursor');
          cursors.push(cursor);
          return HttpResponse.json(
            cursor
              ? page([entry({ id: 'f2', at: '2030-08-01T15:00:00Z', action: 'care.updated', patient: null })])
              : { data: [entry({})], page: { limit: 30, nextCursor: 'next', hasMore: true } },
          );
        }),
      ],
    });
    await user.click(await screen.findByRole('button', { name: 'Activité de Salma Bennani' }));
    const dialog = await screen.findByRole('dialog', { name: 'Activité de Dr Salma Bennani' });
    const first = await within(dialog).findByRole('listitem');
    expect(first).toHaveTextContent('Consultation commencée');
    expect(within(first).getByRole('link', { name: 'Amina Tazi' })).toHaveAttribute(
      'href',
      '/patients/bbbbbbbb-0000-4000-8000-000000000001',
    );
    await user.click(within(dialog).getByRole('button', { name: /plus/i }));
    expect(await within(dialog).findByText('Soin ou tarif modifié')).toBeInTheDocument();
    expect(cursors).toEqual([null, 'next']);
  });

  it('secrétariat permanent : journal consultable (codes d’application générés, sur quel dossier)', async () => {
    const SECRETARY = 'dddddddd-0000-4000-8000-000000000001';
    const { user } = renderApp('/equipe', {
      user: USERS.doctor,
      handlers: [
        http.get(api('/team'), () =>
          HttpResponse.json(team([], [secretary({ userId: SECRETARY, email: 'salma@cabinet.ma', firstName: null, lastName: null })])),
        ),
        http.get(api(`/team/secretaries/${SECRETARY}/activity`), () =>
          HttpResponse.json({
            data: [
              {
                id: 'a1',
                at: '2030-06-20T09:00:00Z',
                action: 'invitation.created',
                actorRole: 'secretary',
                asReplacement: false,
                patient: { id: 'bbbbbbbb-0000-4000-8000-000000000001', firstName: 'Fatima', lastName: 'Zahra' },
              },
            ],
            page: { limit: 30, nextCursor: null, hasMore: false },
          }),
        ),
      ],
    });
    await user.click(await screen.findByRole('button', { name: 'Activité de salma@cabinet.ma' }));
    const dialog = await screen.findByRole('dialog', { name: 'Activité de salma@cabinet.ma' });
    expect(await within(dialog).findByText('Code d’application généré')).toBeInTheDocument();
    expect(within(dialog).getByRole('link', { name: 'Fatima Zahra' })).toHaveAttribute(
      'href',
      '/patients/bbbbbbbb-0000-4000-8000-000000000001',
    );
  });

  it('secrétariat : le médecin ajoute une secrétaire (nom, email, mot de passe provisoire)', async () => {
    let body: unknown;
    let secretaries: TeamDto['secretaries'] = [];
    const { user } = renderApp('/equipe', {
      user: USERS.doctor,
      handlers: [
        http.get(api('/team'), () => HttpResponse.json(team([], secretaries))),
        http.post(api('/team/secretaries'), async ({ request }) => {
          body = await request.json();
          secretaries = [secretary({ mustChangePassword: true })];
          return HttpResponse.json(secretaries[0], { status: 201 });
        }),
      ],
    });
    await user.click(await screen.findByRole('button', { name: 'Ajouter une secrétaire' }));
    const dialog = await screen.findByRole('dialog', { name: 'Ajouter une secrétaire' });
    await user.type(within(dialog).getByLabelText(/^Prénom/), 'Nadia');
    await user.type(within(dialog).getByLabelText(/^Nom/), 'Alami');
    await user.type(within(dialog).getByLabelText(/^Email de connexion/), 'nadia@cabinet.ma');
    await user.type(within(dialog).getByLabelText(/^Mot de passe provisoire/), 'Provisoire-2030!');
    await user.click(within(dialog).getByRole('button', { name: 'Créer le compte' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(body).toEqual({ firstName: 'Nadia', lastName: 'Alami', email: 'nadia@cabinet.ma', password: 'Provisoire-2030!' });
    const row = await screen.findByRole('listitem', { name: 'Nadia Alami' });
    expect(row).toHaveTextContent('Mot de passe à choisir');
    expect(row).toHaveTextContent('nadia@cabinet.ma · Jamais connectée');
  });

  it('secrétariat : mot de passe oublié (nouveau provisoire) ; désactiver après confirmation ; limite de 5 comptes actifs', async () => {
    const calls: string[] = [];
    const five = [
      secretary(),
      ...[2, 3, 4, 5].map((i) => secretary({ userId: `dddddddd-0000-4000-8000-00000000000${i}`, firstName: `S${i}` })),
    ];
    const { user } = renderApp('/equipe', {
      user: USERS.doctor,
      handlers: [
        http.get(api('/team'), () => HttpResponse.json(team([], five))),
        http.post(api('/team/secretaries/:id/:action'), async ({ params, request }) => {
          calls.push(`${params.action as string} ${JSON.stringify(await request.json().catch(() => null))}`);
          return HttpResponse.json(secretary());
        }),
      ],
    });
    expect(await screen.findByRole('button', { name: 'Ajouter une secrétaire' })).toBeDisabled();

    await user.click(screen.getByRole('button', { name: 'Réinitialiser le mot de passe de Nadia Alami' }));
    const reset = await screen.findByRole('dialog', { name: 'Réinitialiser le mot de passe' });
    await user.type(within(reset).getByLabelText(/^Mot de passe provisoire/), 'Nouveau-Provisoire-1');
    await user.click(within(reset).getByRole('button', { name: 'Réinitialiser' }));
    await waitFor(() => expect(calls).toEqual(['password {"password":"Nouveau-Provisoire-1"}']));

    await user.click(screen.getByRole('button', { name: 'Désactiver le compte de Nadia Alami' }));
    const confirm = await screen.findByRole('dialog', { name: 'Désactiver le compte' });
    expect(calls).toHaveLength(1);
    await user.click(within(confirm).getByRole('button', { name: 'Désactiver maintenant' }));
    await waitFor(() => expect(calls.at(-1)).toBe('deactivate null'));
  });

  it('remplaçant : la page Équipe lui est fermée', async () => {
    renderApp('/equipe', { user: { ...USERS.doctor, access: { kind: 'replacement', endsOn: '2030-08-15' } } });
    expect(await screen.findByText('Accès réservé')).toBeInTheDocument();
  });
});

describe('stagiaire sur un dossier patient', () => {
  it('voit le dossier et le profil médical en lecture seule ; aucune action de modification', async () => {
    const patient: PatientDto = {
      id: 'bbbbbbbb-0000-4000-8000-000000000001',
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
    renderApp(`/patients/${patient.id}`, {
      user: USERS.intern,
      handlers: [
        http.get(api(`/patients/${patient.id}`), () => HttpResponse.json(patient)),
        http.get(api(`/patients/${patient.id}/appointments`), () => HttpResponse.json(page([]))),
        http.get(api('/appointment-types'), () => HttpResponse.json(page([]))),
        http.get(api(`/patients/${patient.id}/medical-profile`), () =>
          HttpResponse.json({
            patientId: patient.id,
            bloodType: 'A+',
            emergencyContactName: null,
            emergencyContactPhone: null,
            notes: null,
            updatedAt: '2030-01-10T09:00:00Z',
          }),
        ),
        http.get(api(`/patients/${patient.id}/health`), () =>
          HttpResponse.json({
            patientId: patient.id,
            entries: [
              {
                id: 'cccccccc-0000-4000-8000-000000000001',
                kind: 'allergy',
                label: 'Pénicilline',
                year: null,
                month: null,
                status: null,
                relative: null,
                detail: null,
                updatedAt: '2030-01-10T09:00:00Z',
              },
            ],
            lifestyle: { tobacco: null, alcohol: null, activity: null, updatedAt: null },
            measurements: [],
          }),
        ),
      ],
    });
    expect(await screen.findByText('Pénicilline')).toBeInTheDocument();
    expect(screen.getByText('A+')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Modifier le profil médical' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Ajouter une allergie' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Retirer Pénicilline' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Modifier' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Rattacher' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Signaler un doublon' })).not.toBeInTheDocument();
  });
});

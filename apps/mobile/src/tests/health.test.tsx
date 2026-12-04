import type { HealthEntryDto, HealthProfileDto } from '@cura/shared';
import { act, screen, userEvent, waitFor, within } from '@testing-library/react-native';
import { Alert } from 'react-native';
import { type FakeApi, fakeApi, nativeSession, PATIENT_USER } from '@/test/fake-api';
import { renderApp } from '@/test/render';

jest.setTimeout(30_000);

const ME = PATIENT_USER.patientId;
const CHILD = 'bbbbbbbb-0000-4000-8000-000000000002';

const entry = (over: Partial<HealthEntryDto>): HealthEntryDto => ({
  id: 'e0000000-0000-4000-8000-000000000001',
  kind: 'allergy',
  label: 'Pénicilline',
  year: null,
  month: null,
  status: null,
  relative: null,
  detail: null,
  updatedAt: '2030-01-10T09:00:00Z',
  ...over,
});

const emptyProfile = (patientId: string): HealthProfileDto => ({
  patientId,
  entries: [],
  lifestyle: { tobacco: null, alcohol: null, activity: null, updatedAt: null },
  measurements: [],
});

/** API simulée qui garde le profil en mémoire : chaque écriture se voit à la relecture. */
function healthApi(profiles: Record<string, HealthProfileDto>): FakeApi {
  let n = 0;
  const id = () => `e0000000-0000-4000-8000-${String(++n).padStart(12, '9')}`;
  return fakeApi()
    .on('POST /auth/native/refresh', { body: nativeSession(2) })
    .on('GET /auth/me', { body: PATIENT_USER })
    .on('GET /me/family', {
      body: {
        data: [
          {
            relationship: 'child',
            patient: {
              id: CHILD,
              firstName: 'Adam',
              lastName: 'El Amrani',
              birthDate: '2019-09-02',
              sex: 'M',
              phone: null,
              email: null,
              nationalId: null,
              createdAt: '2030-01-01T00:00:00Z',
            },
          },
        ],
      },
    })
    .on('GET /patients/:id/health', () => ({ body: profiles[lastPatient()] }))
    .on('POST /patients/:id/health/entries', ({ body }) => {
      const created = entry({ ...(body as object), id: id() });
      profiles[ME]!.entries.push(created);
      return { status: 201, body: created };
    })
    .on('PUT /patients/:id/health/entries/:entryId', ({ body }) => {
      const list = profiles[ME]!.entries;
      list[0] = { ...list[0]!, ...(body as object) };
      return { body: list[0] };
    })
    .on('DELETE /patients/:id/health/entries/:entryId', () => {
      profiles[ME]!.entries.shift();
      return { status: 204 };
    })
    .on('PUT /patients/:id/health/lifestyle', ({ body }) => {
      profiles[ME]!.lifestyle = { ...(body as HealthProfileDto['lifestyle']), updatedAt: '2030-01-11T09:00:00Z' };
      return { body: profiles[ME]!.lifestyle };
    })
    .on('POST /patients/:id/health/measurements', ({ body }) => {
      const created = { id: id(), ...(body as { measuredOn: string; heightCm: number | null; weightKg: number | null }) };
      profiles[ME]!.measurements.unshift(created);
      return { status: 201, body: created };
    })
    .on('DELETE /patients/:id/health/measurements/:measurementId', () => {
      profiles[ME]!.measurements.shift();
      return { status: 204 };
    });

  /** Le dossier demandé lors du dernier GET (soi-même ou l'enfant). */
  function lastPatient(): string {
    const route = api.calls.filter((c) => /^GET \/patients\/.+\/health$/.test(c.route)).at(-1)!.route;
    return route.split('/')[2]!;
  }
}
let api: FakeApi;

async function open(profiles: Record<string, HealthProfileDto>) {
  api = healthApi(profiles);
  const user = userEvent.setup();
  await renderApp({ api, refreshToken: 'saved-refresh-token-0001', initialUrl: '/sante' });
  return user;
}
const writes = () => api.calls.filter((c) => !c.route.startsWith('GET') && !c.route.includes('/auth/') && c.route !== 'PUT /me/locale');

describe('santé', () => {
  it('chaque rubrique : ses éléments, sinon la question ; habitudes ; mesures avec IMC ; confidentialité rappelée', async () => {
    await open({
      [ME]: {
        ...emptyProfile(ME),
        entries: [
          entry({ detail: 'Urticaire' }),
          entry({ id: 'e0000000-0000-4000-8000-000000000002', kind: 'condition', label: 'Asthme', status: 'active', year: 2012 }),
          entry({ id: 'e0000000-0000-4000-8000-000000000003', kind: 'family_history', label: 'Diabète', relative: 'mother' }),
        ],
        lifestyle: { tobacco: 'never', alcohol: null, activity: 'weekly_3_4', updatedAt: '2030-01-10T09:00:00Z' },
        measurements: [
          { id: 'f0000000-0000-4000-8000-000000000001', measuredOn: '2030-01-05', heightCm: null, weightKg: 72.5 },
          { id: 'f0000000-0000-4000-8000-000000000002', measuredOn: '2029-06-01', heightCm: 170, weightKg: 75 },
        ],
      },
    });
    expect(await screen.findByText('Pénicilline')).toBeOnTheScreen();
    expect(screen.getByText('Urticaire')).toBeOnTheScreen();
    expect(screen.getByText('Asthme')).toBeOnTheScreen();
    expect(screen.getByText('En cours')).toBeOnTheScreen();
    expect(screen.getByText('2012')).toBeOnTheScreen();
    expect(screen.getByText('Mère')).toBeOnTheScreen();
    expect(screen.getByText('Prenez-vous un traitement régulièrement ?')).toBeOnTheScreen();
    expect(screen.getByText('3 à 4 fois par semaine')).toBeOnTheScreen();
    expect(screen.getByLabelText('Taille : 170 cm')).toBeOnTheScreen();
    expect(screen.getByLabelText('Poids : 72,5 kg')).toBeOnTheScreen();
    expect(screen.getByLabelText('IMC : 25,1')).toBeOnTheScreen();
    expect(screen.getByText(/Le secrétariat n’y a pas accès/)).toBeOnTheScreen();
  });

  it('ajouter un antécédent : règles partagées (intitulé, état), puis il apparaît', async () => {
    const user = await open({ [ME]: emptyProfile(ME) });
    await user.press(await screen.findByRole('button', { name: 'Ajouter un antécédent' }));
    await user.press(await screen.findByRole('button', { name: 'Ajouter' }));
    expect(await screen.findByText('Obligatoire')).toBeOnTheScreen();
    // Longueur maximale lue dans le schéma partagé : impossible de taper au-delà.
    expect(screen.getByLabelText('Intitulé')).toHaveProp('maxLength', 120);
    expect(screen.getByLabelText('Précisions')).toHaveProp('maxLength', 500);
    await user.type(screen.getByLabelText('Intitulé'), 'Hypertension');
    await user.press(screen.getByRole('button', { name: 'Ajouter' }));
    expect(await screen.findByText('Indiquez l’état actuel')).toBeOnTheScreen();
    expect(writes()).toHaveLength(0);

    await user.press(screen.getByRole('radio', { name: 'En rémission' }));
    await user.type(screen.getByLabelText('Depuis quelle année ?'), '2018');
    await user.press(screen.getByRole('button', { name: 'Ajouter' }));
    expect(await screen.findByText('Hypertension')).toBeOnTheScreen();
    expect(writes()[0]).toMatchObject({
      route: `POST /patients/${ME}/health/entries`,
      body: { kind: 'condition', label: 'Hypertension', status: 'remission', year: 2018, month: null, relative: null, detail: null },
    });
  });

  it('modifier un élément puis le retirer (après confirmation)', async () => {
    const user = await open({ [ME]: { ...emptyProfile(ME), entries: [entry({ kind: 'medication', label: 'Ventoline' })] } });
    await user.press(await screen.findByRole('button', { name: 'Modifier Ventoline' }));
    const detail = await screen.findByLabelText('Précisions');
    await user.type(detail, '2 bouffées si besoin');
    await user.press(screen.getByRole('button', { name: 'Enregistrer' }));
    expect(await screen.findByText('2 bouffées si besoin')).toBeOnTheScreen();
    expect(writes()[0]!.body).toMatchObject({ kind: 'medication', label: 'Ventoline', detail: '2 bouffées si besoin' });

    const alert = jest.spyOn(Alert, 'alert');
    await user.press(screen.getByRole('button', { name: 'Modifier Ventoline' }));
    await user.press(await screen.findByRole('button', { name: 'Retirer de mon profil' }));
    expect(writes()).toHaveLength(1); // rien n'est retiré sans confirmation
    const buttons = alert.mock.calls.at(-1)![2]!;
    await act(async () => buttons.find((b) => b.style === 'destructive')!.onPress!());
    expect(await screen.findByText('Prenez-vous un traitement régulièrement ?')).toBeOnTheScreen();
    expect(writes().at(-1)!.route).toMatch(/^DELETE /);
  });

  it('habitudes de vie : trois choix enregistrés ensemble', async () => {
    const user = await open({ [ME]: emptyProfile(ME) });
    await user.press(await screen.findByRole('button', { name: 'Renseigner mes habitudes' }));
    await user.press(await screen.findByRole('radio', { name: 'Ancien fumeur' }));
    await user.press(screen.getByRole('radio', { name: 'Occasionnellement' }));
    await user.press(screen.getByRole('button', { name: 'Enregistrer' }));
    expect(await screen.findByText('Ancien fumeur')).toBeOnTheScreen();
    expect(writes()[0]!.body).toEqual({ tobacco: 'former', alcohol: 'occasional', activity: null });
  });

  it('mesures : virgule décimale acceptée, bornes partagées ; suppression après confirmation', async () => {
    const user = await open({ [ME]: emptyProfile(ME) });
    await user.press(await screen.findByRole('button', { name: 'Ajouter une mesure' }));
    await user.type(await screen.findByLabelText('Taille (cm)'), '400');
    await user.press(screen.getByRole('button', { name: 'Ajouter' }));
    expect(await screen.findByText('Entre 20 et 260 cm')).toBeOnTheScreen();

    await user.clear(screen.getByLabelText('Taille (cm)'));
    await user.type(screen.getByLabelText('Taille (cm)'), '172');
    await user.type(screen.getByLabelText('Poids (kg)'), '68,5');
    await user.press(screen.getByRole('button', { name: 'Ajouter' }));
    expect(await screen.findByLabelText('IMC : 23,2')).toBeOnTheScreen();
    expect(writes()[0]!.body).toMatchObject({ heightCm: 172, weightKg: 68.5 });

    const alert = jest.spyOn(Alert, 'alert');
    await user.press(screen.getByRole('button', { name: /^Supprimer la mesure du / }));
    const buttons = alert.mock.calls.at(-1)![2]!;
    await act(async () => buttons.find((b) => b.style === 'destructive')!.onPress!());
    await waitFor(() => expect(screen.getByLabelText('IMC : Non renseigné')).toBeOnTheScreen());
  });

  it('un parent consulte le profil de son enfant', async () => {
    const user = await open({
      [ME]: emptyProfile(ME),
      [CHILD]: { ...emptyProfile(CHILD), entries: [entry({ kind: 'vaccine', label: 'ROR', year: 2020 })] },
    });
    const chips = await screen.findByLabelText('Profil de');
    await user.press(within(chips).getByRole('radio', { name: 'Adam' }));
    expect(await screen.findByText('ROR')).toBeOnTheScreen();
    expect(screen.getByText('Le profil santé de Adam. Il aide votre médecin à mieux vous soigner.')).toBeOnTheScreen();
    expect(api.calls.some((c) => c.route === `GET /patients/${CHILD}/health`)).toBe(true);
  });
});

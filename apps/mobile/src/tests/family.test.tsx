import { screen, userEvent, waitFor, within } from '@testing-library/react-native';
import { fakeApi, nativeSession, PATIENT_USER } from '@/test/fake-api';
import { renderApp } from '@/test/render';

jest.setTimeout(30_000);

const member = (id: string, firstName: string, relationship: string, birthDate: string) => ({
  relationship,
  patient: {
    id,
    firstName,
    lastName: 'El Amrani',
    birthDate,
    sex: null,
    phone: '+212612345678',
    email: null,
    nationalId: null,
    createdAt: '',
  },
});
const YASMINE = member('bbbbbbbb-0000-4000-8000-000000000002', 'Yasmine', 'child', '2016-05-10');
const ADAM = member('bbbbbbbb-0000-4000-8000-000000000003', 'Adam', 'child', '2025-01-20');
const FATIMA = member('bbbbbbbb-0000-4000-8000-000000000004', 'Fatima', 'parent', '1958-04-12');

/** Compte d'Amina avec une famille modifiable (comme l'API : la liste suit les ajouts et retraits). */
function familyApi(initial = [YASMINE]) {
  let family = [...initial];
  const api = fakeApi()
    .on('POST /auth/native/refresh', { body: nativeSession(2) })
    .on('GET /auth/me', { body: PATIENT_USER })
    .on('GET /me/family', () => ({ body: { data: family } }))
    .on('POST /me/family', ({ body }) => {
      family = [...family, { ...ADAM, relationship: (body as { relationship: string }).relationship }];
      return { status: 201, body: family.at(-1) };
    })
    .on('POST /me/family/link', ({ body }) => {
      if ((body as { code: string }).code.replace('-', '') !== 'ABCDEFGH') {
        return { status: 422, body: { code: 'INVALID_INVITATION', message: 'Code ou date de naissance incorrect.' } };
      }
      family = [...family, FATIMA];
      return { status: 201, body: FATIMA };
    })
    .on('DELETE /me/family/:id', () => {
      family = family.filter((m) => m.patient.id !== YASMINE.patient.id);
      return { status: 204 };
    });
  return api;
}

async function openFamily(api: ReturnType<typeof familyApi>) {
  const user = userEvent.setup();
  await renderApp({ api, refreshToken: 'saved-refresh-token-0001', initialUrl: '/profil' });
  expect(await screen.findByText('Vous gérez aussi : Yasmine.')).toBeOnTheScreen();
  await user.press(screen.getByRole('button', { name: 'Gérer ma famille' }));
  await screen.findByText('Les proches dont vous gérez les rendez-vous depuis votre compte.');
  return user;
}

describe('ma famille (profil)', () => {
  it('ajouter un proche jamais venu au cabinet : nouveau dossier, visible tout de suite', async () => {
    const api = familyApi();
    const user = await openFamily(api);
    expect(screen.getByLabelText('Yasmine El Amrani')).toBeOnTheScreen();

    await user.press(screen.getByRole('button', { name: 'Il n’est jamais venu au cabinet' }));
    await user.type(screen.getByLabelText('Prénom'), 'Adam');
    await user.type(screen.getByLabelText('Nom'), 'El Amrani');
    await user.type(screen.getByLabelText('Date de naissance'), '20012025');
    await user.press(screen.getByRole('radio', { name: 'Mon enfant' }));
    await user.press(screen.getByRole('button', { name: 'Ajouter ce proche' }));

    expect(await screen.findByText('Adam est ajouté(e) à votre famille.')).toBeOnTheScreen();
    expect(api.calls.find((c) => c.route === 'POST /me/family')?.body).toEqual({
      firstName: 'Adam',
      lastName: 'El Amrani',
      birthDate: '2025-01-20',
      relationship: 'child',
    });
    expect(await screen.findByLabelText('Adam El Amrani')).toBeOnTheScreen();
  });

  it('proche déjà suivi : seulement avec le code de l’accueil et sa date de naissance', async () => {
    const api = familyApi();
    const user = await openFamily(api);
    await user.press(screen.getByRole('button', { name: 'Il est déjà suivi au cabinet' }));
    await user.type(screen.getByLabelText('Code d’activation'), 'ZZZZZZZZ');
    await user.type(screen.getByLabelText('Date de naissance de votre proche'), '12041958');
    await user.press(screen.getByRole('radio', { name: 'Mon père ou ma mère' }));
    await user.press(screen.getByRole('button', { name: 'Rattacher son dossier' }));
    expect(await screen.findByText('Code ou date de naissance incorrect.')).toBeOnTheScreen();

    await user.clear(screen.getByLabelText('Code d’activation'));
    await user.type(screen.getByLabelText('Code d’activation'), 'abcdefgh');
    await user.press(screen.getByRole('button', { name: 'Rattacher son dossier' }));
    expect(await screen.findByText('Fatima est ajouté(e) à votre famille.')).toBeOnTheScreen();
    expect(api.calls.filter((c) => c.route === 'POST /me/family/link').at(-1)?.body).toEqual({
      code: 'ABCDEFGH',
      birthDate: '1958-04-12',
      relationship: 'parent',
    });
  });

  it('retirer un proche : confirmation d’abord, son dossier reste au cabinet', async () => {
    const api = familyApi();
    const user = await openFamily(api);
    const card = screen.getByLabelText('Yasmine El Amrani');
    await user.press(within(card).getByRole('button', { name: 'Retirer de mon compte' }));
    expect(screen.getByText(/Son dossier reste au cabinet/)).toBeOnTheScreen();
    expect(api.calls.some((c) => c.route.startsWith('DELETE'))).toBe(false);
    await user.press(screen.getByRole('button', { name: 'Oui, retirer' }));
    expect(await screen.findByText('Yasmine est retiré(e) de votre compte.')).toBeOnTheScreen();
    await waitFor(() => expect(screen.queryByLabelText('Yasmine El Amrani')).toBeNull());
    expect(screen.getByText('Aucun proche pour le moment')).toBeOnTheScreen();
  });
});

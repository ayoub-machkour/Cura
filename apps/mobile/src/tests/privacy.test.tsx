import { screen, userEvent } from '@testing-library/react-native';
import * as files from '@/lib/files';
import { fakeApi, nativeSession, PATIENT_USER } from '@/test/fake-api';
import { renderApp } from '@/test/render';

jest.setTimeout(30_000);

jest.mock('@/lib/files', () => ({ ...jest.requireActual('@/lib/files'), shareTextFile: jest.fn() }));
const mocked = files as jest.Mocked<typeof files>;

const DUE = '2030-07-20T08:00:00.000Z';

function api() {
  let pending: { requestedAt: string; dueAt: string } | null = null;
  return fakeApi()
    .on('POST /auth/native/refresh', { body: nativeSession(2) })
    .on('GET /auth/me', { body: PATIENT_USER })
    .on('GET /me/account-deletion', () => ({ body: { pending } }))
    .on('POST /me/account-deletion', ({ body }) => {
      if ((body as { password: string }).password !== 'bon-mot-de-passe') {
        return { status: 422, body: { code: 'WRONG_PASSWORD', message: 'Mot de passe incorrect.' } };
      }
      pending = { requestedAt: '2030-06-20T08:00:00.000Z', dueAt: DUE };
      return { body: { pending } };
    })
    .on('DELETE /me/account-deletion', () => {
      pending = null;
      return { body: { pending } };
    })
    .on('GET /me/data-export', {
      body: {
        format: 'cura-mes-donnees/2',
        about: 'Vos données Cura.',
        exportedAt: '2030-06-20T09:00:00+01:00',
        timeZone: 'Africa/Casablanca',
        language: 'fr',
        account: { email: 'amina@cura.test', createdAt: '2030-01-01T01:00:00+01:00' },
        people: [],
      },
    });
}

async function openMyData() {
  const user = userEvent.setup();
  await renderApp({ api: api(), refreshToken: 'saved-refresh-token-0001', initialUrl: '/profil' });
  await user.press(await screen.findByRole('button', { name: 'Mes données' }));
  await screen.findByText('Télécharger mes données');
  return user;
}

beforeEach(() => jest.clearAllMocks());

describe('mes données', () => {
  it('export : un fichier JSON daté proposé au partage du téléphone', async () => {
    const user = await openMyData();
    await user.press(screen.getByRole('button', { name: 'Télécharger' }));
    expect(await screen.findByText('Vos données sont prêtes.')).toBeOnTheScreen();
    const [name, content, mime] = mocked.shareTextFile.mock.calls[0]!;
    expect(name).toBe('cura-mes-donnees-2030-06-20.json');
    expect(mime).toBe('application/json');
    expect(JSON.parse(content).account.email).toBe('amina@cura.test');
  });

  it('suppression : mot de passe redemandé, date annoncée, annulable', async () => {
    const user = await openMyData();
    expect(screen.getByText(/votre compte reste utilisable 30 jours/)).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Demander la suppression' }));
    await user.type(screen.getByLabelText('Votre mot de passe, pour confirmer'), 'pas-le-bon');
    await user.press(screen.getByRole('button', { name: 'Confirmer la demande' }));
    expect(await screen.findByText('Mot de passe incorrect.')).toBeOnTheScreen();

    await user.clear(screen.getByLabelText('Votre mot de passe, pour confirmer'));
    await user.type(screen.getByLabelText('Votre mot de passe, pour confirmer'), 'bon-mot-de-passe');
    await user.press(screen.getByRole('button', { name: 'Confirmer la demande' }));
    expect(await screen.findByText(/Votre compte sera supprimé le samedi 20 juillet 2030/)).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Demander la suppression' })).toBeNull();

    await user.press(screen.getByRole('button', { name: 'Annuler la suppression' }));
    expect(await screen.findByText('La suppression est annulée. Votre compte est conservé.')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Demander la suppression' })).toBeOnTheScreen();
  });
});

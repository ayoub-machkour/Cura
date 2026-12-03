import type { DocumentDto } from '@cura/shared';
import { act, screen, userEvent, waitFor } from '@testing-library/react-native';
import { Alert } from 'react-native';
import * as files from '@/lib/files';
import { fakeApi, nativeSession, PATIENT_USER } from '@/test/fake-api';
import { renderApp } from '@/test/render';

jest.setTimeout(30_000);

// Fichiers du téléphone (sélecteurs, envoi, ouverture) : simulés.
jest.mock('@/lib/files', () => {
  const actual = jest.requireActual('@/lib/files');
  return { ...actual, pickDocument: jest.fn(), pickPhoto: jest.fn(), uploadFile: jest.fn(), downloadAndOpen: jest.fn() };
});
const mocked = files as jest.Mocked<typeof files>;

const ME = PATIENT_USER.patientId;
const page = <T,>(data: T[]) => ({ data, page: { limit: 20, nextCursor: null, hasMore: false } });
const doc = (over: Partial<DocumentDto>): DocumentDto => ({
  id: 'd0000000-0000-4000-8000-000000000001',
  patientId: ME,
  category: 'lab_result',
  title: 'Bilan sanguin',
  fileName: 'bilan.pdf',
  mimeType: 'application/pdf',
  sizeBytes: 2 * 1024 * 1024,
  documentDate: '2030-01-05',
  uploadedByRole: 'patient',
  createdAt: '2030-01-06T09:00:00Z',
  ...over,
});

function api(documents: DocumentDto[]) {
  return fakeApi()
    .on('POST /auth/native/refresh', { body: nativeSession(2) })
    .on('GET /auth/me', { body: PATIENT_USER })
    .on('GET /patients/:id/health', {
      body: { patientId: ME, entries: [], lifestyle: { tobacco: null, alcohol: null, activity: null, updatedAt: null }, measurements: [] },
    })
    .on('GET /patients/:id/documents/usage', {
      body: { usedBytes: 2 * 1024 * 1024, quotaBytes: 3 * 1024 ** 3, maxFileBytes: 30 * 1024 ** 2 },
    })
    .on('GET /patients/:id/documents', ({ query }) => ({
      body: page(query.get('category') ? documents.filter((d) => d.category === query.get('category')) : documents),
    }))
    .on('DELETE /patients/:id/documents/:docId', () => {
      documents.shift();
      return { status: 204 };
    });
}

async function openDocuments(documents: DocumentDto[]) {
  const fake = api(documents);
  const user = userEvent.setup();
  await renderApp({ api: fake, refreshToken: 'saved-refresh-token-0001', initialUrl: '/sante' });
  await user.press(await screen.findByRole('tab', { name: 'Documents' }));
  return { user, fake };
}

beforeEach(() => jest.clearAllMocks());

describe('documents', () => {
  it('liste : titre, catégorie, date, taille ; « ajouté par votre médecin » ; espace utilisé ; filtre', async () => {
    const { user } = await openDocuments([
      doc({}),
      doc({
        id: 'd0000000-0000-4000-8000-000000000002',
        category: 'prescription',
        title: 'Ordonnance',
        uploadedByRole: 'doctor',
        documentDate: null,
      }),
    ]);
    expect(await screen.findByText('Bilan sanguin')).toBeOnTheScreen();
    expect(screen.getByText('05/01/2030 · 2 Mo')).toBeOnTheScreen();
    expect(screen.getByText('06/01/2030 · 2 Mo · Ajouté par votre médecin')).toBeOnTheScreen();
    expect(screen.getByText('2 Mo utilisés sur 3 Go')).toBeOnTheScreen();
    // Document du médecin : le patient ne peut pas le supprimer.
    expect(screen.getByRole('button', { name: 'Supprimer Bilan sanguin' })).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Supprimer Ordonnance' })).toBeNull();

    await user.press(screen.getByRole('radio', { name: 'Ordonnance' }));
    await waitFor(() => expect(screen.queryByText('Bilan sanguin')).toBeNull());
  });

  it('photographier une ordonnance → titre et catégorie → envoyée au dossier (fichier brut, jeton de session)', async () => {
    mocked.pickPhoto.mockResolvedValue({ uri: 'file:///cache/photo.jpg', name: 'photo.jpg', mimeType: 'image/jpeg', size: 800_000 });
    mocked.uploadFile.mockResolvedValue({
      status: 201,
      body: JSON.stringify(doc({ title: 'Ordonnance Dr Benali', category: 'prescription' })),
    });
    const documents: DocumentDto[] = [];
    const { user } = await openDocuments(documents);
    await user.press(await screen.findByRole('button', { name: 'Photographier un document' }));
    expect(mocked.pickPhoto).toHaveBeenCalledWith('camera');

    await user.press(await screen.findByRole('button', { name: 'Envoyer' }));
    expect(await screen.findByText('Obligatoire')).toBeOnTheScreen();
    await user.type(screen.getByLabelText('Titre'), 'Ordonnance Dr Benali');
    documents.push(doc({ title: 'Ordonnance Dr Benali', category: 'prescription' }));
    await user.press(screen.getByRole('button', { name: 'Envoyer' }));

    expect(await screen.findByText('Ordonnance Dr Benali')).toBeOnTheScreen();
    const [url, file, headers] = mocked.uploadFile.mock.calls[0]!;
    expect(url).toMatch(
      new RegExp(`/api/v1/patients/${ME}/documents\\?category=prescription&title=Ordonnance%20Dr%20Benali&fileName=photo.jpg$`),
    );
    expect(file).toMatchObject({ uri: 'file:///cache/photo.jpg', mimeType: 'image/jpeg' });
    expect(headers).toEqual({ authorization: 'Bearer access-2' });
  });

  it('PDF : titre proposé d’après le nom ; trop gros → refusé avant l’envoi ; erreur de l’API affichée', async () => {
    mocked.pickDocument.mockResolvedValueOnce({
      uri: 'file:///big.pdf',
      name: 'scanner.pdf',
      mimeType: 'application/pdf',
      size: 40 * 1024 * 1024,
    });
    const { user } = await openDocuments([]);
    await user.press(await screen.findByRole('button', { name: 'Fichier (PDF…)' }));
    expect(await screen.findByText('Fichier trop volumineux : 30 Mo au plus.')).toBeOnTheScreen();
    expect(mocked.uploadFile).not.toHaveBeenCalled();

    mocked.pickDocument.mockResolvedValueOnce({
      uri: 'file:///bilan.pdf',
      name: 'bilan_sanguin_mars.pdf',
      mimeType: 'application/pdf',
      size: 1000,
    });
    mocked.uploadFile.mockResolvedValue({
      status: 422,
      body: JSON.stringify({ code: 'DOCUMENT_QUOTA', message: 'Espace plein : 3 Go au plus par dossier.' }),
    });
    await user.press(screen.getByRole('button', { name: 'Fichier (PDF…)' }));
    expect(await screen.findByDisplayValue('bilan sanguin mars')).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Envoyer' }));
    expect(await screen.findByText('Espace plein : 3 Go au plus par dossier.')).toBeOnTheScreen();
  });

  it('accès à l’appareil photo refusé → explication', async () => {
    mocked.pickPhoto.mockRejectedValue(new files.PermissionDeniedError('camera'));
    const { user } = await openDocuments([]);
    await user.press(await screen.findByRole('button', { name: 'Photographier un document' }));
    expect(await screen.findByText(/Autorisez l’accès à l’appareil photo/)).toBeOnTheScreen();
  });

  it('ouvrir un document (visionneuse du téléphone) ; supprimer le sien après confirmation', async () => {
    mocked.downloadAndOpen.mockResolvedValue({ status: 200 });
    const { user, fake } = await openDocuments([doc({})]);
    await user.press(await screen.findByRole('button', { name: 'Ouvrir Bilan sanguin' }));
    await waitFor(() => expect(mocked.downloadAndOpen).toHaveBeenCalled());
    const [url, name, mime, headers] = mocked.downloadAndOpen.mock.calls[0]!;
    expect(url).toMatch(/\/documents\/d0000000-0000-4000-8000-000000000001\/file$/);
    expect([name, mime, headers]).toEqual(['bilan.pdf', 'application/pdf', { authorization: 'Bearer access-2' }]);

    const alert = jest.spyOn(Alert, 'alert');
    await user.press(screen.getByRole('button', { name: 'Supprimer Bilan sanguin' }));
    expect(fake.calls.some((c) => c.route.startsWith('DELETE'))).toBe(false);
    await act(async () => alert.mock.calls.at(-1)![2]!.find((b) => b.style === 'destructive')!.onPress!());
    expect(await screen.findByText('Aucun document')).toBeOnTheScreen();
  });
});

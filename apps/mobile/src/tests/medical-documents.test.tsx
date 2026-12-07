import type { LetterheadDto, MedicalDocumentDto } from '@cura/shared';
import { screen, userEvent, within } from '@testing-library/react-native';
import * as files from '@/lib/files';
import { fakeApi, nativeSession, PATIENT_USER } from '@/test/fake-api';
import { renderApp } from '@/test/render';

jest.setTimeout(30_000);

// Téléchargement du logo : simulé.
jest.mock('@/lib/files', () => {
  const actual = jest.requireActual('@/lib/files');
  return { ...actual, downloadFile: jest.fn(), openWithViewer: jest.fn(), discardFile: jest.fn() };
});
const mocked = files as jest.Mocked<typeof files>;

const ME = PATIENT_USER.patientId!;
const page = <T,>(data: T[]) => ({ data, page: { limit: 10, nextCursor: null, hasMore: false } });
const DOCTOR = {
  id: '11111111-1111-4111-8111-111111111111',
  firstName: 'Karim',
  lastName: 'Benali',
  specialty: 'Médecine générale',
  timezone: 'UTC',
};

const LETTERHEAD: LetterheadDto = {
  doctorId: DOCTOR.id,
  firstName: 'Karim',
  lastName: 'Benali',
  specialty: 'Médecine générale',
  registrationNumber: 'CNOM-1234',
  cabinet: { address: '12 rue des Orangers', city: 'Rabat', phone: null },
  titleLines: 'Lauréat de la Faculté de médecine de Rabat',
  arabicLines: null,
  inpe: null,
  footer: 'Sur rendez-vous',
  paperSize: 'A5',
  hasLogo: true,
  hasStamp: true,
  hasSignature: true,
  updatedAt: '2030-03-01T10:00:00Z',
};

const PRESCRIPTION: MedicalDocumentDto = {
  id: 'd0000000-0000-4000-8000-000000000001',
  patientId: ME,
  doctorId: DOCTOR.id,
  consultationId: null,
  kind: 'prescription',
  issuedOn: '2030-03-12',
  sharedWithPatient: true,
  patient: { firstName: 'Amina', lastName: 'Amrani', birthDate: '1990-04-12', sex: 'F' },
  author: { name: 'Karim Benali', asReplacement: false },
  cancelled: null,
  canCancel: false,
  verificationCode: 'ABCDEFGHJKMNPQRS',
  createdAt: '2030-03-12T09:30:00Z',
  content: {
    items: [{ medication: 'Amoxicilline', dosage: '1 g', instructions: '1 comprimé matin et soir', duration: '7 jours' }],
    notes: null,
  },
};

async function openDocuments(written: MedicalDocumentDto[]) {
  const fake = fakeApi()
    .on('POST /auth/native/refresh', { body: nativeSession(2) })
    .on('GET /auth/me', { body: PATIENT_USER })
    .on('GET /public/doctors', { body: page([DOCTOR]) })
    .on('GET /patients/:id/health', {
      body: { patientId: ME, entries: [], lifestyle: { tobacco: null, alcohol: null, activity: null, updatedAt: null }, measurements: [] },
    })
    .on('GET /patients/:id/documents/usage', { body: { usedBytes: 0, quotaBytes: 3 * 1024 ** 3, maxFileBytes: 30 * 1024 ** 2 } })
    .on('GET /patients/:id/documents', { body: page([]) })
    .on('GET /patients/:id/medical-documents', { body: page(written) })
    .on('GET /doctors/:id/letterhead', { body: LETTERHEAD });
  const user = userEvent.setup();
  await renderApp({ api: fake, refreshToken: 'saved-refresh-token-0001', initialUrl: '/sante' });
  await user.press(await screen.findByRole('tab', { name: 'Documents' }));
  return { user, fake };
}

beforeEach(() => jest.clearAllMocks());

describe('documents rédigés par le médecin', () => {
  it('copie numérique : en-tête et logo du médecin, contenu, jamais le cachet ni la signature', async () => {
    mocked.downloadFile.mockResolvedValue({ status: 200, uri: 'file:///cache/logo' });
    const { user, fake } = await openDocuments([PRESCRIPTION]);
    expect(await screen.findByText('Rédigés par votre médecin')).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Ordonnance du 12/03/2030' }));

    const sheet = await screen.findByTestId('written-sheet');
    // En-tête et signataire.
    expect(within(sheet).getAllByText('Dr Karim Benali')).toHaveLength(2);
    expect(within(sheet).getByText('Lauréat de la Faculté de médecine de Rabat')).toBeOnTheScreen();
    expect(within(sheet).getByText('Amoxicilline 1 g')).toBeOnTheScreen();
    expect(within(sheet).getByText('1 comprimé matin et soir, pendant 7 jours')).toBeOnTheScreen();
    expect(screen.getByText(/Copie numérique, sans cachet ni signature/)).toBeOnTheScreen();

    // Seul le logo est téléchargé ; le cachet et la signature ne sont jamais demandés.
    expect(mocked.downloadFile).toHaveBeenCalledTimes(1);
    expect(mocked.downloadFile.mock.calls[0]![0]).toMatch(/\/doctors\/11111111-1111-4111-8111-111111111111\/letterhead\/logo$/);
    expect(fake.calls.some((c) => /letterhead\/(stamp|signature)/.test(c.route))).toBe(false);

    await user.press(screen.getByRole('button', { name: 'Fermer le document' }));
    expect(mocked.discardFile).toHaveBeenCalledWith('file:///cache/logo');
  });

  it('document annulé : signalé, avec le motif du médecin', async () => {
    mocked.downloadFile.mockResolvedValue({ status: 200, uri: 'file:///cache/logo' });
    const { user } = await openDocuments([{ ...PRESCRIPTION, cancelled: { at: '2030-03-12T10:00:00Z', reason: 'Erreur de dosage' } }]);
    expect(await screen.findByText('Annulé')).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Ordonnance du 12/03/2030' }));
    expect(await screen.findByText('Annulé par le médecin le 12/03/2030 : Erreur de dosage')).toBeOnTheScreen();
  });

  it('aucun document rédigé : il le sait', async () => {
    await openDocuments([]);
    expect(await screen.findByText('Aucun document rédigé par votre médecin pour le moment.')).toBeOnTheScreen();
  });
});

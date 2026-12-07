import type { DocumentDto, VisitRecordDto } from '@cura/shared';
import { screen, userEvent } from '@testing-library/react-native';
import * as files from '@/lib/files';
import { fakeApi, nativeSession, PATIENT_USER } from '@/test/fake-api';
import { renderApp } from '@/test/render';

jest.setTimeout(30_000);

// Ouverture des fichiers du téléphone : simulée.
jest.mock('@/lib/files', () => {
  const actual = jest.requireActual('@/lib/files');
  return { ...actual, downloadFile: jest.fn(), openWithViewer: jest.fn(), discardFile: jest.fn() };
});
const mocked = files as jest.Mocked<typeof files>;

const ME = PATIENT_USER.patientId;
const page = <T,>(data: T[]) => ({ data, page: { limit: 10, nextCursor: null, hasMore: false } });
const DOCTOR = {
  id: '11111111-1111-4111-8111-111111111111',
  firstName: 'Karim',
  lastName: 'Benali',
  specialty: 'Médecine générale',
  timezone: 'UTC',
};

const PRESCRIPTION: DocumentDto = {
  id: 'd0000000-0000-4000-8000-000000000001',
  patientId: ME!,
  category: 'prescription',
  title: 'Ordonnance du 12 mars',
  fileName: 'ordonnance.pdf',
  mimeType: 'application/pdf',
  sizeBytes: 2048,
  documentDate: null,
  uploadedByRole: 'doctor',
  consultationId: 'c0000000-0000-4000-8000-000000000001',
  createdAt: '2030-03-12T09:40:00Z',
};

const VISIT: VisitRecordDto = {
  key: 'c0000000-0000-4000-8000-000000000001',
  at: '2030-03-12T09:15:00Z',
  doctor: { id: DOCTOR.id, name: 'Karim Benali' },
  appointment: {
    id: 'e0000000-0000-4000-8000-000000000001',
    appointmentTypeId: 'f0000000-0000-4000-8000-000000000001',
    typeLabel: 'Consultation',
    bookedAt: '2030-03-02T14:10:00Z',
    startsAt: '2030-03-12T09:00:00Z',
    checkedInAt: '2030-03-12T08:52:00Z',
    startedAt: '2030-03-12T09:15:00Z',
    completedAt: '2030-03-12T09:35:00Z',
    isWalkIn: false,
  },
  consultation: {
    id: 'c0000000-0000-4000-8000-000000000001',
    reason: 'Toux depuis 5 jours',
    patientSummary: 'Bronchite. Reposez-vous 3 jours et buvez beaucoup.',
    clinical: null,
    author: { name: 'Karim Benali', asReplacement: false },
    createdAt: '2030-03-12T09:30:00Z',
    updatedAt: '2030-03-12T09:30:00Z',
    canEdit: false,
  },
  documents: [PRESCRIPTION],
  medicalDocuments: [],
};

async function openVisits(visits: VisitRecordDto[]) {
  const fake = fakeApi()
    .on('POST /auth/native/refresh', { body: nativeSession(2) })
    .on('GET /auth/me', { body: PATIENT_USER })
    .on('GET /public/doctors', { body: page([DOCTOR]) })
    .on('GET /patients/:id/health', {
      body: { patientId: ME, entries: [], lifestyle: { tobacco: null, alcohol: null, activity: null, updatedAt: null }, measurements: [] },
    })
    .on('GET /patients/:id/consultations', { body: page(visits) });
  const user = userEvent.setup();
  await renderApp({ api: fake, refreshToken: 'saved-refresh-token-0001', initialUrl: '/sante' });
  await user.press(await screen.findByRole('tab', { name: 'Consultations' }));
  return { user, fake };
}

beforeEach(() => jest.clearAllMocks());

describe('consultations du patient', () => {
  it('chaque visite : date, étapes, motif, ce que le médecin a écrit pour lui, ordonnance remise', async () => {
    mocked.downloadFile.mockResolvedValue({ status: 200, uri: 'file:///cache/ordonnance.pdf' });
    const { user, fake } = await openVisits([VISIT]);
    expect(await screen.findByText('Mardi 12 mars 2030')).toBeOnTheScreen();
    expect(screen.getByText('Consultation · Dr Karim Benali')).toBeOnTheScreen();
    expect(screen.getByText('Rendez-vous pris le 02/03/2030 pour 09:00')).toBeOnTheScreen();
    expect(screen.getByText('08:52 · Arrivée au cabinet')).toBeOnTheScreen();
    expect(screen.getByText('09:35 · Consultation terminée (20 min)')).toBeOnTheScreen();
    expect(screen.getByText('Toux depuis 5 jours')).toBeOnTheScreen();
    expect(screen.getByText('Bronchite. Reposez-vous 3 jours et buvez beaucoup.')).toBeOnTheScreen();
    expect(fake.calls.some((c) => c.route === `GET /patients/${ME}/consultations`)).toBe(true);

    await user.press(screen.getByRole('button', { name: 'Ordonnance du 12 mars' }));
    expect(mocked.openWithViewer).toHaveBeenCalledWith('file:///cache/ordonnance.pdf', 'application/pdf', 'Ordonnance du 12 mars');
  });

  it('rien écrit pour le patient : il le sait ; aucune consultation : explication', async () => {
    await openVisits([{ ...VISIT, consultation: null, documents: [] }]);
    expect(await screen.findByText('Le médecin n’a rien écrit pour vous sur cette consultation.')).toBeOnTheScreen();
  });

  it('aucune consultation : explication de ce qui apparaîtra', async () => {
    await openVisits([]);
    expect(await screen.findByText('Aucune consultation pour le moment')).toBeOnTheScreen();
  });
});

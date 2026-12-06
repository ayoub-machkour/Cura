import type { AppointmentDto, DoctorProfileDto } from '@cura/shared';
import { screen, userEvent } from '@testing-library/react-native';
import { Platform } from 'react-native';
import { addToCalendar, icsFor } from '@/lib/calendar';
import * as files from '@/lib/files';
import { fakeApi, nativeSession, PATIENT_USER } from '@/test/fake-api';
import { renderApp } from '@/test/render';

jest.setTimeout(30_000);

const mockStartActivity = jest.fn();
jest.mock('@/lib/native-modules', () => ({ loadIntentLauncher: async () => ({ startActivityAsync: mockStartActivity }) }));
jest.mock('@/lib/files', () => ({ ...jest.requireActual('@/lib/files'), shareTextFile: jest.fn() }));
const share = files.shareTextFile as jest.Mock;

const EVENT = {
  id: 'c0000000-0000-4000-8000-000000000001',
  title: 'Consultation · Dr Benali',
  startsAt: '2030-06-20T09:00:00.000Z',
  endsAt: '2030-06-20T09:30:00.000Z',
  location: '12 boulevard Zerktouni, Casablanca',
  notes: 'Pour Yasmine. Rendez-vous pris avec Cura ; ouvrez l’application.',
};

beforeEach(() => jest.clearAllMocks());
afterEach(() => jest.restoreAllMocks());

describe('fichier .ics', () => {
  it('heures en UTC, texte échappé, identifiant stable, lignes CRLF de 75 octets au plus', () => {
    const ics = icsFor({ ...EVENT, notes: `${EVENT.notes}\n${'موعد '.repeat(30)}` }, new Date('2030-06-01T10:00:00Z'));
    expect(ics).toContain('UID:c0000000-0000-4000-8000-000000000001@cura\r\n');
    expect(ics).toContain('DTSTART:20300620T090000Z\r\n');
    expect(ics).toContain('DTEND:20300620T093000Z\r\n');
    expect(ics).toContain('DTSTAMP:20300601T100000Z\r\n');
    expect(ics).toContain('LOCATION:12 boulevard Zerktouni\\, Casablanca\r\n');
    expect(ics).toContain('Rendez-vous pris avec Cura \\; ouvrez');
    expect(ics.replace(/\r\n /g, '')).toContain('ouvrez l’application.\\nموعد');
    for (const line of ics.split('\r\n')) expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
    // Dépliées, les lignes redonnent le texte d'origine.
    expect(ics.replace(/\r\n /g, '')).toContain('موعد '.repeat(30).replace(/\s+$/, ''));
  });

  it('sans adresse : pas de ligne LOCATION', () => {
    expect(icsFor({ ...EVENT, location: null })).not.toContain('LOCATION');
  });
});

describe('ajout au calendrier', () => {
  it('Android : écran « Nouvel événement » du calendrier, déjà rempli', async () => {
    jest.replaceProperty(Platform, 'OS', 'android');
    mockStartActivity.mockResolvedValue({ resultCode: 0 });
    await addToCalendar(EVENT, 'Ajouter');
    expect(mockStartActivity).toHaveBeenCalledWith('android.intent.action.INSERT', {
      data: 'content://com.android.calendar/events',
      extra: {
        beginTime: Date.parse(EVENT.startsAt),
        endTime: Date.parse(EVENT.endsAt),
        title: EVENT.title,
        description: EVENT.notes,
        eventLocation: EVENT.location,
      },
    });
    expect(share).not.toHaveBeenCalled();
  });

  it('Android sans application calendrier, ou iPhone : fichier .ics partagé', async () => {
    jest.replaceProperty(Platform, 'OS', 'android');
    mockStartActivity.mockRejectedValue(new Error('No Activity found'));
    await addToCalendar(EVENT, 'Ajouter');
    jest.replaceProperty(Platform, 'OS', 'ios');
    await addToCalendar(EVENT, 'Ajouter');
    expect(share).toHaveBeenCalledTimes(2);
    const [name, ics, mime, title, uti] = share.mock.calls[1]!;
    expect([name, mime, title, uti]).toEqual(['rendez-vous-2030-06-20.ics', 'text/calendar', 'Ajouter', 'public.calendar-event']);
    expect(ics).toContain('DTSTART:20300620T090000Z');
  });
});

const DOCTOR = {
  id: '11111111-1111-4111-8111-111111111111',
  firstName: 'Karim',
  lastName: 'Benali',
  specialty: 'Médecine générale',
  timezone: 'UTC',
};
const SERVICE = { id: '33333333-3333-4333-8333-333333333333', label: 'Consultation', durationMinutes: 30, priceCents: 25000 };
const page = <T,>(data: T[]) => ({ data, page: { limit: 50, nextCursor: null, hasMore: false } });
const PROFILE = {
  doctorId: DOCTOR.id,
  firstName: DOCTOR.firstName,
  lastName: DOCTOR.lastName,
  specialty: DOCTOR.specialty,
  bio: null,
  languages: [],
  insurances: [],
  credentials: [],
  cabinet: { address: '12 boulevard Zerktouni', city: 'Casablanca', accessInfo: null, phone: null, location: null },
  updatedAt: null,
} as DoctorProfileDto;
const appt = (over: Partial<AppointmentDto>): AppointmentDto => ({
  id: 'c0000000-0000-4000-8000-000000000001',
  doctorId: DOCTOR.id,
  patientId: PATIENT_USER.patientId!,
  appointmentTypeId: SERVICE.id,
  slotId: 'a0000000-0000-4000-8000-000000000001',
  isWalkIn: false,
  startsAt: '2030-06-20T09:00:00.000Z',
  endsAt: '2030-06-20T09:30:00.000Z',
  status: 'confirmed',
  source: 'mobile',
  version: 1,
  checkedInAt: null,
  consultationStartedAt: null,
  completedAt: null,
  followUpOfId: null,
  ...over,
});

it('carte du prochain rendez-vous : « Ajouter à mon calendrier » avec soin, médecin, heure et adresse du cabinet', async () => {
  jest.replaceProperty(Platform, 'OS', 'android');
  mockStartActivity.mockResolvedValue({ resultCode: 0 });
  const user = userEvent.setup();
  await renderApp({
    api: fakeApi()
      .on('POST /auth/native/refresh', { body: nativeSession(2) })
      .on('GET /auth/me', { body: PATIENT_USER })
      .on('GET /public/doctors', { body: page([DOCTOR]) })
      .on(`GET /public/doctors/${DOCTOR.id}/services`, { body: page([SERVICE]) })
      .on(`GET /public/doctors/${DOCTOR.id}/profile`, { body: PROFILE })
      .on('GET /appointments/me', { body: page([appt({})]) }),
    refreshToken: 'saved-refresh-token-0001',
  });
  await user.press(await screen.findByRole('button', { name: 'Ajouter à mon calendrier' }));
  expect(mockStartActivity).toHaveBeenCalledWith(
    'android.intent.action.INSERT',
    expect.objectContaining({
      extra: expect.objectContaining({
        title: 'Consultation · Dr Benali',
        beginTime: Date.parse('2030-06-20T09:00:00.000Z'),
        endTime: Date.parse('2030-06-20T09:30:00.000Z'),
        eventLocation: '12 boulevard Zerktouni, Casablanca',
      }),
    }),
  );
});

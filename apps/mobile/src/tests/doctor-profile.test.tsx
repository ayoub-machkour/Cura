import type { AppointmentDto, DoctorProfileDto } from '@cura/shared';
import { screen, userEvent, waitFor } from '@testing-library/react-native';
import { ActionSheetIOS, Linking, Platform } from 'react-native';
import { fakeApi, nativeSession, PATIENT_USER } from '@/test/fake-api';
import { renderApp } from '@/test/render';

jest.setTimeout(30_000);

const DOCTOR = {
  id: '11111111-1111-4111-8111-111111111111',
  firstName: 'Karim',
  lastName: 'Benali',
  specialty: 'Médecine générale',
  timezone: 'UTC',
};
const SERVICE = { id: '33333333-3333-4333-8333-333333333333', label: 'Consultation', durationMinutes: 30, priceCents: 25000 };
const page = <T,>(data: T[]) => ({ data, page: { limit: 50, nextCursor: null, hasMore: false } });

const PROFILE: DoctorProfileDto = {
  doctorId: DOCTOR.id,
  firstName: DOCTOR.firstName,
  lastName: DOCTOR.lastName,
  specialty: DOCTOR.specialty,
  bio: 'Suivi des maladies chroniques et des enfants.',
  languages: ['ar', 'fr'],
  insurances: ['cnops'],
  credentials: [
    { kind: 'diploma', title: 'Doctorat en médecine', institution: 'Faculté de médecine de Rabat', startYear: 2008, endYear: null },
    { kind: 'experience', title: 'Médecin urgentiste', institution: 'CHU Ibn Rochd', startYear: 2009, endYear: 2014 },
  ],
  cabinet: {
    address: '12 boulevard Zerktouni',
    city: 'Casablanca',
    accessInfo: '3e étage, porte de gauche',
    phone: '+212522123456',
    location: { latitude: 33.573109, longitude: -7.589843 },
  },
  updatedAt: '2030-01-01T00:00:00Z',
};
const MAPS = 'https://www.google.com/maps/dir/?api=1&destination=33.573109,-7.589843';
const WAZE = 'https://waze.com/ul?ll=33.573109,-7.589843&navigate=yes';
const GEO = 'geo:33.573109,-7.589843?q=33.573109,-7.589843(Dr%20Benali)';

const appt = (over: Partial<AppointmentDto> = {}): AppointmentDto => ({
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

const signedIn = (profile: DoctorProfileDto = PROFILE) =>
  fakeApi()
    .on('POST /auth/native/refresh', { body: nativeSession(2) })
    .on('GET /auth/me', { body: PATIENT_USER })
    .on('GET /public/doctors', { body: page([DOCTOR]) })
    .on(`GET /public/doctors/${DOCTOR.id}/services`, { body: page([SERVICE]) })
    .on(`GET /public/doctors/${DOCTOR.id}/profile`, { body: profile })
    .on('GET /me/family', { body: { data: [] } });

describe('profil du médecin et itinéraire', () => {
  afterEach(() => jest.restoreAllMocks());

  it('rendez-vous à venir, Android : un seul bouton « Itinéraire », le téléphone propose ses applications de cartes', async () => {
    jest.replaceProperty(Platform, 'OS', 'android');
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    open.mockClear();
    const user = userEvent.setup();
    await renderApp({ api: signedIn().on('GET /appointments/me', { body: page([appt()]) }), refreshToken: 'saved-refresh-token-0001' });
    await user.press(await screen.findByRole('button', { name: 'Itinéraire' }));
    expect(open.mock.calls.map((c) => c[0])).toEqual([GEO]);
    expect(screen.queryByRole('button', { name: 'Waze' })).toBeNull();
  });

  it('Android sans application de cartes : Google Maps dans le navigateur', async () => {
    jest.replaceProperty(Platform, 'OS', 'android');
    const open = jest.spyOn(Linking, 'openURL').mockImplementation(async (url) => {
      if (url.startsWith('geo:')) throw new Error('No Activity found');
    });
    open.mockClear();
    const user = userEvent.setup();
    await renderApp({ api: signedIn().on('GET /appointments/me', { body: page([appt()]) }), refreshToken: 'saved-refresh-token-0001' });
    await user.press(await screen.findByRole('button', { name: 'Itinéraire' }));
    await waitFor(() => expect(open.mock.calls.map((c) => c[0])).toEqual([GEO, MAPS]));
  });

  it('iPhone : petit menu Plans, Google Maps, Waze', async () => {
    jest.replaceProperty(Platform, 'OS', 'ios');
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    open.mockClear();
    const sheet = jest.spyOn(ActionSheetIOS, 'showActionSheetWithOptions').mockImplementation((_options, choose) => choose(2));
    const user = userEvent.setup();
    await renderApp({ api: signedIn().on('GET /appointments/me', { body: page([appt()]) }), refreshToken: 'saved-refresh-token-0001' });
    await user.press(await screen.findByRole('button', { name: 'Itinéraire' }));
    expect(sheet.mock.calls[0]![0].options).toEqual(['Plans', 'Google Maps', 'Waze', 'Annuler']);
    expect(open.mock.calls.map((c) => c[0])).toEqual([WAZE]);
  });

  it('cabinet sans position : pas de bouton d’itinéraire', async () => {
    const api = signedIn({ ...PROFILE, cabinet: { ...PROFILE.cabinet, location: null } }).on('GET /appointments/me', {
      body: page([appt()]),
    });
    await renderApp({ api, refreshToken: 'saved-refresh-token-0001' });
    expect(await screen.findByText('Prochain rendez-vous')).toBeOnTheScreen();
    await waitFor(() => expect(api.calls.some((c) => c.route.endsWith('/profile'))).toBe(true));
    expect(screen.queryByRole('button', { name: 'Itinéraire' })).toBeNull();
  });

  it('avant de réserver : profil complet (présentation, langues, couvertures, parcours, cabinet, appel)', async () => {
    jest.replaceProperty(Platform, 'OS', 'android');
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    open.mockClear();
    const user = userEvent.setup();
    await renderApp({ api: signedIn().on('GET /appointments/me', { body: page([]) }), refreshToken: 'saved-refresh-token-0001' });
    await screen.findByText('Bonjour Amina');
    await user.press(screen.getByRole('button', { name: /^Réserver, tab/ }));
    await user.press(await screen.findByRole('button', { name: 'Voir le profil du médecin' }));

    expect(await screen.findByText('Dr Karim Benali')).toBeOnTheScreen();
    expect(screen.getByText('Suivi des maladies chroniques et des enfants.')).toBeOnTheScreen();
    expect(screen.getByText('Arabe / darija')).toBeOnTheScreen();
    expect(screen.getByText('CNOPS')).toBeOnTheScreen();
    expect(screen.getByText('Faculté de médecine de Rabat · 2008')).toBeOnTheScreen();
    expect(screen.getByText('CHU Ibn Rochd · 2009 à 2014')).toBeOnTheScreen();
    expect(screen.getByText('12 boulevard Zerktouni, Casablanca')).toBeOnTheScreen();
    expect(screen.getByText('3e étage, porte de gauche')).toBeOnTheScreen();

    await user.press(screen.getByRole('button', { name: 'Itinéraire' }));
    await user.press(screen.getByRole('button', { name: /^Appeler le cabinet/ }));
    expect(open.mock.calls.map((c) => c[0])).toEqual([GEO.replace('Dr%20Benali', 'Dr%20Karim%20Benali'), 'tel:+212522123456']);
  });

  it('la réservation repart du début : jamais bloquée sur le profil laissé ouvert', async () => {
    const user = userEvent.setup();
    await renderApp({ api: signedIn().on('GET /appointments/me', { body: page([]) }), refreshToken: 'saved-refresh-token-0001' });
    await screen.findByText('Bonjour Amina');
    await user.press(screen.getByRole('button', { name: /^Réserver, tab/ }));
    await user.press(await screen.findByRole('button', { name: 'Voir le profil du médecin' }));
    expect(await screen.findByText('Dr Karim Benali')).toBeOnTheScreen();

    // « Prendre rendez-vous » depuis le profil : retour aux soins.
    await user.press(screen.getByRole('button', { name: 'Prendre rendez-vous' }));
    expect(await screen.findByRole('button', { name: 'Voir le profil du médecin' })).toBeOnTheScreen();

    // Profil laissé ouvert, autre onglet, retour sur Réserver : les soins, pas le profil.
    await user.press(screen.getByRole('button', { name: 'Voir le profil du médecin' }));
    await screen.findByText('Dr Karim Benali');
    await user.press(screen.getByRole('button', { name: /^Profil, tab/ }));
    await user.press(screen.getByRole('button', { name: /^Réserver, tab/ }));
    expect(await screen.findByRole('button', { name: 'Voir le profil du médecin' })).toBeOnTheScreen();
    expect(screen.queryByText('Suivi des maladies chroniques et des enfants.')).toBeNull();
  });
});

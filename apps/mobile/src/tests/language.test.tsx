import { screen, userEvent, waitFor } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { setLocale } from '@/i18n';
import { fakeApi, nativeSession, PATIENT_USER } from '@/test/fake-api';
import { renderApp } from '@/test/render';

jest.setTimeout(30_000);

afterEach(async () => {
  await setLocale('fr');
});

/** Vue racine qui porte le sens de lecture de toute l'application. */
const rootDirection = () => (screen.getByTestId('app-root').props.style as { direction: string }).direction;
/** Sens de lecture porté par chaque écran (les écrans natifs n'héritent pas de la vue racine). */
const screenDirections = () => screen.getAllByTestId('screen').map((v) => StyleSheet.flatten(v.props.style).direction);

describe('langue', () => {
  it('accueil : passage en darija avant connexion, de droite à gauche, et retour au français', async () => {
    const user = userEvent.setup();
    await renderApp();
    await user.press(await screen.findByRole('radio', { name: 'الدارجة' }));

    expect(await screen.findByRole('button', { name: 'دخول' })).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'صايب حساب' })).toBeOnTheScreen();
    expect(rootDirection()).toBe('rtl');

    await user.press(screen.getByRole('radio', { name: 'Français' }));
    expect(await screen.findByRole('button', { name: 'Se connecter' })).toBeOnTheScreen();
    expect(rootDirection()).toBe('ltr');
  });

  it('erreur de l’API traduite par son code', async () => {
    const user = userEvent.setup();
    const api = fakeApi().on('POST /auth/native/login', {
      status: 401,
      body: { code: 'INVALID_CREDENTIALS', message: 'Email ou mot de passe incorrect' },
    });
    await setLocale('ar');
    await renderApp({ api, initialUrl: '/connexion' });
    await user.type(await screen.findByLabelText('الإيميل'), 'amina@mail.ma');
    await user.type(screen.getByLabelText('كلمة السر'), 'mauvais');
    await user.press(screen.getByRole('button', { name: 'دخول' }));
    expect(await screen.findByText('الإيميل ولا كلمة السر غالطين.')).toBeOnTheScreen();
  });

  it('validation en darija (messages des schémas partagés)', async () => {
    const user = userEvent.setup();
    await setLocale('ar');
    await renderApp({ initialUrl: '/connexion' });
    await user.type(await screen.findByLabelText('الإيميل'), 'pas-un-email');
    await user.press(screen.getByRole('button', { name: 'دخول' }));
    expect(await screen.findByText('الإيميل ماشي صحيح')).toBeOnTheScreen();
  });

  it('Profil : la langue change toute l’application, onglets compris', async () => {
    const user = userEvent.setup();
    const api = fakeApi()
      .on('POST /auth/native/refresh', { body: nativeSession(2) })
      .on('GET /auth/me', { body: PATIENT_USER });
    await renderApp({ api, refreshToken: 'saved-refresh-token-0001' });
    await user.press(await screen.findByRole('button', { name: /^Profil, tab/ }));
    await user.press(await screen.findByRole('radio', { name: 'الدارجة' }));

    await waitFor(() => expect(screen.getByRole('button', { name: /^حسابي, tab/ })).toBeOnTheScreen());
    expect(screen.getByRole('button', { name: /^الرئيسية, tab/ })).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'خروج' })).toBeOnTheScreen();
    // En-tête, cartes, listes : de droite à gauche dans chaque écran (cloche à gauche, texte à droite).
    expect(new Set(screenDirections())).toEqual(new Set(['rtl']));
    // Envoyée au serveur : les rappels (email, push) partiront en darija.
    await waitFor(() => expect(api.calls.filter((c) => c.route === 'PUT /me/locale').at(-1)?.body).toEqual({ locale: 'ar' }));
    expect(api.calls.find((c) => c.route === 'PUT /me/locale')?.body).toEqual({ locale: 'fr' });
  });
});

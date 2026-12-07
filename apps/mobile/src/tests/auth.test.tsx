import { screen, userEvent, waitFor } from '@testing-library/react-native';
import { fakeApi, nativeSession, PATIENT_USER } from '@/test/fake-api';
import { renderApp } from '@/test/render';

jest.setTimeout(20_000);

describe('accès à l’application patient', () => {
  it('sans session : accueil avec les trois entrées', async () => {
    await renderApp();
    expect(await screen.findByText('Cura')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Se connecter' })).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Créer mon compte' })).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'J’ai un code du cabinet' })).toBeOnTheScreen();
  });

  it('session enregistrée sur le téléphone : ouverte directement, sans se reconnecter', async () => {
    const api = fakeApi()
      .on('POST /auth/native/refresh', { body: nativeSession(2) })
      .on('GET /auth/me', { body: PATIENT_USER });
    await renderApp({ api, refreshToken: 'saved-refresh-token-0001' });
    expect(await screen.findByText('Bonjour Amina')).toBeOnTheScreen();
  });

  it('connexion : email normalisé, session ouverte, puis déconnexion', async () => {
    const user = userEvent.setup();
    const api = fakeApi()
      .on('POST /auth/native/login', ({ body }) => {
        expect(body).toEqual({ email: 'amina@mail.ma', password: 'mot-de-passe-solide' });
        return { body: nativeSession(1) };
      })
      .on('POST /auth/native/logout', { status: 204 });
    const { store } = await renderApp({ api });

    await user.press(await screen.findByRole('button', { name: 'Se connecter' }));
    await user.type(await screen.findByLabelText('Email'), '  Amina@Mail.ma ');
    await user.type(screen.getByLabelText('Mot de passe'), 'mot-de-passe-solide');
    await user.press(screen.getByRole('button', { name: 'Se connecter' }));

    expect(await screen.findByText('Bonjour Amina')).toBeOnTheScreen();
    expect(store.value).toBe(nativeSession(1).refreshToken);

    // Onglet : bouton dont le libellé accessible est « Profil, tab, 2 of 2 ».
    await user.press(screen.getByRole('button', { name: /^Profil, tab/ }));
    await user.press(await screen.findByRole('button', { name: 'Se déconnecter' }));
    expect(await screen.findByRole('button', { name: 'Créer mon compte' })).toBeOnTheScreen();
    expect(store.value).toBeNull();
  });

  it('mot de passe oublié : lien demandé par email, même message que le compte existe ou non', async () => {
    const user = userEvent.setup();
    let sent: unknown;
    const api = fakeApi().on('POST /auth/password/forgot', ({ body }) => {
      sent = body;
      return { status: 204 };
    });
    await renderApp({ api });
    await user.press(await screen.findByRole('button', { name: 'Se connecter' }));
    await user.press(await screen.findByRole('button', { name: 'Mot de passe oublié ?' }));
    await user.type(await screen.findByLabelText('Email'), ' Amina@Mail.ma');
    await user.press(screen.getByRole('button', { name: 'Recevoir le lien par email' }));
    expect(await screen.findByText('Email envoyé, si ce compte existe')).toBeOnTheScreen();
    expect(sent).toEqual({ email: 'amina@mail.ma' });
  });

  it('identifiants refusés : message de l’API affiché', async () => {
    const user = userEvent.setup();
    const api = fakeApi().on('POST /auth/native/login', {
      status: 401,
      body: { code: 'INVALID_CREDENTIALS', message: 'Email ou mot de passe incorrect' },
    });
    await renderApp({ api, initialUrl: '/connexion' });
    await user.type(await screen.findByLabelText('Email'), 'amina@mail.ma');
    await user.type(screen.getByLabelText('Mot de passe'), 'mauvais');
    await user.press(screen.getByRole('button', { name: 'Se connecter' }));
    expect(await screen.findByText('Email ou mot de passe incorrect')).toBeOnTheScreen();
  });

  it('compte du personnel : refusé avec une explication, et déconnecté aussitôt', async () => {
    const user = userEvent.setup();
    const logout = jest.fn(() => ({ status: 204 }));
    const api = fakeApi()
      .on('POST /auth/native/login', { body: { ...nativeSession(1), user: { ...PATIENT_USER, role: 'secretary', patientId: null } } })
      .on('POST /auth/native/logout', logout);
    const { store } = await renderApp({ api, initialUrl: '/connexion' });
    await user.type(await screen.findByLabelText('Email'), 'accueil@cabinet.ma');
    await user.type(screen.getByLabelText('Mot de passe'), 'mot-de-passe-solide');
    await user.press(screen.getByRole('button', { name: 'Se connecter' }));
    expect(await screen.findByText(/réservée aux patients/)).toBeOnTheScreen();
    expect(logout).toHaveBeenCalled();
    expect(store.value).toBeNull();
  });

  it('inscription : règles partagées (date JJ/MM/AAAA, sexe, téléphone marocain), CIN facultatif, envoi normalisé', async () => {
    const user = userEvent.setup();
    let sent: unknown;
    const api = fakeApi().on('POST /auth/native/register', ({ body }) => {
      sent = body;
      return { status: 201, body: nativeSession(1) };
    });
    await renderApp({ api, initialUrl: '/inscription' });

    await user.type(await screen.findByLabelText('Prénom'), 'Amina');
    await user.type(screen.getByLabelText('Nom'), 'El Amrani');
    // Saisie comme sur un téléphone : chiffres seuls, les « / » s'ajoutent pendant la frappe.
    await user.type(screen.getByLabelText('Date de naissance'), '31021990');
    expect(screen.getByLabelText('Date de naissance')).toHaveDisplayValue('31/02/1990');
    await user.type(screen.getByLabelText('Téléphone'), '+33 6 12 34 56 78');
    await user.type(screen.getByLabelText('Email'), 'amina@mail.ma');
    await user.type(screen.getByLabelText('Mot de passe'), 'court');
    await user.press(screen.getByRole('button', { name: 'Créer mon compte' }));
    expect(await screen.findByText('Au moins 12 caractères')).toBeOnTheScreen();
    expect(screen.getByText('Date de naissance invalide')).toBeOnTheScreen();
    expect(screen.getByText('Choisissez Femme ou Homme')).toBeOnTheScreen();
    expect(screen.getByText('Numéro marocain attendu, ex. 06 12 34 56 78')).toBeOnTheScreen();
    // Deux choix seulement.
    expect(screen.getAllByRole('radio').map((r) => r.props.accessibilityLabel)).toEqual(['Femme', 'Homme']);
    expect(sent).toBeUndefined();

    await user.press(screen.getByRole('radio', { name: 'Femme' }));
    await user.type(screen.getByLabelText('N° CIN'), 'AB123456');
    await user.clear(screen.getByLabelText('Téléphone'));
    await user.type(screen.getByLabelText('Téléphone'), '06 12 34 56 78');

    await user.clear(screen.getByLabelText('Date de naissance'));
    await user.type(screen.getByLabelText('Date de naissance'), '12041990');
    await user.clear(screen.getByLabelText('Mot de passe'));
    await user.type(screen.getByLabelText('Mot de passe'), 'mot-de-passe-solide');
    await user.press(screen.getByRole('button', { name: 'Créer mon compte' }));

    await waitFor(() =>
      expect(sent).toEqual({
        firstName: 'Amina',
        lastName: 'El Amrani',
        birthDate: '1990-04-12',
        sex: 'F',
        nationalId: 'AB123456',
        phone: '+212612345678',
        email: 'amina@mail.ma',
        password: 'mot-de-passe-solide',
      }),
    );
    expect(await screen.findByText('Bonjour Amina')).toBeOnTheScreen();
  });

  it('activation avec le code du cabinet : code mis en forme pendant la frappe (majuscules, tiret ajouté seul)', async () => {
    const user = userEvent.setup();
    let sent: unknown;
    const api = fakeApi().on('POST /auth/native/claim', ({ body }) => {
      sent = body;
      return { status: 201, body: nativeSession(1) };
    });
    await renderApp({ api, initialUrl: '/activation' });
    // Tapé sans tiret ni majuscules : affiché « K7QM-4XRP » pendant la frappe.
    await user.type(await screen.findByLabelText('Code d’activation'), 'k7qm4xrp');
    expect(screen.getByLabelText('Code d’activation')).toHaveDisplayValue('K7QM-4XRP');
    await user.type(screen.getByLabelText('Date de naissance'), '30011960');
    await user.type(screen.getByLabelText('Email'), 'omar@mail.ma');
    await user.type(screen.getByLabelText('Choisissez votre mot de passe'), 'mot-de-passe-solide');
    expect(screen.getByText(/Le code ne sert qu’une seule fois/)).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Activer mon compte' }));
    await waitFor(() => expect(sent).toMatchObject({ code: 'K7QM4XRP', birthDate: '1960-01-30' }));
  });

  it('mot de passe : masqué par défaut, affichable pour vérifier ; 12 espaces refusés', async () => {
    const user = userEvent.setup();
    const api = fakeApi();
    await renderApp({ api, initialUrl: '/inscription' });
    const password = await screen.findByLabelText('Mot de passe');
    expect(password).toHaveProp('secureTextEntry', true);
    await user.press(screen.getByRole('button', { name: 'Afficher le mot de passe' }));
    expect(screen.getByLabelText('Mot de passe')).toHaveProp('secureTextEntry', false);
    expect(screen.getByRole('button', { name: 'Masquer le mot de passe' })).toBeOnTheScreen();

    await user.type(screen.getByLabelText('Mot de passe'), ' '.repeat(12));
    await user.press(screen.getByRole('button', { name: 'Créer mon compte' }));
    expect(await screen.findByText(/sans compter les espaces/)).toBeOnTheScreen();
    expect(api.calls).toHaveLength(0);
  });
});

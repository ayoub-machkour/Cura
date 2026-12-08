import { screen, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import { api, DOCTOR_2, USERS } from '@/test/fixtures';
import { renderApp } from '@/test/render';

const navLinks = () =>
  within(screen.getByRole('navigation', { name: 'Navigation principale' }))
    .getAllByRole('link')
    .map((a) => a.textContent);

describe('connexion du personnel', () => {
  it('sans session → écran de connexion, puis retour à la page demandée', async () => {
    let loggedIn = false;
    const { user, router } = renderApp('/patients', {
      handlers: [
        http.get(api('/auth/me'), () =>
          loggedIn ? HttpResponse.json(USERS.secretary) : HttpResponse.json({ code: 'UNAUTHENTICATED', message: '' }, { status: 401 }),
        ),
        http.post(api('/auth/login'), async ({ request }) => {
          expect(await request.json()).toEqual({ email: 'accueil@cabinet.ma', password: 'mot-de-passe-solide' });
          loggedIn = true;
          return HttpResponse.json({ user: USERS.secretary, csrfToken: 'csrf' });
        }),
      ],
    });
    expect(await screen.findByRole('heading', { name: 'Bon retour au cabinet' })).toBeInTheDocument();
    await user.type(screen.getByLabelText(/^Email/), '  Accueil@Cabinet.ma ');
    const password = screen.getByLabelText(/^Mot de passe/);
    await user.type(password, 'mot-de-passe-solide');
    // Vérifier ce qu'on a tapé : les caractères s'affichent, puis se masquent.
    expect(password).toHaveAttribute('type', 'password');
    await user.click(screen.getByRole('button', { name: 'Afficher les caractères' }));
    expect(password).toHaveAttribute('type', 'text');
    await user.click(screen.getByRole('button', { name: 'Masquer les caractères' }));
    expect(password).toHaveAttribute('type', 'password');
    // Aide visible, pas cachée dans une infobulle.
    expect(screen.getByText('Mot de passe oublié ?')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Recevoir un lien par email' })).toHaveAttribute('href', '/mot-de-passe-oublie');
    expect(screen.getByText(/Vous êtes patient \?/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Se connecter' }));

    expect(await screen.findByText('accueil@cabinet.ma')).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/patients');
  });

  it('poste partagé : page du médecin interdite à la secrétaire → file d’attente, avec bienvenue et merci', async () => {
    let loggedIn = false;
    const salma = { ...USERS.secretary, firstName: 'Salma', lastName: 'Idrissi' };
    // Le médecin a quitté le poste sur « Équipe » : la session expirée a mémorisé cette page.
    const { user, router } = renderApp('/equipe', {
      handlers: [
        http.get(api('/auth/me'), () =>
          loggedIn ? HttpResponse.json(salma) : HttpResponse.json({ code: 'UNAUTHENTICATED', message: '' }, { status: 401 }),
        ),
        http.post(api('/auth/login'), () => {
          loggedIn = true;
          return HttpResponse.json({ user: salma, csrfToken: 'csrf' });
        }),
      ],
    });
    await user.type(await screen.findByLabelText(/^Email/), 'accueil@cabinet.ma');
    await user.type(screen.getByLabelText(/^Mot de passe/), 'mot-de-passe-solide');
    await user.click(screen.getByRole('button', { name: 'Se connecter' }));

    expect(await screen.findByText(/^(Bonjour|Bonsoir) Salma, bienvenue sur Cura !$/)).toBeInTheDocument();
    expect(screen.getByText(/Merci pour tout ce que vous faites pour les patients du cabinet/)).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/file');
    expect(screen.queryByText('Accès réservé')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Fermer ce message' }));
    expect(screen.queryByText(/bienvenue sur Cura/)).not.toBeInTheDocument();
  });

  it('médecin titulaire : remercié d’avoir choisi Cura, avec des vœux de bonne santé', async () => {
    let loggedIn = false;
    const doctor = { ...USERS.doctor, lastName: 'Bennani' };
    const { user } = renderApp('/connexion', {
      handlers: [
        http.get(api('/auth/me'), () =>
          loggedIn ? HttpResponse.json(doctor) : HttpResponse.json({ code: 'UNAUTHENTICATED', message: '' }, { status: 401 }),
        ),
        http.post(api('/auth/login'), () => {
          loggedIn = true;
          return HttpResponse.json({ user: doctor, csrfToken: 'csrf' });
        }),
      ],
    });
    await user.type(await screen.findByLabelText(/^Email/), 'docteur@cabinet.ma');
    await user.type(screen.getByLabelText(/^Mot de passe/), 'mot-de-passe-solide');
    await user.click(screen.getByRole('button', { name: 'Se connecter' }));

    expect(await screen.findByText(/^(Bonjour|Bonsoir) Dr Bennani, bienvenue sur Cura !$/)).toBeInTheDocument();
    expect(screen.getByText(/^Merci d’avoir choisi Cura pour votre cabinet.*bonne santé/)).toBeInTheDocument();
  });

  it('identifiants refusés → message de l’API, rien d’autre', async () => {
    const { user } = renderApp('/connexion', {
      handlers: [
        http.post(api('/auth/login'), () =>
          HttpResponse.json({ code: 'INVALID_CREDENTIALS', message: 'Email ou mot de passe incorrect' }, { status: 401 }),
        ),
      ],
    });
    await user.type(await screen.findByLabelText(/^Email/), 'accueil@cabinet.ma');
    await user.type(screen.getByLabelText(/^Mot de passe/), 'mauvais');
    await user.click(screen.getByRole('button', { name: 'Se connecter' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Email ou mot de passe incorrect');
  });

  it('compte patient → refusé avec une explication, et sa session est fermée aussitôt', async () => {
    const logout = vi.fn(() => new HttpResponse(null, { status: 204 }));
    const { user } = renderApp('/connexion', {
      handlers: [
        http.post(api('/auth/login'), () => HttpResponse.json({ user: USERS.patient, csrfToken: 'csrf' })),
        http.post(api('/auth/logout'), logout),
      ],
    });
    await user.type(await screen.findByLabelText(/^Email/), 'amina@mail.ma');
    await user.type(screen.getByLabelText(/^Mot de passe/), 'mot-de-passe-solide');
    await user.click(screen.getByRole('button', { name: 'Se connecter' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('réservée au cabinet');
    expect(logout).toHaveBeenCalledOnce();
  });

  it('email invalide → bloqué avant tout appel (même règle que l’API)', async () => {
    const login = vi.fn(() => HttpResponse.json({}));
    const { user } = renderApp('/connexion', { handlers: [http.post(api('/auth/login'), login)] });
    await user.type(await screen.findByLabelText(/^Email/), 'pas-un-email');
    await user.type(screen.getByLabelText(/^Mot de passe/), 'x');
    await user.click(screen.getByRole('button', { name: 'Se connecter' }));
    expect(await screen.findByText('Adresse email invalide')).toBeInTheDocument();
    expect(login).not.toHaveBeenCalled();
  });

  it('déconnexion → retour à l’écran de connexion', async () => {
    let loggedIn = true;
    const { user } = renderApp('/file', {
      handlers: [
        http.get(api('/auth/me'), () =>
          loggedIn ? HttpResponse.json(USERS.secretary) : HttpResponse.json({ code: 'UNAUTHENTICATED', message: '' }, { status: 401 }),
        ),
        http.post(api('/auth/logout'), () => {
          loggedIn = false;
          return new HttpResponse(null, { status: 204 });
        }),
      ],
    });
    await user.click(await screen.findByRole('button', { name: 'Se déconnecter' }));
    expect(await screen.findByRole('button', { name: 'Se connecter' })).toBeInTheDocument();
  });
});

describe('mot de passe', () => {
  const NADIA = { ...USERS.secretary, firstName: 'Nadia', lastName: 'Alami' };

  it('mot de passe temporaire : la secrétaire choisit le sien avant d’accéder au cabinet', async () => {
    let body: unknown;
    const { user } = renderApp('/file', {
      user: { ...NADIA, mustChangePassword: true },
      handlers: [
        http.post(api('/me/password'), async ({ request }) => {
          body = await request.json();
          return HttpResponse.json({ user: NADIA, csrfToken: 'csrf-2' });
        }),
      ],
    });
    expect(await screen.findByRole('heading', { name: 'Choisissez votre mot de passe' })).toBeInTheDocument();
    expect(screen.getByText('Nadia Alami')).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Navigation principale' })).not.toBeInTheDocument();

    await user.type(screen.getByLabelText(/^Mot de passe reçu/), 'Provisoire-2030!');
    await user.type(screen.getByLabelText(/^Nouveau mot de passe/), 'Ma-phrase-secrete-42');
    await user.type(screen.getByLabelText(/^Confirmez/), 'Ma-phrase-secrete-41');
    await user.click(screen.getByRole('button', { name: 'Enregistrer mon mot de passe' }));
    expect(await screen.findByText('Les deux mots de passe ne sont pas identiques')).toBeInTheDocument();
    expect(body).toBeUndefined();

    await user.clear(screen.getByLabelText(/^Confirmez/));
    await user.type(screen.getByLabelText(/^Confirmez/), 'Ma-phrase-secrete-42');
    await user.click(screen.getByRole('button', { name: 'Enregistrer mon mot de passe' }));
    expect(await screen.findByRole('navigation', { name: 'Navigation principale' })).toBeInTheDocument();
    expect(body).toEqual({ currentPassword: 'Provisoire-2030!', newPassword: 'Ma-phrase-secrete-42' });
  });

  it('espace de travail : son nom affiché ; « Changer mon mot de passe » à tout moment', async () => {
    const { user } = renderApp('/file', {
      user: NADIA,
      handlers: [
        http.post(api('/me/password'), () =>
          HttpResponse.json({ code: 'WRONG_PASSWORD', message: 'Mot de passe actuel incorrect.' }, { status: 422 }),
        ),
      ],
    });
    expect(await screen.findByText('Nadia Alami')).toBeInTheDocument();
    expect(screen.getByText('Secrétariat · accueil@cabinet.ma')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Changer mon mot de passe' }));
    const dialog = await screen.findByRole('dialog', { name: 'Changer mon mot de passe' });
    await user.type(within(dialog).getByLabelText(/^Mot de passe actuel/), 'faux-mot-de-passe');
    await user.type(within(dialog).getByLabelText(/^Nouveau mot de passe/), 'Ma-phrase-secrete-42');
    await user.type(within(dialog).getByLabelText(/^Confirmez/), 'Ma-phrase-secrete-42');
    await user.click(within(dialog).getByRole('button', { name: 'Enregistrer mon mot de passe' }));
    expect(await within(dialog).findByText('Mot de passe actuel incorrect.')).toBeInTheDocument();
  });
});

describe('navigation selon le rôle (miroir des droits de l’API)', () => {
  it('secrétariat : pas de gestion des soins ni du personnel', async () => {
    renderApp('/file', { user: USERS.secretary });
    await screen.findByText('accueil@cabinet.ma');
    expect(navLinks()).toEqual([
      'File d’attente',
      'Agenda',
      'Patients',
      'Caisse',
      'Dossiers à rapprocher',
      'Créneaux',
      'Jours fériés et congés',
    ]);
  });

  it('médecin titulaire (il administre le cabinet) : créneaux, soins et tarifs, équipe, tableau de bord', async () => {
    renderApp('/file', { user: USERS.doctor });
    expect(await screen.findByText('Dr Alaoui')).toBeInTheDocument();
    expect(navLinks()).toEqual([
      'File d’attente',
      'Agenda',
      'Patients',
      'Caisse',
      'Dossiers à rapprocher',
      'Soins et tarifs',
      'Profil et cabinet',
      'Papier à en-tête',
      'Créneaux',
      'Jours fériés et congés',
      'Équipe',
      'Tableau de bord',
    ]);
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
  });

  it('remplaçant : agenda du titulaire, soins et tarifs comme lui, ni l’équipe ni le tableau de bord ; date de fin rappelée', async () => {
    renderApp('/file', { user: { ...USERS.doctor, doctorId: DOCTOR_2.id, access: { kind: 'replacement', endsOn: '2030-08-15' } } });
    expect(await screen.findByText('Accès remplaçant jusqu’au 15/08/2030')).toBeInTheDocument();
    expect(await screen.findByText('Dr Alaoui')).toBeInTheDocument(); // l'agenda du titulaire, pas le sien
    expect(navLinks()).toEqual([
      'File d’attente',
      'Agenda',
      'Patients',
      'Caisse',
      'Dossiers à rapprocher',
      'Soins et tarifs',
      'Jours fériés et congés',
    ]);
  });

  it('stagiaire : file, agenda et dossiers seulement', async () => {
    renderApp('/file', { user: USERS.intern });
    expect(await screen.findByText('Accès stagiaire jusqu’au 30/09/2030')).toBeInTheDocument();
    expect(navLinks()).toEqual(['File d’attente', 'Agenda', 'Patients']);
  });

  it('URL saisie à la main hors de son rôle → « Accès réservé »', async () => {
    renderApp('/equipe', { user: USERS.secretary });
    expect(await screen.findByText('Accès réservé')).toBeInTheDocument();
  });
});

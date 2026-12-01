import { screen, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import { api, USERS } from '@/test/fixtures';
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
    expect(await screen.findByRole('heading', { name: 'Cura — Cabinet' })).toBeInTheDocument();
    await user.type(screen.getByLabelText(/^Email/), '  Accueil@Cabinet.ma ');
    await user.type(screen.getByLabelText(/^Mot de passe/), 'mot-de-passe-solide');
    await user.click(screen.getByRole('button', { name: 'Se connecter' }));

    expect(await screen.findByText('accueil@cabinet.ma')).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/patients');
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

describe('navigation selon le rôle (miroir des droits de l’API)', () => {
  it('secrétariat : pas de gestion des soins ni du personnel', async () => {
    renderApp('/file', { user: USERS.secretary });
    await screen.findByText('accueil@cabinet.ma');
    expect(navLinks()).toEqual(['File d’attente', 'Agenda', 'Patients', 'Dossiers à rapprocher', 'Créneaux']);
  });

  it('médecin : ses soins et tarifs, pas les créneaux ni le personnel ; son propre agenda sans choix', async () => {
    renderApp('/file', { user: USERS.doctor });
    expect(await screen.findByText('Dr Alaoui')).toBeInTheDocument();
    expect(navLinks()).toEqual(['File d’attente', 'Agenda', 'Patients', 'Dossiers à rapprocher', 'Soins et tarifs']);
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
  });

  it('admin : tout, et choix du médecin', async () => {
    renderApp('/file', { user: USERS.admin });
    expect(await screen.findByRole('combobox')).toHaveDisplayValue('Dr Alaoui — Médecine générale');
    expect(navLinks()).toContain('Personnel');
  });

  it('URL saisie à la main hors de son rôle → « Accès réservé »', async () => {
    renderApp('/personnel', { user: USERS.secretary });
    expect(await screen.findByText('Accès réservé')).toBeInTheDocument();
  });
});

import { screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { api } from '@/test/fixtures';
import { renderApp } from '@/test/render';

const notInstalled = () => http.get(api('/setup/status'), () => HttpResponse.json({ installed: false }));

describe('installation du cabinet (premier lancement)', () => {
  it('rien d’installé : la connexion mène à l’installation ; tout est envoyé puis on se connecte avec l’email du médecin', async () => {
    let body: unknown;
    let installed = false;
    const { user, router } = renderApp('/', {
      handlers: [
        http.get(api('/setup/status'), () => HttpResponse.json({ installed })),
        http.post(api('/setup'), async ({ request }) => {
          body = await request.json();
          installed = true;
          return HttpResponse.json({ installed: true }, { status: 201 });
        }),
      ],
    });
    expect(await screen.findByRole('heading', { name: 'Installation du cabinet' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/installation');

    await user.type(screen.getByLabelText(/^Code d’installation/), 'ABCD-EFGH-JKMN-PQRS-TUVW-XYZ2');
    await user.type(screen.getByLabelText(/^Nom du cabinet/), 'Cabinet Bennani');
    await user.type(screen.getByLabelText(/^Adresse/), '12 rue des Orangers');
    await user.type(screen.getByLabelText(/^Ville/), 'Rabat');
    await user.type(screen.getByLabelText(/^Téléphone du cabinet/), '0537000000');
    await user.type(screen.getByLabelText(/^Prénom/), 'Salma');
    await user.type(screen.getByLabelText(/^Nom$|^Nom \*/), 'Bennani');
    await user.type(screen.getByLabelText(/^Spécialité/), 'Médecine générale');
    await user.type(screen.getByLabelText(/^N° d’inscription/), 'CNOM-4521');
    await user.type(screen.getByLabelText(/^Email/), 'Dr.Bennani@Cabinet.ma');
    await user.type(screen.getByLabelText(/^Mot de passe/), 'un-mot-de-passe-solide');
    await user.click(screen.getByRole('button', { name: 'Installer le cabinet' }));

    expect(await screen.findByText(/Cabinet installé/)).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/connexion');
    expect(screen.getByLabelText(/^Email/)).toHaveValue('dr.bennani@cabinet.ma');
    expect(body).toEqual({
      setupCode: 'ABCD-EFGH-JKMN-PQRS-TUVW-XYZ2',
      practice: { name: 'Cabinet Bennani', address: '12 rue des Orangers', city: 'Rabat', phone: '+212537000000' },
      doctor: {
        firstName: 'Salma',
        lastName: 'Bennani',
        specialty: 'Médecine générale',
        registrationNumber: 'CNOM-4521',
        timezone: 'Africa/Casablanca',
        email: 'dr.bennani@cabinet.ma',
        password: 'un-mot-de-passe-solide',
      },
    });
  });

  it('code refusé → message de l’API, on reste sur l’installation', async () => {
    const { user } = renderApp('/installation', {
      handlers: [
        notInstalled(),
        http.post(api('/setup'), () =>
          HttpResponse.json({ code: 'INVALID_SETUP_CODE', message: 'Code d’installation incorrect.' }, { status: 403 }),
        ),
      ],
    });
    await user.type(await screen.findByLabelText(/^Code d’installation/), 'ABCD-EFGH-JKMN-PQRS-TUVW-XYZ2');
    await user.type(screen.getByLabelText(/^Nom du cabinet/), 'Cabinet Bennani');
    await user.type(screen.getByLabelText(/^Prénom/), 'Salma');
    await user.type(screen.getByLabelText(/^Nom$|^Nom \*/), 'Bennani');
    await user.type(screen.getByLabelText(/^Spécialité/), 'Médecine générale');
    await user.type(screen.getByLabelText(/^N° d’inscription/), 'CNOM-4521');
    await user.type(screen.getByLabelText(/^Email/), 'dr@cabinet.ma');
    await user.type(screen.getByLabelText(/^Mot de passe/), 'un-mot-de-passe-solide');
    await user.click(screen.getByRole('button', { name: 'Installer le cabinet' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Code d’installation incorrect.');
  });

  it('déjà installé : la page d’installation renvoie à la connexion', async () => {
    const { router } = renderApp('/installation');
    expect(await screen.findByRole('button', { name: 'Se connecter' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/connexion');
  });
});

import { screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { api, USERS } from '@/test/fixtures';
import { renderApp } from '@/test/render';

const CHALLENGE = {
  codeRequired: true,
  challengeId: '7d1f2c3b-4a5e-4f60-8a1b-2c3d4e5f6a7b',
  emailHint: 'a•••••@cabinet.ma',
  expiresInMinutes: 10,
};

describe('code de connexion (double vérification du personnel)', () => {
  it('mot de passe, puis code reçu par email ; « ordinateur de confiance » envoyé si coché', async () => {
    let loggedIn = false;
    let verified: unknown;
    let resent = 0;
    const { user, router } = renderApp('/patients', {
      handlers: [
        http.get(api('/auth/me'), () =>
          loggedIn ? HttpResponse.json(USERS.secretary) : HttpResponse.json({ code: 'UNAUTHENTICATED', message: '' }, { status: 401 }),
        ),
        http.post(api('/auth/login'), () => HttpResponse.json(CHALLENGE)),
        http.post(api('/auth/login/resend'), () => {
          resent += 1;
          return new HttpResponse(null, { status: 204 });
        }),
        http.post(api('/auth/login/verify'), async ({ request }) => {
          const body = (await request.json()) as { code: string };
          if (body.code !== '123456')
            return HttpResponse.json({ code: 'INVALID_LOGIN_CODE', message: 'Code incorrect. Encore 4 essais.' }, { status: 401 });
          verified = body;
          loggedIn = true;
          return HttpResponse.json({ user: USERS.secretary, csrfToken: 'csrf' });
        }),
      ],
    });
    await user.type(await screen.findByLabelText(/^Email/), 'accueil@cabinet.ma');
    await user.type(screen.getByLabelText(/^Mot de passe/), 'mot-de-passe-solide');
    await user.click(screen.getByRole('button', { name: 'Se connecter' }));

    expect(await screen.findByRole('heading', { name: 'Saisissez le code reçu par email' })).toBeInTheDocument();
    expect(screen.getByText(/vient d’être envoyé à .a•••••@cabinet\.ma./)).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/connexion');

    await user.click(screen.getByRole('button', { name: 'Renvoyer le code' }));
    expect(await screen.findByText(/Nouveau code envoyé/)).toBeInTheDocument();
    expect(resent).toBe(1);

    await user.type(screen.getByLabelText(/^Code à 6 chiffres/), '654321');
    await user.click(screen.getByRole('button', { name: 'Valider le code' }));
    expect(await screen.findByText('Code incorrect. Encore 4 essais.')).toBeInTheDocument();

    await user.clear(screen.getByLabelText(/^Code à 6 chiffres/));
    await user.type(screen.getByLabelText(/^Code à 6 chiffres/), '123 456');
    await user.click(screen.getByRole('checkbox', { name: /Ne plus demander de code sur cet ordinateur pendant 30 jours/ }));
    await user.click(screen.getByRole('button', { name: 'Valider le code' }));

    expect(await screen.findByRole('heading', { name: 'Patients' })).toBeInTheDocument();
    expect(verified).toEqual({ challengeId: CHALLENGE.challengeId, code: '123456', trustDevice: true });
  });

  it('recommencer avec un autre compte : retour au formulaire vide', async () => {
    const { user } = renderApp('/connexion', { handlers: [http.post(api('/auth/login'), () => HttpResponse.json(CHALLENGE))] });
    await user.type(await screen.findByLabelText(/^Email/), 'accueil@cabinet.ma');
    await user.type(screen.getByLabelText(/^Mot de passe/), 'mot-de-passe-solide');
    await user.click(screen.getByRole('button', { name: 'Se connecter' }));
    await user.click(await screen.findByRole('button', { name: 'Recommencer avec un autre compte' }));
    expect(screen.getByLabelText(/^Email/)).toHaveValue('');
  });
});

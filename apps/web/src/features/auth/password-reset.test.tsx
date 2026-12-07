import { screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { api } from '@/test/fixtures';
import { renderApp } from '@/test/render';

const TOKEN = 'a'.repeat(43);

describe('mot de passe oublié', () => {
  it('depuis la connexion : lien par email, même message que le compte existe ou non', async () => {
    let sent: unknown;
    const { user } = renderApp('/connexion', {
      handlers: [
        http.post(api('/auth/password/forgot'), async ({ request }) => {
          sent = await request.json();
          return new HttpResponse(null, { status: 204 });
        }),
      ],
    });
    await user.click(await screen.findByRole('link', { name: 'Recevoir un lien par email' }));
    expect(await screen.findByRole('heading', { name: 'Mot de passe oublié' })).toBeInTheDocument();
    await user.type(screen.getByLabelText(/^Email/), 'Docteur@Cabinet.ma');
    await user.click(screen.getByRole('button', { name: 'Recevoir le lien par email' }));
    expect(await screen.findByText('Email envoyé, si ce compte existe')).toBeInTheDocument();
    expect(screen.getByText(/vient d’y être envoyé. Il est valable 30 minutes/)).toBeInTheDocument();
    expect(sent).toEqual({ email: 'docteur@cabinet.ma' });
    expect(screen.getByRole('link', { name: 'Retour à la connexion' })).toHaveAttribute('href', '/connexion');
  });

  it('lien reçu : nouveau mot de passe confirmé, jeton retiré de l’adresse', async () => {
    let sent: unknown;
    const { user, router } = renderApp(`/mot-de-passe/nouveau#${TOKEN}`, {
      handlers: [
        http.post(api('/auth/password/reset'), async ({ request }) => {
          sent = await request.json();
          return new HttpResponse(null, { status: 204 });
        }),
      ],
    });
    expect(await screen.findByRole('heading', { name: 'Choisir un nouveau mot de passe' })).toBeInTheDocument();
    await waitFor(() => expect(router.state.location.hash).toBe(''));
    await user.type(screen.getByLabelText(/^Nouveau mot de passe/), 'mot de passe factice de test');
    await user.type(screen.getByLabelText(/^Confirmez/), 'Une-phrase-differente');
    await user.click(screen.getByRole('button', { name: 'Enregistrer mon mot de passe' }));
    expect(await screen.findByText('Les deux mots de passe ne sont pas identiques')).toBeInTheDocument();
    expect(sent).toBeUndefined();

    await user.clear(screen.getByLabelText(/^Confirmez/));
    await user.type(screen.getByLabelText(/^Confirmez/), 'mot de passe factice de test');
    await user.click(screen.getByRole('button', { name: 'Enregistrer mon mot de passe' }));
    expect(await screen.findByText(/Mot de passe changé/)).toBeInTheDocument();
    expect(sent).toEqual({ token: TOKEN, newPassword: 'mot de passe factice de test' });
    expect(screen.getByText(/Patient : ouvrez l’application Cura/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Se connecter' }));
    expect(await screen.findByRole('heading', { name: 'Bon retour au cabinet' })).toBeInTheDocument();
  });

  it('lien expiré ou déjà utilisé : explication et nouveau lien, en darija pour un patient', async () => {
    const { user } = renderApp(`/mot-de-passe/nouveau?lang=ar#${TOKEN}`, {
      handlers: [
        http.post(api('/auth/password/reset'), () =>
          HttpResponse.json({ code: 'RESET_LINK_INVALID', message: 'Ce lien n’est plus valable' }, { status: 422 }),
        ),
      ],
    });
    expect(await screen.findByRole('heading', { name: 'اختار كلمة سر جديدة' })).toBeInTheDocument();
    await user.type(screen.getByLabelText(/^كلمة السر الجديدة/), 'mot de passe factice de test');
    await user.type(screen.getByLabelText(/^عاود كتب/), 'mot de passe factice de test');
    await user.click(screen.getByRole('button', { name: 'سجل كلمة السر ديالي' }));
    expect(await screen.findByText(/هاد الرابط ما بقاش صالح/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'طلب رابط جديد' }));
    expect(await screen.findByRole('heading', { name: 'نسيتي كلمة السر' })).toBeInTheDocument();
  });

  it('lien incomplet (sans jeton) : pas de formulaire, nouveau lien proposé', async () => {
    renderApp('/mot-de-passe/nouveau');
    expect(await screen.findByText(/Ce lien est incomplet/)).toBeInTheDocument();
    expect(screen.queryByLabelText(/^Nouveau mot de passe/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Demander un nouveau lien' })).toBeInTheDocument();
  });
});

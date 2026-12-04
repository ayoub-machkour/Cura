import { screen, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { afterEach, describe, expect, it } from 'vitest';
import { api, page, USERS } from '@/test/fixtures';
import { renderApp } from '@/test/render';
import { LOCALE_KEY } from '.';

afterEach(() => {
  localStorage.removeItem(LOCALE_KEY);
});

const emptyPatients = http.get(api('/patients'), () => HttpResponse.json(page([])));

describe('langue du secrétariat', () => {
  it('darija en un clic : textes, navigation, sens de lecture ; mémorisée ; retour au français', async () => {
    const { user } = renderApp('/patients', { user: USERS.secretary, handlers: [emptyPatients] });
    expect(await screen.findByRole('heading', { name: 'Patients' })).toBeInTheDocument();
    expect(document.documentElement.dir).toBe('ltr');

    await user.click(screen.getByRole('radio', { name: 'الدارجة' }));
    expect(await screen.findByRole('heading', { name: 'المرضى' })).toBeInTheDocument();
    const nav = screen.getByRole('navigation', { name: 'القائمة الرئيسية' });
    expect(within(nav).getByRole('link', { name: /الأجندة/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /مريض جديد/ })).toBeInTheDocument();
    expect(document.documentElement.dir).toBe('rtl');
    expect(document.documentElement.lang).toBe('ar-MA');
    expect(localStorage.getItem(LOCALE_KEY)).toBe('ar');

    await user.click(screen.getByRole('radio', { name: 'Français' }));
    expect(await screen.findByRole('heading', { name: 'Patients' })).toBeInTheDocument();
    expect(document.documentElement.dir).toBe('ltr');
    expect(document.documentElement.lang).toBe('fr');
  });

  it('validation des schémas partagés et erreurs de l’API en darija', async () => {
    localStorage.setItem(LOCALE_KEY, 'ar');
    const { user } = renderApp('/patients', { user: USERS.secretary, handlers: [emptyPatients] });
    await user.click(await screen.findByRole('button', { name: /مريض جديد/ }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText(/التيليفون/), '12');
    await user.click(within(dialog).getByRole('button', { name: 'صايب الملف' }));
    expect(await within(dialog).findByText('كتب نمرة مغربية، بحال 06 12 34 56 78')).toBeInTheDocument();
    expect(within(dialog).getAllByText('ضروري').length).toBeGreaterThan(0);
  });

  it('erreur serveur traduite', async () => {
    localStorage.setItem(LOCALE_KEY, 'ar');
    renderApp('/patients', {
      user: USERS.secretary,
      handlers: [http.get(api('/patients'), () => HttpResponse.json({ code: 'INTERNAL', message: 'Erreur interne' }, { status: 500 }))],
    });
    expect(await screen.findByText('الخدمة ماخدامة دابا. عاود جرب من بعد شوية.')).toBeInTheDocument();
  });

  it('connexion : darija choisie avant de se connecter, erreur de l’API traduite', async () => {
    const { user } = renderApp('/connexion', {
      handlers: [
        emptyPatients,
        http.post(api('/auth/login'), () =>
          HttpResponse.json({ code: 'INVALID_CREDENTIALS', message: 'Email ou mot de passe incorrect' }, { status: 401 }),
        ),
      ],
    });
    await user.click(await screen.findByRole('radio', { name: 'الدارجة' }));
    expect(await screen.findByRole('button', { name: 'دخول' })).toBeInTheDocument();
    expect(document.documentElement.dir).toBe('rtl');
    await user.type(screen.getByLabelText(/الإيميل/), 'accueil@cabinet.ma');
    await user.type(screen.getByLabelText(/كلمة السر/), 'mauvais-mot-de-passe');
    await user.click(screen.getByRole('button', { name: 'دخول' }));
    expect(await screen.findByText('الإيميل ولا كلمة السر غالطين.')).toBeInTheDocument();
  });

  it('le médecin reste en français, même si le poste est réglé en darija', async () => {
    localStorage.setItem(LOCALE_KEY, 'ar');
    renderApp('/patients', { user: USERS.doctor, handlers: [emptyPatients] });
    expect(await screen.findByRole('heading', { name: 'Patients' })).toBeInTheDocument();
    expect(screen.queryByRole('radiogroup', { name: /Langue|اللغة/ })).not.toBeInTheDocument();
    expect(document.documentElement.dir).toBe('ltr');
  });
});

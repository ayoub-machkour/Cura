import type { AccountDto } from '@cura/shared';
import { screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { api, DOCTOR, page, USERS } from '@/test/fixtures';
import { renderApp } from '@/test/render';

const account = (user: (typeof USERS)[keyof typeof USERS], over: Partial<AccountDto> = {}): AccountDto => ({
  ...user,
  isActive: true,
  lastLoginAt: null,
  createdAt: '2030-01-01T00:00:00Z',
  ...over,
});
const ACCOUNTS = [account(USERS.admin), account(USERS.secretary, { lastLoginAt: '2030-06-20T08:30:00Z' }), account(USERS.doctor)];

describe('personnel (admin)', () => {
  it('liste les médecins et les comptes ; on ne peut pas se désactiver soi-même', async () => {
    renderApp('/personnel', { user: USERS.admin, handlers: [http.get(api('/users'), () => HttpResponse.json(page(ACCOUNTS)))] });
    expect(await within(await screen.findByRole('list', { name: 'Médecins' })).findByText(/Dr Alaoui/)).toBeInTheDocument();

    const me = await screen.findByRole('listitem', { name: USERS.admin.email });
    expect(within(me).getByText('Vous')).toBeInTheDocument();
    expect(within(me).queryByRole('button', { name: 'Désactiver' })).not.toBeInTheDocument();

    const secretary = screen.getByRole('listitem', { name: USERS.secretary.email });
    expect(secretary).toHaveTextContent('Secrétariat');
    expect(secretary).toHaveTextContent('Dernière connexion le 20/06/2030 à 08:30');
    expect(screen.getByRole('listitem', { name: USERS.doctor.email })).toHaveTextContent('Dr Alaoui');
  });

  it('désactiver un compte (accès coupé) puis le réactiver', async () => {
    let accounts = ACCOUNTS;
    const calls: string[] = [];
    const { user } = renderApp('/personnel', {
      user: USERS.admin,
      handlers: [
        http.get(api('/users'), () => HttpResponse.json(page(accounts))),
        http.post(api('/users/:id/:action'), ({ params }) => {
          calls.push(params.action as string);
          accounts = accounts.map((a) => (a.id === params.id ? { ...a, isActive: params.action === 'reactivate' } : a));
          return HttpResponse.json(accounts.find((a) => a.id === params.id));
        }),
      ],
    });
    const row = await screen.findByRole('listitem', { name: USERS.secretary.email });
    await user.click(within(row).getByRole('button', { name: 'Désactiver' }));
    expect(await within(row).findByText('Désactivé')).toBeInTheDocument();
    await user.click(within(row).getByRole('button', { name: 'Réactiver' }));
    await waitFor(() => expect(within(row).queryByText('Désactivé')).not.toBeInTheDocument());
    expect(calls).toEqual(['deactivate', 'reactivate']);
  });

  it('compte médecin : le médecin est exigé ; il n’est pas envoyé pour un autre rôle', async () => {
    const bodies: unknown[] = [];
    const { user } = renderApp('/personnel', {
      user: USERS.admin,
      handlers: [
        http.get(api('/users'), () => HttpResponse.json(page(ACCOUNTS))),
        http.post(api('/users'), async ({ request }) => {
          bodies.push(await request.json());
          return HttpResponse.json({}, { status: 201 });
        }),
      ],
    });
    await user.click(await screen.findByRole('button', { name: 'Nouveau compte' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText(/^Email/), 'dr.bennani@cabinet.ma');
    await user.type(within(dialog).getByLabelText(/^Mot de passe provisoire/), 'court');
    await user.selectOptions(within(dialog).getByRole('combobox', { name: /Rôle/ }), 'doctor');
    await user.click(within(dialog).getByRole('button', { name: 'Créer le compte' }));
    expect(await within(dialog).findByText('Au moins 12 caractères')).toBeInTheDocument();
    expect(within(dialog).getByText(/Choisissez le médecin lié à ce compte/)).toBeInTheDocument();

    // Choisir un médecin puis revenir à « secrétariat » : le médecin choisi n'est pas envoyé.
    await user.selectOptions(within(dialog).getByRole('combobox', { name: /Médecin/ }), DOCTOR.id);
    await user.selectOptions(within(dialog).getByRole('combobox', { name: /Rôle/ }), 'secretary');
    await user.clear(within(dialog).getByLabelText(/^Mot de passe provisoire/));
    await user.type(within(dialog).getByLabelText(/^Mot de passe provisoire/), 'mot-de-passe-solide');
    await user.click(within(dialog).getByRole('button', { name: 'Créer le compte' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(bodies).toEqual([{ email: 'dr.bennani@cabinet.ma', password: 'mot-de-passe-solide', role: 'secretary' }]);
  });

  it('nouveau médecin : fuseau du Maroc proposé par défaut ; numéro déjà utilisé → message de l’API', async () => {
    let body: unknown;
    const { user } = renderApp('/personnel', {
      user: USERS.admin,
      handlers: [
        http.get(api('/users'), () => HttpResponse.json(page(ACCOUNTS))),
        http.post(api('/doctors'), async ({ request }) => {
          body = await request.json();
          return HttpResponse.json(
            { code: 'REGISTRATION_NUMBER_TAKEN', message: 'Ce numéro d’inscription est déjà utilisé' },
            { status: 409 },
          );
        }),
      ],
    });
    await user.click(await screen.findByRole('button', { name: 'Ajouter un médecin' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText(/^Prénom/), 'Salma');
    await user.type(within(dialog).getByLabelText(/^Nom/), 'Bennani');
    await user.type(within(dialog).getByLabelText(/^Spécialité/), 'Pédiatrie');
    await user.type(within(dialog).getByLabelText(/^N° d’inscription/), 'CNOM-1234');
    await user.click(within(dialog).getByRole('button', { name: 'Ajouter le médecin' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('déjà utilisé');
    expect(body).toEqual({
      firstName: 'Salma',
      lastName: 'Bennani',
      specialty: 'Pédiatrie',
      registrationNumber: 'CNOM-1234',
      timezone: 'Africa/Casablanca',
    });
  });
});

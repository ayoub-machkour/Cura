import { screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { api, DOCTOR, USERS } from '@/test/fixtures';
import { renderApp } from '@/test/render';

const setField = async (user: ReturnType<typeof renderApp>['user'], label: RegExp, value: string) => {
  const input = screen.getByLabelText(label);
  await user.clear(input);
  await user.type(input, value);
};

describe('génération des créneaux', () => {
  it('envoie la plage, les jours choisis et la durée ; affiche le nombre créé', async () => {
    let body: unknown;
    const { user } = renderApp('/creneaux', {
      user: USERS.secretary,
      handlers: [
        http.post(api(`/doctors/${DOCTOR.id}/slots/generate`), async ({ request }) => {
          body = await request.json();
          return HttpResponse.json({ created: 72 }, { status: 201 });
        }),
      ],
    });
    await screen.findByRole('heading', { name: 'Créneaux' });
    await setField(user, /^Date de début/, '2030-06-03');
    await setField(user, /^Date de fin/, '2030-06-28');
    await user.click(screen.getByRole('button', { name: 'Mer' })); // retire le mercredi
    await user.click(screen.getByRole('button', { name: 'Sam' })); // ajoute le samedi
    await setField(user, /^Heure de début/, '14:00');
    await setField(user, /^Heure de fin/, '18:00');
    await setField(user, /^Durée d’un créneau/, '30');
    await user.click(screen.getByLabelText('Réservables depuis l’application'));
    await user.click(screen.getByRole('button', { name: 'Créer les créneaux' }));

    expect(await screen.findByText('72 créneau(x) créé(s)')).toBeInTheDocument();
    expect(body).toEqual({
      from: '2030-06-03',
      to: '2030-06-28',
      weekdays: [1, 2, 4, 5, 6],
      dayStart: '14:00',
      dayEnd: '18:00',
      slotMinutes: 30,
      onlineBookable: false,
    });
  });

  it('règles partagées : période ordonnée et plage assez longue pour un créneau, au moins un jour', async () => {
    const { user } = renderApp('/creneaux', { user: USERS.admin });
    await screen.findByRole('heading', { name: 'Créneaux' });
    await setField(user, /^Date de début/, '2030-06-10');
    await setField(user, /^Date de fin/, '2030-06-01');
    await setField(user, /^Heure de début/, '09:00');
    await setField(user, /^Heure de fin/, '09:10');
    for (const day of ['Lun', 'Mar', 'Mer', 'Jeu', 'Ven']) await user.click(screen.getByRole('button', { name: day }));
    await user.click(screen.getByRole('button', { name: 'Créer les créneaux' }));

    expect(await screen.findByText('La date de fin doit être postérieure ou égale à la date de début')).toBeInTheDocument();
    expect(screen.getByText('Choisissez au moins un jour.')).toBeInTheDocument();
  });

  it('médecin : page non accessible (génération réservée à l’accueil et à l’admin)', async () => {
    renderApp('/creneaux', { user: USERS.doctor });
    expect(await screen.findByText('Accès réservé')).toBeInTheDocument();
  });

  it('les jours sont des boutons bascule accessibles', async () => {
    const { user } = renderApp('/creneaux', { user: USERS.secretary });
    const sat = await screen.findByRole('button', { name: 'Sam' });
    expect(sat).toHaveAttribute('aria-pressed', 'false');
    await user.click(sat);
    await waitFor(() => expect(sat).toHaveAttribute('aria-pressed', 'true'));
    expect(within(screen.getByRole('group', { name: 'Jours' })).getAllByRole('button', { pressed: true })).toHaveLength(6);
  });
});

import { screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it } from 'vitest';
import { api, DOCTOR, USERS } from '@/test/fixtures';
import { renderApp } from '@/test/render';
import { localDate } from '@cura/shared';

const setField = async (user: ReturnType<typeof renderApp>['user'], label: RegExp, value: string) => {
  const input = screen.getByLabelText(label);
  await user.clear(input);
  await user.type(input, value);
};

describe('génération des créneaux', () => {
  beforeEach(() => localStorage.clear());

  it('envoie la plage, les jours choisis et la durée ; affiche le nombre créé', async () => {
    let body: unknown;
    const { user } = renderApp('/creneaux', {
      user: USERS.secretary,
      handlers: [
        http.post(api(`/doctors/${DOCTOR.id}/slots/generate`), async ({ request }) => {
          body = await request.json();
          return HttpResponse.json({ created: 72, alreadyOpen: 0, createdDays: ['2030-06-03'] }, { status: 201 });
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

  it('tout existait déjà : le dit clairement ; nouveaux jours visibles dans la vue d’ensemble ; la plage est mémorisée', async () => {
    const today = localDate(new Date(), DOCTOR.timezone);
    let created = false;
    const handlers = [
      http.get(api(`/doctors/${DOCTOR.id}/slots/summary`), () =>
        HttpResponse.json({
          days: created ? [{ date: today, slots: 12, booked: 3, firstStart: '14:00', lastEnd: '18:00' }] : [],
        }),
      ),
      http.post(api(`/doctors/${DOCTOR.id}/slots/generate`), () => {
        const first = !created;
        created = true;
        return HttpResponse.json(
          first ? { created: 12, alreadyOpen: 40, createdDays: [today] } : { created: 0, alreadyOpen: 52, createdDays: [] },
          { status: 201 },
        );
      }),
    ];
    const view = renderApp('/creneaux', { user: USERS.secretary, handlers });
    const { user } = view;
    await screen.findByRole('heading', { name: 'Créneaux' });
    expect(await screen.findAllByText('Aucun créneau')).toHaveLength(28);
    await setField(user, /^Heure de début/, '14:00');
    await setField(user, /^Heure de fin/, '18:00');
    await user.click(screen.getByRole('button', { name: 'Créer les créneaux' }));

    expect(await screen.findByText('12 créneau(x) créé(s)')).toBeInTheDocument();
    expect(screen.getByText(`Nouveaux créneaux le ${today.split('-').reverse().join('/')}.`)).toBeInTheDocument();
    expect(screen.getByText(/40 créneau\(x\) demandé\(s\) existaient déjà/)).toBeInTheDocument();
    const overview = screen.getByRole('list', { name: 'Créneaux ouverts' });
    expect(await within(overview).findByText('14:00 → 18:00')).toBeInTheDocument();
    expect(within(overview).getByText('12 créneau(x) · 3 réservé(s)')).toBeInTheDocument();
    expect(within(overview).getByText('nouveau')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Créer les créneaux' }));
    expect(await screen.findByText('Aucun nouveau créneau')).toBeInTheDocument();

    // Page rouverte : les heures choisies sont reprises.
    view.unmount();
    renderApp('/creneaux', { user: USERS.secretary, handlers });
    expect(await screen.findByLabelText(/^Heure de début/)).toHaveValue('14:00');
    expect(screen.getByLabelText(/^Heure de fin/)).toHaveValue('18:00');
    expect(screen.getByText('Jours, heures et durée : ceux de votre dernière plage.')).toBeInTheDocument();
  });
});

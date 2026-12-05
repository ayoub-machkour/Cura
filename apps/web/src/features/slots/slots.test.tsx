import { screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it } from 'vitest';
import { addDays, localDate } from '@cura/shared';
import { api, DOCTOR, USERS } from '@/test/fixtures';
import { renderApp } from '@/test/render';

const setField = async (user: ReturnType<typeof renderApp>['user'], label: RegExp | string, value: string) => {
  await setInput(user, screen.getByLabelText(label), value);
};
const setInput = async (user: ReturnType<typeof renderApp>['user'], input: HTMLElement, value: string) => {
  await user.clear(input);
  await user.type(input, value);
};
/** Champ « Début » ou « Fin » d'une plage (bloc « Plage n »). */
const rangeInput = (n: number, which: 'Début' | 'Fin') =>
  within(screen.getByRole('group', { name: `Plage ${n}` })).getByLabelText(new RegExp(`^${which}`));

const outcome = (over: Record<string, unknown> = {}) => ({
  dryRun: true,
  created: 0,
  removed: 0,
  unchanged: 0,
  skipped: 0,
  createdDays: [],
  outside: [],
  outsideCount: 0,
  ...over,
});

describe('horaires du médecin (créneaux)', () => {
  beforeEach(() => localStorage.clear());

  it('matin et après-midi, jours choisis : aperçu d’abord (rien d’enregistré), puis application confirmée', async () => {
    const bodies: Record<string, unknown>[] = [];
    const { user } = renderApp('/creneaux', {
      user: USERS.secretary,
      handlers: [
        http.post(api(`/doctors/${DOCTOR.id}/slots/generate`), async ({ request }) => {
          const body = (await request.json()) as Record<string, unknown>;
          bodies.push(body);
          return HttpResponse.json(
            outcome({
              dryRun: body.dryRun,
              created: 40,
              removed: 312,
              unchanged: 180,
              createdDays: ['2030-06-03'],
              outsideCount: 1,
              outside: [
                {
                  appointmentId: 'c0000000-0000-4000-8000-000000000001',
                  startsAt: '2030-06-03T19:00:00Z',
                  patientFirstName: 'Samira',
                  patientLastName: 'Alami',
                },
              ],
            }),
            { status: 201 },
          );
        }),
      ],
    });
    await screen.findByRole('heading', { name: 'Créneaux' });
    // Par défaut : le matin et l'après-midi.
    expect(rangeInput(1, 'Début')).toHaveValue('09:00');
    expect(rangeInput(2, 'Fin')).toHaveValue('18:00');

    await setField(user, /^Date de début/, '2030-06-03');
    await setField(user, /^Date de fin/, '2030-06-28');
    await user.click(screen.getByRole('button', { name: 'Mer' })); // retire le mercredi
    await setInput(user, rangeInput(2, 'Fin'), '16:00');
    await setField(user, /^Durée d’un créneau/, '30');
    await user.click(screen.getByRole('button', { name: 'Voir le résultat' }));

    const preview = await screen.findByRole('region', { name: 'Résultat sur la période (rien n’est encore enregistré)' });
    expect(within(preview).getByText('40 créneau(x) seront créés')).toBeInTheDocument();
    expect(within(preview).getByText(/312 créneau\(x\) libre\(s\) seront retirés/)).toBeInTheDocument();
    expect(within(preview).getByText(/1 rendez-vous hors de ces horaires/)).toBeInTheDocument();
    expect(within(preview).getByText(/Samira Alami/)).toBeInTheDocument();
    expect(bodies).toEqual([
      {
        from: '2030-06-03',
        to: '2030-06-28',
        weekdays: [1, 2, 4, 5],
        ranges: [
          { start: '09:00', end: '12:00' },
          { start: '14:00', end: '16:00' },
        ],
        slotMinutes: 30,
        onlineBookable: true,
        dryRun: true,
      },
    ]);

    await user.click(within(preview).getByRole('button', { name: 'Appliquer ces horaires' }));
    expect(await screen.findByText('Horaires appliqués')).toBeInTheDocument();
    expect(bodies[1]).toMatchObject({ dryRun: false, weekdays: [1, 2, 4, 5] });
    expect(screen.getByText('Nouveaux créneaux le 03/06/2030.')).toBeInTheDocument();
  });

  it('modifier le formulaire annule l’aperçu ; une plage de plus, ou en moins', async () => {
    const { user } = renderApp('/creneaux', {
      user: USERS.secretary,
      handlers: [
        http.post(api(`/doctors/${DOCTOR.id}/slots/generate`), () => HttpResponse.json(outcome({ unchanged: 90 }), { status: 201 })),
      ],
    });
    await user.click(await screen.findByRole('button', { name: 'Voir le résultat' }));
    expect(await screen.findByText(/Aucun changement : les 90 créneaux/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Retirer la plage 2' }));
    await waitFor(() => expect(screen.queryByText(/Aucun changement/)).not.toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: 'Ajouter une plage' }));
    expect(rangeInput(2, 'Début')).toHaveValue('12:00');
  });

  it('règles partagées : période ordonnée, plage assez longue, plages sans chevauchement, au moins un jour', async () => {
    const { user } = renderApp('/creneaux', { user: USERS.admin });
    await screen.findByRole('heading', { name: 'Créneaux' });
    await setField(user, /^Date de début/, '2030-06-10');
    await setField(user, /^Date de fin/, '2030-06-01');
    await setInput(user, rangeInput(1, 'Fin'), '09:10');
    await setInput(user, rangeInput(2, 'Début'), '08:00');
    for (const day of ['Lun', 'Mar', 'Mer', 'Jeu', 'Ven']) await user.click(screen.getByRole('button', { name: day }));
    await user.click(screen.getByRole('button', { name: 'Voir le résultat' }));

    expect(await screen.findByText('La date de fin doit être postérieure ou égale à la date de début')).toBeInTheDocument();
    expect(screen.getByText('La plage doit contenir au moins un créneau')).toBeInTheDocument();
    expect(screen.getByText('Les plages doivent se suivre sans se chevaucher')).toBeInTheDocument();
    expect(screen.getByText('Choisissez au moins un jour.')).toBeInTheDocument();
  });

  it('médecin : page non accessible (horaires gérés par l’accueil et l’admin)', async () => {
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

  it('vue d’ensemble : une ligne par semaine, horaires habituels avec la pause, puis les exceptions et les jours fermés', async () => {
    const today = localDate(new Date(), DOCTOR.timezone);
    const monday = addDays(today, 1 - (((new Date(`${today}T12:00:00Z`).getUTCDay() + 6) % 7) + 1));
    const week2 = (i: number) => addDays(monday, 7 + i);
    const hours = [
      { start: '09:00', end: '12:00' },
      { start: '14:00', end: '16:00' },
    ];
    let applied = false;
    const handlers = [
      http.get(api(`/doctors/${DOCTOR.id}/slots/summary`), () =>
        HttpResponse.json({
          days: applied
            ? [
                ...[0, 1, 2, 4].map((i) => ({ date: week2(i), slots: 10, booked: 1, ranges: hours })),
                // Jeudi : un rendez-vous gardé à 19:00, hors des horaires.
                { date: week2(3), slots: 11, booked: 2, ranges: [...hours, { start: '19:00', end: '19:30' }] },
              ]
            : [],
        }),
      ),
      http.post(api(`/doctors/${DOCTOR.id}/slots/generate`), async ({ request }) => {
        const body = (await request.json()) as { dryRun: boolean };
        if (!body.dryRun) applied = true;
        return HttpResponse.json(outcome({ dryRun: body.dryRun, created: 50, createdDays: [week2(0)] }), { status: 201 });
      }),
    ];
    const view = renderApp('/creneaux', { user: USERS.secretary, handlers });
    const { user } = view;
    const overview = await screen.findByRole('list', { name: 'Créneaux ouverts' });
    expect(await within(overview).findAllByText('Aucun créneau cette semaine')).toHaveLength(4);
    await setInput(user, rangeInput(2, 'Fin'), '16:00');
    await user.click(screen.getByRole('button', { name: 'Voir le résultat' }));
    await user.click(await screen.findByRole('button', { name: 'Appliquer ces horaires' }));

    const short = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
    const week = (await within(overview).findByText(`Semaine du ${short(week2(0))}`)).closest('li')!;
    expect(within(week).getByText('09:00–12:00 · 14:00–16:00')).toBeInTheDocument();
    expect(week).toHaveTextContent('Lun–Mer, Ven :');
    expect(week).toHaveTextContent(`Jeu ${short(week2(3))} : 09:00–12:00 · 14:00–16:00 · 19:00–19:30`);
    expect(week).toHaveTextContent('Fermé : Sam, Dim');
    expect(within(week).getByText('6 rendez-vous')).toBeInTheDocument();
    expect(within(week).getByText('nouveaux créneaux')).toBeInTheDocument();
    expect(
      within(overview)
        .getAllByRole('listitem')
        .filter((li) => li.parentElement === overview),
    ).toHaveLength(4);

    // Page rouverte : les plages appliquées sont reprises.
    view.unmount();
    renderApp('/creneaux', { user: USERS.secretary, handlers });
    expect(await screen.findByRole('group', { name: 'Plage 2' })).toBeInTheDocument();
    expect(rangeInput(2, 'Fin')).toHaveValue('16:00');
    expect(screen.getByText('Jours, plages et durée : ceux de vos derniers horaires.')).toBeInTheDocument();
  });
});

import { screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { api, DOCTOR, USERS } from '@/test/fixtures';
import { renderApp } from '@/test/render';

const APPOINTMENT = {
  appointmentId: 'c0000000-0000-4000-8000-000000000001',
  startsAt: '2030-07-30T09:00:00Z',
  patientFirstName: 'Samira',
  patientLastName: 'Alami',
};

const overview = (over: Record<string, unknown> = {}) => ({
  holidays: [
    { date: '2030-07-30', key: 'throne_day', estimated: false, open: false, appointments: [APPOINTMENT] },
    { date: '2030-08-14', key: 'oued_eddahab', estimated: false, open: true, appointments: [] },
    { date: '2031-01-24', key: 'eid_al_fitr', estimated: true, open: false, appointments: [] },
  ],
  closures: [],
  ...over,
});

describe('jours fériés et congés', () => {
  it('liste les jours fériés : fermés par défaut, date estimée signalée, le cabinet peut choisir de travailler', async () => {
    const puts: { date: string; body: unknown }[] = [];
    const { user } = renderApp('/fermetures', {
      user: USERS.secretary,
      handlers: [
        http.get(api(`/doctors/${DOCTOR.id}/closures`), () => HttpResponse.json(overview())),
        http.put(api(`/doctors/${DOCTOR.id}/holidays/:date`), async ({ request, params }) => {
          puts.push({ date: String(params.date), body: await request.json() });
          return HttpResponse.json({ removedSlots: 0 });
        }),
      ],
    });

    const throne = (await screen.findByText('Fête du Trône')).closest('li')!;
    expect(within(throne).getByText('Cabinet fermé')).toBeInTheDocument();
    expect(within(throne).getByText('mardi 30 juillet 2030')).toBeInTheDocument();
    const fitr = screen.getByText('Aïd el-Fitr').closest('li')!;
    expect(within(fitr).getByText('Date estimée')).toBeInTheDocument();
    const oued = screen.getByText('Allégeance d’Oued Eddahab').closest('li')!;
    expect(within(oued).getByText('Cabinet ouvert')).toBeInTheDocument();
    expect(within(oued).getByRole('button', { name: 'Fermer ce jour-là' })).toBeInTheDocument();

    await user.click(within(throne).getByRole('button', { name: 'Travailler ce jour-là' }));
    await waitFor(() => expect(puts).toEqual([{ date: '2030-07-30', body: { open: true } }]));
  });

  it('rendez-vous pris un jour fermé : listés, puis annulés après confirmation, patients prévenus', async () => {
    const cancels: unknown[] = [];
    const { user } = renderApp('/fermetures', {
      user: USERS.secretary,
      handlers: [
        http.get(api(`/doctors/${DOCTOR.id}/closures`), () => HttpResponse.json(overview())),
        http.post(api(`/doctors/${DOCTOR.id}/closures/cancel-appointments`), async ({ request }) => {
          cancels.push(await request.json());
          return HttpResponse.json({ cancelled: 1 });
        }),
      ],
    });

    const list = await screen.findByRole('list', { name: 'Rendez-vous pris pendant la fermeture' });
    expect(within(list).getByText(/Samira Alami/)).toBeInTheDocument();
    expect(screen.getByText(/1 rendez-vous déjà pris ces jours-là/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Annuler ce rendez-vous et prévenir les patients' }));
    expect(screen.getByText(/notification d’excuses/)).toBeInTheDocument();
    expect(cancels).toEqual([]);
    await user.click(screen.getByRole('button', { name: 'Oui, annuler et prévenir' }));
    expect(await screen.findByText('1 rendez-vous annulé(s), patients prévenus.')).toBeInTheDocument();
    expect(cancels).toEqual([{ from: '2030-07-30', to: '2030-07-30' }]);
  });

  it('congé : période, motif et note envoyés ; le résultat dit combien de créneaux ont été retirés', async () => {
    const bodies: unknown[] = [];
    const leave = {
      id: 'd0000000-0000-4000-8000-000000000001',
      from: '2030-08-05',
      to: '2030-08-09',
      reason: 'training',
      note: 'Congrès',
      appointments: [],
    };
    let closures: unknown[] = [];
    const { user } = renderApp('/fermetures', {
      user: USERS.secretary,
      handlers: [
        http.get(api(`/doctors/${DOCTOR.id}/closures`), () => HttpResponse.json(overview({ closures }))),
        http.post(api(`/doctors/${DOCTOR.id}/closures`), async ({ request }) => {
          bodies.push(await request.json());
          closures = [leave];
          return HttpResponse.json({ closure: leave, removedSlots: 40 }, { status: 201 });
        }),
      ],
    });

    expect(await screen.findByText('Aucun congé ni absence à venir.')).toBeInTheDocument();
    const from = screen.getByLabelText(/Premier jour fermé/);
    await user.clear(from);
    await user.type(from, '2030-08-05');
    const to = screen.getByLabelText(/Dernier jour fermé/);
    await user.clear(to);
    await user.type(to, '2030-08-09');
    await user.selectOptions(screen.getByLabelText(/Motif/), 'training');
    await user.type(screen.getByLabelText(/Note pour l’équipe/), 'Congrès');
    await user.click(screen.getByRole('button', { name: 'Fermer le cabinet sur cette période' }));

    expect(await screen.findByText('40 créneau(x) libre(s) retiré(s) de cette période.')).toBeInTheDocument();
    expect(bodies).toEqual([{ from: '2030-08-05', to: '2030-08-09', reason: 'training', note: 'Congrès' }]);
    expect(await screen.findByText(/^Du lundi 5 août 2030 au vendredi 9 août 2030$/)).toBeInTheDocument();
    expect(screen.getByText('Formation ou congrès · Congrès')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Annuler ce congé' })).toBeInTheDocument();
  });

  it('congé annulé : le cabinet rouvre ces jours, sans créneaux ; un bouton ouvre « Créneaux » sur ces dates', async () => {
    const leave = {
      id: 'd0000000-0000-4000-8000-000000000002',
      from: '2030-08-05',
      to: '2030-08-09',
      reason: 'leave',
      note: null,
      appointments: [],
    };
    let closures: unknown[] = [leave];
    const deleted: string[] = [];
    const { user } = renderApp('/fermetures', {
      user: USERS.doctor,
      handlers: [
        http.get(api(`/doctors/${DOCTOR.id}/closures`), () => HttpResponse.json(overview({ closures }))),
        http.delete(api(`/doctors/${DOCTOR.id}/closures/:id`), ({ params }) => {
          deleted.push(String(params.id));
          closures = [];
          return new HttpResponse(null, { status: 204 });
        }),
      ],
    });

    await user.click(await screen.findByRole('button', { name: 'Annuler ce congé' }));
    expect(
      await screen.findByText('Congé annulé : cabinet de nouveau ouvert du lundi 5 août 2030 au vendredi 9 août 2030.'),
    ).toBeInTheDocument();
    expect(deleted).toEqual([leave.id]);
    expect(screen.getByText(/Ces jours n’ont encore aucun créneau/)).toBeInTheDocument();
    await user.click(screen.getByRole('link', { name: 'Ouvrir les créneaux de ces jours' }));
    expect(await screen.findByLabelText(/Date de début/)).toHaveValue('2030-08-05');
    expect(screen.getByLabelText(/Date de fin/)).toHaveValue('2030-08-09');
  });
});

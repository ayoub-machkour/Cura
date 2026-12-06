import type { PatientDto, WaitlistEntryDto } from '@cura/shared';
import { screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { api, DOCTOR, page, USERS } from '@/test/fixtures';
import { renderApp } from '@/test/render';

const QUEUE = { doctorId: DOCTOR.id, date: '2030-06-20', inConsultation: null, waiting: [], expected: [] };

const entry = (over: Partial<WaitlistEntryDto>): WaitlistEntryDto => ({
  id: 'eeeeeeee-0000-4000-8000-000000000001',
  patientId: 'bbbbbbbb-0000-4000-8000-000000000001',
  patientFirstName: 'Brahim',
  patientLastName: 'Idrissi',
  doctorId: DOCTOR.id,
  appointmentTypeId: null,
  fromDate: '2030-06-21',
  toDate: '2030-06-25',
  dayPeriod: 'morning',
  createdAt: '2030-06-19T10:00:00Z',
  position: 1,
  addedByPatient: true,
  offer: null,
  ...over,
});

/** Agenda du jour vide : seule la liste d'attente compte ici. */
const emptyAgenda = [
  http.get(api('/appointments'), () => HttpResponse.json(page([]))),
  http.get(api(`/doctors/${DOCTOR.id}/slots`), () => HttpResponse.json(page([]))),
];

const amina: PatientDto = {
  id: 'bbbbbbbb-0000-4000-8000-000000000002',
  firstName: 'Amina',
  lastName: 'Amrani',
  birthDate: '1990-04-12',
  sex: 'F',
  phone: '+212612345678',
  email: null,
  nationalId: null,
  coverage: null,
  createdAt: '2030-01-01T00:00:00Z',
};

describe('liste d’attente (agenda, jamais sur la file d’attente du jour)', () => {
  it('inscrits dans l’ordre, place proposée en cours ; inscrire un patient ; retirer', async () => {
    let entries = [
      entry({
        offer: {
          slotId: 'cccccccc-0000-4000-8000-000000000001',
          startsAt: '2030-06-21T08:00:00Z',
          endsAt: '2030-06-21T08:20:00Z',
          expiresAt: '2030-06-20T10:30:00Z',
        },
      }),
      entry({
        id: 'eeeeeeee-0000-4000-8000-000000000002',
        patientFirstName: 'Chama',
        patientLastName: 'Alami',
        position: 2,
        addedByPatient: false,
        dayPeriod: 'any',
      }),
    ];
    const created: unknown[] = [];
    const deleted: string[] = [];
    const { user } = renderApp('/agenda', {
      user: USERS.secretary,
      handlers: [
        ...emptyAgenda,
        http.get(api('/appointment-types'), () => HttpResponse.json(page([]))),
        http.get(api('/waitlist'), () => HttpResponse.json({ data: entries })),
        http.get(api('/patients'), () => HttpResponse.json(page([amina]))),
        http.post(api('/waitlist'), async ({ request }) => {
          created.push(await request.json());
          return HttpResponse.json(entry({ id: 'eeeeeeee-0000-4000-8000-000000000003', patientFirstName: 'Amina' }), { status: 201 });
        }),
        http.delete(api('/waitlist/:id'), ({ params }) => {
          deleted.push(String(params.id));
          entries = entries.filter((e) => e.id !== params.id);
          return new HttpResponse(null, { status: 204 });
        }),
      ],
    });

    const list = await screen.findByRole('list', { name: 'Liste d’attente (2)' });
    const rows = within(list).getAllByRole('listitem');
    expect(rows.map((r) => r.getAttribute('aria-label'))).toEqual(['Brahim Idrissi', 'Chama Alami']);
    expect(rows[0]).toHaveTextContent('Le matin');
    expect(rows[0]).toHaveTextContent('Inscrit depuis l’application');
    expect(rows[0]).toHaveTextContent('du 21/06 au 25/06');
    expect(rows[0]).toHaveTextContent(/Place proposée : 21\/06 \d\d:00, réservée jusqu’à \d\d:30/);

    await user.click(screen.getByRole('button', { name: 'Inscrire un patient' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByRole('textbox', { name: 'Rechercher un patient' }), 'amina');
    await user.click(await within(dialog).findByRole('button', { name: /Amina Amrani/ }));
    await user.selectOptions(within(dialog).getByRole('combobox', { name: 'Moment de la journée' }), 'afternoon');
    await user.click(within(dialog).getByRole('button', { name: 'Inscrire' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(created).toEqual([expect.objectContaining({ doctorId: DOCTOR.id, patientId: amina.id, dayPeriod: 'afternoon' })]);

    await user.click(within(rows[1]!).getByRole('button', { name: 'Retirer' }));
    const confirm = await screen.findByRole('dialog', { name: 'Retirer Chama Alami de la liste d’attente ?' });
    await user.click(within(confirm).getByRole('button', { name: 'Retirer' }));
    await waitFor(() => expect(deleted).toEqual(['eeeeeeee-0000-4000-8000-000000000002']));
    expect(await screen.findByRole('list', { name: 'Liste d’attente (1)' })).toBeInTheDocument();
  });

  it('stagiaire : consulte sans inscrire ni retirer', async () => {
    renderApp('/agenda', {
      user: USERS.intern,
      handlers: [
        ...emptyAgenda,
        http.get(api('/appointment-types'), () => HttpResponse.json(page([]))),
        http.get(api('/waitlist'), () => HttpResponse.json({ data: [entry({})] })),
      ],
    });
    await screen.findByRole('list', { name: 'Liste d’attente (1)' });
    expect(screen.queryByRole('button', { name: 'Inscrire un patient' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Retirer' })).not.toBeInTheDocument();
  });

  it('la file d’attente du jour ne la montre plus', async () => {
    renderApp('/file', {
      user: USERS.secretary,
      handlers: [
        http.get(api('/queue'), () => HttpResponse.json(QUEUE)),
        http.get(api('/appointment-types'), () => HttpResponse.json(page([]))),
        http.get(api('/waitlist'), () => HttpResponse.json({ data: [entry({})] })),
      ],
    });
    await screen.findByRole('heading', { name: 'File d’attente' });
    expect(screen.queryByText(/Liste d’attente/)).not.toBeInTheDocument();
  });
});

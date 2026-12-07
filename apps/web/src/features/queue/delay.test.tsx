/**
 * Prévenir d'un retard : durée choisie, patients prévenus, ceux sans l'application listés avec leur
 * numéro ; la dernière annonce reste affichée sur la file d'attente.
 */
import { formatTime, type QueueEntryDto } from '@cura/shared';
import { screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { api, DOCTOR, USERS } from '@/test/fixtures';
import { renderApp } from '@/test/render';

const EMPTY_QUEUE = { doctorId: DOCTOR.id, date: '2030-01-20', inConsultation: null, waiting: [], expected: [] };

describe('prévenir d’un retard', () => {
  it('la secrétaire choisit 45 min : patients prévenus, les autres à appeler, puis l’annonce reste affichée', async () => {
    const sent: unknown[] = [];
    let last: unknown = null;
    const { user } = renderApp('/file', {
      user: USERS.secretary,
      handlers: [
        http.get(api('/queue'), () => HttpResponse.json(EMPTY_QUEUE)),
        http.get(api(`/doctors/${DOCTOR.id}/delay-announcements/today`), () => HttpResponse.json({ last })),
        http.post(api(`/doctors/${DOCTOR.id}/delay-announcements`), async ({ request }) => {
          sent.push(await request.json());
          last = { minutes: 45, sentAt: '2030-01-20T08:40:00.000Z', notified: 6 };
          return HttpResponse.json({
            minutes: 45,
            sentAt: '2030-01-20T08:40:00.000Z',
            notified: 6,
            toCall: [
              {
                firstName: 'Leila',
                lastName: 'Berrada',
                phone: '+212612345678',
                startsAt: '2030-01-20T15:00:00.000Z',
                expectedAt: '2030-01-20T15:30:00.000Z',
              },
            ],
          });
        }),
      ],
    });
    await user.click(await screen.findByRole('button', { name: 'Prévenir d’un retard' }));
    const dialog = await screen.findByRole('dialog', { name: 'Prévenir les patients d’un retard' });
    expect(within(dialog).getByText(/Ceux qui n’ont pas l’application vous seront listés avec leur numéro/)).toBeInTheDocument();
    expect(within(dialog).getByRole('radio', { name: '5 min' })).toBeInTheDocument();
    await user.click(within(dialog).getByRole('radio', { name: '45 min' }));
    await user.click(within(dialog).getByRole('button', { name: 'Prévenir les patients (45 min)' }));

    expect(await within(dialog).findByText('6 patients prévenus sur leur téléphone.')).toBeInTheDocument();
    expect(sent).toEqual([{ minutes: 45 }]);
    const toCall = within(dialog).getByRole('list', { name: 'Patients à appeler' });
    expect(within(toCall).getByText('Leila Berrada')).toBeInTheDocument();
    expect(within(toCall).getByRole('link')).toHaveAttribute('href', 'tel:+212612345678');
    // Sa nouvelle heure, à lui dire au téléphone (30 minutes plus tard).
    expect(within(toCall).getByText('RDV 15:00 → vers 15:30')).toBeInTheDocument();

    await user.click(within(dialog).getAllByRole('button', { name: 'Fermer' }).at(-1)!);
    await waitFor(() =>
      expect(screen.getByText(/Retard annoncé à \d{2}:\d{2} : environ 45 min\. 6 patients prévenus/)).toBeInTheDocument(),
    );
  });

  it('retard en cours : heures de passage décalées dans la file ; « retard rattrapé » retire l’annonce', async () => {
    const min = 60_000;
    const now = Date.now();
    const iso = (t: number) => new Date(t).toISOString();
    const base = {
      appointmentTypeId: '00000000-0000-4000-a000-000000000001',
      version: 1,
      consultationStartedAt: null,
      isLate: false,
      isWalkIn: false,
      note: null,
    } satisfies Partial<QueueEntryDto>;
    // Annoncé il y a 10 min : environ 30 min de retard.
    let last: unknown = { minutes: 30, sentAt: iso(now - 10 * min), notified: 0 };
    const ended: unknown[] = [];
    const queue = {
      ...EMPTY_QUEUE,
      waiting: [
        {
          ...base,
          appointmentId: '00000000-0000-4000-8000-000000000101',
          patientId: '00000000-0000-4000-9000-000000000101',
          patientFirstName: 'Omar',
          patientLastName: 'Tazi',
          startsAt: iso(now - 20 * min),
          status: 'checked_in',
          checkedInAt: iso(now - 25 * min),
          position: 1,
          group: 'due',
        },
      ],
      expected: [
        {
          ...base,
          appointmentId: '00000000-0000-4000-8000-000000000102',
          patientId: '00000000-0000-4000-9000-000000000102',
          patientFirstName: 'Leila',
          patientLastName: 'Berrada',
          startsAt: iso(now + 60 * min),
          status: 'confirmed',
          checkedInAt: null,
          position: null,
          group: null,
        },
      ],
    };
    const { user } = renderApp('/file', {
      user: USERS.secretary,
      handlers: [
        http.get(api('/queue'), () => HttpResponse.json(queue)),
        http.get(api(`/doctors/${DOCTOR.id}/delay-announcements/today`), () => HttpResponse.json({ last })),
        http.post(api(`/doctors/${DOCTOR.id}/delay-announcements/end`), () => {
          ended.push(true);
          last = null;
          return new HttpResponse(null, { status: 204 });
        }),
      ],
    });
    const time = (t: number) => formatTime(iso(t), DOCTOR.timezone);
    expect(
      await screen.findByText(/Retard annoncé à \d{2}:\d{2} : environ 30 min\. Aucun patient prévenu sur son téléphone\./),
    ).toBeInTheDocument();
    // Rendez-vous à venir : 30 minutes plus tard. En salle d'attente (heure passée) : à partir de l'annonce.
    const program = screen.getByRole('list', { name: 'Programme du jour' });
    expect(within(program).getByText(`vers ${time(now + 90 * min)}`)).toBeInTheDocument();
    const waitingRoom = screen.getByRole('list', { name: /salle d/i });
    expect(within(waitingRoom).getByText(new RegExp(`RDV ${time(now - 20 * min)} → vers ${time(now + 20 * min)}`))).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Retard rattrapé : retirer l’annonce' }));
    await waitFor(() => expect(screen.queryByText(/Retard annoncé/)).not.toBeInTheDocument());
    expect(ended).toHaveLength(1);
    expect(within(program).queryByText(/^vers /)).not.toBeInTheDocument();
    expect(within(waitingRoom).getByText(new RegExp(`RDV ${time(now - 20 * min)}`))).toBeInTheDocument();
  });
});

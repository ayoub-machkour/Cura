/**
 * Prévenir d'un retard : durée choisie, patients prévenus, ceux sans l'application listés avec leur
 * numéro ; la dernière annonce reste affichée sur la file d'attente.
 */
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
});

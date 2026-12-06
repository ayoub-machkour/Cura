import { act, screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import { api, USERS } from '@/test/fixtures';
import { renderApp } from '@/test/render';

vi.mock('@/features/notifications/chime', () => ({ playChime: vi.fn() }));

const queue = http.get(api('/queue'), () =>
  HttpResponse.json({
    doctorId: '11111111-1111-4111-8111-111111111111',
    date: '2030-06-20',
    inConsultation: null,
    waiting: [],
    expected: [],
  }),
);

describe('appel interne', () => {
  it('le médecin appelle le secrétariat depuis l’en-tête ; il voit qui est en ligne et combien l’ont reçu', async () => {
    let body: unknown;
    const { user } = renderApp('/file', {
      user: USERS.doctor,
      handlers: [
        queue,
        http.get(api('/team/online'), () =>
          HttpResponse.json({ people: [{ userId: 'aaaaaaaa-0000-4000-8000-000000000001', role: 'secretary', name: 'Nadia Alami' }] }),
        ),
        http.post(api('/team/intercom'), async ({ request }) => {
          body = await request.json();
          return HttpResponse.json({ id: 'f0000000-0000-4000-8000-000000000001', delivered: 1 });
        }),
      ],
    });
    await user.click(await screen.findByRole('button', { name: 'Appeler' }));
    const panel = await screen.findByRole('dialog', { name: 'Appel interne' });
    expect(await within(panel).findByText('En ligne : Nadia Alami')).toBeInTheDocument();
    expect(within(panel).queryByRole('button', { name: 'J’arrive' })).not.toBeInTheDocument();
    await user.click(within(panel).getByRole('button', { name: 'Pouvez-vous venir, s’il vous plaît ?' }));
    expect(await within(panel).findByText('Reçu par 1 personne.')).toBeInTheDocument();
    expect(body).toEqual({ message: 'come_please' });
  });

  it('la secrétaire reçoit l’appel (nom du médecin, son) et répond « J’arrive » en un clic, au médecin seul', async () => {
    let body: unknown;
    const app = renderApp('/file', {
      user: USERS.secretary,
      handlers: [
        queue,
        http.post(api('/team/intercom'), async ({ request }) => {
          body = await request.json();
          return HttpResponse.json({ id: 'f0000000-0000-4000-8000-000000000002', delivered: 1 });
        }),
      ],
    });
    await screen.findByRole('heading', { name: 'File d’attente' });
    act(() => app.socket.serverConnect());
    act(() =>
      app.socket.fire('team.intercom', {
        id: 'f0000000-0000-4000-8000-000000000001',
        at: '2030-06-20T09:30:00Z',
        from: { userId: USERS.doctor.id, role: 'doctor', name: 'Dr Karim Alaoui' },
        message: 'come_please',
        replyTo: null,
      }),
    );
    const alert = await screen.findByRole('alertdialog', { name: 'Appel interne : Dr Karim Alaoui' });
    expect(within(alert).getByText('Pouvez-vous venir, s’il vous plaît ?')).toBeInTheDocument();
    const { playChime } = await import('@/features/notifications/chime');
    expect(playChime).toHaveBeenCalledWith('intercom');

    await app.user.click(within(alert).getByRole('button', { name: 'J’arrive' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    expect(body).toEqual({ message: 'coming', to: USERS.doctor.id, replyTo: 'f0000000-0000-4000-8000-000000000001' });
    expect(screen.getByText('Réponse envoyée.')).toBeInTheDocument();
  });

  it('stagiaire : pas d’appel interne (lecture seule)', async () => {
    renderApp('/file', { user: USERS.intern, handlers: [queue] });
    await screen.findByRole('heading', { name: 'File d’attente' });
    expect(screen.queryByRole('button', { name: 'Appeler' })).not.toBeInTheDocument();
  });
});

import type { AppointmentActionPreview } from '@cura/shared';
import { screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { api } from '@/test/fixtures';
import { renderApp } from '@/test/render';

const TOKEN = 'eyJhbGciOiJIUzI1NiJ9.e30.signature-de-test-0123456789';
const future = new Date(Date.now() + 2 * 24 * 3600_000).toISOString();

const preview = (over: Partial<AppointmentActionPreview> = {}, appointment: Partial<AppointmentActionPreview['appointment']> = {}) => ({
  action: 'cancel',
  canApply: true,
  reason: null,
  ...over,
  appointment: {
    id: '11111111-1111-4111-8111-111111111111',
    status: 'scheduled',
    startsAt: future,
    patientFirstName: 'Amina',
    doctorName: 'Dr Alaoui',
    serviceLabel: 'Consultation',
    timezone: 'Africa/Casablanca',
    ...appointment,
  },
});

/** API simulée : compte les actions envoyées, vérifie le jeton transmis. */
function actionApi(body: object, result: object = { action: 'cancel', status: 'cancelled', alreadyDone: false }) {
  const calls = { get: 0, post: 0 };
  const handlers = [
    http.get(api('/appointment-actions'), ({ request }) => {
      calls.get++;
      expect(new URL(request.url).searchParams.get('token')).toBe(TOKEN);
      return HttpResponse.json(body);
    }),
    http.post(api('/appointment-actions'), async ({ request }) => {
      calls.post++;
      expect(await request.json()).toEqual({ token: TOKEN });
      return HttpResponse.json(result);
    }),
  ];
  return { calls, handlers };
}

describe('lien d’un email de rappel (sans compte)', () => {
  it('ouvrir le lien n’annule rien : récapitulatif, puis annulation sur clic uniquement', async () => {
    const { calls, handlers } = actionApi(preview());
    const { user } = renderApp(`/rendez-vous/action?token=${TOKEN}&lang=fr`, { handlers });
    expect(await screen.findByRole('heading', { name: 'Annuler votre rendez-vous' })).toBeInTheDocument();
    expect(screen.getByText('Amina')).toBeInTheDocument();
    expect(screen.getByText(/Consultation · avec Dr Alaoui/)).toBeInTheDocument();
    expect(calls.post).toBe(0); // un antivirus qui ouvre le lien ne déclenche rien

    await user.click(screen.getByRole('button', { name: 'J’annule ce rendez-vous' }));
    expect(await screen.findByText('Votre rendez-vous est annulé.')).toBeInTheDocument();
    expect(calls.post).toBe(1);
    expect(screen.queryByRole('button', { name: 'J’annule ce rendez-vous' })).not.toBeInTheDocument();
  });

  it('confirmation en darija (langue du patient dans le lien), de droite à gauche', async () => {
    const { handlers } = actionApi(preview({ action: 'confirm' }), { action: 'confirm', status: 'confirmed', alreadyDone: false });
    const { user } = renderApp(`/rendez-vous/action?token=${TOKEN}&lang=ar`, { handlers });
    expect(await screen.findByRole('heading', { name: 'أكّد الحضور ديالك' })).toBeInTheDocument();
    expect(document.documentElement.dir).toBe('rtl');
    await user.click(screen.getByRole('button', { name: 'كنأكّد الحضور ديالي' }));
    expect(await screen.findByText('شكرا، الحضور ديالك تأكّد.')).toBeInTheDocument();
  });

  it('action plus possible : raison affichée, aucun bouton', async () => {
    const { handlers } = actionApi(preview({ canApply: false, reason: 'Ce rendez-vous a été annulé.' }, { status: 'cancelled' }));
    renderApp(`/rendez-vous/action?token=${TOKEN}&lang=fr`, { handlers });
    expect(await screen.findByText('Ce rendez-vous est déjà annulé.')).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('lien expiré ou falsifié : message de l’API, rien d’autre', async () => {
    renderApp(`/rendez-vous/action?token=${TOKEN}`, {
      handlers: [
        http.get(api('/appointment-actions'), () =>
          HttpResponse.json(
            { code: 'LINK_EXPIRED', message: 'Ce lien a expiré : le rendez-vous a déjà commencé. Contactez le cabinet si besoin.' },
            { status: 410 },
          ),
        ),
      ],
    });
    expect(await screen.findByText(/Ce lien a expiré/)).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('lien incomplet (sans jeton) : explication, aucun appel', async () => {
    renderApp('/rendez-vous/action');
    expect(await screen.findByText(/Ce lien est incomplet/)).toBeInTheDocument();
  });

  it('« Gérer mes rendez-vous » renvoie vers l’application patient', async () => {
    renderApp('/rendez-vous?lang=fr');
    expect(await screen.findByRole('heading', { name: 'Vos rendez-vous' })).toBeInTheDocument();
    expect(screen.getByText(/ouvrez l’application Cura/)).toBeInTheDocument();
  });
});

import type { MedicalProfileDto, PatientDto } from '@cura/shared';
import { screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse, type RequestHandler } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import { api, page, USERS } from '@/test/fixtures';
import { renderApp } from '@/test/render';

const AMINA: PatientDto = {
  id: 'bbbbbbbb-0000-4000-8000-000000000001',
  firstName: 'Amina',
  lastName: 'Amrani',
  birthDate: '1990-04-12',
  sex: 'F',
  phone: '+212612345678',
  email: null,
  nationalId: null,
  createdAt: '2030-01-01T00:00:00Z',
};
const PROFILE: MedicalProfileDto = {
  patientId: AMINA.id,
  bloodType: 'O+',
  allergies: ['Pénicilline'],
  chronicConditions: ['Asthme'],
  currentMedications: [],
  pastSurgeries: [],
  emergencyContactName: null,
  emergencyContactPhone: null,
  notes: null,
  updatedAt: '2030-01-10T09:00:00Z',
};

const handlers = (medical: ReturnType<typeof vi.fn>, extra: RequestHandler[] = []) => [
  ...extra,
  http.get(api(`/patients/${AMINA.id}`), () => HttpResponse.json(AMINA)),
  http.get(api(`/patients/${AMINA.id}/appointments`), () => HttpResponse.json(page([]))),
  http.get(api('/appointment-types'), () => HttpResponse.json(page([]))),
  http.get(api(`/patients/${AMINA.id}/medical-profile`), medical),
];

describe('profil médical', () => {
  it('secrétariat et admin : section absente et jamais demandée à l’API', async () => {
    for (const user of [USERS.secretary, USERS.admin]) {
      const medical = vi.fn(() => HttpResponse.json(PROFILE));
      const { unmount } = renderApp(`/patients/${AMINA.id}`, { user, handlers: handlers(medical) });
      expect(await screen.findByText('Amina Amrani')).toBeInTheDocument();
      expect(screen.queryByText('Profil médical')).not.toBeInTheDocument();
      expect(medical).not.toHaveBeenCalled();
      unmount();
    }
  });

  it('médecin : voit allergies et antécédents', async () => {
    renderApp(`/patients/${AMINA.id}`, { user: USERS.doctor, handlers: handlers(vi.fn(() => HttpResponse.json(PROFILE))) });
    expect(await screen.findByText('Pénicilline')).toBeInTheDocument();
    expect(screen.getByText('Asthme')).toBeInTheDocument();
    expect(screen.getByText('O+')).toBeInTheDocument();
  });

  it('mise à jour : ajout/retrait d’éléments, contact d’urgence complet exigé (règle partagée)', async () => {
    let saved: Record<string, unknown> | undefined;
    const { user } = renderApp(`/patients/${AMINA.id}`, {
      user: USERS.doctor,
      handlers: handlers(
        vi.fn(() => HttpResponse.json(PROFILE)),
        [
          http.put(api(`/patients/${AMINA.id}/medical-profile`), async ({ request }) => {
            saved = (await request.json()) as Record<string, unknown>;
            return HttpResponse.json({ ...PROFILE, ...saved, updatedAt: '2030-01-11T09:00:00Z' });
          }),
        ],
      ),
    });
    await user.click(await screen.findByRole('button', { name: 'Mettre à jour' }));
    const dialog = await screen.findByRole('dialog');

    await user.type(within(dialog).getByLabelText('Traitements en cours'), 'Ventoline{Enter}');
    await user.type(within(dialog).getByLabelText('Allergies'), 'Arachide');
    await user.click(within(dialog).getByRole('button', { name: 'Ajouter à Allergies' }));
    await user.click(within(dialog).getByRole('button', { name: 'Retirer Pénicilline' }));

    await user.type(within(dialog).getByLabelText(/^Contact d’urgence/), 'Karim Amrani');
    await user.click(within(dialog).getByRole('button', { name: 'Enregistrer' }));
    expect(await within(dialog).findByText('Le nom et le téléphone du contact d’urgence vont ensemble')).toBeInTheDocument();
    expect(saved).toBeUndefined();

    await user.type(within(dialog).getByLabelText(/^Téléphone du contact/), '0661000000');
    await user.click(within(dialog).getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(saved).toEqual({
      bloodType: 'O+',
      allergies: ['Arachide'],
      chronicConditions: ['Asthme'],
      currentMedications: ['Ventoline'],
      pastSurgeries: [],
      emergencyContactName: 'Karim Amrani',
      emergencyContactPhone: '+212661000000',
      notes: null,
    });
    expect(await screen.findByText('Ventoline')).toBeInTheDocument();
  });
});

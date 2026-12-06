import type { HealthProfileDto, MedicalProfileDto, PatientDto } from '@cura/shared';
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
  coverage: null,
  createdAt: '2030-01-01T00:00:00Z',
};
const PROFILE: MedicalProfileDto = {
  patientId: AMINA.id,
  bloodType: 'O+',
  emergencyContactName: null,
  emergencyContactPhone: null,
  notes: null,
  updatedAt: '2030-01-10T09:00:00Z',
};
const entry = (over: Partial<HealthProfileDto['entries'][number]>) => ({
  id: 'cccccccc-0000-4000-8000-000000000001',
  kind: 'allergy' as const,
  label: 'Pénicilline',
  year: null,
  month: null,
  status: null,
  relative: null,
  detail: null,
  updatedAt: '2030-01-10T09:00:00Z',
  ...over,
});
const HEALTH: HealthProfileDto = {
  patientId: AMINA.id,
  entries: [
    entry({ detail: 'Urticaire' }),
    entry({ id: 'cccccccc-0000-4000-8000-000000000002', kind: 'condition', label: 'Asthme', status: 'active', year: 2012, month: 3 }),
    entry({ id: 'cccccccc-0000-4000-8000-000000000003', kind: 'family_history', label: 'Diabète', relative: 'mother' }),
  ],
  lifestyle: { tobacco: 'former', alcohol: null, activity: null, updatedAt: '2030-01-10T09:00:00Z' },
  measurements: [
    { id: 'dddddddd-0000-4000-8000-000000000001', measuredOn: '2030-01-05', heightCm: null, weightKg: 72.5 },
    { id: 'dddddddd-0000-4000-8000-000000000002', measuredOn: '2029-06-01', heightCm: 170, weightKg: 75 },
  ],
};

const handlers = (medical: ReturnType<typeof vi.fn>, extra: RequestHandler[] = [], health = vi.fn(() => HttpResponse.json(HEALTH))) => [
  ...extra,
  http.get(api(`/patients/${AMINA.id}/health`), health),
  http.get(api(`/patients/${AMINA.id}`), () => HttpResponse.json(AMINA)),
  http.get(api(`/patients/${AMINA.id}/appointments`), () => HttpResponse.json(page([]))),
  http.get(api('/appointment-types'), () => HttpResponse.json(page([]))),
  http.get(api(`/patients/${AMINA.id}/medical-profile`), medical),
];

describe('profil médical', () => {
  it('secrétariat et admin : section absente et jamais demandée à l’API', async () => {
    for (const user of [USERS.secretary, USERS.admin]) {
      const medical = vi.fn(() => HttpResponse.json(PROFILE));
      const health = vi.fn(() => HttpResponse.json(HEALTH));
      const { unmount } = renderApp(`/patients/${AMINA.id}`, { user, handlers: handlers(medical, [], health) });
      expect(await screen.findByText('Amina Amrani')).toBeInTheDocument();
      expect(screen.queryByText('Profil médical')).not.toBeInTheDocument();
      expect(screen.queryByText('Profil santé')).not.toBeInTheDocument();
      expect(medical).not.toHaveBeenCalled();
      expect(health).not.toHaveBeenCalled();
      unmount();
    }
  });

  it('médecin : voit allergies, antécédents (état, date), famille, habitudes, dernières mesures et IMC', async () => {
    renderApp(`/patients/${AMINA.id}`, { user: USERS.doctor, handlers: handlers(vi.fn(() => HttpResponse.json(PROFILE))) });
    expect(await screen.findByText('Pénicilline')).toBeInTheDocument();
    expect(screen.getByText('Urticaire')).toBeInTheDocument();
    const conditions = screen.getByRole('region', { name: 'Antécédents médicaux' });
    expect(within(conditions).getByText('Asthme')).toBeInTheDocument();
    expect(within(conditions).getByText('En cours')).toBeInTheDocument();
    expect(within(conditions).getByText('mars 2012')).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Antécédents familiaux' })).getByText('Mère')).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Vaccins' })).getByText('Non renseigné')).toBeInTheDocument();
    expect(screen.getByText('Ancien fumeur')).toBeInTheDocument();
    // Taille de la mesure précédente, poids de la plus récente : IMC = 72,5 / 1,7² = 25,1.
    expect(screen.getByText('170 cm')).toBeInTheDocument();
    expect(screen.getByText(/^72,5 kg/)).toBeInTheDocument();
    expect(screen.getByText('25,1')).toBeInTheDocument();
    expect(screen.getByText('O+')).toBeInTheDocument();
  });

  it('médecin : ajoute un antécédent (règles partagées : date passée) et retire une allergie après confirmation', async () => {
    let added: Record<string, unknown> | undefined;
    const removed = vi.fn(() => new HttpResponse(null, { status: 204 }));
    const { user } = renderApp(`/patients/${AMINA.id}`, {
      user: USERS.doctor,
      handlers: handlers(
        vi.fn(() => HttpResponse.json(PROFILE)),
        [
          http.post(api(`/patients/${AMINA.id}/health/entries`), async ({ request }) => {
            added = (await request.json()) as Record<string, unknown>;
            return HttpResponse.json(entry({ ...added, id: 'cccccccc-0000-4000-8000-000000000009' }), { status: 201 });
          }),
          http.delete(api(`/patients/${AMINA.id}/health/entries/:entryId`), removed),
        ],
      ),
    });
    await user.click(await screen.findByRole('button', { name: 'Ajouter un antécédent' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText(/^Intitulé/), 'Hypertension');
    await user.selectOptions(within(dialog).getByLabelText('État actuel'), 'En rémission');
    await user.type(within(dialog).getByLabelText('Année'), String(new Date().getFullYear() + 1));
    await user.click(within(dialog).getByRole('button', { name: 'Ajouter' }));
    expect(await within(dialog).findByText('La date ne peut pas être dans le futur')).toBeInTheDocument();
    expect(added).toBeUndefined();

    await user.clear(within(dialog).getByLabelText('Année'));
    await user.type(within(dialog).getByLabelText('Année'), '2020');
    await user.click(within(dialog).getByRole('button', { name: 'Ajouter' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(added).toEqual({
      kind: 'condition',
      label: 'Hypertension',
      year: 2020,
      month: null,
      status: 'remission',
      relative: null,
      detail: null,
    });

    await user.click(screen.getByRole('button', { name: 'Retirer Pénicilline' }));
    expect(removed).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Retirer' }));
    await waitFor(() => expect(removed).toHaveBeenCalledOnce());
  });

  it('profil vide : les rubriques à remplir sont affichées, avec un bouton qui dit quoi saisir', async () => {
    const empty = { ...PROFILE, bloodType: null, emergencyContactName: null, emergencyContactPhone: null, notes: null, updatedAt: null };
    const { user } = renderApp(`/patients/${AMINA.id}`, { user: USERS.doctor, handlers: handlers(vi.fn(() => HttpResponse.json(empty))) });
    expect(await screen.findByText(/Rien n’est encore renseigné/)).toBeInTheDocument();
    expect(screen.getByText('Groupe sanguin')).toBeInTheDocument();
    expect(screen.getByText('Contact d’urgence')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Renseigner le groupe sanguin et le contact d’urgence' }));
    expect(within(await screen.findByRole('dialog')).getByLabelText(/^Groupe sanguin/)).toBeInTheDocument();
  });

  it('mise à jour : contact d’urgence complet exigé (règle partagée)', async () => {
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
    await user.click(await screen.findByRole('button', { name: 'Modifier le profil médical' }));
    const dialog = await screen.findByRole('dialog');

    await user.type(within(dialog).getByLabelText(/^Contact d’urgence/), 'Karim Amrani');
    await user.click(within(dialog).getByRole('button', { name: 'Enregistrer' }));
    expect(await within(dialog).findByText('Le nom et le téléphone du contact d’urgence vont ensemble')).toBeInTheDocument();
    expect(saved).toBeUndefined();

    await user.type(within(dialog).getByLabelText(/^Téléphone du contact/), '0661000000');
    await user.click(within(dialog).getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(saved).toEqual({
      bloodType: 'O+',
      emergencyContactName: 'Karim Amrani',
      emergencyContactPhone: '+212661000000',
      notes: null,
    });
    expect(await screen.findByText(/Karim Amrani/)).toBeInTheDocument();
  });
});

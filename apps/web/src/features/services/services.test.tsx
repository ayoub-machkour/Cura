import type { AppointmentTypeDto } from '@cura/shared';
import { screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { api, DOCTOR, page, USERS } from '@/test/fixtures';
import { renderApp } from '@/test/render';

const COMMON: AppointmentTypeDto = {
  id: '33333333-3333-4333-8333-333333333333',
  code: 'CONSULT',
  label: 'Consultation',
  durationMinutes: 20,
  colorHex: '#0F766E',
  bookableOnline: true,
  defaultPriceCents: 25000,
  isActive: true,
  doctorId: null,
};
const OWN: AppointmentTypeDto = {
  ...COMMON,
  id: '55555555-5555-4555-8555-555555555555',
  code: 'ECHO',
  label: 'Échographie',
  durationMinutes: 30,
  defaultPriceCents: 40050,
  bookableOnline: false,
  doctorId: DOCTOR.id,
};

const list = () => http.get(api('/appointment-types'), () => HttpResponse.json(page([COMMON, OWN])));

describe('soins et tarifs', () => {
  it('liste avec durée, tarif en dirhams, portée et disponibilité en ligne', async () => {
    renderApp('/soins', { user: USERS.doctor, handlers: [list()] });
    const echo = await screen.findByRole('listitem', { name: 'Échographie' });
    expect(echo).toHaveTextContent('30 min');
    expect(echo).toHaveTextContent(/400,50\sMAD/);
    expect(echo).toHaveTextContent('Au cabinet uniquement');
    expect(screen.getByRole('listitem', { name: 'Consultation' })).toHaveTextContent('Commun au cabinet');
  });

  it('médecin titulaire : modifie ses soins et les motifs communs ; un remplaçant, seulement les soins du titulaire', async () => {
    const { unmount } = renderApp('/soins', { user: USERS.doctor, handlers: [list()] });
    expect(await screen.findByRole('button', { name: 'Modifier Échographie' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Modifier Consultation' })).toBeInTheDocument();
    unmount();
    renderApp('/soins', { user: { ...USERS.doctor, access: { kind: 'replacement', endsOn: '2030-08-15' } }, handlers: [list()] });
    expect(await screen.findByRole('button', { name: 'Modifier Échographie' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Modifier Consultation' })).not.toBeInTheDocument();
  });

  it('création : tarif saisi en dirhams envoyé en centimes, pas de code à saisir (généré par l’API), médecin sans choix de portée', async () => {
    let body: unknown;
    const { user } = renderApp('/soins', {
      user: USERS.doctor,
      handlers: [
        list(),
        http.post(api('/appointment-types'), async ({ request }) => {
          body = await request.json();
          return HttpResponse.json(OWN, { status: 201 });
        }),
      ],
    });
    await user.click(await screen.findByRole('button', { name: 'Nouveau soin' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).queryByRole('combobox', { name: 'Portée' })).not.toBeInTheDocument();
    expect(within(dialog).queryByLabelText(/^Code/)).not.toBeInTheDocument();
    await user.type(within(dialog).getByLabelText(/^Libellé/), 'Suivi grossesse');
    await user.clear(within(dialog).getByLabelText(/^Durée/));
    await user.type(within(dialog).getByLabelText(/^Durée/), '30');
    await user.type(within(dialog).getByLabelText(/^Tarif/), '350,50');
    await user.click(within(dialog).getByRole('button', { name: 'Créer le soin' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(body).toEqual({
      label: 'Suivi grossesse',
      durationMinutes: 30,
      colorHex: '#0f766e',
      bookableOnline: true,
      defaultPriceCents: 35050,
      doctorId: DOCTOR.id,
    });
  });

  it('règles partagées : durée multiple de 5 et montant valide exigés', async () => {
    const { user } = renderApp('/soins', { user: USERS.doctor, handlers: [list()] });
    await user.click(await screen.findByRole('button', { name: 'Nouveau soin' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText(/^Libellé/), 'Test');
    await user.clear(within(dialog).getByLabelText(/^Durée/));
    await user.type(within(dialog).getByLabelText(/^Durée/), '22');
    await user.type(within(dialog).getByLabelText(/^Tarif/), '12,345');
    await user.click(within(dialog).getByRole('button', { name: 'Créer le soin' }));
    expect(await within(dialog).findByText('Durée multiple de 5 minutes attendue')).toBeInTheDocument();
    expect(within(dialog).getByText('Montant invalide (ex. 250 ou 250,50)')).toBeInTheDocument();
    expect(within(dialog).getByLabelText(/^Tarif/)).toHaveValue('12,345');
  });

  it('nom du soin : impossible de dépasser 60 caractères (compteur), chiffres seuls refusés, rien n’est envoyé', async () => {
    let posted = false;
    const { user } = renderApp('/soins', {
      user: USERS.doctor,
      handlers: [
        list(),
        http.post(api('/appointment-types'), () => {
          posted = true;
          return HttpResponse.json(OWN, { status: 201 });
        }),
      ],
    });
    await user.click(await screen.findByRole('button', { name: 'Nouveau soin' }));
    const dialog = await screen.findByRole('dialog');
    const label = within(dialog).getByLabelText(/^Libellé/);
    expect(within(dialog).getByText('2 à 60 caractères, avec des lettres')).toBeInTheDocument();

    await user.type(label, '0'.repeat(110));
    expect(label).toHaveValue('0'.repeat(60));
    expect(within(dialog).getByText('60 / 60')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Créer le soin' }));
    expect(await within(dialog).findByText('Le nom doit contenir des lettres')).toBeInTheDocument();
    expect(posted).toBe(false);
  });

  it('nom déjà pris → message de l’API ; le soin est celui du médecin (pas de choix de portée)', async () => {
    let body: Record<string, unknown> | undefined;
    const { user } = renderApp('/soins', {
      user: USERS.doctor,
      handlers: [
        list(),
        http.post(api('/appointment-types'), async ({ request }) => {
          body = (await request.json()) as Record<string, unknown>;
          return HttpResponse.json({ code: 'LABEL_TAKEN', message: 'Un soin « Certificat médical » est déjà proposé.' }, { status: 409 });
        }),
      ],
    });
    await user.click(await screen.findByRole('button', { name: 'Nouveau soin' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText(/^Libellé/), 'Certificat médical');
    expect(within(dialog).queryByRole('combobox', { name: 'Portée' })).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Créer le soin' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('est déjà proposé');
    expect(body).toMatchObject({ doctorId: DOCTOR.id });
  });

  it('modification : désactiver un soin et changer son tarif', async () => {
    let body: unknown;
    const { user } = renderApp('/soins', {
      user: USERS.doctor,
      handlers: [
        list(),
        http.patch(api(`/appointment-types/${OWN.id}`), async ({ request }) => {
          body = await request.json();
          return HttpResponse.json(OWN);
        }),
      ],
    });
    await user.click(await screen.findByRole('button', { name: 'Modifier Échographie' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByLabelText(/^Tarif/)).toHaveValue('400,50');
    await user.clear(within(dialog).getByLabelText(/^Tarif/));
    await user.type(within(dialog).getByLabelText(/^Tarif/), '450');
    await user.click(within(dialog).getByLabelText('Actif'));
    await user.click(within(dialog).getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => expect(body).toMatchObject({ defaultPriceCents: 45000, isActive: false, label: 'Échographie' }));
  });
});

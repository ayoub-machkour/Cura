import type { LinkRequestDto, PatientDto } from '@cura/shared';
import { screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import { api, page, USERS } from '@/test/fixtures';
import { renderApp } from '@/test/render';

const person = (n: number, over: Partial<PatientDto> = {}): PatientDto => ({
  id: `bbbbbbbb-0000-4000-8000-${String(n).padStart(12, '0')}`,
  firstName: 'Amina',
  lastName: 'Amrani',
  birthDate: '1990-04-12',
  sex: 'F',
  phone: '+212612345678',
  email: null,
  nationalId: null,
  coverage: null,
  createdAt: '2030-01-01T00:00:00Z',
  ...over,
});
const APP_RECORD = person(1, { email: 'amina@mail.ma' });
const DESK_RECORD = person(2, { nationalId: 'AB123456' });
const REQUEST: LinkRequestDto = {
  id: 'dddddddd-0000-4000-8000-000000000001',
  reason: 'auto_match',
  createdAt: '2030-01-01T00:00:00Z',
  source: APP_RECORD,
  target: DESK_RECORD,
  sourceHasAccount: true,
};

describe('dossiers à rapprocher', () => {
  it('fusion après confirmation explicite, avec le bilan de ce qui a été rattaché', async () => {
    let pending = [REQUEST];
    const approve = vi.fn(() => {
      pending = [];
      return HttpResponse.json({ patient: DESK_RECORD, movedAppointments: 2 });
    });
    const { user } = renderApp('/rapprochements', {
      user: USERS.secretary,
      handlers: [
        http.get(api('/patient-link-requests'), () => HttpResponse.json(page(pending))),
        http.post(api(`/patient-link-requests/${REQUEST.id}/approve`), approve),
      ],
    });
    const row = await screen.findByRole('listitem', { name: 'Amina Amrani' });
    expect(within(row).getByText('Compte app')).toBeInTheDocument();
    await user.click(within(row).getByRole('button', { name: 'Rapprocher' }));
    expect(approve).not.toHaveBeenCalled();

    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Cette opération est définitive');
    await user.click(within(dialog).getByRole('button', { name: 'Rapprocher définitivement' }));

    expect(await screen.findByText(/Dossiers rapprochés .* \(2 rendez-vous rattaché\(s\)\)/)).toBeInTheDocument();
    expect(await screen.findByText('Aucune demande en attente')).toBeInTheDocument();
  });

  it('refus : « ce n’est pas la même personne »', async () => {
    const reject = vi.fn(() => new HttpResponse(null, { status: 204 }));
    const { user } = renderApp('/rapprochements', {
      user: USERS.secretary,
      handlers: [
        http.get(api('/patient-link-requests'), () => HttpResponse.json(page([REQUEST]))),
        http.post(api(`/patient-link-requests/${REQUEST.id}/reject`), reject),
      ],
    });
    await user.click(await screen.findByRole('button', { name: 'Ce n’est pas la même personne' }));
    await waitFor(() => expect(reject).toHaveBeenCalledOnce());
  });

  it('demande déjà traitée par un collègue → message clair', async () => {
    const { user } = renderApp('/rapprochements', {
      user: USERS.secretary,
      handlers: [
        http.get(api('/patient-link-requests'), () => HttpResponse.json(page([REQUEST]))),
        http.post(api(`/patient-link-requests/${REQUEST.id}/approve`), () =>
          HttpResponse.json({ code: 'ALREADY_DECIDED', message: 'Cette demande a déjà été traitée.' }, { status: 409 }),
        ),
      ],
    });
    await user.click(await screen.findByRole('button', { name: 'Rapprocher' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Rapprocher définitivement' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Cette demande a déjà été traitée.');
  });
});

describe('signaler un doublon depuis un dossier', () => {
  it('choisit le dossier à conserver et crée la demande ; impossible de choisir le dossier lui-même', async () => {
    let body: unknown;
    const { user } = renderApp(`/patients/${APP_RECORD.id}`, {
      user: USERS.secretary,
      handlers: [
        http.get(api(`/patients/${APP_RECORD.id}`), () => HttpResponse.json(APP_RECORD)),
        http.get(api(`/patients/${APP_RECORD.id}/appointments`), () => HttpResponse.json(page([]))),
        http.get(api('/appointment-types'), () => HttpResponse.json(page([]))),
        http.get(api('/patients'), () => HttpResponse.json(page([APP_RECORD, DESK_RECORD]))),
        http.post(api(`/patients/${APP_RECORD.id}/link-requests`), async ({ request }) => {
          body = await request.json();
          return HttpResponse.json({ id: 'x' }, { status: 201 });
        }),
      ],
    });
    await user.click(await screen.findByRole('button', { name: 'Signaler un doublon' }));
    let dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByRole('textbox', { name: 'Rechercher un patient' }), 'amrani');
    const results = await within(dialog).findAllByRole('button', { name: /Amina Amrani/ });

    await user.click(results[0]!); // le dossier lui-même
    expect(within(dialog).getByText('Choisissez un autre dossier que celui-ci.')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Créer la demande' })).toBeDisabled();

    await user.click(within(dialog).getByRole('button', { name: 'Changer' }));
    dialog = screen.getByRole('dialog');
    await user.type(within(dialog).getByRole('textbox', { name: 'Rechercher un patient' }), 'amrani');
    await user.click((await within(dialog).findAllByRole('button', { name: /Amina Amrani/ }))[1]!);
    await user.click(within(dialog).getByRole('button', { name: 'Créer la demande' }));

    expect(await screen.findByText(/Demande créée/)).toBeInTheDocument();
    expect(body).toEqual({ targetPatientId: DESK_RECORD.id });
  });
});

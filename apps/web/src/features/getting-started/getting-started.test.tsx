import { screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it } from 'vitest';
import { api, DOCTOR, page, USERS } from '@/test/fixtures';
import { renderApp } from '@/test/render';

const PROFILE = {
  doctorId: DOCTOR.id,
  firstName: DOCTOR.firstName,
  lastName: DOCTOR.lastName,
  specialty: DOCTOR.specialty,
  bio: null,
  languages: [],
  insurances: [],
  credentials: [],
  cabinet: { address: null, city: null, accessInfo: null, phone: null, location: null },
  updatedAt: null,
};
const TYPE = {
  id: '33333333-3333-4333-8333-333333333333',
  code: 'CONSULT',
  label: 'Consultation',
  durationMinutes: 20,
  colorHex: '#0F766E',
  bookableOnline: true,
  defaultPriceCents: 25000,
  isActive: true,
  doctorId: DOCTOR.id,
};
const SLOT = { id: '44444444-4444-4444-8444-444444444444', startsAt: '2030-07-30T09:00:00Z', endsAt: '2030-07-30T09:20:00Z' };
const SECRETARY = {
  userId: 'aaaaaaaa-0000-4000-8000-000000000009',
  email: 'accueil@cabinet.ma',
  firstName: 'Salma',
  lastName: 'Idrissi',
  isActive: true,
};

/** Un cabinet tout juste installé (rien de fait), ou tout prêt. */
const practice = (ready: boolean) => [
  http.get(api(`/public/doctors/${DOCTOR.id}/profile`), () =>
    HttpResponse.json(ready ? { ...PROFILE, updatedAt: '2030-07-01T10:00:00Z' } : PROFILE),
  ),
  http.get(api('/appointment-types'), () => HttpResponse.json(page(ready ? [TYPE] : []))),
  http.get(api(`/doctors/${DOCTOR.id}/slots`), () => HttpResponse.json(page(ready ? [SLOT] : []))),
  http.get(api('/team'), () => HttpResponse.json({ titular: null, accesses: [], secretaries: ready ? [SECRETARY] : [] })),
];

const step = (name: string) => screen.findByRole('listitem', { name });

describe('premiers pas du médecin', () => {
  beforeEach(() => localStorage.clear());

  it('cabinet tout juste installé : chaque étape est « À faire », avec un bouton qui dit ce qu’il fait', async () => {
    renderApp('/premiers-pas', { user: USERS.doctor, handlers: practice(false) });

    const profile = await step('Votre profil et l’adresse du cabinet');
    expect(await within(profile).findByText('À faire')).toBeInTheDocument();
    expect(within(profile).getByRole('button', { name: 'Compléter mon profil et l’adresse du cabinet' })).toBeInTheDocument();
    const services = await step('Les soins et leurs tarifs');
    expect(await within(services).findByRole('button', { name: 'Créer les soins et leurs tarifs' })).toBeInTheDocument();
    const slots = await step('Vos horaires de consultation');
    expect(await within(slots).findByRole('button', { name: 'Ouvrir mes créneaux de consultation' })).toBeInTheDocument();
    const secretary = await step('Votre secrétaire');
    expect(await within(secretary).findByText('Facultatif')).toBeInTheDocument();
    expect(within(secretary).getByRole('button', { name: 'Ajouter ma secrétaire' })).toBeInTheDocument();
    expect(within(secretary).getByText(/Sans secrétaire, vous faites l’accueil vous-même/)).toBeInTheDocument();
    expect(screen.getByText('0 étape(s) faite(s) sur 5')).toBeInTheDocument();
    expect(screen.queryByText(/Tout est prêt/)).not.toBeInTheDocument();
  });

  it('les étapes se cochent d’elles-mêmes ; les jours fériés se confirment ; tout prêt → ouvrir la file', async () => {
    const { user } = renderApp('/premiers-pas', { user: USERS.doctor, handlers: practice(true) });

    const services = await step('Les soins et leurs tarifs');
    expect(await within(services).findByText('1 soin(s) actif(s).')).toBeInTheDocument();
    expect(within(services).getByRole('button', { name: 'Modifier les soins et tarifs' })).toBeInTheDocument();
    expect(await screen.findByText('4 étape(s) faite(s) sur 5')).toBeInTheDocument();

    const closures = await step('Jours fériés et congés');
    await user.click(within(closures).getByRole('button', { name: 'J’ai vérifié les jours fériés' }));
    expect(await screen.findByText('5 étape(s) faite(s) sur 5')).toBeInTheDocument();
    expect(screen.getByText('Tout est prêt : les patients peuvent réserver et l’accueil peut travailler.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Ouvrir la file d’attente du jour' })).toBeInTheDocument();
    // Les 5 étapes faites : l'entrée quitte le menu.
    await waitFor(() => expect(screen.queryByRole('link', { name: 'Premiers pas' })).not.toBeInTheDocument());
  });

  it('sans secrétaire : « Je travaille sans secrétaire » fait l’étape ; réversible', async () => {
    const { user } = renderApp('/premiers-pas', { user: USERS.doctor, handlers: practice(false) });
    expect(await screen.findByRole('link', { name: 'Premiers pas' })).toBeInTheDocument();
    const secretary = await step('Votre secrétaire');
    await user.click(await within(secretary).findByRole('button', { name: 'Je travaille sans secrétaire' }));
    expect(await within(secretary).findByText('Fait')).toBeInTheDocument();
    expect(within(secretary).getByText(/Vous faites l’accueil vous-même/)).toBeInTheDocument();
    expect(screen.getByText('1 étape(s) faite(s) sur 5')).toBeInTheDocument();
    await user.click(within(secretary).getByRole('button', { name: 'Finalement, je vais ajouter une secrétaire' }));
    expect(await screen.findByText('0 étape(s) faite(s) sur 5')).toBeInTheDocument();
  });

  it('le bouton d’une étape ouvre la bonne page', async () => {
    const { user } = renderApp('/premiers-pas', { user: USERS.doctor, handlers: practice(true) });
    const secretary = await step('Votre secrétaire');
    await user.click(await within(secretary).findByRole('button', { name: 'Gérer l’équipe' }));
    expect(await screen.findByRole('heading', { name: 'Équipe', level: 1 })).toBeInTheDocument();
  });
});

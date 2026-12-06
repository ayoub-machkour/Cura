import type { DoctorProfileDto } from '@cura/shared';
import { screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import { api, DOCTOR, USERS } from '@/test/fixtures';
import { renderApp } from '@/test/render';

const EMPTY: DoctorProfileDto = {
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

function profileApi(initial: DoctorProfileDto = EMPTY) {
  const sent: unknown[] = [];
  const handlers = [
    http.get(api(`/public/doctors/${DOCTOR.id}/profile`), () => HttpResponse.json(initial)),
    http.put(api(`/doctors/${DOCTOR.id}/profile`), async ({ request }) => {
      const body = (await request.json()) as Omit<DoctorProfileDto, 'doctorId'>;
      sent.push(body);
      return HttpResponse.json({ ...initial, ...body, updatedAt: '2030-06-20T10:00:00Z' });
    }),
  ];
  return { sent, handlers };
}

describe('profil et cabinet (présentation lue par les patients)', () => {
  it('le médecin remplit présentation, langues, couvertures, un diplôme et colle le lien Google Maps du cabinet', async () => {
    const { sent, handlers } = profileApi();
    const { user } = renderApp('/profil-medecin', { user: USERS.doctor, handlers });
    await screen.findByRole('heading', { name: 'Profil et cabinet' });

    await user.type(screen.getByLabelText('Présentation courte'), 'Médecine générale, suivi des enfants.');
    await user.click(screen.getByRole('checkbox', { name: 'Arabe / darija' }));
    await user.click(screen.getByRole('checkbox', { name: 'Français' }));
    await user.click(screen.getByRole('checkbox', { name: 'CNOPS' }));

    await user.click(screen.getByRole('button', { name: 'Ajouter un diplôme' }));
    await user.type(screen.getByRole('textbox', { name: /^Diplôme/ }), 'Doctorat en médecine');
    await user.type(screen.getByRole('textbox', { name: 'Établissement' }), 'Faculté de médecine de Rabat');
    await user.type(screen.getByRole('spinbutton', { name: 'Année d’obtention' }), '2008');

    await user.type(screen.getByLabelText('Adresse'), '12 boulevard Zerktouni');
    await user.type(screen.getByLabelText('Ville'), 'Casablanca');
    await user.type(screen.getByLabelText('Téléphone du cabinet'), '05 22 12 34 56');
    // Lien Google Maps collé : la position exacte est lue, à vérifier d'un clic.
    await user.click(screen.getByLabelText('Lien Google Maps ou coordonnées'));
    await user.paste('https://www.google.com/maps/place/Cabinet/@33.57,-7.58,17z/data=!3m1!4b1!8m2!3d33.573109!4d-7.589843');
    expect(await screen.findByText('Position enregistrée')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Vérifier sur Google Maps/ })).toHaveAttribute(
      'href',
      'https://www.google.com/maps/search/?api=1&query=33.573109,-7.589843',
    );

    await user.click(screen.getByRole('button', { name: 'Enregistrer le profil' }));
    expect(await screen.findByText(/Profil enregistré/)).toBeInTheDocument();
    expect(sent).toEqual([
      {
        bio: 'Médecine générale, suivi des enfants.',
        languages: ['ar', 'fr'],
        insurances: ['cnops'],
        credentials: [
          { kind: 'diploma', title: 'Doctorat en médecine', institution: 'Faculté de médecine de Rabat', startYear: 2008, endYear: null },
        ],
        cabinet: {
          address: '12 boulevard Zerktouni',
          city: 'Casablanca',
          accessInfo: null,
          phone: '+212522123456',
          location: { latitude: 33.573109, longitude: -7.589843 },
        },
      },
    ]);
  });

  it('lien « Partager » de Google Maps (lien court) : position lue par l’API', async () => {
    const { handlers } = profileApi();
    const asked: unknown[] = [];
    const { user } = renderApp('/profil-medecin', {
      user: USERS.doctor,
      handlers: [
        ...handlers,
        http.post(api('/doctors/location-from-link'), async ({ request }) => {
          const body = (await request.json()) as { url: string };
          asked.push(body);
          return HttpResponse.json({
            location: body.url.endsWith('SUj25bEKGdRrr2oR7') ? { latitude: 30.420914, longitude: -9.55912 } : null,
          });
        }),
      ],
    });
    const input = await screen.findByLabelText('Lien Google Maps ou coordonnées');
    await user.click(input);
    await user.paste('https://maps.app.goo.gl/SUj25bEKGdRrr2oR7');
    expect(await screen.findByText('Position enregistrée')).toBeInTheDocument();
    expect(screen.getByText('30.420914, -9.559120')).toBeInTheDocument();
    expect(asked).toEqual([{ url: 'https://maps.app.goo.gl/SUj25bEKGdRrr2oR7' }]);

    await user.click(screen.getByRole('button', { name: 'Retirer la position' }));
    await user.click(input);
    await user.paste('https://maps.app.goo.gl/autre');
    expect(await screen.findByText(/Position introuvable dans ce lien/)).toBeInTheDocument();
    expect(screen.getByText(/Pas encore de position/)).toBeInTheDocument();
  });

  it('lien de la recherche Google (share.google) : explication, sans appel à l’API', async () => {
    const { handlers } = profileApi();
    const { user } = renderApp('/profil-medecin', { user: USERS.doctor, handlers });
    const input = await screen.findByLabelText('Lien Google Maps ou coordonnées');
    await user.click(input);
    await user.paste('https://share.google/rRhYbT3JenVRcxHRa');
    expect(screen.getByText(/Ce lien vient de la recherche Google et ne contient pas la position/)).toBeInTheDocument();
    expect(screen.getByText(/Pas encore de position/)).toBeInTheDocument();
  });

  it('position actuelle : refusée si imprécise (ordinateur), acceptée si précise (téléphone au cabinet)', async () => {
    let accuracy = 1500;
    const getCurrentPosition = vi.fn((ok: PositionCallback) =>
      ok({ coords: { latitude: 30.4209141, longitude: -9.5591199, accuracy } } as GeolocationPosition),
    );
    vi.stubGlobal('isSecureContext', true);
    Object.defineProperty(navigator, 'geolocation', { value: { getCurrentPosition }, configurable: true });
    try {
      const { handlers } = profileApi();
      const { user } = renderApp('/profil-medecin', { user: USERS.doctor, handlers });
      await user.click(await screen.findByRole('button', { name: 'Utiliser ma position actuelle' }));
      expect(await screen.findByText(/Position trop imprécise \(à 1500 m près\)/)).toBeInTheDocument();
      expect(screen.getByText(/Pas encore de position/)).toBeInTheDocument();
      accuracy = 12;
      await user.click(screen.getByRole('button', { name: 'Utiliser ma position actuelle' }));
      expect(await screen.findByText('Position enregistrée')).toBeInTheDocument();
      expect(screen.getByText('30.420914, -9.559120')).toBeInTheDocument();
    } finally {
      vi.unstubAllGlobals();
      Reflect.deleteProperty(navigator, 'geolocation');
    }
  });

  it('texte sans position : explication, rien d’enregistré ; coordonnées acceptées', async () => {
    const { handlers } = profileApi();
    const { user } = renderApp('/profil-medecin', { user: USERS.doctor, handlers });
    const input = await screen.findByLabelText('Lien Google Maps ou coordonnées');
    await user.click(input);
    await user.paste('Cabinet du docteur');
    expect(screen.getByText(/Position introuvable dans ce texte/)).toBeInTheDocument();
    expect(screen.getByText(/Pas encore de position/)).toBeInTheDocument();
    // Coordonnées copiées depuis Google Maps (clic droit) : acceptées.
    await user.clear(input);
    await user.paste('33.57310, -7.58984');
    expect(await screen.findByText('Position enregistrée')).toBeInTheDocument();
  });

  it('années dans le futur ou trop anciennes, textes sans lettres : refusés avant l’envoi', async () => {
    const { sent, handlers } = profileApi();
    const { user } = renderApp('/profil-medecin', { user: USERS.doctor, handlers });
    await user.click(await screen.findByRole('button', { name: 'Ajouter une expérience' }));
    await user.type(screen.getByRole('textbox', { name: /^Poste/ }), '1234');
    await user.type(screen.getByRole('spinbutton', { name: 'De' }), '2080');
    await user.type(screen.getByRole('spinbutton', { name: /^À/ }), '2099');
    await user.click(screen.getByRole('button', { name: 'Ajouter un diplôme' }));
    await user.type(screen.getByRole('textbox', { name: /^Diplôme/ }), 'Doctorat en médecine');
    await user.type(screen.getByRole('spinbutton', { name: 'Année d’obtention' }), '1111');
    await user.type(screen.getByLabelText('Ville'), '75000');

    await user.click(screen.getByRole('button', { name: 'Enregistrer le profil' }));
    const year = new Date().getFullYear();
    expect(await screen.findAllByText(`Année dans le futur (${year} au plus tard)`)).toHaveLength(2);
    expect(screen.getByText('Année trop ancienne (1950 au plus tôt)')).toBeInTheDocument();
    expect(screen.getAllByText('Écrivez un texte (des lettres)')).toHaveLength(2);
    expect(sent).toEqual([]);
  });

  it('profil existant : parcours dans l’ordre, retirer un élément et la position', async () => {
    const { sent, handlers } = profileApi({
      ...EMPTY,
      credentials: [
        { kind: 'diploma', title: 'Doctorat en médecine', institution: null, startYear: 2008, endYear: null },
        { kind: 'experience', title: 'Médecin urgentiste', institution: 'CHU Ibn Rochd', startYear: 2009, endYear: 2014 },
      ],
      cabinet: { ...EMPTY.cabinet, location: { latitude: 33.5, longitude: -7.5 } },
      updatedAt: '2030-01-01T00:00:00Z',
    });
    const { user } = renderApp('/profil-medecin', { user: USERS.doctor, handlers });
    const items = await screen.findAllByRole('listitem');
    expect(within(items[0]!).getByDisplayValue('Doctorat en médecine')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Retirer (1)' }));
    await user.click(screen.getByRole('button', { name: 'Retirer la position' }));
    await user.click(screen.getByRole('button', { name: 'Enregistrer le profil' }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({
      credentials: [{ kind: 'experience', title: 'Médecin urgentiste', startYear: 2009, endYear: 2014 }],
      cabinet: { location: null },
    });
  });

  it('secrétariat : pas d’accès à la page (menu et route)', async () => {
    renderApp('/profil-medecin', { user: USERS.secretary });
    expect(await screen.findByText('Accès réservé')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Profil et cabinet' })).not.toBeInTheDocument();
  });
});

import type { CashDayDto, InvoiceDto, PatientDto } from '@cura/shared';
import { screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { api, DOCTOR, page, USERS } from '@/test/fixtures';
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
const TYPE_ID = 'ffffffff-0000-4000-8000-000000000001';
const APPT_ID = 'eeeeeeee-0000-4000-8000-000000000001';

const DAY: CashDayDto = {
  doctorId: DOCTOR.id,
  date: '2030-03-12',
  timezone: 'UTC',
  currency: 'MAD',
  collected: { totalCents: 45000, count: 2, byMethod: { cash: 30000, card: 15000, check: 0, transfer: 0 } },
  billed: { count: 3, totalCents: 70000, dueCents: 25000, free: 1 },
  toBill: [
    {
      appointmentId: APPT_ID,
      patient: { id: AMINA.id, firstName: 'Amina', lastName: 'Amrani' },
      startsAt: '2030-03-12T09:00:00Z',
      status: 'completed',
      appointmentTypeId: TYPE_ID,
      typeLabel: 'Consultation',
      priceCents: 25000,
    },
  ],
  payments: [],
  invoices: [],
};

const INVOICE: InvoiceDto = {
  id: 'abababab-0000-4000-8000-000000000001',
  number: '2030-000007',
  patient: { id: AMINA.id, firstName: 'Amina', lastName: 'Amrani' },
  doctor: { id: DOCTOR.id, name: 'Karim Alaoui' },
  appointment: null,
  status: 'partially_paid',
  currency: 'MAD',
  totalCents: 40000,
  paidCents: 10000,
  dueCents: 30000,
  isFree: false,
  note: null,
  issuedAt: '2030-03-10T10:00:00Z',
  createdBy: 'Salma Idrissi',
  items: [
    { label: 'Consultation', quantity: 1, unitPriceCents: 25000, lineTotalCents: 25000 },
    { label: 'ECG', quantity: 1, unitPriceCents: 15000, lineTotalCents: 15000 },
  ],
  payments: [
    {
      id: 'cdcdcdcd-0000-4000-8000-000000000001',
      amountCents: 10000,
      method: 'cash',
      paidAt: '2030-03-10T10:05:00Z',
      receivedBy: 'Salma Idrissi',
      cancelled: null,
      canCancel: true,
    },
  ],
  voided: null,
  canVoid: false,
};

const cashHandlers = (day: CashDayDto = DAY, outstanding: InvoiceDto[] = []) => [
  http.get(api('/billing/day'), () => HttpResponse.json(day)),
  http.get(api('/billing/outstanding'), () => HttpResponse.json(page(outstanding))),
];
const money = (s: string) => s.replace(/\s/g, ' ');

describe('caisse du jour', () => {
  it('accueil : les visites dont le médecin n’a pas indiqué les actes attendent, sans bouton pour les saisir', async () => {
    renderApp('/caisse', { user: USERS.secretary, handlers: cashHandlers() });
    const waiting = await screen.findByRole('heading', { name: 'En attente des actes du médecin' });
    expect(waiting).toBeInTheDocument();
    expect(await screen.findByText('En attente du médecin')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Indiquer les actes/ })).not.toBeInTheDocument();
    // Les totaux de la journée sont pour le médecin : l'accueil encaisse, sans ces chiffres.
    expect(screen.queryByRole('region', { name: 'Encaissé ce jour' })).not.toBeInTheDocument();
  });

  it('accueil : notes du jour, le dernier patient en haut, réglées visibles ; recherche par nom', async () => {
    const note = (n: number, first: string, last: string, over: Partial<InvoiceDto> = {}): InvoiceDto => ({
      ...INVOICE,
      id: `abababab-0000-4000-8000-00000000010${n}`,
      number: `2030-00010${n}`,
      patient: { id: `bbbbbbbb-0000-4000-8000-00000000010${n}`, firstName: first, lastName: last },
      issuedAt: `2030-03-12T1${n}:00:00Z`,
      payments: [],
      ...over,
    });
    // L'API renvoie la plus récente d'abord.
    const invoices = [
      note(3, 'Leila', 'Berrada', { status: 'paid', paidCents: 40000, dueCents: 0 }),
      note(2, 'Omar', 'Tazi', { status: 'issued', paidCents: 0, dueCents: 40000 }),
      note(1, 'Driss', 'Fassi', { status: 'partially_paid', paidCents: 10000, dueCents: 30000 }),
    ];
    const queries: string[] = [];
    const { user } = renderApp('/caisse', {
      user: USERS.secretary,
      handlers: [
        http.get(api('/billing/day'), () => HttpResponse.json({ ...DAY, toBill: [], invoices })),
        http.get(api('/billing/outstanding'), ({ request }) => {
          const q = new URL(request.url).searchParams.get('q');
          queries.push(q ?? '');
          // Une note du jour renvoyée aussi par les restes : affichée une seule fois.
          return HttpResponse.json(page(q ? [] : [invoices[1]!, INVOICE]));
        }),
      ],
    });
    expect(await screen.findByRole('heading', { name: 'Notes du jour' })).toBeInTheDocument();
    expect(await screen.findByText('2 à encaisser · 1 réglée')).toBeInTheDocument();
    const items = screen
      .getAllByRole('listitem')
      .map((li) => li.getAttribute('aria-label'))
      .filter(Boolean);
    expect(items).toEqual([
      'Leila Berrada · Note n° 2030-000103',
      'Omar Tazi · Note n° 2030-000102',
      'Driss Fassi · Note n° 2030-000101',
      'Amina Amrani · Note n° 2030-000007',
    ]);
    // Réglée : visible, en vert, sans bouton d'encaissement.
    const leila = screen.getByRole('listitem', { name: 'Leila Berrada · Note n° 2030-000103' });
    expect(within(leila).getByText('Payée')).toBeInTheDocument();
    expect(leila.className).toContain('border-success');
    expect(within(leila).queryByRole('button', { name: /^Encaisser/ })).not.toBeInTheDocument();
    expect(screen.getByRole('listitem', { name: 'Omar Tazi · Note n° 2030-000102' }).className).toContain('border-warning');

    await user.type(screen.getByRole('searchbox', { name: 'Rechercher un patient ou un n° de note' }), 'tazi');
    await waitFor(() => expect(screen.queryByRole('listitem', { name: /^Leila Berrada/ })).not.toBeInTheDocument());
    expect(screen.getByRole('listitem', { name: 'Omar Tazi · Note n° 2030-000102' })).toBeInTheDocument();
    await waitFor(() => expect(queries).toContain('tazi'));
    expect(await screen.findByText('Aucun résultat pour « tazi ».')).toBeInTheDocument();
  });

  it('médecin : résumé du jour, puis il indique les actes ; payé en partie directement (reste suivi)', async () => {
    let sent: unknown;
    const { user } = renderApp('/caisse', {
      user: USERS.doctor,
      handlers: [
        ...cashHandlers(),
        http.post(api(`/patients/${AMINA.id}/invoices`), async ({ request }) => {
          sent = await request.json();
          return HttpResponse.json({ ...INVOICE, appointment: { id: APPT_ID, startsAt: '2030-03-12T09:00:00Z' } }, { status: 201 });
        }),
      ],
    });
    expect(await screen.findByRole('heading', { name: 'Caisse', level: 1 })).toBeInTheDocument();
    const tiles = await screen.findByRole('region', { name: 'Encaissé ce jour' });
    expect(money(tiles.textContent!)).toContain('450,00 MAD');
    expect(tiles.textContent).toContain('2 paiements');
    expect(money(screen.getByText(/^Par moyen de paiement/).textContent!)).toContain('Espèces 300,00 MAD · Carte 150,00 MAD');

    await user.click(screen.getByRole('button', { name: 'Indiquer les actes de Amina Amrani' }));
    const dialog = await screen.findByRole('dialog', { name: 'Actes réalisés' });
    expect(within(dialog).getByRole('radio', { name: 'Rien : l’accueil encaissera' })).toBeChecked();
    expect(within(dialog).getByLabelText(/^Acte ou soin 1/)).toHaveValue('Consultation');
    expect(within(dialog).getByLabelText(/^Prix/)).toHaveValue('250,00');
    await user.click(within(dialog).getByRole('radio', { name: 'Une partie' }));
    await user.type(within(dialog).getByLabelText(/^Montant reçu/), '100');
    expect(money(within(dialog).getByText(/^Restera à encaisser/).textContent!)).toBe('Restera à encaisser : 150,00 MAD');
    await user.selectOptions(within(dialog).getByLabelText('Moyen de paiement'), 'Carte');
    await user.click(within(dialog).getByRole('button', { name: 'Enregistrer les actes' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(sent).toEqual({
      appointmentId: APPT_ID,
      items: [{ label: 'Consultation', quantity: 1, unitPriceCents: 25000, appointmentTypeId: TYPE_ID }],
      payment: { amountCents: 10000, method: 'card' },
    });
  });

  it('visite gratuite : motif obligatoire, prix à 0, aucun paiement envoyé', async () => {
    let sent: unknown;
    const { user } = renderApp('/caisse', {
      user: USERS.doctor,
      handlers: [
        ...cashHandlers(),
        http.post(api(`/patients/${AMINA.id}/invoices`), async ({ request }) => {
          sent = await request.json();
          return HttpResponse.json({ ...INVOICE, status: 'paid', totalCents: 0, paidCents: 0, dueCents: 0, isFree: true }, { status: 201 });
        }),
      ],
    });
    await user.click(await screen.findByRole('button', { name: 'Indiquer les actes de Amina Amrani' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('checkbox', { name: /Visite gratuite/ }));
    expect(within(dialog).queryByRole('radio')).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Enregistrer les actes' }));
    expect(await within(dialog).findByText('Obligatoire')).toBeInTheDocument();
    expect(sent).toBeUndefined();

    await user.type(within(dialog).getByLabelText(/^Motif de la gratuité/), 'Contrôle après traitement');
    await user.click(within(dialog).getByRole('button', { name: 'Enregistrer les actes' }));
    await waitFor(() => expect(sent).toBeDefined());
    expect(sent).toEqual({
      appointmentId: APPT_ID,
      items: [{ label: 'Consultation', quantity: 1, unitPriceCents: 0, appointmentTypeId: TYPE_ID }],
      note: 'Contrôle après traitement',
    });
  });

  it('restes à payer : « Encaisser le reste », montant proposé = ce qui reste dû', async () => {
    let sent: unknown;
    const { user } = renderApp('/caisse', {
      user: USERS.secretary,
      handlers: [
        ...cashHandlers({ ...DAY, toBill: [] }, [INVOICE]),
        http.post(api(`/patients/${AMINA.id}/invoices/${INVOICE.id}/payments`), async ({ request }) => {
          sent = await request.json();
          return HttpResponse.json({ ...INVOICE, status: 'paid', paidCents: 40000, dueCents: 0 }, { status: 201 });
        }),
      ],
    });
    // Rien en attente du médecin : la carte n'encombre pas l'accueil.
    expect(await screen.findByRole('heading', { name: 'Restes des autres jours' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'En attente des actes du médecin' })).not.toBeInTheDocument();
    const note = await screen.findByRole('listitem', { name: 'Amina Amrani · Note n° 2030-000007' });
    expect(money(note.textContent!)).toContain('Reste à encaisser 300,00 MAD');
    await user.click(within(note).getByRole('button', { name: 'Encaisser le reste de Amina Amrani' }));
    const dialog = await screen.findByRole('dialog', { name: 'Encaisser un paiement' });
    expect(within(dialog).getByLabelText(/^Montant reçu/)).toHaveValue('300,00');
    await user.click(within(dialog).getByRole('button', { name: 'Enregistrer le paiement' }));
    await waitFor(() => expect(sent).toEqual({ amountCents: 30000, method: 'cash' }));
  });
});

describe('paiements dans le dossier', () => {
  const patientHandlers = (invoices: InvoiceDto[]) => [
    http.get(api(`/patients/${AMINA.id}`), () => HttpResponse.json(AMINA)),
    http.get(api(`/patients/${AMINA.id}/appointments`), () => HttpResponse.json(page([]))),
    http.get(api(`/patients/${AMINA.id}/invoices`), () => HttpResponse.json(page(invoices))),
    http.get(api(`/patients/${AMINA.id}/medical-profile`), () =>
      HttpResponse.json({
        patientId: AMINA.id,
        bloodType: null,
        emergencyContactName: null,
        emergencyContactPhone: null,
        notes: null,
        updatedAt: null,
      }),
    ),
  ];

  it('secrétariat : la note, ses paiements ; annuler un paiement avec un motif', async () => {
    let reason: unknown;
    const { user } = renderApp(`/patients/${AMINA.id}`, {
      user: USERS.secretary,
      handlers: [
        ...patientHandlers([INVOICE]),
        http.post(api(`/patients/${AMINA.id}/invoices/${INVOICE.id}/payments/:paymentId/cancel`), async ({ request }) => {
          reason = await request.json();
          return HttpResponse.json({ ...INVOICE, status: 'issued', paidCents: 0, dueCents: 40000 });
        }),
      ],
    });
    const note = await screen.findByRole('listitem', { name: 'Note n° 2030-000007' });
    expect(within(note).getByText('Payée en partie')).toBeInTheDocument();
    expect(within(note).getByText('Consultation · ECG')).toBeInTheDocument();
    // Les actes sont décidés par le médecin : l'accueil n'en ajoute pas.
    expect(screen.queryByRole('button', { name: 'Indiquer un acte sans rendez-vous' })).not.toBeInTheDocument();
    expect(money(within(note).getByText(/reçu par Salma Idrissi/).textContent!)).toContain('100,00 MAD · Espèces');

    await user.click(within(note).getByRole('button', { name: /^Annuler le paiement de 100,00/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Annuler un paiement' });
    await user.type(within(dialog).getByLabelText(/^Motif/), 'Erreur de saisie');
    await user.click(within(dialog).getByRole('button', { name: 'Annuler le paiement' }));
    await waitFor(() => expect(reason).toEqual({ reason: 'Erreur de saisie' }));
  });

  it('stagiaire : aucune information de paiement', async () => {
    renderApp(`/patients/${AMINA.id}`, { user: USERS.intern, handlers: patientHandlers([INVOICE]) });
    expect(await screen.findByText('Amina Amrani')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Paiements' })).not.toBeInTheDocument();
    expect(screen.queryByText('Note n° 2030-000007')).not.toBeInTheDocument();
  });
});

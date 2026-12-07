import type { LetterheadDto, MedicalDocumentDto, PatientDto } from '@cura/shared';
import { screen, waitFor, within, fireEvent } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { afterEach, describe, expect, it, vi } from 'vitest';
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

const LETTERHEAD: LetterheadDto = {
  doctorId: DOCTOR.id,
  firstName: DOCTOR.firstName,
  lastName: DOCTOR.lastName,
  specialty: DOCTOR.specialty,
  registrationNumber: DOCTOR.registrationNumber,
  cabinet: { address: '12 rue des Orangers', city: 'Rabat', phone: '+212537000000' },
  titleLines: 'Lauréat de la Faculté de médecine de Rabat',
  arabicLines: null,
  inpe: null,
  footer: null,
  paperSize: 'A5',
  hasLogo: false,
  hasStamp: false,
  hasSignature: false,
  updatedAt: null,
};

const PRESCRIPTION: MedicalDocumentDto = {
  id: 'dddddddd-0000-4000-8000-000000000001',
  patientId: AMINA.id,
  doctorId: DOCTOR.id,
  consultationId: null,
  kind: 'prescription',
  issuedOn: '2030-03-12',
  sharedWithPatient: true,
  patient: { firstName: 'Amina', lastName: 'Amrani', birthDate: '1990-04-12', sex: 'F' },
  author: { name: 'Karim Alaoui', asReplacement: false },
  cancelled: null,
  canCancel: true,
  verificationCode: 'ABCDEFGHJKMNPQRS',
  createdAt: '2030-03-12T09:30:00Z',
  content: {
    items: [
      { medication: 'Amoxicilline', dosage: '1 g', instructions: '1 comprimé matin et soir', duration: '7 jours' },
      { medication: 'Paracétamol', dosage: '1 g', instructions: 'Si fièvre', duration: null },
    ],
    notes: null,
  },
};

const base = [
  http.get(api(`/patients/${AMINA.id}`), () => HttpResponse.json(AMINA)),
  http.get(api(`/patients/${AMINA.id}/appointments`), () => HttpResponse.json(page([]))),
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
  http.get(api(`/doctors/${DOCTOR.id}/letterhead`), () => HttpResponse.json(LETTERHEAD)),
  http.get(api(`/patients/${AMINA.id}/health`), () => HttpResponse.json(health([]))),
];

const health = (allergies: string[]) => ({
  patientId: AMINA.id,
  entries: allergies.map((label, i) => ({
    id: `00000000-0000-4000-8000-00000000000${i}`,
    kind: 'allergy',
    label,
    year: null,
    month: null,
    status: null,
    relative: null,
    detail: null,
    updatedAt: '2030-01-01T00:00:00.000Z',
  })),
  lifestyle: { tobacco: null, alcohol: null, activity: null, updatedAt: null },
  measurements: [],
});
const list = (docs: MedicalDocumentDto[]) => http.get(api(`/patients/${AMINA.id}/medical-documents`), () => HttpResponse.json(page(docs)));

afterEach(() => vi.restoreAllMocks());

describe('ordonnances et certificats', () => {
  it('rédiger une ordonnance de deux médicaments, puis l’imprimer sur le papier à en-tête', async () => {
    let sent: unknown;
    const print = vi.spyOn(window, 'print').mockImplementation(() => undefined);
    const { user } = renderApp(`/patients/${AMINA.id}`, {
      user: USERS.doctor,
      handlers: [
        ...base,
        list([]),
        http.post(api(`/patients/${AMINA.id}/medical-documents`), async ({ request }) => {
          sent = await request.json();
          return HttpResponse.json(PRESCRIPTION, { status: 201 });
        }),
      ],
    });
    await user.click(await screen.findByRole('button', { name: 'Rédiger un document' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: /Ordonnance/ }));

    // Vide : refusé avant tout envoi.
    await user.click(within(dialog).getByRole('button', { name: 'Enregistrer le document' }));
    expect(within(dialog).getAllByText('Obligatoire')).toHaveLength(2);
    expect(sent).toBeUndefined();

    await user.type(within(dialog).getByRole('combobox', { name: /^Médicament 1/ }), 'Amoxicilline');
    await user.type(within(dialog).getAllByLabelText(/^Dosage/)[0]!, '1 g');
    await user.type(within(dialog).getAllByLabelText(/^Posologie/)[0]!, '1 comprimé matin et soir');
    await user.type(within(dialog).getAllByLabelText(/^Durée/)[0]!, '7 jours');
    await user.click(within(dialog).getByRole('button', { name: 'Ajouter un médicament' }));
    await user.type(within(dialog).getByRole('combobox', { name: /^Médicament 2/ }), 'Paracétamol');
    await user.type(within(dialog).getAllByLabelText(/^Posologie/)[1]!, 'Si fièvre');
    await user.click(within(dialog).getByRole('button', { name: 'Enregistrer le document' }));

    expect(await within(dialog).findByText(/Une copie est dans l’application du patient/)).toBeInTheDocument();
    expect(sent).toMatchObject({
      kind: 'prescription',
      sharedWithPatient: true,
      content: {
        items: [
          { medication: 'Amoxicilline', dosage: '1 g', instructions: '1 comprimé matin et soir', duration: '7 jours' },
          { medication: 'Paracétamol', instructions: 'Si fièvre' },
        ],
      },
    });

    await user.click(within(dialog).getByRole('button', { name: 'Imprimer' }));
    const sheet = await screen.findByTestId('print-root');
    await waitFor(() => expect(print).toHaveBeenCalledOnce());
    expect(within(sheet).getByText('Dr Karim Alaoui', { selector: 'header p' })).toBeInTheDocument();
    expect(within(sheet).getByText('Lauréat de la Faculté de médecine de Rabat')).toBeInTheDocument();
    expect(within(sheet).getByText('Rabat, le 12/03/2030', { exact: false })).toBeInTheDocument();
    expect(within(sheet).getByText('Amoxicilline 1 g')).toBeInTheDocument();
    expect(within(sheet).getByText('1 comprimé matin et soir, pendant 7 jours')).toBeInTheDocument();
    // Anti-falsification : QR code et code à recopier, menant à la page publique de vérification.
    expect(within(sheet).getByRole('img', { name: 'QR code de vérification' })).toBeInTheDocument();
    expect(within(sheet).getByText('ABCD-EFGH-JKMN-PQRS')).toBeInTheDocument();
    expect(within(sheet).getByText(/allez sur .+\/verifier/)).toBeInTheDocument();

    // Fenêtre d'impression fermée : la feuille disparaît.
    fireEvent(window, new Event('afterprint'));
    await waitFor(() => expect(screen.queryByTestId('print-root')).not.toBeInTheDocument());
  });

  it('choisir un médicament dans la liste du Maroc ; alerte si le patient y est allergique', async () => {
    let sent: unknown;
    const { user } = renderApp(`/patients/${AMINA.id}`, {
      user: USERS.doctor,
      handlers: [
        http.get(api(`/patients/${AMINA.id}/health`), () => HttpResponse.json(health(['Pénicilline']))),
        ...base,
        list([]),
        http.post(api(`/patients/${AMINA.id}/medical-documents`), async ({ request }) => {
          sent = await request.json();
          return HttpResponse.json(PRESCRIPTION, { status: 201 });
        }),
      ],
    });
    await user.click(await screen.findByRole('button', { name: 'Rédiger un document' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: /Ordonnance/ }));
    expect(await within(dialog).findByText('Allergie connue : Pénicilline')).toBeInTheDocument();

    const field = within(dialog).getByRole('combobox', { name: /^Médicament 1/ });
    await waitFor(() => expect(within(dialog).getByText(/Tapez le début du nom ou de la DCI/)).toBeInTheDocument());
    await user.type(field, 'amoxil gel');
    const options = within(await within(dialog).findByRole('listbox')).getAllByRole('option');
    expect(options[0]).toHaveTextContent('AMOXIL');
    await user.click(options[0]!);

    expect(field).toHaveValue('AMOXIL, gélule');
    expect(within(dialog).getAllByLabelText(/^Dosage/)[0]).toHaveValue('500 mg');
    expect(within(dialog).queryByRole('listbox')).not.toBeInTheDocument();
    const alert = within(dialog).getByRole('alert');
    expect(alert).toHaveTextContent('Attention : allergie connue');
    expect(alert).toHaveTextContent('Allergie notée « Pénicilline » : AMOXIL contient amoxicilline, une pénicilline.');

    // L'alerte ne bloque pas : le médecin reste libre de prescrire.
    await user.type(within(dialog).getAllByLabelText(/^Posologie/)[0]!, '1 gélule 3 fois par jour');
    await user.click(within(dialog).getByRole('button', { name: 'Enregistrer le document' }));
    await waitFor(() =>
      expect(sent).toMatchObject({
        content: { items: [{ medication: 'AMOXIL, gélule', dosage: '500 mg', instructions: '1 gélule 3 fois par jour' }] },
      }),
    );
  });

  it('arrêt de travail gardé au cabinet : ni motif ni copie au patient', async () => {
    let sent: unknown;
    const { user } = renderApp(`/patients/${AMINA.id}`, {
      user: USERS.doctor,
      handlers: [
        ...base,
        list([]),
        http.post(api(`/patients/${AMINA.id}/medical-documents`), async ({ request }) => {
          sent = await request.json();
          return HttpResponse.json(
            {
              ...PRESCRIPTION,
              kind: 'sick_leave',
              sharedWithPatient: false,
              content: { startsOn: '2030-03-12', days: 5, outings: 'not_allowed', notes: null },
            },
            { status: 201 },
          );
        }),
      ],
    });
    await user.click(await screen.findByRole('button', { name: 'Rédiger un document' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: /Arrêt de travail/ }));
    const days = within(dialog).getByLabelText(/^Nombre de jours/);
    await user.clear(days);
    await user.type(days, '5');
    await user.selectOptions(within(dialog).getByLabelText('Sorties'), 'Sorties non autorisées');
    await user.click(within(dialog).getByRole('checkbox', { name: /Envoyer une copie/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Enregistrer le document' }));
    expect(await within(dialog).findByText(/gardé au cabinet/)).toBeInTheDocument();
    expect(sent).toMatchObject({ kind: 'sick_leave', sharedWithPatient: false, content: { days: 5, outings: 'not_allowed' } });
  });

  it('annuler avec un motif ; un document annulé reste visible, barré', async () => {
    let reason: unknown;
    const { user } = renderApp(`/patients/${AMINA.id}`, {
      user: USERS.doctor,
      handlers: [
        ...base,
        list([PRESCRIPTION]),
        http.post(api(`/patients/${AMINA.id}/medical-documents/${PRESCRIPTION.id}/cancel`), async ({ request }) => {
          reason = await request.json();
          return HttpResponse.json({
            ...PRESCRIPTION,
            cancelled: { at: '2030-03-12T10:00:00Z', reason: 'Erreur de dosage' },
            canCancel: false,
          });
        }),
      ],
    });
    expect(await screen.findByText('Amoxicilline et 1 autre')).toBeInTheDocument();
    expect(screen.getByText('Copie dans l’application du patient')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Annuler Ordonnance du 12/03/2030' }));
    const dialog = await screen.findByRole('dialog', { name: 'Annuler ce document' });
    await user.click(within(dialog).getByRole('button', { name: 'Annuler le document' }));
    expect(reason).toBeUndefined();
    await user.type(within(dialog).getByLabelText(/^Motif/), 'Erreur de dosage');
    await user.click(within(dialog).getByRole('button', { name: 'Annuler le document' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(reason).toEqual({ reason: 'Erreur de dosage' });
  });

  it('stagiaire : lit les documents, sans rédiger, imprimer ni annuler', async () => {
    renderApp(`/patients/${AMINA.id}`, { user: USERS.intern, handlers: [...base, list([PRESCRIPTION])] });
    expect(await screen.findByText('Amoxicilline et 1 autre')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Ordonnances et certificats' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Rédiger un document' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Imprimer/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Annuler Ordonnance/ })).not.toBeInTheDocument();
  });
});

describe('papier à en-tête', () => {
  it('enregistre les textes et envoie le cachet tel quel, en PNG', async () => {
    let saved: unknown;
    let upload: { type: string | null; size: number } | undefined;
    const { user } = renderApp('/papier-en-tete', {
      user: USERS.doctor,
      handlers: [
        http.get(api(`/doctors/${DOCTOR.id}/letterhead`), () => HttpResponse.json(LETTERHEAD)),
        http.put(api(`/doctors/${DOCTOR.id}/letterhead`), async ({ request }) => {
          saved = await request.json();
          return HttpResponse.json({ ...LETTERHEAD, ...(saved as object), updatedAt: '2030-03-12T10:00:00Z' });
        }),
        http.put(api(`/doctors/${DOCTOR.id}/letterhead/stamp`), async ({ request }) => {
          upload = { type: request.headers.get('content-type'), size: (await request.arrayBuffer()).byteLength };
          return HttpResponse.json({ ...LETTERHEAD, hasStamp: true, updatedAt: '2030-03-12T10:01:00Z' });
        }),
        http.get(
          api(`/doctors/${DOCTOR.id}/letterhead/stamp`),
          () => new HttpResponse('PNG', { headers: { 'content-type': 'image/png' } }),
        ),
      ],
    });
    URL.createObjectURL = vi.fn(() => 'blob:cura/stamp');
    URL.revokeObjectURL = vi.fn();
    expect(await screen.findByRole('heading', { name: 'Papier à en-tête', level: 1 })).toBeInTheDocument();
    // Aperçu avec une ordonnance d'exemple.
    expect(screen.getByText('Amoxicilline 1 g')).toBeInTheDocument();

    const inpe = screen.getByLabelText(/^Numéro INPE/);
    await user.type(inpe, '123456');
    await user.selectOptions(screen.getByLabelText('Format du papier'), 'A4 (feuille entière)');
    await user.click(screen.getByRole('button', { name: 'Enregistrer l’en-tête' }));
    expect(await screen.findByText(/En-tête enregistré/)).toBeInTheDocument();
    expect(saved).toMatchObject({ inpe: '123456', paperSize: 'A4', titleLines: 'Lauréat de la Faculté de médecine de Rabat' });

    const stampInput = screen.getByLabelText('Choisir le cachet');
    fireEvent.change(stampInput, { target: { files: [new File(['x'], 'cachet.pdf', { type: 'application/pdf' })] } });
    expect(await screen.findByText('Formats acceptés : PNG ou JPG.')).toBeInTheDocument();
    fireEvent.change(stampInput, { target: { files: [new File(['PNGDATA'], 'cachet.PNG', { type: '' })] } });
    expect(await screen.findByRole('img', { name: 'Cachet actuel' })).toHaveAttribute('src', 'blob:cura/stamp');
    expect(upload).toEqual({ type: 'image/png', size: 7 });
    expect(screen.getByRole('button', { name: 'Retirer le cachet' })).toBeInTheDocument();
  });
});

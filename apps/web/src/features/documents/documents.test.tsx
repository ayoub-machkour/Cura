import type { DocumentDto, PatientDto } from '@cura/shared';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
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
const doc = (over: Partial<DocumentDto>): DocumentDto => ({
  id: 'dddddddd-0000-4000-8000-000000000001',
  patientId: AMINA.id,
  category: 'lab_result',
  title: 'Bilan sanguin',
  fileName: 'bilan.pdf',
  mimeType: 'application/pdf',
  sizeBytes: 1536,
  documentDate: '2030-01-05',
  uploadedByRole: 'patient',
  consultationId: null,
  createdAt: '2030-01-06T09:00:00Z',
  ...over,
});
const DOCS = [
  doc({}),
  doc({
    id: 'dddddddd-0000-4000-8000-000000000002',
    category: 'prescription',
    title: 'Ordonnance',
    uploadedByRole: 'doctor',
    documentDate: null,
  }),
];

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
];
const list = vi.fn(({ request }: { request: Request }) => {
  const category = new URL(request.url).searchParams.get('category');
  return HttpResponse.json(page(category ? DOCS.filter((d) => d.category === category) : DOCS));
});
const withDocs = (...extra: RequestHandler[]) => [
  ...extra,
  ...base,
  http.get(api(`/patients/${AMINA.id}/documents`), list),
  http.get(api(`/patients/${AMINA.id}/documents/usage`), () =>
    HttpResponse.json({ usedBytes: 5 * 1024 * 1024, quotaBytes: 3 * 1024 ** 3, maxFileBytes: 30 * 1024 ** 2 }),
  ),
];

describe('documents du dossier', () => {
  it('médecin : documents du patient, qui les a ajoutés, espace utilisé ; filtre par catégorie', async () => {
    const { user } = renderApp(`/patients/${AMINA.id}`, { user: USERS.doctor, handlers: withDocs() });
    const card = (await screen.findByText('Bilan sanguin')).closest('section, div[class*="rounded"]') as HTMLElement;
    expect(card).toBeTruthy();
    expect(screen.getByText(/1,5 Ko · Ajouté par le patient/)).toBeInTheDocument();
    expect(screen.getByText(/Ajouté par le cabinet/)).toBeInTheDocument();
    expect(screen.getByText('5 Mo utilisés sur 3 Go')).toBeInTheDocument();

    await user.click(within(screen.getByRole('radiogroup', { name: 'Catégorie' })).getByRole('radio', { name: 'Ordonnance' }));
    await waitFor(() => expect(screen.queryByText('Bilan sanguin')).not.toBeInTheDocument());
    expect(screen.getByText('Ordonnance', { selector: 'span.truncate' })).toBeInTheDocument();
  });

  it('ajout : format et taille vérifiés avant l’envoi, titre proposé, fichier envoyé brut', async () => {
    let sent: { query: URLSearchParams; type: string | null; text: string } | undefined;
    const { user } = renderApp(`/patients/${AMINA.id}`, {
      user: USERS.doctor,
      handlers: withDocs(
        http.post(api(`/patients/${AMINA.id}/documents`), async ({ request }) => {
          sent = { query: new URL(request.url).searchParams, type: request.headers.get('content-type'), text: await request.text() };
          return HttpResponse.json(doc({ id: 'dddddddd-0000-4000-8000-000000000009', title: 'Scanner genou' }), { status: 201 });
        }),
      ),
    });
    await user.click(await screen.findByRole('button', { name: 'Ajouter un document' }));
    const dialog = await screen.findByRole('dialog');
    const input = within(dialog).getByLabelText(/^Fichier/);

    // Le filtre du sélecteur de fichiers se contourne facilement : le formulaire vérifie lui-même.
    fireEvent.change(input, { target: { files: [new File(['MZ'], 'virus.exe', { type: 'application/x-msdownload' })] } });
    expect(within(dialog).getByText('Formats acceptés : PDF, JPG ou PNG.')).toBeInTheDocument();
    const huge = new File(['x'], 'scan.pdf', { type: 'application/pdf' });
    Object.defineProperty(huge, 'size', { value: 31 * 1024 * 1024 });
    fireEvent.change(input, { target: { files: [huge] } });
    expect(within(dialog).getByText('Fichier trop volumineux : 30 Mo au plus.')).toBeInTheDocument();

    fireEvent.change(input, { target: { files: [new File(['%PDF-1.7 ...'], 'scanner_genou.pdf', { type: '' })] } });
    expect(within(dialog).getByLabelText(/^Titre/)).toHaveValue('scanner genou');
    await user.selectOptions(within(dialog).getByLabelText('Catégorie'), 'Imagerie');
    await user.click(within(dialog).getByRole('button', { name: 'Envoyer' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(Object.fromEntries(sent!.query)).toEqual({ category: 'imaging', title: 'scanner genou', fileName: 'scanner_genou.pdf' });
    expect(sent!.type).toBe('application/pdf');
    expect(sent!.text).toBe('%PDF-1.7 ...');
  });

  it('ouvrir dans un nouvel onglet ; supprimer après confirmation', async () => {
    const removed = vi.fn(() => new HttpResponse(null, { status: 204 }));
    const tab = { opener: {}, location: { href: '' }, close: vi.fn() };
    const open = vi.spyOn(window, 'open').mockReturnValue(tab as unknown as Window);
    URL.createObjectURL = vi.fn(() => 'blob:cura/1');
    URL.revokeObjectURL = vi.fn();
    const { user } = renderApp(`/patients/${AMINA.id}`, {
      user: USERS.doctor,
      handlers: withDocs(
        http.get(
          api(`/patients/${AMINA.id}/documents/:docId/file`),
          // Corps texte : le Blob de jsdom n'a pas stream(), exigé par le Response de Node (CI Linux).
          () => new HttpResponse('%PDF-1.7', { headers: { 'content-type': 'application/pdf' } }),
        ),
        http.delete(api(`/patients/${AMINA.id}/documents/:docId`), removed),
      ),
    });
    await user.click(await screen.findByRole('button', { name: 'Ouvrir Bilan sanguin' }));
    await waitFor(() => expect(tab.location.href).toBe('blob:cura/1'));
    expect(open).toHaveBeenCalledWith('', '_blank');
    expect(tab.opener).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Supprimer Bilan sanguin' }));
    expect(removed).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Supprimer' }));
    await waitFor(() => expect(removed).toHaveBeenCalledOnce());
    open.mockRestore();
  });

  it('stagiaire : consulte sans ajouter ni supprimer ; secrétariat : section absente et jamais demandée', async () => {
    const { unmount } = renderApp(`/patients/${AMINA.id}`, { user: USERS.intern, handlers: withDocs() });
    expect(await screen.findByText('Bilan sanguin')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Ajouter un document' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Supprimer Bilan sanguin' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Ouvrir Bilan sanguin' })).toBeInTheDocument();
    unmount();

    list.mockClear();
    renderApp(`/patients/${AMINA.id}`, { user: USERS.secretary, handlers: withDocs() });
    expect(await screen.findByText('Amina Amrani')).toBeInTheDocument();
    expect(screen.queryByText('Documents')).not.toBeInTheDocument();
    expect(list).not.toHaveBeenCalled();
  });
});

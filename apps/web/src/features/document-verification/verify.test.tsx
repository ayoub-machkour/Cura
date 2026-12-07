import type { DocumentVerificationDto } from '@cura/shared';
import { screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { api } from '@/test/fixtures';
import { renderApp } from '@/test/render';

const CODE = 'ABCDEFGHJKMNPQRS';
const RESULT: DocumentVerificationDto = {
  status: 'valid',
  kind: 'prescription',
  issuedOn: '2030-03-12',
  doctor: { firstName: 'Karim', lastName: 'Alaoui', specialty: 'Médecine générale', registrationNumber: '14523' },
  replacement: null,
  patientInitials: 'A. A.',
  lineCount: 2,
  cancelledOn: null,
};
const verifyApi = (body: object, status = 200) => [
  http.get(api('/public/medical-documents/:code'), ({ params }) => {
    expect(params.code).toBe(CODE);
    return HttpResponse.json(body, { status });
  }),
];

describe('vérifier un document imprimé (page publique, sans compte)', () => {
  it('QR code scanné : authentique, avec ce qu’il faut comparer au papier', async () => {
    renderApp(`/verifier/${CODE}`, { user: null, handlers: verifyApi(RESULT) });
    expect(await screen.findByText('Document authentique')).toBeInTheDocument();
    expect(screen.getByText('ABCD-EFGH-JKMN-PQRS')).toBeInTheDocument();
    expect(screen.getByText('Ordonnance')).toBeInTheDocument();
    expect(screen.getByText('12/03/2030')).toBeInTheDocument();
    expect(screen.getByText(/Dr Karim Alaoui, Médecine générale/)).toBeInTheDocument();
    expect(screen.getByText('Ordre des médecins n° 14523')).toBeInTheDocument();
    expect(screen.getByText('A. A.')).toBeInTheDocument();
    expect(screen.getByText('2 lignes')).toBeInTheDocument();
  });

  it('document annulé : à ne plus accepter', async () => {
    renderApp(`/verifier/${CODE}`, { user: null, handlers: verifyApi({ ...RESULT, status: 'cancelled', cancelledOn: '2030-03-13' }) });
    expect(await screen.findByText('Document annulé')).toBeInTheDocument();
    expect(screen.getByText(/annulé ce document le 13\/03\/2030/)).toBeInTheDocument();
  });

  it('code inconnu : le papier n’a pas été délivré par le cabinet', async () => {
    renderApp(`/verifier/${CODE}`, { user: null, handlers: verifyApi({ code: 'NOT_FOUND', message: 'Document introuvable' }, 404) });
    expect(await screen.findByText('Aucun document ne correspond à ce code')).toBeInTheDocument();
  });

  it('code saisi à la main (minuscules, tirets) : ouvre la vérification', async () => {
    const { user } = renderApp('/verifier', { user: null, handlers: verifyApi(RESULT) });
    await user.type(await screen.findByRole('textbox', { name: /Code imprimé sous le QR code/ }), 'abcd-efgh-jkmn-pqrs');
    await user.click(screen.getByRole('button', { name: 'Vérifier ce document' }));
    expect(await screen.findByText('Document authentique')).toBeInTheDocument();
  });

  it('code mal formé dans l’adresse : explication et formulaire', async () => {
    renderApp('/verifier/abc', { user: null });
    expect(await screen.findByText(/n’a pas le bon format/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Vérifier ce document' })).toBeInTheDocument();
  });
});

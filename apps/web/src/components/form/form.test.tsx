import { CreatePatientRequest } from '@cura/shared';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { Button } from '@/components/ui/button';
import { ApiError } from '@/lib/api/client';
import { Form, PhoneField, stripEmpty, TextField, useZodForm } from './form';

function PatientForm({ onSubmit }: { onSubmit: (v: unknown) => Promise<void> | void }) {
  const form = useZodForm(CreatePatientRequest);
  return (
    <Form form={form} onSubmit={onSubmit}>
      <TextField name="firstName" label="Prénom" required />
      <TextField name="lastName" label="Nom" required />
      <TextField name="birthDate" label="Date de naissance" type="date" required />
      <PhoneField name="phone" label="Téléphone" required />
      <TextField name="email" label="Email" type="email" />
      <Button type="submit">Enregistrer</Button>
    </Form>
  );
}

const fill = async (user: ReturnType<typeof userEvent.setup>, values: Record<string, string>) => {
  for (const [label, value] of Object.entries(values)) await user.type(screen.getByLabelText(new RegExp(`^${label}`)), value);
};

describe('formulaires validés par les schémas partagés', () => {
  it('envoie des données propres : téléphone normalisé, champ facultatif vide absent', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<PatientForm onSubmit={onSubmit} />);
    await fill(user, { Prénom: 'Amina', Nom: 'El Amrani', 'Date de naissance': '1990-04-12', Téléphone: '06 12 34 56 78' });
    await user.click(screen.getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledOnce());
    expect(onSubmit.mock.calls[0]![0]).toEqual({
      firstName: 'Amina',
      lastName: 'El Amrani',
      birthDate: '1990-04-12',
      phone: '+212612345678',
    });
  });

  it('applique exactement les règles de l’API : message sous le champ, relié pour les lecteurs d’écran', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<PatientForm onSubmit={onSubmit} />);
    await fill(user, { Prénom: 'Amina2', Nom: 'El Amrani', 'Date de naissance': '1990-04-12', Téléphone: '12ab', Email: 'pas-un-email' });
    await user.click(screen.getByRole('button', { name: 'Enregistrer' }));

    const firstName = screen.getByLabelText(/^Prénom/);
    expect(firstName).toHaveAttribute('aria-invalid', 'true');
    expect(firstName).toHaveAccessibleDescription('Caractères non autorisés dans le nom');
    expect(screen.getByText(/Numéro au format international/)).toBeInTheDocument();
    expect(screen.getByText('Adresse email invalide')).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('erreur de validation de l’API → affichée sous le champ concerné', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn().mockRejectedValue(
      new ApiError(400, 'VALIDATION_ERROR', 'Requête invalide', {
        details: [{ path: 'birthDate', message: 'Date de naissance invalide' }],
      }),
    );
    render(<PatientForm onSubmit={onSubmit} />);
    await fill(user, { Prénom: 'Amina', Nom: 'Amrani', 'Date de naissance': '1990-04-12', Téléphone: '0612345678' });
    await user.click(screen.getByRole('button', { name: 'Enregistrer' }));
    expect(await screen.findByText('Date de naissance invalide')).toBeInTheDocument();
  });

  it('erreur métier de l’API → message global clair', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn().mockRejectedValue(new ApiError(409, 'PATIENT_EXISTS', 'Un dossier existe déjà avec ce numéro.'));
    render(<PatientForm onSubmit={onSubmit} />);
    await fill(user, { Prénom: 'Amina', Nom: 'Amrani', 'Date de naissance': '1990-04-12', Téléphone: '0612345678' });
    await user.click(screen.getByRole('button', { name: 'Enregistrer' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Un dossier existe déjà avec ce numéro.');
  });
});

describe('stripEmpty', () => {
  it('transforme les chaînes vides en absence, en profondeur, sans toucher au reste', () => {
    expect(stripEmpty({ a: '', b: 'x', c: { d: '' }, e: ['', 'y'], f: null, g: 0, h: false })).toEqual({
      a: undefined,
      b: 'x',
      c: { d: undefined },
      e: [undefined, 'y'],
      f: null,
      g: 0,
      h: false,
    });
  });
});

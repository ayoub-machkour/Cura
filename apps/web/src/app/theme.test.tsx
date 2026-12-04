import { screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { applyTheme } from '@/lib/theme';
import { USERS } from '@/test/fixtures';
import { renderApp } from '@/test/render';

afterEach(() => {
  localStorage.removeItem('cura.theme');
  applyTheme('system');
});

describe('apparence', () => {
  it('« Système » par défaut ; « Sombre » appliqué aussitôt et mémorisé sur le poste ; retour à « Clair »', async () => {
    const { user } = renderApp('/patients', { user: USERS.secretary });
    const group = await screen.findByRole('radiogroup', { name: 'Apparence' });
    expect(screen.getByRole('radio', { name: 'Système' })).toBeChecked();
    expect(group).toBeInTheDocument();

    await user.click(screen.getByRole('radio', { name: 'Sombre' }));
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(document.documentElement.style.colorScheme).toBe('dark');
    expect(localStorage.getItem('cura.theme')).toBe('dark');
    expect(screen.getByRole('radio', { name: 'Sombre' })).toBeChecked();

    await user.click(screen.getByRole('radio', { name: 'Clair' }));
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(localStorage.getItem('cura.theme')).toBe('light');
  });
});

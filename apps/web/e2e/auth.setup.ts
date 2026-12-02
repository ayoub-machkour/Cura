import { expect, test as setup } from '@playwright/test';
import { ACCOUNTS, DEMO_PASSWORD, type Role, storageFor } from './fixtures';

/** Connexion réelle, une fois par rôle ; la session (cookies) est réutilisée par les tests. */
for (const role of Object.keys(ACCOUNTS) as Role[]) {
  setup(`connexion ${role}`, async ({ page }) => {
    await page.goto('/');
    await expect(page).toHaveURL(/\/connexion$/);
    await page.getByLabel('Email').fill(ACCOUNTS[role]);
    await page.getByLabel('Mot de passe').fill(DEMO_PASSWORD);
    await page.getByRole('button', { name: 'Se connecter' }).click();
    await expect(page.getByRole('heading', { name: 'File d’attente' })).toBeVisible();
    await page.context().storageState({ path: storageFor(role) });
  });
}

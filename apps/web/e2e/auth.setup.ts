import { expect, test as setup } from '@playwright/test';
import { ACCOUNTS, DEMO_PASSWORD, loginCodeFor, type Role, storageFor } from './fixtures';

/** Connexion réelle, une fois par rôle ; la session (cookies) est réutilisée par les tests. */
for (const role of Object.keys(ACCOUNTS) as Role[]) {
  setup(`connexion ${role}`, async ({ page }) => {
    await page.goto('/');
    await expect(page).toHaveURL(/\/connexion$/);
    await page.getByLabel('Email').fill(ACCOUNTS[role]);
    await page.getByLabel('Mot de passe').fill(DEMO_PASSWORD);
    const since = new Date();
    await page.getByRole('button', { name: 'Se connecter' }).click();
    // Double vérification : le code reçu par email (Mailpit).
    await expect(page.getByRole('heading', { name: 'Saisissez le code reçu par email' })).toBeVisible();
    await page.getByLabel('Code à 6 chiffres').fill(await loginCodeFor(ACCOUNTS[role], since));
    await page.getByRole('button', { name: 'Valider le code' }).click();
    await expect(page.getByRole('heading', { name: 'File d’attente' })).toBeVisible();
    await page.context().storageState({ path: storageFor(role) });
  });
}

import { expect, type Page, test as base } from '@playwright/test';

/** Comptes créés par `pnpm --filter @cura/api seed:demo`. */
export const DEMO_PASSWORD = process.env.DEMO_PASSWORD ?? 'demo-cura-cabinet';
export const ACCOUNTS = {
  secretary: 'accueil@demo.cura.ma',
  doctor: 'dr.benali@demo.cura.ma',
} as const;
export type Role = keyof typeof ACCOUNTS;
export const storageFor = (role: Role) => `e2e/.auth/${role}.json`;

/**
 * Chaque test échoue si la page lève une erreur JavaScript (ex. page blanche) ou si la console
 * affiche une erreur : rien ne doit casser silencieusement.
 */
export const test = base.extend<{ pageErrors: string[] }>({
  pageErrors: [
    async ({ page }, use) => {
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      page.on('console', (m) => {
        // Les réponses 4xx attendues (ex. 401 avant connexion) sont journalisées par le navigateur : ignorées.
        if (m.type() === 'error' && !/Failed to load resource: the server responded with a status of 4\d\d/.test(m.text()))
          errors.push(m.text());
      });
      await use(errors);
      expect(errors, 'erreurs JavaScript dans la page').toEqual([]);
    },
    { auto: true },
  ],
});
export { expect };

const MAILPIT_URL = process.env.E2E_MAILPIT_URL ?? 'http://localhost:18025';

/**
 * Code de connexion envoyé à `email` (double vérification du personnel), lu dans Mailpit, la
 * boîte email de la pile de test. Seulement les codes envoyés depuis `since`.
 */
export async function loginCodeFor(email: string, since: Date): Promise<string> {
  for (let i = 0; i < 40; i++) {
    const res = await fetch(`${MAILPIT_URL}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`);
    const { messages } = (await res.json()) as { messages: { Subject: string; Created: string }[] };
    const found = messages.find(
      (m) => /^\d{6} est votre code de connexion/.test(m.Subject) && new Date(m.Created).getTime() >= since.getTime() - 5000,
    );
    if (found) return found.Subject.slice(0, 6);
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`aucun code de connexion reçu pour ${email}`);
}

/** Le secrétariat choisit le médecin de démonstration (le choix est mémorisé sur le poste). */
export async function chooseDemoDoctor(page: Page) {
  // Un seul médecin actif (base neuve, CI) : pas de sélecteur, son nom est affiché directement.
  const header = page.getByRole('banner');
  await expect(header.getByRole('combobox', { name: 'Médecin' }).or(header.getByText('Dr Benali')).first()).toBeVisible();
  const picker = header.getByRole('combobox', { name: 'Médecin' });
  if (await picker.isVisible()) {
    const value = await picker.locator('option', { hasText: 'Dr Benali' }).getAttribute('value');
    await picker.selectOption(value!);
  }
  await expect(header).toContainText('Dr Benali');
}

/**
 * Nom unique par exécution (lettres seulement : un nom ne contient pas de chiffre, règle partagée).
 * Les tests créent leurs propres patients et ne dépendent pas de l'état de la base.
 */
export const uniqueName = () => `Test${Array.from({ length: 8 }, () => String.fromCharCode(97 + Math.floor(Math.random() * 26))).join('')}`;

import { chooseDemoDoctor, expect, storageFor, test, uniqueName } from './fixtures';

test.describe('sans session', () => {
  test('écran de connexion ; mauvais mot de passe → message clair', async ({ page }) => {
    await page.goto('/patients');
    await expect(page).toHaveURL(/\/connexion$/);
    await page.getByLabel('Email').fill('accueil@demo.cura.ma');
    await page.getByLabel('Mot de passe').fill('mauvais-mot-de-passe');
    await page.getByRole('button', { name: 'Se connecter' }).click();
    await expect(page.getByRole('alert')).toContainText('Email ou mot de passe incorrect');
  });

  test('en-têtes de sécurité sur l’application', async ({ request }) => {
    const res = await request.get('/');
    expect(res.headers()['content-security-policy']).toContain("script-src 'self'");
    expect(res.headers()['x-frame-options']).toBe('DENY');
    expect(res.headers()['cross-origin-opener-policy']).toBe('same-origin');
    expect(res.headers()['cross-origin-embedder-policy']).toBe('require-corp');
  });
});

test.describe('secrétariat', () => {
  test.use({ storageState: storageFor('secretary') });

  test('chaque section s’ouvre sans erreur', async ({ page }) => {
    await page.goto('/file');
    await chooseDemoDoctor(page);
    for (const [link, heading] of [
      ['Agenda', 'Agenda'],
      ['Patients', 'Patients'],
      ['Dossiers à rapprocher', 'Dossiers à rapprocher'],
      ['Créneaux', 'Créneaux'],
      ['File d’attente', 'File d’attente'],
    ]) {
      await page.getByRole('navigation', { name: 'Navigation principale' }).getByRole('link', { name: link }).click();
      await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
    }
    await expect(page.getByText('En direct')).toBeVisible();
  });

  test('patient sans rendez-vous : nouveau dossier → salle d’attente → reparti', async ({ page }) => {
    const lastName = uniqueName();
    await page.goto('/file');
    await chooseDemoDoctor(page);
    await page.getByRole('button', { name: 'Patient sans rendez-vous' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('textbox', { name: 'Rechercher un patient' }).fill(lastName);
    await expect(dialog.getByText('Aucun patient trouvé.')).toBeVisible();
    await dialog.getByRole('button', { name: 'Nouveau dossier patient' }).click();
    await dialog.getByLabel('Prénom').fill('Amal');
    await dialog.getByLabel('Date de naissance').fill('1990-04-12');
    await dialog.getByLabel('Téléphone').fill('06 99 88 77 66');
    await dialog.getByRole('button', { name: 'Créer le dossier' }).click();
    await dialog.getByRole('combobox', { name: 'Soin' }).selectOption({ label: 'Consultation (30 min)' });
    await dialog.getByRole('button', { name: 'Ajouter à la salle d’attente' }).click();
    await expect(dialog).toBeHidden();

    const row = page.getByRole('list', { name: 'Salle d’attente' }).getByRole('listitem', { name: `Amal ${lastName}` });
    await expect(row).toBeVisible();
    await expect(row.getByText('Sans RDV', { exact: true })).toBeVisible();
    await row.getByRole('button', { name: 'Parti sans consultation' }).click();
    await expect(row).toBeHidden();
  });

  test('agenda : réserver un créneau libre puis l’annuler ; le créneau redevient libre', async ({ page }) => {
    const lastName = uniqueName();
    await page.goto('/agenda');
    await chooseDemoDoctor(page);
    // Demain ou plus tard : un jour avec des créneaux libres (le délai de prévenance exclut l'immédiat).
    // On attend que le NOUVEAU jour soit affiché avant de lire quoi que ce soit.
    const day = page.getByRole('list', { name: 'Journée' });
    let time: string | null = null;
    for (let i = 1; i <= 7 && !time; i++) {
      const previous = page.url();
      await page.getByRole('button', { name: 'Jour suivant' }).click();
      await expect(page).not.toHaveURL(previous);
      await expect(day.or(page.getByText('Aucun créneau ce jour-là'))).toBeVisible();
      const free = day.getByRole('listitem', { name: /^Libre / });
      if ((await free.count()) > 0) time = (await free.first().getAttribute('aria-label'))!.replace('Libre ', '');
    }
    expect(time, 'un jour avec un créneau libre dans la semaine').not.toBeNull();
    await page
      .getByRole('listitem', { name: `Libre ${time}` })
      .getByRole('button', { name: 'Réserver' })
      .click();

    const dialog = page.getByRole('dialog');
    await dialog.getByRole('textbox', { name: 'Rechercher un patient' }).fill(lastName);
    await dialog.getByRole('button', { name: 'Nouveau dossier patient' }).click();
    await dialog.getByLabel('Prénom').fill('Yassine');
    await dialog.getByLabel('Date de naissance').fill('1985-01-20');
    await dialog.getByLabel('Téléphone').fill('0611223344');
    await dialog.getByRole('button', { name: 'Créer le dossier' }).click();
    await dialog.getByRole('combobox', { name: 'Soin' }).selectOption({ label: 'Contrôle (15 min)' });
    await dialog.getByRole('button', { name: 'Réserver' }).click();
    await expect(dialog).toBeHidden();

    const booked = page.getByRole('listitem', { name: `Yassine ${lastName}` });
    await expect(booked).toContainText(time!);
    await expect(booked).toContainText('Contrôle');
    await expect(page.getByRole('listitem', { name: `Libre ${time}` })).toBeHidden();

    await booked.getByRole('button', { name: 'Annuler' }).click();
    await page.getByRole('dialog').getByLabel('Motif').fill('Test automatique');
    await page.getByRole('dialog').getByRole('button', { name: 'Annuler le rendez-vous' }).click();
    await expect(booked).toContainText('Annulé');
    await expect(page.getByRole('listitem', { name: `Libre ${time}` })).toBeVisible();
  });

  test('recherche d’un patient par téléphone tel qu’on le dicte', async ({ page }) => {
    await page.goto('/patients');
    await page.getByRole('textbox', { name: 'Rechercher un patient' }).fill('06 12 00 01 01');
    await expect(page.getByRole('link', { name: 'Amina El Amrani' })).toBeVisible();
    // Toute la ligne ouvre le dossier, pas seulement le nom : clic au milieu de la cellule du téléphone.
    const phoneCell = page.getByRole('row', { name: /Amina El Amrani/ }).getByRole('cell', { name: '+212 6 12 00 01 01' });
    const box = (await phoneCell.boundingBox())!;
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await expect(page).toHaveURL(/\/patients\/[0-9a-f-]{36}$/);
    await expect(page.getByText('+212 6 12 00 01 01')).toBeVisible();
    // Données de santé : jamais affichées au secrétariat.
    await expect(page.getByText('Profil médical')).toHaveCount(0);
  });

  test('dossiers à rapprocher : inscription dans l’application ↔ dossier du cabinet, fusion confirmée', async ({ page }) => {
    // seed:demo : Omar Tazi et Khadija Alami, suivis au cabinet, se sont inscrits eux-mêmes dans l'application.
    await page.goto('/rapprochements');
    const omar = page.getByRole('list', { name: 'Demandes en attente' }).getByRole('listitem', { name: 'Omar Tazi' });
    await expect(omar).toBeVisible();
    await expect(page.getByRole('listitem', { name: 'Khadija Alami' })).toBeVisible();
    await expect(omar.getByText('Inscription dans l’application')).toBeVisible();
    await expect(omar.getByText('Dossier du cabinet (conservé)')).toBeVisible();
    await omar.getByRole('button', { name: 'Rapprocher' }).click();
    const dialog = page.getByRole('dialog', { name: 'Confirmer le rapprochement' });
    await dialog.getByRole('button', { name: 'Rapprocher définitivement' }).click();
    await expect(page.getByText(/Dossiers rapprochés : Omar Tazi retrouve son historique dans l’application/)).toBeVisible();
    await expect(omar).toHaveCount(0);
    // Un seul dossier Omar Tazi reste au cabinet.
    await page.goto('/patients');
    await page.getByRole('textbox', { name: 'Rechercher un patient' }).fill('Tazi');
    await expect(page.getByRole('link', { name: 'Omar Tazi' })).toHaveCount(1);
  });
});

test.describe('médecin', () => {
  test.use({ storageState: storageFor('doctor') });

  test('voit le profil médical d’un patient et ses soins', async ({ page }) => {
    await page.goto('/patients');
    await page.getByRole('textbox', { name: 'Rechercher un patient' }).fill('El Amrani');
    await page.getByRole('link', { name: 'Amina El Amrani' }).click();
    await expect(page.getByText('Profil médical')).toBeVisible();
    await page.getByRole('navigation', { name: 'Navigation principale' }).getByRole('link', { name: 'Soins et tarifs' }).click();
    await expect(page.getByRole('listitem', { name: 'Électrocardiogramme' })).toContainText('Au cabinet uniquement');
  });
});

test('temps réel : l’arrivée enregistrée à l’accueil apparaît chez le médecin sans recharger', async ({ browser }) => {
  const desk = await browser.newContext({ storageState: storageFor('secretary') });
  const doctor = await browser.newContext({ storageState: storageFor('doctor') });
  try {
    const deskPage = await desk.newPage();
    const doctorPage = await doctor.newPage();
    await doctorPage.goto('/file');
    await expect(doctorPage.getByText('En direct')).toBeVisible();

    const lastName = uniqueName();
    await deskPage.goto('/file');
    await chooseDemoDoctor(deskPage);
    await deskPage.getByRole('button', { name: 'Patient sans rendez-vous' }).click();
    const dialog = deskPage.getByRole('dialog');
    await dialog.getByRole('textbox', { name: 'Rechercher un patient' }).fill(lastName);
    await dialog.getByRole('button', { name: 'Nouveau dossier patient' }).click();
    await dialog.getByLabel('Prénom').fill('Sara');
    await dialog.getByLabel('Date de naissance').fill('2000-02-02');
    await dialog.getByLabel('Téléphone').fill('0622334455');
    await dialog.getByRole('button', { name: 'Créer le dossier' }).click();
    await dialog.getByRole('combobox', { name: 'Soin' }).selectOption({ label: 'Consultation (30 min)' });
    await dialog.getByRole('button', { name: 'Ajouter à la salle d’attente' }).click();

    // Côté médecin : aucune action, la file se met à jour d'elle-même.
    const row = doctorPage.getByRole('list', { name: 'Salle d’attente' }).getByRole('listitem', { name: `Sara ${lastName}` });
    await expect(row).toBeVisible({ timeout: 10_000 });

    await deskPage
      .getByRole('listitem', { name: `Sara ${lastName}` })
      .getByRole('button', { name: 'Parti sans consultation' })
      .click();
    await expect(row).toBeHidden({ timeout: 10_000 });
  } finally {
    await desk.close();
    await doctor.close();
  }
});

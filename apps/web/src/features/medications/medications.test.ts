import { allergyAlerts } from './allergy';
import { findMedication, loadMedicationCatalog, type MedicationCatalog, prescriptionLine, searchMedications } from './catalog';

let catalog: MedicationCatalog;
beforeAll(async () => {
  catalog = await loadMedicationCatalog();
});

describe('catalogue CNOPS', () => {
  it('contient les médicaments du Maroc, sans doublon', () => {
    expect(catalog.items.length).toBeGreaterThan(4000);
    expect(catalog.source).toContain('CNOPS');
    const keys = new Set(catalog.items.map((m) => `${m.name}|${m.dci}|${m.strength}|${m.form}`));
    expect(keys.size).toBe(catalog.items.length);
  });

  it('cherche par début de nom, sans accents ni majuscules, nom avant DCI', () => {
    const r = searchMedications(catalog, 'dolip');
    expect(r.length).toBeGreaterThan(0);
    expect(r.every((m) => m.name.startsWith('DOLIPRANE'))).toBe(true);
    const amox = searchMedications(catalog, 'amoxicilline 500');
    expect(amox.length).toBeGreaterThan(0);
    expect(amox.every((m) => m.dci.includes('AMOXICILLINE') && m.strength.includes('500'))).toBe(true);
    expect(searchMedications(catalog, 'paracétamol')[0]?.dci).toContain('PARACETAMOL');
    expect(searchMedications(catalog, 'd')).toEqual([]);
  });

  it('remplit la ligne : nom et forme, dosage à part', () => {
    const m = searchMedications(catalog, 'doliprane 1 g secable')[0]!;
    expect(prescriptionLine(m)).toEqual({ medication: 'DOLIPRANE, comprimé sécable', dosage: '1 g' });
    expect(findMedication(catalog, 'DOLIPRANE, comprimé sécable')?.dci).toBe('PARACETAMOL');
    expect(findMedication(catalog, 'Augmentin 1 g sachet')?.dci).toContain('AMOXICILLINE');
    expect(findMedication(catalog, 'Produit inconnu')).toBeNull();
  });
});

describe('alerte allergie', () => {
  const amoxil = () => catalog.items.find((m) => m.name === 'AMOXIL')!;

  it('même principe actif, même nom commercial', () => {
    expect(allergyAlerts('AMOXIL, gélule', ['Amoxicilline'], catalog, amoxil())).toEqual([
      { allergy: 'Amoxicilline', reason: 'AMOXIL contient amoxicilline' },
    ]);
    // Allergie notée par nom commercial : le texte tapé librement est reconnu.
    expect(allergyAlerts('Augmentin 1 g', ['Augmentin'], catalog)).toHaveLength(1);
  });

  it('même famille, avec accents et texte libre autour', () => {
    const [a] = allergyAlerts('AMOXIL, gélule', ['Pénicillines (urticaire en 2019)'], catalog, amoxil());
    expect(a?.reason).toBe('AMOXIL contient amoxicilline, une pénicilline');
    const ibu = searchMedications(catalog, 'ibuprofene')[0]!;
    expect(allergyAlerts(prescriptionLine(ibu).medication, ['Aspirine'], catalog, ibu)[0]?.reason).toContain('anti-inflammatoire (AINS)');
  });

  it('allergie croisée pénicilline → céphalosporine', () => {
    const cef = searchMedications(catalog, 'cefixime')[0]!;
    const [a] = allergyAlerts(prescriptionLine(cef).medication, ['Pénicilline'], catalog, cef);
    expect(a?.reason).toContain('allergie croisée possible');
  });

  it('rien quand il n’y a pas de lien', () => {
    const para = searchMedications(catalog, 'doliprane')[0]!;
    expect(allergyAlerts(prescriptionLine(para).medication, ['Pénicilline', 'Pollen', 'Arachide'], catalog, para)).toEqual([]);
    expect(allergyAlerts('', ['Pénicilline'], catalog)).toEqual([]);
    expect(allergyAlerts('AMOXIL', [], catalog)).toEqual([]);
  });
});

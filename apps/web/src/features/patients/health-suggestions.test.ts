import { HEALTH_ENTRY_KINDS, LIMITS } from '@cura/shared';
import { beforeAll, describe, expect, it } from 'vitest';
import { allergyAlerts } from '@/features/medications/allergy';
import { loadMedicationCatalog, type MedicationCatalog, normalizeDrugText, searchMedications } from '@/features/medications/catalog';
import { searchHealthSuggestions } from './health-suggestions';
import { treatmentLabel } from './HealthLabelField';

let catalog: MedicationCatalog;
beforeAll(async () => {
  catalog = await loadMedicationCatalog();
});

const labels = (kind: Parameters<typeof searchHealthSuggestions>[0], q: string) =>
  searchHealthSuggestions(kind, q, catalog).map((s) => s.label);

describe('suggestions du profil santé', () => {
  it('saisie vide : les plus courantes ; au plus 10 ; intitulés valides et sans doublon', () => {
    expect(labels('vaccine', '')[0]).toBe('BCG (tuberculose)');
    for (const kind of HEALTH_ENTRY_KINDS) {
      if (kind === 'medication') continue;
      const all = searchHealthSuggestions(kind, '');
      expect(all.length).toBeGreaterThan(0);
      expect(all.length).toBeLessThanOrEqual(10);
      for (const s of all) expect(s.label.length).toBeLessThanOrEqual(LIMITS.healthLabel.max);
    }
  });

  it('début de mot, sans accents ni majuscules, et abréviations courantes', () => {
    expect(labels('condition', 'hta')[0]).toBe('Hypertension artérielle');
    expect(labels('condition', 'diabete')).toEqual(expect.arrayContaining(['Diabète de type 2', 'Diabète de type 1']));
    expect(labels('condition', 'bpco')[0]).toMatch(/^BPCO/);
    expect(labels('surgery', 'vesicule')[0]).toMatch(/^Cholécystectomie/);
    expect(labels('vaccine', 'hajj')[0]).toMatch(/^Méningocoque ACYW/);
    expect(labels('family_history', 'cancer s')).toContain('Cancer du sein');
    expect(labels('condition', 'zzzz')).toEqual([]);
  });

  it('allergies : la liste, puis les substances de la liste des médicaments', () => {
    expect(labels('allergy', 'peni')[0]).toBe('Pénicillines');
    expect(labels('allergy', 'amoxi')).toEqual(expect.arrayContaining(['Pénicillines', 'Amoxicilline']));
    // Pas deux fois la même chose (liste et substance) :
    expect(labels('allergy', 'paracet').filter((l) => normalizeDrugText(l) === 'PARACETAMOL')).toHaveLength(1);
    expect(labels('allergy', 'arach')[0]).toBe('Arachide');
  });

  it('chaque allergie médicamenteuse proposée déclenche l’alerte de l’ordonnance', () => {
    const cases: [allergy: string, drug: string][] = [
      ['Pénicillines', 'augmentin'],
      ['Céphalosporines', 'ceftriaxone'],
      ['Aspirine', 'aspegic'],
      ['Anti-inflammatoires (AINS)', 'ibuprofene'],
      ['Sulfamides (Bactrim)', 'sulfamethoxazole'],
      ['Macrolides', 'azithromycine'],
      ['Quinolones', 'ciprofloxacine'],
      ['Cyclines', 'doxycycline'],
      ['Aminosides', 'gentamicine'],
      ['Povidone iodée (Bétadine)', 'betadine'],
      ['Paracétamol', 'doliprane'],
      ['Codéine', 'codeine'],
      ['Tramadol', 'tramadol'],
    ];
    for (const [allergy, query] of cases) {
      expect(labels('allergy', '').concat(labels('allergy', allergy))).toContain(allergy);
      const drug = searchMedications(catalog, query)[0];
      expect(drug, query).toBeDefined();
      expect(allergyAlerts(drug!.name, [allergy], catalog, drug), `${allergy} / ${drug!.name}`).not.toEqual([]);
    }
    // Sans fausse alerte : « anti » seul ne désigne rien.
    const vitamin = searchMedications(catalog, 'doliprane')[0]!;
    expect(allergyAlerts(vitamin.name, ['Anti-inflammatoires (AINS)'], catalog, vitamin)).toEqual([]);
  });

  it('traitement régulier choisi dans la liste : nom, dosage et forme', () => {
    const m = searchMedications(catalog, 'doliprane 1 g secable')[0]!;
    expect(treatmentLabel(m)).toBe('DOLIPRANE 1 g, comprimé sécable');
  });
});

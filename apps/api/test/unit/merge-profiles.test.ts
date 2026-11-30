import { describe, expect, it } from 'vitest';
import { type MedicalFields, mergeMedicalProfiles } from '../../src/modules/medical/merge-profiles';

const empty: MedicalFields = {
  bloodType: null,
  allergies: [],
  chronicConditions: [],
  currentMedications: [],
  pastSurgeries: [],
  emergencyContactName: null,
  emergencyContactPhone: null,
  notes: null,
};

describe('fusion de profils médicaux (aucune perte d’information)', () => {
  it('unit les listes sans doublon (insensible à la casse), dossier historique d’abord', () => {
    const merged = mergeMedicalProfiles(
      { ...empty, allergies: ['Pénicilline', 'Lait'] },
      { ...empty, allergies: ['lait', 'Arachides'], currentMedications: ['Ventoline'] },
    );
    expect(merged.allergies).toEqual(['Pénicilline', 'Lait', 'Arachides']);
    expect(merged.currentMedications).toEqual(['Ventoline']);
  });

  it('champs simples : la valeur historique prime, sinon celle de l’app', () => {
    expect(mergeMedicalProfiles({ ...empty, bloodType: 'O+' }, { ...empty, bloodType: 'A-' }).bloodType).toBe('O+');
    expect(mergeMedicalProfiles({ ...empty }, { ...empty, bloodType: 'A-', notes: 'Asthme léger' })).toMatchObject({ bloodType: 'A-', notes: 'Asthme léger' });
  });

  it('le contact d’urgence n’est jamais mélangé entre les deux dossiers', () => {
    const merged = mergeMedicalProfiles(
      { ...empty, emergencyContactName: 'Fatima', emergencyContactPhone: '+212600000001' },
      { ...empty, emergencyContactName: 'Youssef', emergencyContactPhone: '+212600000002' },
    );
    expect(merged).toMatchObject({ emergencyContactName: 'Fatima', emergencyContactPhone: '+212600000001' });
    const fromSource = mergeMedicalProfiles(empty, { ...empty, emergencyContactName: 'Youssef', emergencyContactPhone: '+212600000002' });
    expect(fromSource).toMatchObject({ emergencyContactName: 'Youssef', emergencyContactPhone: '+212600000002' });
  });

  it('respecte la limite de 30 éléments (historique conservé en priorité)', () => {
    const target = Array.from({ length: 25 }, (_, i) => `Historique ${i}`);
    const source = Array.from({ length: 10 }, (_, i) => `App ${i}`);
    const merged = mergeMedicalProfiles({ ...empty, chronicConditions: target }, { ...empty, chronicConditions: source });
    expect(merged.chronicConditions).toHaveLength(30);
    expect(merged.chronicConditions.slice(0, 25)).toEqual(target);
  });
});

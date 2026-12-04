import type { AppointmentDto, FamilyMemberDto } from '@cura/shared';
import { fr } from '@/i18n/fr';
import { groupByPerson, peopleOf } from './people';

const LABELS = { me: fr.common.me, aRelative: fr.common.aRelative, relation: fr.relation };

const ME = { id: 'me', firstName: 'Youssef' };
const member = (id: string, firstName: string, relationship: FamilyMemberDto['relationship']) =>
  ({ patient: { id, firstName }, relationship }) as FamilyMemberDto;
const appt = (id: string, patientId: string) => ({ id, patientId }) as AppointmentDto;

describe('peopleOf', () => {
  it('soi-même d’abord (« Moi »), puis les proches avec leur lien formulé pour le titulaire', () => {
    expect(peopleOf(ME, [member('y', 'Yasmine', 'child'), member('k', 'Khadija', 'spouse')], LABELS)).toEqual([
      { id: 'me', firstName: 'Youssef', name: 'Moi', relation: null },
      { id: 'y', firstName: 'Yasmine', name: 'Yasmine', relation: 'votre enfant' },
      { id: 'k', firstName: 'Khadija', name: 'Khadija', relation: 'votre conjoint(e)' },
    ]);
  });
});

describe('groupByPerson', () => {
  const people = peopleOf(ME, [member('y', 'Yasmine', 'child'), member('a', 'Adam', 'child')], LABELS);

  it('une section par personne, dans l’ordre des personnes, ordre chronologique conservé ; pas de section vide', () => {
    const groups = groupByPerson([appt('1', 'y'), appt('2', 'me'), appt('3', 'y')], people, fr.common.aRelative);
    expect(groups.map((g) => [g.person.name, g.appointments.map((a) => a.id)])).toEqual([
      ['Moi', ['2']],
      ['Yasmine', ['1', '3']],
    ]);
  });

  it('rendez-vous d’un dossier inconnu (proche retiré entre-temps) : gardé, à la fin', () => {
    const groups = groupByPerson([appt('1', 'gone'), appt('2', 'me')], people, fr.common.aRelative);
    expect(groups.map((g) => g.person.name)).toEqual(['Moi', 'Un proche']);
  });
});

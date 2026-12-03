import type { AppointmentDto, FamilyMemberDto, FamilyRelationship } from '@cura/shared';

/** Une personne dont le compte gère les rendez-vous : soi-même ou un proche. */
export interface Person {
  id: string;
  firstName: string;
  /** Pour l'affichage : « Moi » ou le prénom. */
  name: string;
  /** null pour soi-même, sinon « votre enfant »… */
  relation: string | null;
}

/** Le proche est ___ du titulaire du compte : formulé pour le titulaire. */
const YOUR: Record<FamilyRelationship, string> = {
  child: 'votre enfant',
  parent: 'votre parent',
  spouse: 'votre conjoint(e)',
  sibling: 'votre frère ou sœur',
  other: 'un proche',
};

/** Soi-même d'abord, puis les proches dans l'ordre de la liste famille (du plus âgé au plus jeune). */
export function peopleOf(me: { id: string; firstName: string } | null, family: readonly FamilyMemberDto[]): Person[] {
  const self: Person[] = me ? [{ id: me.id, firstName: me.firstName, name: 'Moi', relation: null }] : [];
  return [
    ...self,
    ...family.map((m) => ({ id: m.patient.id, firstName: m.patient.firstName, name: m.patient.firstName, relation: YOUR[m.relationship] })),
  ];
}

export interface PersonGroup {
  person: Person;
  appointments: AppointmentDto[];
}

/**
 * Regroupe les rendez-vous par personne (sans changer leur ordre chronologique), dans l'ordre des
 * personnes. Seules les personnes qui ont des rendez-vous apparaissent. Un rendez-vous d'un dossier
 * inconnu (proche retiré entre-temps) va dans un groupe « Un proche » à la fin, jamais perdu.
 */
export function groupByPerson(appointments: readonly AppointmentDto[], people: readonly Person[]): PersonGroup[] {
  const byPatient = new Map<string, AppointmentDto[]>();
  for (const a of appointments) byPatient.set(a.patientId, [...(byPatient.get(a.patientId) ?? []), a]);

  const groups: PersonGroup[] = [];
  for (const person of people) {
    const list = byPatient.get(person.id);
    if (list) groups.push({ person, appointments: list });
    byPatient.delete(person.id);
  }
  for (const [id, list] of byPatient) {
    groups.push({ person: { id, firstName: 'Un proche', name: 'Un proche', relation: null }, appointments: list });
  }
  return groups;
}

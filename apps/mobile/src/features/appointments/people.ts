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

/** Textes dans la langue du patient : « Moi », et le lien du proche formulé pour le titulaire du compte. */
export interface PeopleLabels {
  me: string;
  aRelative: string;
  relation: Record<FamilyRelationship, string>;
}

/** Soi-même d'abord, puis les proches dans l'ordre de la liste famille (du plus âgé au plus jeune). */
export function peopleOf(me: { id: string; firstName: string } | null, family: readonly FamilyMemberDto[], labels: PeopleLabels): Person[] {
  const self: Person[] = me ? [{ id: me.id, firstName: me.firstName, name: labels.me, relation: null }] : [];
  return [
    ...self,
    ...family.map((m) => ({
      id: m.patient.id,
      firstName: m.patient.firstName,
      name: m.patient.firstName,
      relation: labels.relation[m.relationship],
    })),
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
export function groupByPerson(appointments: readonly AppointmentDto[], people: readonly Person[], aRelative: string): PersonGroup[] {
  const byPatient = new Map<string, AppointmentDto[]>();
  for (const a of appointments) byPatient.set(a.patientId, [...(byPatient.get(a.patientId) ?? []), a]);

  const groups: PersonGroup[] = [];
  for (const person of people) {
    const list = byPatient.get(person.id);
    if (list) groups.push({ person, appointments: list });
    byPatient.delete(person.id);
  }
  for (const [id, list] of byPatient) {
    groups.push({ person: { id, firstName: aRelative, name: aRelative, relation: null }, appointments: list });
  }
  return groups;
}

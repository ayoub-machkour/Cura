/**
 * Contenu des notifications push de rappel, fonction PURE.
 *
 * Confidentialité : une notification s'affiche sur l'écran VERROUILLÉ. Elle ne contient
 * jamais le motif (donnée de santé) : seulement le prénom, l'heure et le médecin.
 * Les boutons « Confirmer / Annuler » (catégorie) sont gérés par l'application, qui appelle
 * l'API authentifiée : aucun secret dans la notification.
 */
import type { Locale, PatientCoverageValue, ReminderPushData } from '@cura/shared';
import { formatReminderTime, papersReminder, relativeDayLabel } from './reminder-email';

export interface ReminderPushInput {
  appointmentId: string;
  kind: 'day_before' | 'two_hours_before';
  patientFirstName: string;
  doctorLastName: string;
  startsAt: Date;
  timezone: string;
  now: Date;
  canConfirm: boolean;
  coverage?: PatientCoverageValue | null;
}

export interface ReminderPushContent {
  title: string;
  body: string;
  data: ReminderPushData;
  /** Catégorie déclarée par l'app, avec le bouton « Confirmer » ; absente si déjà confirmé (Android refuse une catégorie sans action). */
  categoryId?: 'appointment_reminder';
  /** Canal Android (créé par l'app) : l'utilisateur peut régler les rappels séparément. */
  channelId: 'reminders';
}

export function buildReminderPush(input: ReminderPushInput, locale: Locale = 'fr'): ReminderPushContent {
  const time = formatReminderTime(input.startsAt, input.timezone, locale);
  const when = relativeDayLabel(input.startsAt, input.now, input.timezone, locale);
  const ar = locale === 'ar';
  const papers = papersReminder(input.coverage, locale);
  const body = ar
    ? `${input.patientFirstName}: ${when} على ${time} مع الدكتور ${input.doctorLastName}`
    : `${input.patientFirstName} : ${when} à ${time} avec Dr ${input.doctorLastName}`;
  return {
    title: ar ? 'تذكير بالموعد' : 'Rappel de rendez-vous',
    body: papers ? `${body}\n${papers}` : body,
    data: { type: 'appointment_reminder', appointmentId: input.appointmentId, kind: input.kind, canConfirm: input.canConfirm },
    ...(input.canConfirm ? { categoryId: 'appointment_reminder' as const } : {}),
    channelId: 'reminders',
  };
}

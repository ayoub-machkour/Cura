/**
 * Contenu des emails de rappel — fonction PURE (testable sans serveur SMTP).
 *
 * - Heure affichée dans le fuseau du MÉDECIN (celui du cabinet), jamais celui du serveur.
 * - « aujourd'hui » / « demain » calculés sur le calendrier local, pas sur 24 h glissantes.
 * - Toute valeur insérée dans le HTML est échappée (défense en profondeur contre l'injection).
 * - Version texte fournie pour les messageries sans HTML.
 */

export interface ReminderEmailInput {
  clinicName: string;
  patientFirstName: string;
  patientLastName: string;
  doctorLastName: string;
  serviceLabel: string;
  startsAt: Date;
  timezone: string;
  now: Date;
  /** null si le RDV est déjà confirmé (pas de bouton « Confirmer »). */
  confirmUrl: string | null;
  cancelUrl: string;
  manageUrl: string;
}

export interface RenderedEmail {
  subject: string;
  text: string;
  html: string;
}

const escapeHtml = (value: string) =>
  value.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const localDay = (date: Date, timeZone: string) =>
  new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);

export function relativeDayLabel(startsAt: Date, now: Date, timeZone: string): string {
  const day = localDay(startsAt, timeZone);
  if (day === localDay(now, timeZone)) return 'aujourd’hui';
  if (day === localDay(new Date(now.getTime() + 86_400_000), timeZone)) return 'demain';
  return `le ${new Intl.DateTimeFormat('fr-FR', { timeZone, weekday: 'long', day: 'numeric', month: 'long' }).format(startsAt)}`;
}

export function buildReminderEmail(input: ReminderEmailInput): RenderedEmail {
  const { timezone: timeZone } = input;
  const time = new Intl.DateTimeFormat('fr-FR', { timeZone, hour: '2-digit', minute: '2-digit' }).format(input.startsAt);
  const fullDate = new Intl.DateTimeFormat('fr-FR', { timeZone, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(
    input.startsAt,
  );
  const when = relativeDayLabel(input.startsAt, input.now, timeZone);
  const doctor = `Dr ${input.doctorLastName}`;
  const patient = `${input.patientFirstName} ${input.patientLastName}`;

  const subject = `Rappel : rendez-vous de ${input.patientFirstName} ${when} à ${time} avec ${doctor}`;

  const text = [
    `Bonjour,`,
    ``,
    `Nous vous rappelons le rendez-vous de ${patient} ${when} à ${time}.`,
    ``,
    `  Date : ${fullDate} à ${time}`,
    `  Médecin : ${doctor}`,
    `  Motif : ${input.serviceLabel}`,
    ``,
    ...(input.confirmUrl ? [`Confirmer la présence : ${input.confirmUrl}`] : [`Votre présence est déjà confirmée. Merci !`]),
    `Annuler le rendez-vous : ${input.cancelUrl}`,
    `Changer de date : ${input.manageUrl}`,
    ``,
    `En cas d’empêchement, merci de prévenir le cabinet afin de libérer le créneau pour un autre patient.`,
    ``,
    `${input.clinicName}`,
    `Message automatique, merci de ne pas y répondre.`,
  ].join('\n');

  const e = escapeHtml;
  const button = (href: string, label: string, color: string) =>
    `<a href="${e(href)}" style="display:inline-block;margin:4px 8px 4px 0;padding:12px 20px;border-radius:8px;background:${color};color:#ffffff;text-decoration:none;font-weight:600">${e(label)}</a>`;

  const html = `<!doctype html>
<html lang="fr"><body style="margin:0;padding:24px;background:#f4f6f8;font-family:Arial,Helvetica,sans-serif;color:#1f2933">
<table role="presentation" width="100%" style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:12px;padding:24px">
<tr><td>
<p style="margin:0 0 4px;color:#52606d;font-size:14px">${e(input.clinicName)}</p>
<h1 style="margin:0 0 16px;font-size:20px">Rappel de rendez-vous</h1>
<p>Bonjour,</p>
<p>Nous vous rappelons le rendez-vous de <strong>${e(patient)}</strong> <strong>${e(when)} à ${e(time)}</strong>.</p>
<table role="presentation" style="margin:16px 0;font-size:15px">
<tr><td style="padding:4px 12px 4px 0;color:#52606d">Date</td><td>${e(fullDate)} à ${e(time)}</td></tr>
<tr><td style="padding:4px 12px 4px 0;color:#52606d">Médecin</td><td>${e(doctor)}</td></tr>
<tr><td style="padding:4px 12px 4px 0;color:#52606d">Motif</td><td>${e(input.serviceLabel)}</td></tr>
</table>
<p>${
    input.confirmUrl
      ? button(input.confirmUrl, 'Confirmer ma présence', '#16a34a')
      : '<span style="color:#16a34a;font-weight:600">Présence confirmée. Merci !</span><br>'
  }${button(input.cancelUrl, 'Annuler', '#dc2626')}${button(input.manageUrl, 'Changer de date', '#2563eb')}</p>
<p style="color:#52606d;font-size:13px">En cas d’empêchement, merci de prévenir le cabinet afin de libérer le créneau pour un autre patient.</p>
<p style="color:#9aa5b1;font-size:12px">Message automatique, merci de ne pas y répondre.</p>
</td></tr></table></body></html>`;

  return { subject, text, html };
}

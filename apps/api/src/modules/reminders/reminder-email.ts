/**
 * Contenu des emails de rappel, fonction PURE (testable sans serveur SMTP).
 *
 * - Heure affichée dans le fuseau du MÉDECIN (celui du cabinet), jamais celui du serveur.
 * - « aujourd'hui » / « demain » calculés sur le calendrier local, pas sur 24 h glissantes.
 * - Toute valeur insérée dans le HTML est échappée (défense en profondeur contre l'injection).
 * - Version texte fournie pour les messageries sans HTML.
 * - Dans la langue du destinataire (français ou darija en lettres arabes, de droite à gauche).
 */
import { labelsFor, type Locale, type PatientCoverageValue } from '@cura/shared';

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
  /** Adresse du cabinet, si renseignée. */
  cabinetAddress?: string | null;
  /** Liens d'itinéraire (Google Maps, Waze) vers le cabinet : seulement si sa position exacte est connue. */
  directions?: { googleMaps: string; waze: string } | null;
  /** Couverture du patient : rappel d'apporter sa carte et sa feuille de soins. */
  coverage?: PatientCoverageValue | null;
}

/** « N'oubliez pas votre carte CNSS et votre feuille de soins » ; rien sans couverture connue. */
export function papersReminder(coverage: PatientCoverageValue | null | undefined, locale: Locale = 'fr'): string | null {
  if (!coverage || coverage === 'none') return null;
  if (locale === 'ar') {
    // Sans le sigle (CNSS, CNOPS… en lettres latines) : la phrase reste en arabe.
    return coverage === 'private' ? 'ما تنساش شهادة التأمين وورقة العلاج.' : 'ما تنساش بطاقة التغطية الصحية ديالك وورقة العلاج.';
  }
  return coverage === 'private'
    ? 'N’oubliez pas votre attestation d’assurance et votre feuille de soins.'
    : `N’oubliez pas votre carte ${labelsFor(locale).coverage[coverage]} et votre feuille de soins.`;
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

/** Langue d'affichage → locale Intl (chiffres latins en darija, comme dans l'application). */
const INTL: Record<Locale, string> = { fr: 'fr-FR', ar: 'ar-MA' };
const DIRECTION_MARKS = new RegExp(`[${String.fromCharCode(0x200e, 0x200f)}]`, 'g');
const format = (locale: Locale, timeZone: string, options: Intl.DateTimeFormatOptions, date: Date) =>
  new Intl.DateTimeFormat(INTL[locale], { timeZone, ...options }).format(date).replace(DIRECTION_MARKS, '');

export const formatReminderTime = (date: Date, timeZone: string, locale: Locale = 'fr') =>
  format(locale, timeZone, { hour: '2-digit', minute: '2-digit' }, date);

/** « du samedi 21 juin à 09:00 » / « ديال نهار السبت 21 يونيو مع 09:00 » : à la suite de « votre rendez-vous ». */
export function appointmentWhen(date: Date, timeZone: string, locale: Locale = 'fr'): string {
  const day = format(locale, timeZone, { weekday: 'long', day: 'numeric', month: 'long' }, date);
  const time = formatReminderTime(date, timeZone, locale);
  return locale === 'ar' ? `ديال نهار ${day} مع ${time}` : `du ${day} à ${time}`;
}

export function relativeDayLabel(startsAt: Date, now: Date, timeZone: string, locale: Locale = 'fr'): string {
  const day = localDay(startsAt, timeZone);
  const ar = locale === 'ar';
  if (day === localDay(now, timeZone)) return ar ? 'اليوم' : 'aujourd’hui';
  if (day === localDay(new Date(now.getTime() + 86_400_000), timeZone)) return ar ? 'غدا' : 'demain';
  const date = format(locale, timeZone, { weekday: 'long', day: 'numeric', month: 'long' }, startsAt);
  return ar ? `نهار ${date}` : `le ${date}`;
}

/** Textes de l'email dans chaque langue. */
const TEXT = {
  fr: {
    doctor: (name: string) => `Dr ${name}`,
    subject: (first: string, when: string, time: string, doctor: string) => `Rappel : rendez-vous de ${first} ${when} à ${time} avec ${doctor}`,
    title: 'Rappel de rendez-vous',
    hello: 'Bonjour,',
    intro: (patient: string, whenAt: string) => `Nous vous rappelons le rendez-vous de ${patient} ${whenAt}.`,
    at: (day: string, time: string) => `${day} à ${time}`,
    date: 'Date',
    doctorLabel: 'Médecin',
    reason: 'Motif',
    address: 'Adresse',
    directions: 'Itinéraire',
    confirm: 'Confirmer ma présence',
    confirmText: 'Confirmer la présence',
    confirmed: 'Présence confirmée. Merci !',
    confirmedText: 'Votre présence est déjà confirmée. Merci !',
    cancel: 'Annuler',
    cancelText: 'Annuler le rendez-vous',
    change: 'Changer de date',
    warn: 'En cas d’empêchement, merci de prévenir le cabinet afin de libérer le créneau pour un autre patient.',
    automatic: 'Message automatique, merci de ne pas y répondre.',
  },
  ar: {
    doctor: (name: string) => `الدكتور ${name}`,
    subject: (_first: string, when: string, time: string) => `تذكير: عندك موعد ${when} على ${time}`,
    title: 'تذكير بالموعد',
    hello: 'السلام،',
    intro: (_patient: string, whenAt: string) => `كنفكروك بالموعد ديالك ${whenAt}.`,
    at: (day: string, time: string) => `${day} على ${time}`,
    date: 'التاريخ',
    doctorLabel: 'الطبيب',
    reason: 'السبب',
    address: 'العنوان',
    directions: 'الطريق',
    confirm: 'أكّد الحضور ديالي',
    confirmText: 'أكّد الحضور',
    confirmed: 'الحضور متأكد. شكرا!',
    confirmedText: 'الحضور ديالك ديجا متأكد. شكرا!',
    cancel: 'لغي',
    cancelText: 'لغي الموعد',
    change: 'بدّل التاريخ',
    warn: 'إلا ماغاديش تقدر تجي، عافاك علّم العيادة باش يعطيو الوقت لمريض آخر.',
    automatic: 'ميساج أوتوماتيكي، عافاك ماتجاوبش عليه.',
  },
} satisfies Record<Locale, unknown>;

export function buildReminderEmail(input: ReminderEmailInput, locale: Locale = 'fr'): RenderedEmail {
  const t = TEXT[locale];
  const { timezone: timeZone } = input;
  const time = formatReminderTime(input.startsAt, timeZone, locale);
  const fullDate = format(locale, timeZone, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }, input.startsAt);
  const when = relativeDayLabel(input.startsAt, input.now, timeZone, locale);
  const doctor = t.doctor(input.doctorLastName);
  const patient = `${input.patientFirstName} ${input.patientLastName}`;

  const subject = t.subject(input.patientFirstName, when, time, doctor);
  const papers = papersReminder(input.coverage, locale);

  const text = [
    t.hello,
    ``,
    t.intro(patient, t.at(when, time)),
    ``,
    `  ${t.date} : ${t.at(fullDate, time)}`,
    `  ${t.doctorLabel} : ${doctor}`,
    `  ${t.reason} : ${input.serviceLabel}`,
    ...(input.cabinetAddress ? [`  ${t.address} : ${input.cabinetAddress}`] : []),
    ...(input.directions ? [``, `${t.directions} : Google Maps ${input.directions.googleMaps}`, `${t.directions} : Waze ${input.directions.waze}`] : []),
    ...(papers ? [``, papers] : []),
    ``,
    ...(input.confirmUrl ? [`${t.confirmText} : ${input.confirmUrl}`] : [t.confirmedText]),
    `${t.cancelText} : ${input.cancelUrl}`,
    `${t.change} : ${input.manageUrl}`,
    ``,
    t.warn,
    ``,
    `${input.clinicName}`,
    t.automatic,
  ].join('\n');

  const e = escapeHtml;
  const rtl = locale === 'ar';
  const cell = rtl ? 'padding:4px 0 4px 12px' : 'padding:4px 12px 4px 0';
  const button = (href: string, label: string, color: string) =>
    `<a href="${e(href)}" style="display:inline-block;margin:4px ${rtl ? '0 4px 8px' : '8px 4px 0'};padding:12px 20px;border-radius:8px;background:${color};color:#ffffff;text-decoration:none;font-weight:600">${e(label)}</a>`;

  const html = `<!doctype html>
<html lang="${rtl ? 'ar-MA' : 'fr'}" dir="${rtl ? 'rtl' : 'ltr'}"><body style="margin:0;padding:24px;background:#f4f6f8;font-family:Arial,Helvetica,sans-serif;color:#1f2933;text-align:${rtl ? 'right' : 'left'}">
<table role="presentation" width="100%" style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:12px;padding:24px">
<tr><td>
<p style="margin:0 0 4px;color:#52606d;font-size:14px">${e(input.clinicName)}</p>
<h1 style="margin:0 0 16px;font-size:20px">${e(t.title)}</h1>
<p>${e(t.hello)}</p>
<p>${e(t.intro(patient, t.at(when, time)))}</p>
<table role="presentation" style="margin:16px 0;font-size:15px">
<tr><td style="${cell};color:#52606d">${e(t.date)}</td><td>${e(t.at(fullDate, time))}</td></tr>
<tr><td style="${cell};color:#52606d">${e(t.doctorLabel)}</td><td>${e(doctor)}</td></tr>
<tr><td style="${cell};color:#52606d">${e(t.reason)}</td><td>${e(input.serviceLabel)}</td></tr>${
    input.cabinetAddress ? `
<tr><td style="${cell};color:#52606d">${e(t.address)}</td><td>${e(input.cabinetAddress)}</td></tr>` : ''
  }
</table>${
    input.directions
      ? `
<p><span style="color:#52606d">${e(t.directions)} :</span>${button(input.directions.googleMaps, 'Google Maps', '#334e68')}${button(input.directions.waze, 'Waze', '#334e68')}</p>`
      : ''
  }
${papers ? `<p style="padding:10px 12px;border-radius:8px;background:#fff7e6">${e(papers)}</p>\n` : ''}<p>${
    input.confirmUrl
      ? button(input.confirmUrl, t.confirm, '#16a34a')
      : `<span style="color:#16a34a;font-weight:600">${e(t.confirmed)}</span><br>`
  }${button(input.cancelUrl, t.cancel, '#dc2626')}${button(input.manageUrl, t.change, '#2563eb')}</p>
<p style="color:#52606d;font-size:13px">${e(t.warn)}</p>
<p style="color:#9aa5b1;font-size:12px">${e(t.automatic)}</p>
</td></tr></table></body></html>`;

  return { subject, text, html };
}

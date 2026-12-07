/**
 * Notifications du parcours de visite, sur les téléphones du patient (et des proches qui gèrent
 * son dossier) : « le médecin vous appelle », un remerciement à la fin de la visite, et un merci pour
 * leur patience quand le médecin a pris du retard (avec l'heure de passage décalée quand elle est connue).
 * Simples informations, envoyées au mieux après l'enregistrement : un échec ne bloque jamais le médecin.
 */
import type { Locale, VisitPushData } from '@cura/shared';
import { appointmentWhen, formatReminderTime } from './reminder-email';
import type { PushSender } from '../../infra/push';
import type { AppLogger } from '../../infra/logger';
import type { PushRepository } from '../push/push.repository';
import type { RemindersRepository } from './reminders.repository';

export type VisitPushEvent =
  | 'called'
  | 'completed'
  | 'delayed'
  | 'late'
  | 'announced_delay'
  | 'cancelled_by_patient'
  | 'cancelled_by_cabinet'
  | 'rescheduled_by_cabinet'
  | 'missed';

interface VisitPushInput {
  appointmentId: string;
  patientFirstName: string;
  doctorLastName: string;
  startsAt: Date;
  timezone: string;
  /** Retard annoncé par le cabinet, en minutes. */
  minutes?: number;
  /** Heure de l'annonce : décalage calculé à partir du rendez-vous, ou de maintenant s'il est passé. */
  now?: Date;
}

/** Heure de passage estimée avec le retard annoncé. */
export const expectedAt = (startsAt: Date, minutes: number, now: Date) => new Date(Math.max(startsAt.getTime(), now.getTime()) + minutes * 60_000);

/** « vers 10:05 au lieu de 10:00 » (ou « vers 10:35 » si l'heure du rendez-vous est déjà passée). */
function shifted(i: VisitPushInput, locale: Locale): string {
  const now = i.now ?? new Date();
  const at = formatReminderTime(expectedAt(i.startsAt, i.minutes ?? 0, now), i.timezone, locale);
  const was = formatReminderTime(i.startsAt, i.timezone, locale);
  if (i.startsAt.getTime() < now.getTime()) return locale === 'ar' ? `تقريبا مع ${at}` : `vers ${at}`;
  return locale === 'ar' ? `تقريبا مع ${at} عوض ${was}` : `vers ${at} au lieu de ${was}`;
}

/** Date et heure du rendez-vous, dans la langue du destinataire. */
const when = (i: VisitPushInput, locale: Locale) => appointmentWhen(i.startsAt, i.timezone, locale);

const TEXTS: Record<Locale, Record<VisitPushEvent, (i: VisitPushInput) => { title: string; body: string }>> = {
  fr: {
    called: (i) => ({ title: 'Le médecin vous appelle', body: `${i.patientFirstName} : c’est votre tour, Dr ${i.doctorLastName} vous attend.` }),
    completed: (i) => ({
      title: 'Merci pour votre confiance',
      body: `${i.patientFirstName}, merci d’avoir consulté Dr ${i.doctorLastName}. Nous vous souhaitons un bon rétablissement.`,
    }),
    delayed: (i) => ({
      title: 'Merci pour votre patience',
      body: `${i.patientFirstName}, une consultation dure un peu plus longtemps que prévu chez Dr ${i.doctorLastName}. Merci beaucoup pour votre patience ; nous vous recevrons dès que possible.`,
    }),
    late: (i) => ({
      title: 'Merci pour votre patience',
      body: `${i.patientFirstName}, Dr ${i.doctorLastName} a un peu de retard aujourd’hui. Merci beaucoup pour votre patience ; nous vous recevrons dès que possible.`,
    }),
    announced_delay: (i) => ({
      title: `Environ ${i.minutes ?? 0} minutes de retard`,
      body: `${i.patientFirstName}, Dr ${i.doctorLastName} a environ ${i.minutes ?? 0} minutes de retard aujourd’hui : votre passage est prévu ${shifted(i, 'fr')}. Merci beaucoup pour votre patience et votre compréhension.`,
    }),
    cancelled_by_patient: (i) => ({
      title: 'Rendez-vous annulé',
      body: `${i.patientFirstName}, votre rendez-vous ${when(i, 'fr')} chez Dr ${i.doctorLastName} est bien annulé. Prenez soin de vous ; nous restons là si besoin.`,
    }),
    rescheduled_by_cabinet: (i) => ({
      title: 'Rendez-vous déplacé par le cabinet',
      body: `${i.patientFirstName}, le cabinet a déplacé votre rendez-vous : nouveau rendez-vous ${when(i, 'fr')} chez le Dr ${i.doctorLastName}. Merci de confirmer votre présence dans l’application, ou d’appeler le cabinet si l’heure ne vous convient pas.`,
    }),
    cancelled_by_cabinet: (i) => ({
      title: 'Rendez-vous annulé par le cabinet',
      body: `${i.patientFirstName}, le cabinet du Dr ${i.doctorLastName} a dû annuler votre rendez-vous ${when(i, 'fr')}. Toutes nos excuses. Vous pouvez reprendre rendez-vous dans l’application. Bonne santé !`,
    }),
    missed: (i) => ({
      title: 'Nous ne vous avons pas vu',
      body: `${i.patientFirstName}, nous ne vous avons pas vu à votre rendez-vous ${when(i, 'fr')} chez Dr ${i.doctorLastName}. Nous espérons que tout va bien. Si besoin, reprenez rendez-vous dans l’application.`,
    }),
  },
  ar: {
    called: (i) => ({ title: 'الطبيب كيعيط ليك', body: `${i.patientFirstName}: جا الدور ديالك، الدكتور ${i.doctorLastName} كيتسناك.` }),
    completed: (i) => ({
      title: 'شكرا على الثقة ديالك',
      body: `${i.patientFirstName}، شكرا على الزيارة عند الدكتور ${i.doctorLastName}. الله يشافيك ويعافيك.`,
    }),
    delayed: (i) => ({
      title: 'شكرا على الصبر ديالك',
      body: `${i.patientFirstName}، واحد الفحص عند الدكتور ${i.doctorLastName} طوّل شوية كثر من المعتاد. شكرا بزاف على الصبر ديالك، غادي نستقبلوك فأقرب وقت.`,
    }),
    late: (i) => ({
      title: 'شكرا على الصبر ديالك',
      body: `${i.patientFirstName}، الدكتور ${i.doctorLastName} متعطل شوية اليوم. شكرا بزاف على الصبر ديالك، غادي نستقبلوك فأقرب وقت.`,
    }),
    announced_delay: (i) => ({
      title: `تعطال تقريبا ${i.minutes ?? 0} دقيقة`,
      body: `${i.patientFirstName}، الدكتور ${i.doctorLastName} متعطل تقريبا ${i.minutes ?? 0} دقيقة اليوم: الدور ديالك غادي يكون ${shifted(i, 'ar')}. شكرا بزاف على الصبر والتفهم ديالك.`,
    }),
    cancelled_by_patient: (i) => ({
      title: 'الموعد تلغى',
      body: `${i.patientFirstName}، الموعد ديالك ${when(i, 'ar')} عند الدكتور ${i.doctorLastName} تلغى. الله يعطيك الصحة، وحنا ديما هنا إلا احتاجيتي.`,
    }),
    rescheduled_by_cabinet: (i) => ({
      title: 'العيادة بدّلات الموعد',
      body: `${i.patientFirstName}، العيادة بدّلات الموعد ديالك: الموعد الجديد ${when(i, 'ar')} عند الدكتور ${i.doctorLastName}. أكّد الحضور ديالك فالتطبيق، ولا عيّط للعيادة إلا الوقت ما ناسبكش.`,
    }),
    cancelled_by_cabinet: (i) => ({
      title: 'العيادة لغات الموعد',
      body: `${i.patientFirstName}، العيادة ديال الدكتور ${i.doctorLastName} اضطرات تلغي الموعد ديالك ${when(i, 'ar')}. سمح لينا. تقدر تاخد موعد جديد من التطبيق. الله يعطيك الصحة!`,
    }),
    missed: (i) => ({
      title: 'ماشفناكش',
      body: `${i.patientFirstName}، ماشفناكش فالموعد ديالك ${when(i, 'ar')} عند الدكتور ${i.doctorLastName}. نتمناو تكون لاباس. إلا احتاجيتي، خود موعد جديد من التطبيق.`,
    }),
  },
};

const DATA_TYPE = {
  called: 'appointment_called',
  completed: 'visit_completed',
  delayed: 'doctor_delayed',
  late: 'doctor_late',
  announced_delay: 'doctor_late',
  cancelled_by_patient: 'appointment_cancelled',
  cancelled_by_cabinet: 'appointment_cancelled',
  rescheduled_by_cabinet: 'appointment_rescheduled',
  missed: 'visit_missed',
} as const;

export function buildVisitPush(event: VisitPushEvent, input: VisitPushInput, locale: Locale = 'fr') {
  const data: VisitPushData = { type: DATA_TYPE[event], appointmentId: input.appointmentId };
  return { ...TEXTS[locale][event](input), data, channelId: 'reminders' as const };
}

interface Deps {
  reminders: RemindersRepository;
  push: PushSender;
  pushDevices: PushRepository;
  enabled: boolean;
  logger: AppLogger;
}

export class VisitNotifier {
  constructor(private readonly deps: Deps) {}

  /** Ne lève jamais : la visite est déjà enregistrée, la notification n'est qu'une information. */
  async notify(appointmentId: string, event: VisitPushEvent, extra: { minutes?: number; now?: Date } = {}): Promise<void> {
    const { reminders, push, pushDevices, enabled, logger } = this.deps;
    if (!enabled) return;
    try {
      const ctx = await reminders.loadContext(appointmentId);
      if (!ctx || ctx.pushTokens.length === 0) return;
      const devices = ctx.pushTokens;
      const tickets = await push.send(devices.map((d) => ({ to: d.token, ...buildVisitPush(event, { ...ctx, ...extra, appointmentId }, d.locale) })));
      await pushDevices.disable(tickets.flatMap((t, i) => (!t.ok && t.deviceNotRegistered ? [devices[i]!.id] : [])));
      logger.info({ event: 'visit.push_sent', kind: event, appointmentId, sent: tickets.filter((t) => t.ok).length }, 'visit notification sent');
    } catch (err) {
      logger.warn(
        { event: 'visit.push_failed', kind: event, appointmentId, err: { message: err instanceof Error ? err.message : String(err) } },
        'visit notification failed',
      );
    }
  }
}

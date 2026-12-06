/**
 * Notifications du parcours de visite, sur les téléphones du patient (et des proches qui gèrent
 * son dossier) : « le médecin vous appelle », un remerciement à la fin de la visite, et des excuses
 * quand le médecin a pris du retard.
 * Simples informations, envoyées au mieux après l'enregistrement : un échec ne bloque jamais le médecin.
 */
import type { Locale, VisitPushData } from '@cura/shared';
import { appointmentWhen } from './reminder-email';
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
  | 'missed';

interface VisitPushInput {
  appointmentId: string;
  patientFirstName: string;
  doctorLastName: string;
  startsAt: Date;
  timezone: string;
  /** Retard annoncé par le cabinet, en minutes. */
  minutes?: number;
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
      title: 'Le médecin a pris du retard',
      body: `${i.patientFirstName}, une consultation dure plus longtemps que prévu chez Dr ${i.doctorLastName}. Toutes nos excuses pour l’attente.`,
    }),
    late: (i) => ({
      title: 'Le médecin a pris du retard',
      body: `${i.patientFirstName}, Dr ${i.doctorLastName} a pris du retard aujourd’hui. Toutes nos excuses pour l’attente ; nous vous recevrons dès que possible.`,
    }),
    announced_delay: (i) => ({
      title: 'Le médecin aura du retard',
      body: `${i.patientFirstName}, Dr ${i.doctorLastName} aura environ ${i.minutes ?? 0} minutes de retard aujourd’hui. Toutes nos excuses ; nous vous recevrons dès que possible.`,
    }),
    cancelled_by_patient: (i) => ({
      title: 'Rendez-vous annulé',
      body: `${i.patientFirstName}, votre rendez-vous ${when(i, 'fr')} chez Dr ${i.doctorLastName} est bien annulé. Prenez soin de vous ; nous restons là si besoin.`,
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
      title: 'الطبيب تعطل شوية',
      body: `${i.patientFirstName}، واحد الفحص عند الدكتور ${i.doctorLastName} طوّل كثر من المعتاد. سمحو لينا على التعطال.`,
    }),
    late: (i) => ({
      title: 'الطبيب تعطل شوية',
      body: `${i.patientFirstName}، الدكتور ${i.doctorLastName} تعطل اليوم. سمحو لينا على الانتظار، غادي نستقبلوك فأقرب وقت.`,
    }),
    announced_delay: (i) => ({
      title: 'الطبيب غادي يتعطل',
      body: `${i.patientFirstName}، الدكتور ${i.doctorLastName} غادي يتعطل تقريبا ${i.minutes ?? 0} دقيقة اليوم. سمحو لينا، غادي نستقبلوك فأقرب وقت.`,
    }),
    cancelled_by_patient: (i) => ({
      title: 'الموعد تلغى',
      body: `${i.patientFirstName}، الموعد ديالك ${when(i, 'ar')} عند الدكتور ${i.doctorLastName} تلغى. الله يعطيك الصحة، وحنا ديما هنا إلا احتاجيتي.`,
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
  async notify(appointmentId: string, event: VisitPushEvent, extra: { minutes?: number } = {}): Promise<void> {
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

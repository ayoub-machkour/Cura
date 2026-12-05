/**
 * Notifications du parcours de visite, sur les téléphones du patient (et des proches qui gèrent
 * son dossier) : « le médecin vous appelle », puis un remerciement à la fin de la visite.
 * Simples informations, envoyées au mieux après l'enregistrement : un échec ne bloque jamais le médecin.
 */
import type { Locale, VisitPushData } from '@cura/shared';
import type { PushSender } from '../../infra/push';
import type { AppLogger } from '../../infra/logger';
import type { PushRepository } from '../push/push.repository';
import type { RemindersRepository } from './reminders.repository';

export type VisitPushEvent = 'called' | 'completed';

interface VisitPushInput {
  appointmentId: string;
  patientFirstName: string;
  doctorLastName: string;
}

const TEXTS: Record<Locale, Record<VisitPushEvent, (i: VisitPushInput) => { title: string; body: string }>> = {
  fr: {
    called: (i) => ({ title: 'Le médecin vous appelle', body: `${i.patientFirstName} : c’est votre tour, Dr ${i.doctorLastName} vous attend.` }),
    completed: (i) => ({
      title: 'Merci pour votre confiance',
      body: `${i.patientFirstName}, merci d’avoir consulté Dr ${i.doctorLastName}. Nous vous souhaitons un bon rétablissement.`,
    }),
  },
  ar: {
    called: (i) => ({ title: 'الطبيب كيعيط ليك', body: `${i.patientFirstName}: جا الدور ديالك، الدكتور ${i.doctorLastName} كيتسناك.` }),
    completed: (i) => ({
      title: 'شكرا على الثقة ديالك',
      body: `${i.patientFirstName}، شكرا على الزيارة عند الدكتور ${i.doctorLastName}. الله يشافيك ويعافيك.`,
    }),
  },
};

const DATA_TYPE = { called: 'appointment_called', completed: 'visit_completed' } as const;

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
  async notify(appointmentId: string, event: VisitPushEvent): Promise<void> {
    const { reminders, push, pushDevices, enabled, logger } = this.deps;
    if (!enabled) return;
    try {
      const ctx = await reminders.loadContext(appointmentId);
      if (!ctx || ctx.pushTokens.length === 0) return;
      const devices = ctx.pushTokens;
      const tickets = await push.send(devices.map((d) => ({ to: d.token, ...buildVisitPush(event, { ...ctx, appointmentId }, d.locale) })));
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

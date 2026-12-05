/**
 * « Le médecin vous appelle » : quand le médecin appelle le patient en consultation, ses
 * téléphones (et ceux des proches qui gèrent son dossier) reçoivent une simple information.
 * Envoi au mieux, après l'enregistrement de l'appel : un échec ne bloque jamais le médecin.
 */
import type { CalledPushData, Locale } from '@cura/shared';
import type { PushSender } from '../../infra/push';
import type { AppLogger } from '../../infra/logger';
import type { PushRepository } from '../push/push.repository';
import type { RemindersRepository } from './reminders.repository';

export function buildCalledPush(input: { appointmentId: string; patientFirstName: string; doctorLastName: string }, locale: Locale = 'fr') {
  const data: CalledPushData = { type: 'appointment_called', appointmentId: input.appointmentId };
  return locale === 'ar'
    ? {
        title: 'الطبيب كيعيط ليك',
        body: `${input.patientFirstName}: جا الدور ديالك، الدكتور ${input.doctorLastName} كيتسناك.`,
        data,
        channelId: 'reminders' as const,
      }
    : {
        title: 'Le médecin vous appelle',
        body: `${input.patientFirstName} : c’est votre tour, Dr ${input.doctorLastName} vous attend.`,
        data,
        channelId: 'reminders' as const,
      };
}

interface Deps {
  reminders: RemindersRepository;
  push: PushSender;
  pushDevices: PushRepository;
  enabled: boolean;
  logger: AppLogger;
}

export class CallNotifier {
  constructor(private readonly deps: Deps) {}

  /** Ne lève jamais : l'appel est déjà enregistré, la notification n'est qu'une information. */
  async notify(appointmentId: string): Promise<void> {
    const { reminders, push, pushDevices, enabled, logger } = this.deps;
    if (!enabled) return;
    try {
      const ctx = await reminders.loadContext(appointmentId);
      if (!ctx || ctx.pushTokens.length === 0) return;
      const devices = ctx.pushTokens;
      const tickets = await push.send(devices.map((d) => ({ to: d.token, ...buildCalledPush({ ...ctx, appointmentId }, d.locale) })));
      await pushDevices.disable(tickets.flatMap((t, i) => (!t.ok && t.deviceNotRegistered ? [devices[i]!.id] : [])));
      logger.info({ event: 'visit.called_push', appointmentId, sent: tickets.filter((t) => t.ok).length }, 'called notification sent');
    } catch (err) {
      logger.warn({ event: 'visit.called_push_failed', appointmentId, err: { message: err instanceof Error ? err.message : String(err) } }, 'called notification failed');
    }
  }
}

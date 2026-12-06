import type { Container } from '../../container';
import { ReminderDispatcher } from './reminder-dispatcher';

/** Assemble le worker d'envoi des rappels. */
export function createReminderDispatcher(c: Container): ReminderDispatcher {
  return new ReminderDispatcher({
    reminders: c.repositories.reminders,
    email: c.email,
    push: c.push,
    pushDevices: c.repositories.push,
    tokens: c.actionTokens,
    clock: c.clock,
    logger: c.logger.child({ module: 'reminders' }),
    config: {
      intervalMs: c.env.REMINDER_POLL_INTERVAL_MS,
      batchSize: 50,
      leaseMs: 5 * 60_000,
      maxAttempts: 5,
      appPublicUrl: c.env.APP_PUBLIC_URL.replace(/\/$/, ''),
      clinicName: () => c.services.practice.name(),
      pushEnabled: c.env.PUSH_ENABLED,
    },
  });
}

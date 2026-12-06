/**
 * Excuses pour le retard : quand une consultation dure nettement plus que prévu (15 minutes au-delà de
 * sa durée), les patients du même médecin qui attendent aujourd'hui sont prévenus UNE fois, sur leur
 * téléphone : ceux déjà en salle d'attente et ceux dont le rendez-vous est dans les deux prochaines heures.
 * Personne n'a rien à faire au cabinet. Rien n'est dit de la consultation en cours (ni nom, ni motif).
 */
import type { Pool } from 'pg';
import type { Clock } from '../../common/clock';
import type { AppLogger } from '../../infra/logger';
import type { VisitNotifier } from '../reminders/visit-push';

export const OVERRUN_MINUTES = 15;
export const DELAY_HORIZON_MINUTES = 120;

interface Deps {
  pool: Pool;
  clock: Clock;
  notifier: Pick<VisitNotifier, 'notify'>;
  logger: AppLogger;
  config: { sweepIntervalMs: number };
}

export class DelayNotices {
  private timer: NodeJS.Timeout | undefined;
  private running: Promise<unknown> | undefined;

  constructor(private readonly deps: Deps) {}

  /** Patients à prévenir, chacun une seule fois ; marqués avant l'envoi (jamais deux fois). Public pour les tests. */
  async sweep(): Promise<number> {
    const { pool, clock, notifier, logger } = this.deps;
    const now = clock.now();
    const client = await pool.connect();
    let recipients: string[] = [];
    try {
      await client.query('BEGIN');
      const { rows: overruns } = await client.query<{ id: string; doctorId: string }>(
        `UPDATE appointments
            SET overrun_notice_at = $1
          WHERE status = 'in_consultation'
            AND overrun_notice_at IS NULL
            AND consultation_started_at + (ends_at - starts_at) + make_interval(mins => $2) <= $1
        RETURNING id, doctor_id AS "doctorId"`,
        [now, OVERRUN_MINUTES],
      );
      for (const overrun of overruns) {
        const { rows } = await client.query<{ id: string }>(
          `UPDATE appointments r
              SET delay_notice_at = $1::timestamptz
             FROM doctors d
            WHERE d.id = r.doctor_id
              AND r.doctor_id = $2
              AND r.id <> $3
              AND r.delay_notice_at IS NULL
              AND (r.status = 'checked_in'
                   OR (r.status IN ('scheduled', 'confirmed')
                       AND r.starts_at > $1::timestamptz - interval '30 minutes'
                       AND r.starts_at <= $1::timestamptz + make_interval(mins => $4)
                       AND (r.starts_at AT TIME ZONE d.timezone)::date = ($1::timestamptz AT TIME ZONE d.timezone)::date))
          RETURNING r.id`,
          [now, overrun.doctorId, overrun.id, DELAY_HORIZON_MINUTES],
        );
        recipients = recipients.concat(rows.map((r) => r.id));
      }
      await client.query('COMMIT');
      if (overruns.length > 0) logger.info({ event: 'visit.delay_notice', overruns: overruns.length, recipients: recipients.length }, 'delay notice');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
    // Hors transaction : un envoi lent ou en échec ne bloque rien (le notifieur ne lève jamais).
    for (const id of recipients) await notifier.notify(id, 'delayed');
    return recipients.length;
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      if (this.running) return;
      this.running = this.sweep()
        .catch((err: unknown) => this.deps.logger.error({ err }, 'delay notice sweep failed'))
        .finally(() => (this.running = undefined));
    }, this.deps.config.sweepIntervalMs);
    this.timer.unref();
  }

  async stop(): Promise<void> {
    clearInterval(this.timer);
    this.timer = undefined;
    await this.running;
  }
}

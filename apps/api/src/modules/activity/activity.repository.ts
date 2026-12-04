/**
 * Journal d'activité du cabinet : SQL uniquement. Écrit dans la MÊME transaction que l'action
 * (pas d'action sans trace, pas de trace d'une action annulée). Les actions des patients n'y
 * figurent pas : ce journal suit le personnel (et distingue le remplaçant du titulaire).
 */
import type { Pool } from 'pg';
import type { ActivityAction, Role } from '@cura/shared';
import type { AuthPrincipal } from '../../common/security/tokens';
import type { Db } from '../../infra/db/transaction';

/** Auteur d'une action : compte, rôle, et s'il agit comme remplaçant. */
export type ActivityActor = Pick<AuthPrincipal, 'sub' | 'role' | 'rep'>;

export interface ActivityRecord {
  id: string;
  at: Date;
  action: ActivityAction;
  actorRole: Role;
  asReplacement: boolean;
  patientId: string | null;
  patientFirstName: string | null;
  patientLastName: string | null;
}

export class ActivityRepository {
  constructor(private readonly pool: Pool) {}

  async record(
    actor: ActivityActor,
    action: ActivityAction,
    refs: { patientId?: string | null; subjectId?: string | null },
    db: Db = this.pool,
  ): Promise<void> {
    if (actor.role === 'patient') return;
    await db.query(
      `INSERT INTO activity_log (actor_user_id, actor_role, as_replacement, action, patient_id, subject_id)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [actor.sub, actor.role, actor.rep === true, action, refs.patientId ?? null, refs.subjectId ?? null],
    );
  }

  /** Actions d'un compte, plus récentes d'abord ; keyset sur (at, id). */
  async listForUser(userId: string, opts: { limit: number; after?: { at: string; id: string } }): Promise<ActivityRecord[]> {
    const params: unknown[] = [userId, opts.limit + 1];
    let where = 'a.actor_user_id = $1';
    if (opts.after) {
      params.push(opts.after.at, opts.after.id);
      where += ` AND (a.at, a.id) < ($3::timestamptz, $4::uuid)`;
    }
    const { rows } = await this.pool.query<ActivityRecord>(
      `SELECT a.id, a.at, a.action, a.actor_role AS "actorRole", a.as_replacement AS "asReplacement",
              a.patient_id AS "patientId", p.first_name AS "patientFirstName", p.last_name AS "patientLastName"
         FROM activity_log a LEFT JOIN patients p ON p.id = a.patient_id
        WHERE ${where}
        ORDER BY a.at DESC, a.id DESC
        LIMIT $2`,
      params,
    );
    return rows;
  }
}

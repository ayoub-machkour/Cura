/**
 * Droits effectifs d'un compte du cabinet, calculés à CHAQUE ouverture et renouvellement de session.
 *
 * - Titulaire : son agenda.
 * - Remplaçant (médecin non titulaire) : l'agenda du TITULAIRE pendant sa période, marqué « rep »
 *   (pas de gestion des tarifs ni de l'équipe). Hors période : connexion refusée.
 * - Stagiaire : lecture seule (agenda, file d'attente, dossiers) pendant sa période. Hors période : refusé.
 * - Autres rôles : inchangés.
 *
 * Les jours de période sont ceux du cabinet (fuseau du titulaire).
 */
import { addDays, formatBirthDate, localDate, startOfLocalDay, type PracticeAccessKind, type UserDto } from '@cura/shared';
import type { Clock } from '../../common/clock';
import { DomainError } from '../../common/errors';
import type { UserRecord } from '../auth/auth.repository';
import type { DoctorsRepository } from '../doctors/doctors.repository';
import type { PracticeAccessRecord, TeamRepository } from './team.repository';

export interface EffectiveAccess {
  /** Agenda sur lequel le compte agit (médecin). */
  did: string | null;
  /** Remplaçant : agit sur l'agenda du titulaire, sans gérer tarifs ni équipe. */
  rep: boolean;
  /** Accès temporaire en cours (affiché dans l'application). */
  access: UserDto['access'];
  /** Instant où cet accès temporaire se termine (minuit après endsOn, fuseau du cabinet). */
  endsAt?: Date;
}

/** Remplaçant ou stagiaire hors de sa période : 403, message daté. */
export class AccessNotActiveError extends DomainError {
  readonly code = 'ACCESS_NOT_ACTIVE';
  readonly httpStatus = 403;
  constructor(message: string) {
    super(message);
  }
}

export const accessStatus = (a: Pick<PracticeAccessRecord, 'startsOn' | 'endsOn' | 'revokedAt'>, today: string) =>
  a.revokedAt !== null || a.endsOn < today ? ('ended' as const) : a.startsOn > today ? ('upcoming' as const) : ('active' as const);

export class PracticeAccessResolver {
  constructor(
    private readonly deps: { doctors: DoctorsRepository; team: TeamRepository; clock: Clock },
  ) {}

  /** Jour du cabinet aujourd'hui (fuseau du titulaire, UTC à défaut). */
  async today(): Promise<string> {
    const titular = await this.deps.doctors.findTitular();
    return localDate(this.deps.clock.now(), titular?.timezone ?? 'UTC');
  }

  /** Refuse (403 ACCESS_NOT_ACTIVE, message daté) un remplaçant ou un stagiaire hors de sa période. */
  async resolve(user: Pick<UserRecord, 'id' | 'role' | 'doctorId'>): Promise<EffectiveAccess> {
    if (user.role !== 'doctor' && user.role !== 'intern') return { did: user.doctorId, rep: false, access: null };

    const titular = await this.deps.doctors.findTitular();
    if (user.role === 'doctor' && (!titular || titular.id === user.doctorId)) {
      // Titulaire (ou cabinet encore sans titulaire désigné) : son propre agenda.
      return { did: user.doctorId, rep: false, access: null };
    }

    const today = localDate(this.deps.clock.now(), titular?.timezone ?? 'UTC');
    const kind: PracticeAccessKind = user.role === 'doctor' ? 'replacement' : 'intern';
    const accesses = (await this.deps.team.forUser(user.id, today)).filter((a) => a.kind === kind);
    const active = accesses.find((a) => accessStatus(a, today) === 'active');
    if (!active || !titular) throw denied(accesses[0], today);
    return {
      did: user.role === 'doctor' ? titular.id : null,
      rep: user.role === 'doctor',
      access: { kind, endsOn: active.endsOn },
      endsAt: startOfLocalDay(addDays(active.endsOn, 1), titular.timezone ?? 'UTC'),
    };
  }
}

function denied(latest: PracticeAccessRecord | undefined, today: string): AccessNotActiveError {
  return new AccessNotActiveError(
    !latest
      ? 'Aucun accès au cabinet n’est ouvert pour ce compte.'
      : accessStatus(latest, today) === 'upcoming'
        ? `Votre accès au cabinet commence le ${formatBirthDate(latest.startsOn)}.`
        : `Votre accès au cabinet a pris fin le ${formatBirthDate(latest.revokedAt ? latest.revokedAt.toISOString().slice(0, 10) : latest.endsOn)}.`,
  );
}

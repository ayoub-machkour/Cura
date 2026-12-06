/**
 * Équipe du cabinet : le titulaire ouvre des accès DATÉS à un remplaçant ou à un stagiaire.
 * Seuls le titulaire et l'administrateur gèrent l'équipe (jamais un remplaçant : il ne peut ni
 * prolonger son propre accès ni en ouvrir d'autres). Ils consultent ce que chacun a fait (journal).
 * Mettre fin à un accès coupe aussitôt les sessions du compte (jetons, temps réel).
 */
import {
  type ActivityDto,
  type CreateInternRequest,
  type CreateSecretaryRequest,
  LIMITS,
  type ResetStaffPasswordRequest,
  type ListActivityQuery,
  type Page,
  type CreateReplacementRequest,
  type PracticeAccessDto,
  type PracticeAccessKind,
  type TeamDto,
  type UpdatePracticeAccessRequest,
} from '@cura/shared';
import type { Clock } from '../../common/clock';
import { BusinessRuleError, ForbiddenError, NotFoundError } from '../../common/errors';
import { decodeCursor, TimeIdCursor, toPage } from '../../common/pagination';
import type { PasswordHasher } from '../../common/security/password-hasher';
import type { SessionRevocationStore } from '../../common/security/session-revocation';
import type { AuthPrincipal } from '../../common/security/tokens';
import type { TransactionManager } from '../../infra/db/transaction';
import type { AppLogger } from '../../infra/logger';
import type { ActivityRecord, ActivityRepository } from '../activity/activity.repository';
import type { AuthRepository } from '../auth/auth.repository';
import type { DoctorsRepository } from '../doctors/doctors.repository';
import type { AccountRecord, UsersRepository } from '../users/users.repository';
import { accessStatus, type PracticeAccessResolver } from './practice-access';
import type { PracticeAccessRecord, TeamRepository } from './team.repository';

interface Deps {
  tx: TransactionManager;
  team: TeamRepository;
  doctors: DoctorsRepository;
  auth: AuthRepository;
  users: UsersRepository;
  hasher: PasswordHasher;
  access: PracticeAccessResolver;
  activity: ActivityRepository;
  revocations: SessionRevocationStore;
  clock: Clock;
  logger: AppLogger;
}

const secretaryLimit = () =>
  new BusinessRuleError(
    'SECRETARY_LIMIT',
    `${LIMITS.maxSecretaries} comptes de secrétariat actifs au plus. Désactivez un compte avant d’en ajouter un.`,
  );

const toDto = (a: PracticeAccessRecord, today: string): PracticeAccessDto => ({
  id: a.id,
  userId: a.userId,
  kind: a.kind,
  firstName: a.firstName,
  lastName: a.lastName,
  email: a.email,
  startsOn: a.startsOn,
  endsOn: a.endsOn,
  revokedAt: a.revokedAt?.toISOString() ?? null,
  status: accessStatus(a, today),
});

const toActivityDto = (a: ActivityRecord): ActivityDto => ({
  id: a.id,
  at: a.at.toISOString(),
  action: a.action,
  asReplacement: a.asReplacement,
  patient: a.patientId ? { id: a.patientId, firstName: a.patientFirstName ?? '', lastName: a.patientLastName ?? '' } : null,
});

const toSecretaryDto = (u: AccountRecord): TeamDto['secretaries'][number] => ({
  userId: u.id,
  email: u.email,
  firstName: u.firstName,
  lastName: u.lastName,
  isActive: u.isActive,
  lastLoginAt: u.lastLoginAt?.toISOString() ?? null,
  mustChangePassword: u.mustChangePassword,
});

export class TeamService {
  constructor(private readonly deps: Deps) {}

  async get(): Promise<TeamDto> {
    const titular = await this.deps.doctors.findTitular();
    const today = await this.deps.access.today();
    return {
      titular: titular && { id: titular.id, firstName: titular.firstName, lastName: titular.lastName, specialty: titular.specialty },
      accesses: (await this.deps.team.list(today)).map((a) => toDto(a, today)),
      secretaries: (await this.deps.users.list({ roles: ['secretary'], limit: 50 })).map(toSecretaryDto),
    };
  }

  /** Journal d'un compte du secrétariat permanent (ex. qui a généré tel code d'application). */
  async secretaryActivity(userId: string, query: ListActivityQuery, actor: AuthPrincipal): Promise<Page<ActivityDto>> {
    await this.assertManager(actor);
    const account = await this.deps.auth.findUserById(userId);
    if (!account || account.role !== 'secretary') throw new NotFoundError('Compte');
    const after = decodeCursor(query.cursor, TimeIdCursor);
    const rows = await this.deps.activity.listForUser(userId, { limit: query.limit, after: after && { at: after[0], id: after[1] } });
    return toPage(rows, query.limit, toActivityDto, (r) => [r.at.toISOString(), r.id]);
  }

  // --- Secrétariat permanent (géré par le titulaire) -----------------------------------------

  /** Nouvelle secrétaire : son nom, son email, un mot de passe TEMPORAIRE (remplacé à sa première connexion). */
  async addSecretary(input: CreateSecretaryRequest, actor: AuthPrincipal): Promise<TeamDto['secretaries'][number]> {
    await this.assertManager(actor);
    const passwordHash = await this.deps.hasher.hash(input.password);
    const user = await this.deps.tx.run(async (db) => {
      if ((await this.deps.users.lockAndCountActive('secretary', db)) >= LIMITS.maxSecretaries) throw secretaryLimit();
      return this.deps.auth.createUser(
        { email: input.email, passwordHash, role: 'secretary', firstName: input.firstName, lastName: input.lastName, mustChangePassword: true },
        db,
      );
    });
    this.deps.logger.info({ event: 'team.secretary_added', userId: user.id, actorId: actor.sub }, 'secretary account created');
    return toSecretaryDto((await this.deps.users.findById(user.id))!);
  }

  /**
   * Mot de passe oublié : le médecin en donne un nouveau, TEMPORAIRE. Sessions coupées sur tous les
   * appareils ; elle choisit le sien à la connexion suivante.
   */
  async resetSecretaryPassword(userId: string, input: ResetStaffPasswordRequest, actor: AuthPrincipal): Promise<TeamDto['secretaries'][number]> {
    await this.assertManager(actor);
    await this.secretaryOr404(userId);
    const passwordHash = await this.deps.hasher.hash(input.password);
    await this.deps.tx.run(async (db) => {
      await this.deps.auth.setPassword(userId, passwordHash, true, db);
      await this.deps.auth.revokeAllForUser(userId, 'admin', db);
    });
    await this.cutSessions(userId);
    this.deps.logger.warn({ event: 'team.secretary_password_reset', userId, actorId: actor.sub }, 'secretary password reset');
    return toSecretaryDto((await this.deps.users.findById(userId))!);
  }

  /** Désactiver (départ, absence longue) : accès coupé aussitôt ; réactiver : dans la limite des comptes actifs. */
  async setSecretaryActive(userId: string, active: boolean, actor: AuthPrincipal): Promise<TeamDto['secretaries'][number]> {
    await this.assertManager(actor);
    await this.secretaryOr404(userId);
    await this.deps.tx.run(async (db) => {
      if (active && (await this.deps.users.lockAndCountActive('secretary', db)) >= LIMITS.maxSecretaries) {
        const current = await this.deps.users.findById(userId, db);
        if (!current?.isActive) throw secretaryLimit();
      }
      await this.deps.users.setActive(userId, active, db);
    });
    if (!active) await this.cutSessions(userId);
    this.deps.logger.warn({ event: active ? 'team.secretary_reactivated' : 'team.secretary_deactivated', userId, actorId: actor.sub }, 'secretary account status changed');
    return toSecretaryDto((await this.deps.users.findById(userId))!);
  }

  private async secretaryOr404(userId: string): Promise<void> {
    const account = await this.deps.users.findById(userId);
    if (!account || account.role !== 'secretary') throw new NotFoundError('Compte');
  }

  async addReplacement(input: CreateReplacementRequest, actor: AuthPrincipal): Promise<PracticeAccessDto> {
    const titular = await this.assertManager(actor);
    return this.add('replacement', input, actor, async (db, passwordHash) => {
      // Identité propre (n° d'inscription) : on sait toujours QUI a consulté.
      const doctor = await this.deps.doctors.create(
        { firstName: input.firstName, lastName: input.lastName, specialty: input.specialty, registrationNumber: input.registrationNumber, timezone: titular.timezone },
        { replacement: true },
        db,
      );
      return this.deps.auth.createUser({ email: input.email, passwordHash, role: 'doctor', doctorId: doctor.id }, db);
    });
  }

  async addIntern(input: CreateInternRequest, actor: AuthPrincipal): Promise<PracticeAccessDto> {
    await this.assertManager(actor);
    return this.add('intern', input, actor, (db, passwordHash) => this.deps.auth.createUser({ email: input.email, passwordHash, role: 'intern' }, db));
  }

  /** Prolonger ou avancer la fin. Si l'accès n'est plus en cours, les sessions sont coupées. */
  async updatePeriod(id: string, period: UpdatePracticeAccessRequest, actor: AuthPrincipal): Promise<PracticeAccessDto> {
    await this.assertManager(actor);
    const existing = await this.deps.team.findById(id);
    if (!existing) throw new NotFoundError('Accès');
    if (existing.revokedAt) throw new BusinessRuleError('ACCESS_ENDED', 'Cet accès a déjà pris fin : ajoutez un nouvel accès.');
    await this.deps.team.updatePeriod(id, period.startsOn, period.endsOn);
    const today = await this.deps.access.today();
    const updated = (await this.deps.team.findById(id))!;
    if (accessStatus(updated, today) !== 'active') await this.cutSessions(updated.userId);
    this.deps.logger.info({ event: 'team.access_updated', accessId: id, actorId: actor.sub }, 'practice access period updated');
    return toDto(updated, today);
  }

  /** Fin immédiate de l'accès (départ anticipé). */
  async end(id: string, actor: AuthPrincipal): Promise<PracticeAccessDto> {
    await this.assertManager(actor);
    const existing = await this.deps.team.findById(id);
    if (!existing) throw new NotFoundError('Accès');
    await this.deps.team.revoke(id, this.deps.clock.now());
    await this.cutSessions(existing.userId);
    this.deps.logger.warn({ event: 'team.access_ended', accessId: id, userId: existing.userId, actorId: actor.sub }, 'practice access ended');
    const today = await this.deps.access.today();
    return toDto((await this.deps.team.findById(id))!, today);
  }

  // --- interne ---------------------------------------------------------------------

  private async add(
    kind: PracticeAccessKind,
    input: { firstName: string; lastName: string; email: string; password: string; startsOn: string; endsOn: string },
    actor: AuthPrincipal,
    createAccount: (db: Parameters<Parameters<TransactionManager['run']>[0]>[0], passwordHash: string) => Promise<{ id: string }>,
  ): Promise<PracticeAccessDto> {
    const passwordHash = await this.deps.hasher.hash(input.password); // calcul coûteux hors transaction
    const id = await this.deps.tx.run(async (db) => {
      const user = await createAccount(db, passwordHash);
      return this.deps.team.create(
        { userId: user.id, kind, firstName: input.firstName, lastName: input.lastName, startsOn: input.startsOn, endsOn: input.endsOn, createdBy: actor.sub },
        db,
      );
    });
    this.deps.logger.info({ event: 'team.access_added', accessId: id, kind, actorId: actor.sub }, 'practice access added');
    const today = await this.deps.access.today();
    return toDto((await this.deps.team.findById(id))!, today);
  }

  /** Ce qu'un remplaçant (ou un stagiaire) a fait au cabinet, plus récent d'abord. */
  async activity(accessId: string, query: ListActivityQuery, actor: AuthPrincipal): Promise<Page<ActivityDto>> {
    await this.assertManager(actor);
    const access = await this.deps.team.findById(accessId);
    if (!access) throw new NotFoundError('Accès');
    const after = decodeCursor(query.cursor, TimeIdCursor);
    const rows = await this.deps.activity.listForUser(access.userId, { limit: query.limit, after: after && { at: after[0], id: after[1] } });
    return toPage(rows, query.limit, toActivityDto, (r) => [r.at.toISOString(), r.id]);
  }

  /** Consultation de l'équipe : mêmes personnes que pour la gérer. */
  async assertCanManage(actor: AuthPrincipal): Promise<void> {
    await this.assertManager(actor);
  }

  /** L'équipe est gérée par le titulaire ou l'administrateur, jamais par un remplaçant. */
  private async assertManager(actor: AuthPrincipal) {
    const titular = await this.deps.doctors.findTitular();
    if (!titular) throw new BusinessRuleError('NO_TITULAR', 'Ajoutez d’abord le médecin titulaire du cabinet.');
    const isTitular = actor.role === 'doctor' && !actor.rep && actor.did === titular.id;
    if (actor.role !== 'admin' && !isTitular) throw new ForbiddenError('L’équipe est gérée par le médecin titulaire ou l’administrateur.');
    return titular;
  }

  private async cutSessions(userId: string): Promise<void> {
    await this.deps.tx.run((db) => this.deps.users.revokeAllRefreshTokens(userId, db));
    try {
      await this.deps.revocations.revokeIssuedBefore(userId, this.deps.clock.now());
    } catch (err) {
      // Refresh tokens déjà révoqués : l'accès s'éteint au plus tard à l'expiration du jeton (15 min).
      this.deps.logger.error({ err, userId }, 'immediate session revocation failed (redis)');
    }
  }
}

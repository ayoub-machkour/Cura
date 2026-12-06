/**
 * Activation du compte mobile d'un patient DÉJÀ connu du cabinet.
 *
 * Le cabinet génère un code à usage unique (le patient a été identifié au guichet) ;
 * le patient le saisit avec sa date de naissance. Son compte est alors rattaché à son
 * dossier existant : il retrouve automatiquement tout son historique.
 *
 * Pourquoi pas un rattachement automatique par téléphone ? Un numéro est partagé
 * (famille) ou recyclé : on exposerait le dossier médical d'un tiers.
 *
 * Sécurité : code de ~40 bits d'entropie, stocké haché, usage unique, expiration
 * 7 jours, une seule invitation active par patient, blocage après 5 dates de
 * naissance erronées, réponse d'erreur identique quel que soit le motif.
 */
import { randomInt } from 'node:crypto';
import {
  type AppAccessDto,
  type BlockAppAccountRequest,
  type ClaimAccountRequest,
  type CodeIssuer,
  type FamilyMemberDto,
  INVITATION_ALPHABET,
  INVITATION_CODE_LENGTH,
  type InvitationResponse,
  LIMITS,
  type LinkDependentRequest,
  maskEmail,
} from '@cura/shared';
import type { Clock } from '../../common/clock';
import { BusinessRuleError, NotFoundError } from '../../common/errors';
import type { PasswordHasher } from '../../common/security/password-hasher';
import { type AuthPrincipal, sha256Hex } from '../../common/security/tokens';
import type { SessionRevocationStore } from '../../common/security/session-revocation';
import type { TransactionManager } from '../../infra/db/transaction';
import type { EmailSender } from '../../infra/email';
import type { AppLogger } from '../../infra/logger';
import type { AuthRepository } from '../auth/auth.repository';
import type { AuthService, ClientContext, Session } from '../auth/auth.service';
import type { FamilyRepository } from '../family/family.repository';
import { cannotLinkSelf, notifyMemberAdded, ownPatientId, tooManyDependents } from '../family/family.service';
import type { NotificationsRepository } from '../notifications/notifications.repository';
import type { DocumentsRepository } from '../documents/documents.repository';
import type { DiskDocumentStorage } from '../../infra/document-storage';
import type { PatientsRepository } from '../patients/patients.repository';
import { toPatientDto } from '../patients/patients.service';
import type { ActivityRepository } from '../activity/activity.repository';
import { buildAccessAlertEmail } from './access-alert-email';
import type { OnboardingRepository } from './onboarding.repository';

export const INVITATION_TTL_DAYS = 7;
export const MAX_CLAIM_ATTEMPTS = 5;

/** Code lisible (alphabet sans ambiguïté), tirage uniforme par CSPRNG. */
export function generateInvitationCode(): string {
  return Array.from({ length: INVITATION_CODE_LENGTH }, () => INVITATION_ALPHABET[randomInt(INVITATION_ALPHABET.length)]).join('');
}

export const formatInvitationCode = (code: string) => `${code.slice(0, 4)}-${code.slice(4)}`;

const invalidInvitation = () =>
  new BusinessRuleError('INVALID_INVITATION', 'Code d’activation invalide ou expiré, ou date de naissance incorrecte. Contactez le cabinet.');

interface Deps {
  tx: TransactionManager;
  onboarding: OnboardingRepository;
  family: FamilyRepository;
  notifications: NotificationsRepository;
  documents: DocumentsRepository;
  storage: Pick<DiskDocumentStorage, 'remove'>;
  patients: PatientsRepository;
  users: AuthRepository;
  auth: AuthService;
  hasher: PasswordHasher;
  activity: ActivityRepository;
  revocations: SessionRevocationStore;
  email: EmailSender;
  /** Nom du cabinet (saisi à l'installation). */
  clinicName: () => Promise<string>;
  clock: Clock;
  logger: AppLogger;
}

const issuer = (label: string | null, role: CodeIssuer['role'] | null): CodeIssuer | null => (label && role ? { label, role } : null);

export class OnboardingService {
  constructor(private readonly deps: Deps) {}

  /**
   * Génère (ou régénère) le code d'un dossier. Le code n'est renvoyé qu'ici, une seule fois.
   * Il sert soit à activer le compte du patient lui-même, soit à rattacher ce dossier au
   * compte famille d'un proche (ex. un parent âgé déjà inscrit, géré par son fils).
   */
  async createInvitation(patientId: string, actor: AuthPrincipal): Promise<InvitationResponse> {
    const { tx, onboarding, activity, clock, logger } = this.deps;
    const actorId = actor.sub;
    const code = generateInvitationCode();
    const expiresAt = new Date(clock.now().getTime() + INVITATION_TTL_DAYS * 86_400_000);

    await tx.run(async (db) => {
      if (!(await onboarding.lockPatient(patientId, db))) throw new NotFoundError('Patient');
      await onboarding.revokeActive(patientId, db); // un seul code valide à la fois
      await onboarding.insert({ patientId, codeHash: sha256Hex(code), createdBy: actorId, expiresAt }, db);
      await activity.record(actor, 'invitation.created', { patientId }, db);
    });

    // Le code n'apparaît JAMAIS dans les logs.
    logger.info({ event: 'onboarding.invitation_created', patientId, actorId }, 'invitation created');
    return { code: formatInvitationCode(code), expiresAt: expiresAt.toISOString() };
  }

  async claim(input: ClaimAccountRequest, ctx: ClientContext): Promise<Session> {
    const { tx, onboarding, users, auth, hasher, clock, logger } = this.deps;
    const passwordHash = await hasher.hash(input.password); // calcul coûteux hors transaction

    const outcome = await tx.run(async (db) => {
      const invitation = await onboarding.lockByCodeHash(sha256Hex(input.code), db);
      const usable =
        invitation &&
        !invitation.usedAt &&
        !invitation.revokedAt &&
        invitation.expiresAt > clock.now() &&
        invitation.failedAttempts < MAX_CLAIM_ATTEMPTS;
      if (!usable) return { kind: 'invalid' as const, invitationId: invitation?.id };

      const patient = await onboarding.lockPatient(invitation.patientId, db);
      if (!patient || patient.birthDate !== input.birthDate) {
        // L'échec doit être COMMITÉ (compteur anti-force brute) : pas d'exception dans la transaction.
        const attempts = await onboarding.recordFailedAttempt(invitation.id, db);
        return { kind: 'wrong_birth_date' as const, invitationId: invitation.id, attempts };
      }

      const user = await users.createUser({ email: input.email, passwordHash, role: 'patient', patientId: invitation.patientId }, db);
      await onboarding.markUsed(invitation.id, { userId: user.id, purpose: 'account' }, db);
      return { kind: 'ok' as const, user, patientId: invitation.patientId };
    });

    if (outcome.kind !== 'ok') {
      logger.warn(
        { event: 'onboarding.claim_failed', reason: outcome.kind, invitationId: outcome.invitationId, ip: ctx.ip, ...(outcome.kind === 'wrong_birth_date' ? { attempts: outcome.attempts } : {}) },
        'account claim failed',
      );
      throw invalidInvitation();
    }

    logger.info({ event: 'onboarding.account_claimed', userId: outcome.user.id, patientId: outcome.user.patientId }, 'account claimed');
    await this.alertPatient(outcome.patientId, input.email, 'account');
    return auth.startSession(outcome.user, ctx);
  }

  /**
   * Rattache au compte famille un proche DÉJÀ suivi au cabinet (code remis au guichet + sa date
   * de naissance). Mêmes protections que l'activation : usage unique, blocage après 5 erreurs.
   */
  async linkDependent(principal: AuthPrincipal, input: LinkDependentRequest): Promise<FamilyMemberDto> {
    const { tx, onboarding, family, patients, clock, logger } = this.deps;
    const guardianPatientId = ownPatientId(principal);

    const outcome = await tx.run(async (db) => {
      const invitation = await onboarding.lockByCodeHash(sha256Hex(input.code), db);
      const usable =
        invitation &&
        !invitation.usedAt &&
        !invitation.revokedAt &&
        invitation.expiresAt > clock.now() &&
        invitation.failedAttempts < MAX_CLAIM_ATTEMPTS;
      if (!usable) return { kind: 'invalid' as const, invitationId: invitation?.id };

      const patient = await onboarding.lockPatient(invitation.patientId, db);
      if (!patient || patient.birthDate !== input.birthDate) {
        const attempts = await onboarding.recordFailedAttempt(invitation.id, db);
        return { kind: 'wrong_birth_date' as const, invitationId: invitation.id, attempts };
      }
      if (invitation.patientId === guardianPatientId) throw cannotLinkSelf();
      if ((await family.lockGuardianAndCount(principal.sub, db)) >= LIMITS.maxDependents) throw tooManyDependents();

      await family.link({ userId: principal.sub, patientId: invitation.patientId, relationship: input.relationship, createdBy: principal.sub }, db);
      await onboarding.markUsed(invitation.id, { userId: principal.sub, purpose: 'family_link' }, db);
      await notifyMemberAdded(this.deps, { patientId: invitation.patientId, guardianPatientId, linked: true }, db);
      return { kind: 'ok' as const, patientId: invitation.patientId };
    });

    if (outcome.kind !== 'ok') {
      logger.warn(
        { event: 'family.link_failed', reason: outcome.kind, invitationId: outcome.invitationId, userId: principal.sub, ...(outcome.kind === 'wrong_birth_date' ? { attempts: outcome.attempts } : {}) },
        'dependent link failed',
      );
      throw invalidInvitation();
    }

    const patient = await patients.findById(outcome.patientId);
    if (!patient) throw new NotFoundError('Patient');
    logger.info({ event: 'family.dependent_linked', userId: principal.sub, patientId: outcome.patientId }, 'dependent linked');
    const guardian = await this.deps.users.findUserById(principal.sub);
    if (guardian) await this.alertPatient(outcome.patientId, guardian.email, 'family_link');
    return { patient: toPatientDto(patient), relationship: input.relationship };
  }

  /** Qui accède au dossier depuis l'application, et grâce à quel code (généré par qui). */
  async appAccess(patientId: string): Promise<AppAccessDto> {
    const { onboarding, patients, clock } = this.deps;
    if (!(await patients.findById(patientId))) throw new NotFoundError('Patient');
    const [rows, pending] = await Promise.all([onboarding.appAccess(patientId), onboarding.pendingInvitation(patientId, clock.now())]);
    return {
      entries: rows.map((r) => ({
        userId: r.userId,
        kind: r.kind,
        email: maskEmail(r.email),
        relationship: r.relationship,
        since: r.since.toISOString(),
        lastLoginAt: r.lastLoginAt?.toISOString() ?? null,
        blocked: r.blockedAt && r.blockedReason ? { at: r.blockedAt.toISOString(), reason: r.blockedReason } : null,
        code: r.codeIssuedAt ? { issuedBy: issuer(r.issuerLabel, r.issuerRole), issuedAt: r.codeIssuedAt.toISOString() } : null,
      })),
      pendingCode: pending
        ? { issuedBy: issuer(pending.issuerLabel, pending.issuerRole), issuedAt: pending.issuedAt.toISOString(), expiresAt: pending.expiresAt.toISOString() }
        : null,
    };
  }

  /**
   * Retire l'accès d'un compte au dossier (ex. compte activé par quelqu'un d'autre que le patient).
   * Compte du patient : désactivé, sessions fermées tout de suite ; le dossier peut être réactivé
   * avec un nouveau code. Compte famille : le proche garde son compte, sans ce dossier.
   */
  async revokeAccess(patientId: string, userId: string, actor: AuthPrincipal): Promise<void> {
    const { tx, onboarding, activity, revocations, clock, logger } = this.deps;
    const kind = await tx.run(async (db) => {
      const removed = await onboarding.revokeAccess(patientId, userId, db);
      if (!removed) throw new NotFoundError('Accès');
      await activity.record(actor, 'app_access.revoked', { patientId, subjectId: userId }, db);
      return removed;
    });
    if (kind === 'own_account') {
      try {
        await revocations.revokeIssuedBefore(userId, clock.now());
      } catch (err) {
        logger.error({ err, userId }, 'immediate session revocation failed (redis) · access ends at token expiry');
      }
    }
    logger.warn({ event: 'onboarding.access_revoked', patientId, userId, kind, actorId: actor.sub }, 'app access revoked');
  }

  /**
   * Bloque un compte de l'application qui accède à ce dossier (abus : images illicites, fichiers
   * sans rapport…) : il ne peut plus se connecter, ses sessions sont coupées aussitôt. Option :
   * retirer les documents qu'il a envoyés (tous dossiers confondus). Son dossier médical reste.
   */
  async blockAccount(patientId: string, userId: string, input: BlockAppAccountRequest, actor: AuthPrincipal): Promise<{ deletedDocuments: number }> {
    const { tx, onboarding, activity, revocations, clock, logger } = this.deps;
    const removed = await tx.run(async (db) => {
      if (!(await onboarding.hasAccess(patientId, userId, db))) throw new NotFoundError('Compte');
      if (!(await onboarding.block(userId, input.reason, actor.sub, db))) {
        throw new BusinessRuleError('ALREADY_BLOCKED', 'Ce compte est déjà bloqué.');
      }
      await activity.record(actor, 'app_access.blocked', { patientId, subjectId: userId }, db);
      return input.deleteDocuments ? this.deps.documents.deleteUploadedBy(userId, db) : [];
    });
    try {
      await revocations.revokeIssuedBefore(userId, clock.now());
    } catch (err) {
      logger.error({ err, userId }, 'immediate session revocation failed (redis) · access ends at token expiry');
    }
    // Après validation en base : un fichier non effacé est signalé, jamais l'inverse.
    for (const doc of removed) {
      await this.deps.storage.remove(doc.storageKey).catch((err: unknown) =>
        logger.error({ err, event: 'document.file_not_removed', patientId: doc.patientId }, 'document file not removed'),
      );
    }
    logger.warn(
      { event: 'onboarding.account_blocked', patientId, userId, deletedDocuments: removed.length, actorId: actor.sub },
      'app account blocked',
    );
    return { deletedDocuments: removed.length };
  }

  async unblockAccount(patientId: string, userId: string, actor: AuthPrincipal): Promise<void> {
    const { tx, onboarding, activity, logger } = this.deps;
    await tx.run(async (db) => {
      if (!(await onboarding.hasAccess(patientId, userId, db))) throw new NotFoundError('Compte');
      if (!(await onboarding.unblock(userId, db))) throw new BusinessRuleError('NOT_BLOCKED', 'Ce compte n’est pas bloqué.');
      await activity.record(actor, 'app_access.unblocked', { patientId, subjectId: userId }, db);
    });
    logger.info({ event: 'onboarding.account_unblocked', patientId, userId, actorId: actor.sub }, 'app account unblocked');
  }

  /**
   * Prévient le patient (email du dossier et de son compte) qu'un accès vient d'être ouvert,
   * sauf à l'adresse qui vient de l'obtenir. Un échec d'envoi ne bloque jamais l'activation.
   */
  private async alertPatient(patientId: string, accountEmail: string, purpose: 'account' | 'family_link'): Promise<void> {
    const { onboarding, email, clinicName, logger } = this.deps;
    try {
      const recipients = (await onboarding.alertRecipients(patientId)).filter((r) => r.email !== accountEmail.toLowerCase());
      const practiceName = recipients.length > 0 ? await clinicName() : '';
      for (const r of recipients) {
        await email.send({ to: r.email, ...buildAccessAlertEmail({ clinicName: practiceName, patientFirstName: r.firstName, accountEmail, purpose }) });
      }
      logger.info({ event: 'onboarding.access_alert_sent', patientId, purpose, recipients: recipients.length }, 'access alert sent');
    } catch (err) {
      logger.error({ err: { message: err instanceof Error ? err.message : String(err) }, patientId }, 'access alert failed');
    }
  }
}

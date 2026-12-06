/**
 * Mes données (loi 09-08) : le patient télécharge tout ce que l'application garde sur lui et ses proches,
 * et peut demander la suppression de son COMPTE. La suppression n'est jamais immédiate : mot de passe
 * redemandé, puis ACCOUNT_DELETION_DAYS jours pendant lesquels tout reste utilisable et s'annule d'un
 * geste ; un email le confirme (si ce n'est pas lui, il le voit). Le dossier médical reste au cabinet.
 */
import { ACCOUNT_DELETION_DAYS, type AccountDeletionStatusDto, type DataExportDto, type Locale } from '@cura/shared';
import type { Clock } from '../../common/clock';
import { BusinessRuleError, ForbiddenError, NotFoundError } from '../../common/errors';
import type { SessionRevocationStore } from '../../common/security/session-revocation';
import type { AuthPrincipal } from '../../common/security/tokens';
import type { PasswordHasher } from '../../common/security/password-hasher';
import type { TransactionManager } from '../../infra/db/transaction';
import type { EmailSender } from '../../infra/email';
import type { AppLogger } from '../../infra/logger';
import { formatExport } from './export-format';
import type { PrivacyRepository } from './privacy.repository';

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** Email de confirmation de la demande, dans la langue du compte. Fonction pure. */
export function deletionEmail(input: { clinicName: string; dueAt: Date; locale: Locale }): { subject: string; text: string; html: string } {
  const ar = input.locale === 'ar';
  const date = input.dueAt.toLocaleDateString(ar ? 'ar-MA' : 'fr-FR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Africa/Casablanca' });
  const lines = ar
    ? [
        'السلام،',
        `توصلنا بطلب باش نمسحو الحساب ديالك فالتطبيق. غادي يتمسح نهار ${date}.`,
        'حتى لهاد النهار، الحساب خدام عادي، وتقدر تلغي الطلب من التطبيق: الملف الشخصي ← المعطيات ديالي.',
        'إلا ماشي نتا اللي طلبتي هادشي، حل التطبيق ولغي الطلب، وبدل كلمة السر.',
        'الملف الطبي ديالك كيبقى عند العيادة، حيت هي ملزمة تحتافظ بيه.',
        input.clinicName,
      ]
    : [
        'Bonjour,',
        `Nous avons bien reçu la demande de suppression de votre compte de l’application. Il sera supprimé le ${date}.`,
        'D’ici là, votre compte fonctionne normalement et vous pouvez annuler la demande dans l’application : Profil, puis Mes données.',
        'Si vous n’êtes pas à l’origine de cette demande, ouvrez l’application, annulez-la et changez votre mot de passe.',
        'Votre dossier médical reste au cabinet, qui a l’obligation de le conserver.',
        input.clinicName,
      ];
  return {
    subject: ar ? `الحساب ديالك غادي يتمسح نهار ${date}` : `Suppression de votre compte prévue le ${date}`,
    text: lines.join('\n\n'),
    html: `<div dir="${ar ? 'rtl' : 'ltr'}" style="font-family:sans-serif;line-height:1.5">${lines.map((l) => `<p>${escape(l)}</p>`).join('')}</div>`,
  };
}

interface Deps {
  tx: TransactionManager;
  repo: PrivacyRepository;
  hasher: PasswordHasher;
  email: EmailSender;
  revocations: SessionRevocationStore;
  clock: Clock;
  logger: AppLogger;
  clinicName: () => Promise<string>;
  config: { sweepIntervalMs: number };
}

export class PrivacyService {
  private timer: NodeJS.Timeout | undefined;
  private running: Promise<unknown> | undefined;

  constructor(private readonly deps: Deps) {}

  private async accountOf(principal: AuthPrincipal) {
    if (principal.role !== 'patient') throw new ForbiddenError('Réservé aux comptes de l’application patient');
    const account = await this.deps.repo.account(principal.sub);
    if (!account) throw new NotFoundError('Compte');
    return account;
  }

  async status(principal: AuthPrincipal): Promise<AccountDeletionStatusDto> {
    const a = await this.accountOf(principal);
    return {
      pending: a.deletionRequestedAt && a.deletionDueAt ? { requestedAt: a.deletionRequestedAt.toISOString(), dueAt: a.deletionDueAt.toISOString() } : null,
    };
  }

  async requestDeletion(principal: AuthPrincipal, password: string): Promise<AccountDeletionStatusDto> {
    const { repo, hasher, clock, logger } = this.deps;
    const account = await this.accountOf(principal);
    if (!(await hasher.verify(password, account.passwordHash))) {
      logger.info({ event: 'privacy.deletion_wrong_password', userId: principal.sub }, 'account deletion refused: wrong password');
      throw new BusinessRuleError('WRONG_PASSWORD', 'Mot de passe incorrect.');
    }
    if (!account.deletionRequestedAt) {
      const now = clock.now();
      const dueAt = new Date(now.getTime() + ACCOUNT_DELETION_DAYS * 86_400_000);
      await repo.requestDeletion(principal.sub, now, dueAt);
      logger.warn({ event: 'privacy.deletion_requested', userId: principal.sub, dueAt: dueAt.toISOString() }, 'account deletion requested');
      try {
        await this.deps.email.send({ to: account.email, ...deletionEmail({ clinicName: await this.deps.clinicName(), dueAt, locale: account.locale }) });
      } catch (err) {
        logger.warn({ event: 'privacy.deletion_email_failed', userId: principal.sub, err: { message: err instanceof Error ? err.message : String(err) } }, 'deletion email failed');
      }
    }
    return this.status(principal);
  }

  async cancelDeletion(principal: AuthPrincipal): Promise<AccountDeletionStatusDto> {
    await this.accountOf(principal);
    if (await this.deps.repo.cancelDeletion(principal.sub)) {
      this.deps.logger.warn({ event: 'privacy.deletion_cancelled', userId: principal.sub }, 'account deletion cancelled');
    }
    return { pending: null };
  }

  async exportData(principal: AuthPrincipal): Promise<DataExportDto> {
    const { repo, clock, logger } = this.deps;
    const account = await this.accountOf(principal);
    const [timeZone, people] = await Promise.all([
      repo.practiceTimezone(),
      Promise.all(
        (await repo.people(principal.sub)).map(async (p) => ({ relationship: p.relationship, ...(await repo.exportPerson(p.patientId)) })),
      ),
    ]);
    logger.info({ event: 'privacy.exported', userId: principal.sub, people: people.length }, 'data exported');
    return formatExport({ now: clock.now(), timeZone, account, people });
  }

  /** Comptes arrivés à échéance : supprimés, sessions coupées. Public pour les tests. */
  async sweep(): Promise<number> {
    const { repo, tx, clock, revocations, logger } = this.deps;
    const now = clock.now();
    let deleted = 0;
    for (const userId of await repo.dueDeletions(now, 100)) {
      if (!(await tx.run((db) => repo.deleteAccount(userId, now, db)))) continue;
      deleted++;
      await revocations.revokeIssuedBefore(userId, now).catch((err: unknown) => logger.error({ err, userId }, 'session revocation failed after deletion'));
      logger.warn({ event: 'privacy.account_deleted', userId }, 'account deleted after grace period');
    }
    return deleted;
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      if (this.running) return;
      this.running = this.sweep()
        .catch((err: unknown) => this.deps.logger.error({ err }, 'account deletion sweep failed'))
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

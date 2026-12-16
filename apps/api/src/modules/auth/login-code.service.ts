/**
 * Double vérification à la connexion du personnel (médecin, secrétariat, remplaçant, stagiaire).
 *
 * Avec un seul mot de passe volé, on n'entre plus : après le mot de passe, un code à 6 chiffres
 * part à l'email du compte. Il est valable 10 minutes, 5 essais au plus, et 5 codes par heure au
 * plus par compte : deviner un code devient impossible en pratique. Le message prévient aussi la
 * personne quand quelqu'un d'autre a son mot de passe (elle reçoit un code qu'elle n'a pas demandé).
 *
 * Un ordinateur peut être gardé « de confiance » 30 jours (cookie httpOnly, jeton stocké haché) :
 * le code n'y est plus demandé. Changer de mot de passe retire la confiance de tous les ordinateurs.
 */
import { randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import {
  LOGIN_CODE_MAX_ATTEMPTS,
  LOGIN_CODE_MINUTES,
  type LoginCodeChallenge,
  TRUSTED_DEVICE_DAYS,
} from '@cura/shared';
import { ServiceUnavailableError, TooManyRequestsError, UnauthorizedError } from '../../common/errors';
import { randomToken, sha256Hex } from '../../common/security/tokens';
import type { TransactionManager } from '../../infra/db/transaction';
import type { EmailSender } from '../../infra/email';
import type { AppLogger } from '../../infra/logger';
import type { UserRecord } from './auth.repository';
import type { LoginCodeRepository } from './login-code.repository';

/** Codes au plus par compte et par heure (au-delà : attendre). */
export const MAX_CODES_PER_HOUR = 5;
/** Délai minimum entre deux envois du code pour la même connexion. */
export const RESEND_AFTER_SECONDS = 30;

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** « karim.alaoui@gmail.com » → « k•••••@gmail.com ». */
export function maskEmail(email: string): string {
  const [local = '', domain = ''] = email.split('@');
  return `${local.slice(0, 1)}•••••@${domain}`;
}

/** Email du code (personnel : en français, comme l'application cabinet). Fonction pure. */
export function loginCodeEmail(input: { clinicName: string; code: string }): { subject: string; text: string; html: string } {
  const lines = [
    'Bonjour,',
    `Votre code de connexion à Cura : ${input.code}`,
    `Saisissez-le sur la page de connexion. Il est valable ${LOGIN_CODE_MINUTES} minutes et ne sert qu’une fois.`,
    'Vous n’essayez pas de vous connecter ? Quelqu’un connaît votre mot de passe : ne donnez ce code à personne, changez votre mot de passe tout de suite (« Mot de passe oublié » sur la page de connexion) et prévenez le médecin titulaire.',
    input.clinicName,
  ];
  return {
    // Le code dans l'objet : lisible dans la notification du téléphone, sans ouvrir l'email.
    subject: `${input.code} est votre code de connexion à Cura`,
    text: lines.join('\n\n'),
    html: `<div style="font-family:sans-serif;line-height:1.5">${lines
      .map((l, i) =>
        i === 1
          ? `<p>Votre code de connexion à Cura :</p><p style="font-size:28px;font-weight:700;letter-spacing:6px">${escape(input.code)}</p>`
          : `<p>${escape(l)}</p>`,
      )
      .join('')}</div>`,
  };
}

interface Deps {
  tx: TransactionManager;
  repo: LoginCodeRepository;
  email: EmailSender;
  clinicName: () => Promise<string>;
  logger: AppLogger;
}

const codeHash = (challengeId: string, code: string) => sha256Hex(`${challengeId}:${code}`);
const newCode = () => String(randomInt(0, 1_000_000)).padStart(6, '0');
const expired = () =>
  new UnauthorizedError(
    'LOGIN_CODE_EXPIRED',
    'Ce code n’est plus valable. Reconnectez-vous avec votre mot de passe pour en recevoir un nouveau.',
  );

export class LoginCodeService {
  constructor(private readonly deps: Deps) {}

  /** Ce poste est-il de confiance pour ce compte (cookie présenté, non expiré) ? */
  async isTrusted(userId: string, deviceToken: string | undefined): Promise<boolean> {
    if (!deviceToken) return false;
    return this.deps.repo.isTrusted(userId, sha256Hex(deviceToken));
  }

  /** Retire la confiance de ce poste pour ce compte. */
  async forget(userId: string, deviceToken: string | undefined): Promise<void> {
    if (deviceToken) await this.deps.repo.forgetDevice(userId, sha256Hex(deviceToken));
  }

  /** Mot de passe correct : envoie un code et renvoie le défi (pas encore de session). */
  async start(user: UserRecord, ip?: string): Promise<LoginCodeChallenge> {
    const { repo, logger } = this.deps;
    if ((await repo.countRecent(user.id, 60)) >= MAX_CODES_PER_HOUR) {
      logger.warn({ event: 'auth.login_code_limited', userId: user.id, ip }, 'too many login codes');
      throw new TooManyRequestsError(
        'TOO_MANY_LOGIN_CODES',
        `Trop de codes demandés pour ce compte (${MAX_CODES_PER_HOUR} par heure). Réessayez dans une heure, ou prévenez le médecin titulaire si ce n’est pas vous.`,
      );
    }
    const id = randomUUID();
    const code = newCode();
    await repo.create(id, user.id, codeHash(id, code), new Date(Date.now() + LOGIN_CODE_MINUTES * 60_000));
    await this.send(user.email, code, user.id);
    logger.info({ event: 'auth.login_code_sent', userId: user.id, ip }, 'login code sent');
    return { codeRequired: true, challengeId: id, emailHint: maskEmail(user.email), expiresInMinutes: LOGIN_CODE_MINUTES };
  }

  /** Nouveau code pour la même connexion (email pas reçu). */
  async resend(challengeId: string, email: (userId: string) => Promise<string | null>): Promise<void> {
    const { repo, logger } = this.deps;
    const c = await repo.find(challengeId);
    if (!c || c.consumedAt || c.attempts >= LOGIN_CODE_MAX_ATTEMPTS) throw expired();
    if (c.sentCount >= MAX_CODES_PER_HOUR) {
      throw new TooManyRequestsError('TOO_MANY_LOGIN_CODES', 'Le code a déjà été renvoyé plusieurs fois. Vérifiez les courriers indésirables, ou réessayez dans une heure.');
    }
    const wait = Math.ceil((c.lastSentAt.getTime() + RESEND_AFTER_SECONDS * 1000 - Date.now()) / 1000);
    if (wait > 0) throw new TooManyRequestsError('LOGIN_CODE_RESEND_TOO_SOON', `Patientez ${wait} s avant de demander un nouveau code.`);
    const to = await email(c.userId);
    if (!to) throw expired();
    const code = newCode();
    await repo.replaceCode(challengeId, codeHash(challengeId, code), new Date(Date.now() + LOGIN_CODE_MINUTES * 60_000));
    await this.send(to, code, c.userId);
    logger.info({ event: 'auth.login_code_resent', userId: c.userId }, 'login code resent');
  }

  /** Vérifie le code ; renvoie le compte. Un code faux est compté (5 au plus). */
  async verify(challengeId: string, code: string, ip?: string): Promise<string> {
    const { repo, logger } = this.deps;
    const outcome = await this.deps.tx.run(async (db) => {
      const c = await repo.findForUpdate(challengeId, db);
      if (!c || c.consumedAt || c.expiresAt <= new Date() || c.attempts >= LOGIN_CODE_MAX_ATTEMPTS) return { kind: 'expired' as const };
      const expected = Buffer.from(c.codeHash);
      const given = Buffer.from(codeHash(challengeId, code));
      if (expected.length === given.length && timingSafeEqual(expected, given)) {
        await repo.consume(challengeId, db);
        return { kind: 'ok' as const, userId: c.userId };
      }
      await repo.recordFailure(challengeId, db);
      return { kind: 'wrong' as const, userId: c.userId, left: LOGIN_CODE_MAX_ATTEMPTS - c.attempts - 1 };
    });
    if (outcome.kind === 'expired') throw expired();
    if (outcome.kind === 'wrong') {
      logger.info({ event: 'auth.login_code_failed', userId: outcome.userId, left: outcome.left, ip }, 'wrong login code');
      if (outcome.left <= 0) {
        throw new UnauthorizedError(
          'LOGIN_CODE_EXPIRED',
          `${LOGIN_CODE_MAX_ATTEMPTS} codes incorrects : ce code ne sert plus. Reconnectez-vous avec votre mot de passe pour en recevoir un nouveau.`,
        );
      }
      throw new UnauthorizedError('INVALID_LOGIN_CODE', `Code incorrect. Encore ${outcome.left} essai${outcome.left > 1 ? 's' : ''}.`);
    }
    return outcome.userId;
  }

  /** Garde ce poste de confiance ; renvoie le jeton du cookie (réutilisé s'il existe déjà). */
  async trust(userId: string, existing: string | undefined, userAgent?: string): Promise<{ token: string; expiresAt: Date }> {
    const token = existing && existing.length >= 32 ? existing : randomToken(32);
    const expiresAt = new Date(Date.now() + TRUSTED_DEVICE_DAYS * 86_400_000);
    await this.deps.repo.trust(userId, sha256Hex(token), expiresAt, userAgent);
    this.deps.logger.info({ event: 'auth.device_trusted', userId }, 'device trusted');
    return { token, expiresAt };
  }

  private async send(to: string, code: string, userId: string): Promise<void> {
    try {
      await this.deps.email.send({ to, ...loginCodeEmail({ clinicName: await this.deps.clinicName(), code }) });
    } catch (err) {
      this.deps.logger.error({ err, event: 'auth.login_code_email_failed', userId }, 'login code email failed');
      throw new ServiceUnavailableError(
        'LOGIN_CODE_EMAIL_FAILED',
        'Le code de connexion n’a pas pu être envoyé par email. Réessayez dans quelques minutes ; si cela continue, l’envoi des emails du serveur est en panne.',
      );
    }
  }
}

/**
 * Mot de passe oublié, pour tous les comptes (médecin, secrétariat, stagiaire, patient).
 *
 * 1. La personne donne son email : la réponse est TOUJOURS la même, que le compte existe ou non
 *    (on ne révèle pas qui a un compte). S'il existe et peut se connecter, un lien part par email.
 * 2. Le lien contient un jeton aléatoire (stocké haché), valable 30 minutes, utilisable une fois ;
 *    un nouveau lien annule les précédents.
 * 3. Avec ce jeton, elle choisit un nouveau mot de passe : toutes ses sessions sont fermées
 *    (un voleur éventuel est mis dehors), le verrouillage après échecs est levé.
 *
 * Si le médecin titulaire oublie son mot de passe, il n'est donc plus bloqué : il lui suffit
 * d'avoir accès à sa boîte email.
 */
import { type Locale, PASSWORD_RESET_MINUTES } from '@cura/shared';
import { BusinessRuleError } from '../../common/errors';
import type { PasswordHasher } from '../../common/security/password-hasher';
import type { SessionRevocationStore } from '../../common/security/session-revocation';
import { randomToken, sha256Hex } from '../../common/security/tokens';
import type { TransactionManager } from '../../infra/db/transaction';
import type { EmailSender } from '../../infra/email';
import type { AppLogger } from '../../infra/logger';
import type { AuthRepository } from './auth.repository';

/** Une demande au plus toutes les 60 s par compte (le reste est ignoré sans le dire). */
const RESEND_AFTER_SECONDS = 60;

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** Email du lien, dans la langue du compte. Fonction pure. */
export function passwordResetEmail(input: { clinicName: string; link: string; locale: Locale }): { subject: string; text: string; html: string } {
  const ar = input.locale === 'ar';
  const t = ar
    ? {
        subject: 'تبديل كلمة السر ديالك',
        hello: 'السلام،',
        intro: 'توصلنا بطلب باش تبدل كلمة السر ديالك. ضغط على الزر اللي تحت باش تختار كلمة سر جديدة.',
        button: 'اختار كلمة سر جديدة',
        validity: `هاد الرابط صالح غير ${PASSWORD_RESET_MINUTES} دقيقة، وكيتستعمل مرة وحدة.`,
        notYou: 'إلا ماشي نتا اللي طلبتي هادشي، ما تدير والو: كلمة السر ديالك ما تبدلاتش.',
        automatic: 'ميساج أوتوماتيكي، عافاك ماتجاوبش عليه.',
      }
    : {
        subject: `${input.clinicName} : choisir un nouveau mot de passe`,
        hello: 'Bonjour,',
        intro: 'Une demande de nouveau mot de passe a été faite pour votre compte. Cliquez sur le bouton ci-dessous pour en choisir un.',
        button: 'Choisir un nouveau mot de passe',
        validity: `Ce lien est valable ${PASSWORD_RESET_MINUTES} minutes et ne sert qu’une fois.`,
        notYou: 'Si vous n’êtes pas à l’origine de cette demande, ne faites rien : votre mot de passe actuel reste valable.',
        automatic: 'Message automatique, merci de ne pas y répondre.',
      };
  const text = [t.hello, '', t.intro, '', `${t.button} : ${input.link}`, '', t.validity, t.notYou, '', ...(ar ? [] : [input.clinicName]), t.automatic].join('\n');
  const html = `<!doctype html>
<html lang="${ar ? 'ar-MA' : 'fr'}" dir="${ar ? 'rtl' : 'ltr'}"><body style="margin:0;padding:24px;background:#f4f6f8;font-family:Arial,Helvetica,sans-serif;color:#1f2933;text-align:${ar ? 'right' : 'left'}">
<table role="presentation" width="100%" style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:12px;padding:24px"><tr><td>
${ar ? '' : `<p style="margin:0 0 4px;color:#52606d;font-size:14px">${escape(input.clinicName)}</p>\n`}<h1 style="margin:0 0 16px;font-size:20px">${escape(t.subject)}</h1>
<p>${escape(t.hello)}</p>
<p>${escape(t.intro)}</p>
<p><a href="${escape(input.link)}" style="display:inline-block;margin:8px 0;padding:12px 20px;border-radius:8px;background:#2563eb;color:#ffffff;text-decoration:none;font-weight:600">${escape(t.button)}</a></p>
<p>${escape(t.validity)}</p>
<p style="color:#52606d;font-size:13px">${escape(t.notYou)}</p>
<p style="color:#9aa5b1;font-size:12px">${escape(t.automatic)}</p>
</td></tr></table></body></html>`;
  return { subject: t.subject, text, html };
}

interface Deps {
  tx: TransactionManager;
  auth: AuthRepository;
  hasher: PasswordHasher;
  email: EmailSender;
  revocations: SessionRevocationStore;
  /** Adresse publique de l'application cabinet (le lien y mène). */
  appPublicUrl: string;
  clinicName: () => Promise<string>;
  logger: AppLogger;
}

export class PasswordResetService {
  constructor(private readonly deps: Deps) {}

  /**
   * Demande d'un lien. Ne lève jamais pour un email inconnu et ne fait pas attendre l'envoi :
   * même réponse, même délai, que le compte existe ou non.
   */
  async request(email: string, ip?: string): Promise<void> {
    void this.send(email, ip).catch((err: unknown) =>
      this.deps.logger.error({ err, event: 'auth.password_reset_email_failed' }, 'password reset email failed'),
    );
  }

  private async send(email: string, ip?: string): Promise<void> {
    const { auth, logger } = this.deps;
    const user = await auth.findUserByEmail(email);
    if (!user || !user.isActive || user.blockedAt) {
      logger.info({ event: 'auth.password_reset_ignored', reason: user ? 'cannot_login' : 'unknown_email', ip }, 'password reset ignored');
      return;
    }
    if (await auth.resetRequestedWithin(user.id, RESEND_AFTER_SECONDS)) {
      logger.info({ event: 'auth.password_reset_throttled', userId: user.id, ip }, 'password reset throttled');
      return;
    }
    const raw = randomToken(32);
    await auth.createResetToken(user.id, sha256Hex(raw), new Date(Date.now() + PASSWORD_RESET_MINUTES * 60_000));
    // Personnel : application cabinet en français. Patient : la langue de son compte.
    const locale: Locale = user.role === 'patient' ? await auth.localeOf(user.id) : 'fr';
    // Le jeton est après « # » : jamais envoyé au serveur web ni gardé dans ses journaux.
    const link = `${this.deps.appPublicUrl.replace(/\/$/, '')}/mot-de-passe/nouveau${locale === 'ar' ? '?lang=ar' : ''}#${raw}`;
    await this.deps.email.send({ to: user.email, ...passwordResetEmail({ clinicName: await this.deps.clinicName(), link, locale }) });
    logger.info({ event: 'auth.password_reset_requested', userId: user.id, ip }, 'password reset link sent');
  }

  /** Nouveau mot de passe avec le jeton du lien. Toutes les sessions du compte sont fermées. */
  async reset(token: string, newPassword: string, ip?: string): Promise<void> {
    const { auth, hasher, logger } = this.deps;
    const passwordHash = await hasher.hash(newPassword);
    const userId = await this.deps.tx.run(async (db) => {
      const id = await auth.consumeResetToken(sha256Hex(token), db);
      if (!id) return null;
      const user = await auth.findUserById(id, db);
      if (!user || !user.isActive || user.blockedAt) return null;
      await auth.setPassword(id, passwordHash, false, db);
      await auth.revokeAllForUser(id, 'password_change', db);
      return id;
    });
    if (!userId) {
      logger.info({ event: 'auth.password_reset_invalid', ip }, 'password reset with invalid link');
      throw new BusinessRuleError(
        'RESET_LINK_INVALID',
        'Ce lien n’est plus valable (déjà utilisé, remplacé par un plus récent ou expiré). Demandez-en un nouveau.',
      );
    }
    await this.deps.revocations.revokeIssuedBefore(userId, new Date()).catch((err: unknown) =>
      logger.error({ err, userId }, 'immediate session revocation failed (redis) · other sessions end at token expiry'),
    );
    logger.info({ event: 'auth.password_reset', userId, ip }, 'password reset');
  }
}

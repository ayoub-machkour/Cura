/**
 * Jetons des liens « Confirmer / Annuler » des emails.
 *
 * - Signés (HS256) avec un secret DÉDIÉ et une audience propre : un jeton de session ne
 *   peut jamais servir de lien d'email, ni l'inverse.
 * - Portée minimale : UN rendez-vous, UNE action ; expiration au début du rendez-vous.
 * - Sans état : rien à stocker ; les actions sont idempotentes (double clic sans effet).
 */
import { createSigner, createVerifier, TokenError } from 'fast-jwt';
import { z } from 'zod';
import { AppointmentAction } from '@cura/shared';

const ISSUER = 'cura-api';
const AUDIENCE = 'cura-appointment-action';

const Payload = z.object({ aid: z.uuid(), act: AppointmentAction });

export type ActionTokenResult =
  | { ok: true; appointmentId: string; action: AppointmentAction }
  | { ok: false; reason: 'expired' | 'invalid' };

export class AppointmentActionTokens {
  private readonly signer;
  private readonly verifier;

  constructor(secret: string) {
    this.signer = createSigner({ key: secret, algorithm: 'HS256', iss: ISSUER, aud: AUDIENCE });
    this.verifier = createVerifier({ key: secret, algorithms: ['HS256'], allowedIss: ISSUER, allowedAud: AUDIENCE });
  }

  sign(appointmentId: string, action: AppointmentAction, expiresAt: Date): string {
    return this.signer({ aid: appointmentId, act: action, exp: Math.floor(expiresAt.getTime() / 1000) });
  }

  verify(token: string): ActionTokenResult {
    try {
      const parsed = Payload.safeParse(this.verifier(token));
      return parsed.success ? { ok: true, appointmentId: parsed.data.aid, action: parsed.data.act } : { ok: false, reason: 'invalid' };
    } catch (err) {
      if (err instanceof TokenError && err.code === TokenError.codes.expired) return { ok: false, reason: 'expired' };
      return { ok: false, reason: 'invalid' };
    }
  }
}

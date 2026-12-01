/**
 * Appareils du compte connecté (notifications push). Le jeton d'appareil n'apparaît jamais
 * dans les journaux : seul son identifiant interne est tracé.
 */
import type { PushTokenDto, RegisterPushTokenRequest } from '@cura/shared';
import type { AuthPrincipal } from '../../common/security/tokens';
import type { TransactionManager } from '../../infra/db/transaction';
import type { AppLogger } from '../../infra/logger';
import type { PushRepository, PushTokenRecord } from './push.repository';

const toDto = (r: PushTokenRecord): PushTokenDto => ({
  id: r.id,
  platform: r.platform,
  createdAt: r.createdAt.toISOString(),
  lastSeenAt: r.lastSeenAt.toISOString(),
});

export class PushService {
  constructor(private readonly deps: { tx: TransactionManager; repo: PushRepository; logger: AppLogger }) {}

  /** Idempotent : l'app peut le rappeler à chaque ouverture. */
  async register(principal: AuthPrincipal, input: RegisterPushTokenRequest): Promise<PushTokenDto> {
    const record = await this.deps.tx.run((db) => this.deps.repo.register(principal.sub, input.token, input.platform, db));
    this.deps.logger.info({ event: 'push.device_registered', userId: principal.sub, deviceId: record.id, platform: input.platform }, 'push device registered');
    return toDto(record);
  }

  /** À la déconnexion. Toujours un succès (pas d'information sur l'existence du jeton). */
  async unregister(principal: AuthPrincipal, token: string): Promise<void> {
    if (await this.deps.repo.unregister(principal.sub, token)) {
      this.deps.logger.info({ event: 'push.device_unregistered', userId: principal.sub }, 'push device unregistered');
    }
  }

  async list(principal: AuthPrincipal): Promise<PushTokenDto[]> {
    return (await this.deps.repo.listActive(principal.sub)).map(toDto);
  }
}

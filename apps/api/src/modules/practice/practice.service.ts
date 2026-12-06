/**
 * Le cabinet : son nom et son installation au premier lancement.
 *
 * Tant que rien n'est installé, chaque démarrage tire un CODE d'installation affiché dans les
 * journaux du serveur (seule son empreinte est gardée). L'assistant web le demande avec le nom du
 * cabinet et l'identité du médecin titulaire, puis crée tout en une transaction. Ensuite la route
 * d'installation est fermée (409) et le code effacé.
 */
import { createHash, randomInt, timingSafeEqual } from 'node:crypto';
import type { PracticeDto, SetupRequest, SetupStatusDto } from '@cura/shared';
import { ConflictError, ForbiddenError } from '../../common/errors';
import type { PasswordHasher } from '../../common/security/password-hasher';
import type { AuthPrincipal } from '../../common/security/tokens';
import type { TransactionManager } from '../../infra/db/transaction';
import type { AppLogger } from '../../infra/logger';
import type { AuthRepository } from '../auth/auth.repository';
import type { DoctorsRepository } from '../doctors/doctors.repository';
import type { PracticeRepository, PracticeRow } from './practice.repository';

/** Sans 0/O, 1/I/L : lisible et recopiable sans erreur. 24 caractères ≈ 119 bits. */
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 24;
export const DEFAULT_PRACTICE_NAME = 'Cabinet médical';
const NAME_CACHE_MS = 60_000;

const isInstalled = (p: PracticeRow) => p.installedAt !== null || p.hasStaff;
/** Tirets, espaces et casse ignorés : « abcd-efgh … » = « ABCDEFGH… ». */
const normalizeCode = (code: string) => code.replace(/[\s-]+/g, '').toUpperCase();
const sha256 = (v: string) => createHash('sha256').update(v).digest('hex');

export class PracticeService {
  private cachedName: { value: string; until: number } | null = null;

  constructor(
    private readonly deps: {
      tx: TransactionManager;
      repo: PracticeRepository;
      doctors: DoctorsRepository;
      auth: AuthRepository;
      hasher: PasswordHasher;
      logger: AppLogger;
    },
  ) {}

  async status(): Promise<SetupStatusDto> {
    return { installed: isInstalled(await this.deps.repo.get()) };
  }

  /** Nouveau code d'installation si rien n'est installé (sinon null). Affiché en groupes de 4. */
  async issueSetupCode(): Promise<string | null> {
    if (isInstalled(await this.deps.repo.get())) return null;
    const code = Array.from({ length: CODE_LENGTH }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('');
    await this.deps.repo.setSetupCodeHash(sha256(code));
    return code.match(/.{4}/g)!.join('-');
  }

  async setup(input: SetupRequest): Promise<void> {
    const passwordHash = await this.deps.hasher.hash(input.doctor.password);
    const doctorId = await this.deps.tx.run(async (db) => {
      const practice = await this.deps.repo.get(db, { lock: true });
      if (isInstalled(practice)) throw new ConflictError('ALREADY_INSTALLED', 'Le cabinet est déjà installé : connectez-vous.');
      const given = Buffer.from(sha256(normalizeCode(input.setupCode)));
      if (!practice.setupCodeHash || !timingSafeEqual(given, Buffer.from(practice.setupCodeHash))) {
        throw new ForbiddenError('Code d’installation incorrect. Recopiez celui affiché dans les journaux du serveur.', 'INVALID_SETUP_CODE');
      }
      const { email, password: _password, ...identity } = input.doctor;
      const doctor = await this.deps.doctors.create(identity, {}, db);
      if (!doctor.isTitular) throw new ConflictError('ALREADY_INSTALLED', 'Un médecin titulaire existe déjà.');
      await this.deps.auth.createUser(
        { email, passwordHash, role: 'doctor', doctorId: doctor.id, firstName: identity.firstName, lastName: identity.lastName },
        db,
      );
      const { name, ...cabinet } = input.practice;
      await this.deps.repo.saveCabinet(doctor.id, cabinet, db);
      await this.deps.repo.markInstalled(name, db);
      return doctor.id;
    });
    this.cachedName = null;
    this.deps.logger.info({ event: 'practice.installed', doctorId }, 'practice installed');
  }

  /** Nom du cabinet pour les emails aux patients (mis en cache une minute). */
  async name(): Promise<string> {
    const now = Date.now();
    if (this.cachedName && this.cachedName.until > now) return this.cachedName.value;
    const value = (await this.deps.repo.get()).name ?? DEFAULT_PRACTICE_NAME;
    this.cachedName = { value, until: now + NAME_CACHE_MS };
    return value;
  }

  async get(): Promise<PracticeDto> {
    return { name: await this.name() };
  }

  /** Le médecin titulaire (pas un remplaçant) ou l'administrateur renomme le cabinet. */
  async rename(name: string, actor: AuthPrincipal): Promise<PracticeDto> {
    if (actor.role !== 'admin') {
      const titular = await this.deps.doctors.findTitular();
      if (actor.role !== 'doctor' || actor.rep || !titular || actor.did !== titular.id) {
        throw new ForbiddenError('Le nom du cabinet est modifié par le médecin titulaire ou l’administrateur.');
      }
    }
    await this.deps.repo.rename(name);
    this.cachedName = null;
    this.deps.logger.info({ event: 'practice.renamed', actorId: actor.sub }, 'practice renamed');
    return { name };
  }
}

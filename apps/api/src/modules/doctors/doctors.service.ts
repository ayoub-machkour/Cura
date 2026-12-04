import type { CreateDoctorRequest, DoctorDto, DoctorProfileDto, Page, PaginationQuery, UpdateDoctorProfileRequest } from '@cura/shared';
import { ForbiddenError, NotFoundError } from '../../common/errors';
import { decodeCursor, NameIdCursor, toPage } from '../../common/pagination';
import type { AuthPrincipal } from '../../common/security/tokens';
import type { TransactionManager } from '../../infra/db/transaction';
import type { AppLogger } from '../../infra/logger';
import type { DoctorProfileRepository } from './doctor-profile.repository';
import type { DoctorRecord, DoctorsRepository } from './doctors.repository';

const EMPTY_PROFILE = {
  bio: null,
  languages: [],
  insurances: [],
  credentials: [],
  cabinet: { address: null, city: null, accessInfo: null, phone: null, location: null },
  updatedAt: null,
} satisfies Omit<DoctorProfileDto, 'doctorId' | 'firstName' | 'lastName' | 'specialty'>;

const toDto = (d: DoctorRecord): DoctorDto => ({ ...d });

export class DoctorsService {
  constructor(
    private readonly repo: DoctorsRepository,
    private readonly logger: AppLogger,
    private readonly profiles: { repo: DoctorProfileRepository; tx: TransactionManager },
  ) {}

  /** Profil public (même sans compte) : médecin actif seulement ; jamais rempli → profil vide. */
  async profile(doctorId: string): Promise<DoctorProfileDto> {
    const doctor = await this.repo.findById(doctorId);
    if (!doctor || !doctor.isActive) throw new NotFoundError('Médecin');
    const fields = (await this.profiles.repo.find(doctorId)) ?? EMPTY_PROFILE;
    return { doctorId, firstName: doctor.firstName, lastName: doctor.lastName, specialty: doctor.specialty, ...fields };
  }

  /**
   * Le médecin titulaire remplit SON profil ; l'administrateur, celui de tout médecin.
   * Un remplaçant ou un confrère : jamais (c'est la présentation publique d'un autre médecin).
   */
  async updateProfile(doctorId: string, input: UpdateDoctorProfileRequest, principal: AuthPrincipal): Promise<DoctorProfileDto> {
    const own = principal.role === 'doctor' && !principal.rep && principal.did === doctorId;
    if (principal.role !== 'admin' && !own) throw new ForbiddenError('Seul le médecin concerné ou l’administrateur peut modifier ce profil.');
    const doctor = await this.repo.findById(doctorId);
    if (!doctor) throw new NotFoundError('Médecin');
    await this.profiles.tx.run((db) => this.profiles.repo.save(doctorId, input, db));
    this.logger.info({ event: 'doctor.profile_updated', doctorId, actorId: principal.sub }, 'doctor profile updated');
    return this.profile(doctorId);
  }

  async create(input: CreateDoctorRequest, actorId: string): Promise<DoctorDto> {
    const doctor = await this.repo.create(input);
    this.logger.info({ event: 'doctor.created', doctorId: doctor.id, actorId }, 'doctor created');
    return toDto(doctor);
  }

  async get(id: string): Promise<DoctorDto> {
    const doctor = await this.repo.findById(id);
    if (!doctor) throw new NotFoundError('Médecin');
    return toDto(doctor);
  }

  async list(query: PaginationQuery): Promise<Page<DoctorDto>> {
    const rows = await this.repo.listActive(query.limit, decodeCursor(query.cursor, NameIdCursor));
    return toPage(rows, query.limit, ({ sortLast: _l, sortFirst: _f, ...d }) => toDto(d), (r) => [r.sortLast, r.sortFirst, r.id]);
  }
}

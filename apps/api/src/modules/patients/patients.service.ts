import type {
  CreatePatientRequest,
  ListPatientsQuery,
  Page,
  PatientDto,
  UpdateMyProfileRequest,
  UpdatePatientRequest,
} from '@cura/shared';
import { NotFoundError } from '../../common/errors';
import { decodeCursor, NameIdCursor, toPage } from '../../common/pagination';
import type { TransactionManager } from '../../infra/db/transaction';
import type { AppLogger } from '../../infra/logger';
import type { ActivityActor, ActivityRepository } from '../activity/activity.repository';
import type { PatientRecord, PatientsRepository } from './patients.repository';

export function toPatientDto(p: PatientRecord): PatientDto {
  return {
    id: p.id,
    firstName: p.firstName,
    lastName: p.lastName,
    birthDate: p.birthDate,
    sex: p.sex,
    phone: p.phone,
    email: p.email,
    nationalId: p.nationalId,
    coverage: p.coverage,
    createdAt: p.createdAt.toISOString(),
  };
}

export class PatientsService {
  constructor(private readonly deps: { tx: TransactionManager; repo: PatientsRepository; activity: ActivityRepository; logger: AppLogger }) {}

  async create(input: CreatePatientRequest, actor: ActivityActor): Promise<PatientDto> {
    const patient = await this.deps.tx.run(async (db) => {
      const created = await this.deps.repo.create(input, db);
      await this.deps.activity.record(actor, 'patient.created', { patientId: created.id }, db);
      return created;
    });
    this.deps.logger.info({ event: 'patient.created', patientId: patient.id, actorId: actor.sub }, 'patient created');
    return toPatientDto(patient);
  }

  async get(id: string): Promise<PatientDto> {
    const patient = await this.deps.repo.findById(id);
    if (!patient) throw new NotFoundError('Patient');
    return toPatientDto(patient);
  }

  /** Le patient modifie aussi son propre dossier (app) : seules les actions du cabinet vont au journal. */
  async update(id: string, changes: UpdatePatientRequest | UpdateMyProfileRequest, actor: ActivityActor): Promise<PatientDto> {
    const patient = await this.deps.tx.run(async (db) => {
      const updated = await this.deps.repo.update(id, changes, db);
      if (!updated) throw new NotFoundError('Patient');
      await this.deps.activity.record(actor, 'patient.updated', { patientId: id }, db);
      return updated;
    });
    // On logge QUELS champs ont changé, jamais leurs valeurs (données personnelles).
    this.deps.logger.info({ event: 'patient.updated', patientId: id, fields: Object.keys(changes), actorId: actor.sub }, 'patient updated');
    return toPatientDto(patient);
  }

  async list(query: ListPatientsQuery): Promise<Page<PatientDto>> {
    const after = decodeCursor(query.cursor, NameIdCursor);
    const rows = await this.deps.repo.list({ limit: query.limit, after, search: query.q });
    return toPage(rows, query.limit, toPatientDto, (r) => [r.sortLast, r.sortFirst, r.id]);
  }
}

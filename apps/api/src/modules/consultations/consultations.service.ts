/**
 * Suivi des consultations du dossier. Mêmes règles d'accès que les données de santé
 * (assertHealthDataAccess) : médecin, stagiaire en lecture, patient (et proches qui gèrent son
 * dossier) ; jamais le secrétariat. Le patient ne reçoit que le motif et le résumé écrit pour lui.
 *
 * Seul l'auteur corrige un compte rendu ; rien ne se supprime. Chaque écriture est tracée dans le
 * dossier (rubriques, auteur ; jamais les valeurs) et dans le journal d'activité. Les journaux
 * techniques ne contiennent jamais le texte (données de santé).
 */
import { isDeepStrictEqual } from 'node:util';
import type {
  ConsultationDto,
  CreateConsultationRequest,
  ListConsultationsQuery,
  Page,
  UpdateConsultationRequest,
  VisitRecordDto,
} from '@cura/shared';
import { BusinessRuleError, ConflictError, ForbiddenError, NotFoundError } from '../../common/errors';
import { decodeCursor, TimeIdCursor, toPage } from '../../common/pagination';
import type { AuthPrincipal } from '../../common/security/tokens';
import type { Clock } from '../../common/clock';
import type { TransactionManager } from '../../infra/db/transaction';
import type { AppLogger } from '../../infra/logger';
import type { ActivityRepository } from '../activity/activity.repository';
import { toDocumentDto } from '../documents/documents.service';
import type { DocumentsRepository } from '../documents/documents.repository';
import type { PatientAccess } from '../family/patient-access';
import type { MedicalDocumentsRepository } from '../medical-documents/medical-documents.repository';
import { toMedicalDocumentDto } from '../medical-documents/medical-documents.service';
import { assertHealthDataAccess } from '../medical/health-data-access';
import type { MedicalRepository } from '../medical/medical.repository';
import type { CareNotice, CareNotices } from '../notifications/care-notices';
import type { ConsultationRecord, ConsultationsRepository } from './consultations.repository';

const FIELDS = ['reason', 'examination', 'diagnosis', 'plan', 'patientSummary'] as const satisfies readonly (keyof UpdateConsultationRequest)[];

/** Une consultation notée sans rendez-vous ne peut pas être datée dans le futur (marge d'horloge : 5 min). */
const CLOCK_SKEW_MS = 5 * 60_000;

interface Deps {
  tx: TransactionManager;
  repo: ConsultationsRepository;
  documents: DocumentsRepository;
  medicalDocuments: MedicalDocumentsRepository;
  medical: MedicalRepository;
  activity: ActivityRepository;
  access: PatientAccess;
  logger: AppLogger;
  clock: Clock;
  notices: CareNotices;
}

const summaryNotice = (patientId: string, doctorId: string, consultationId: string): CareNotice => ({
  kind: 'visit_summary_written',
  patientId,
  doctorId,
  consultationId,
});

export class ConsultationsService {
  constructor(private readonly deps: Deps) {}

  private now(): Date {
    return this.deps.clock.now();
  }

  async timeline(patientId: string, query: ListConsultationsQuery, principal: AuthPrincipal): Promise<Page<VisitRecordDto>> {
    await this.guard(patientId, principal);
    const { repo, documents } = this.deps;
    const after = decodeCursor(query.cursor, TimeIdCursor);
    const rows = await repo.timeline(patientId, { limit: query.limit, after: after && { at: after[0], key: after[1] } });
    const visible = rows.slice(0, query.limit);
    const ids = visible.flatMap((r) => (r.consultationId ? [r.consultationId] : []));
    const [consultations, docs, written] = await Promise.all([
      repo.findMany(patientId, ids),
      documents.listForConsultations(patientId, ids),
      this.deps.medicalDocuments.listForConsultations(patientId, ids, principal.role === 'patient'),
    ]);
    const byId = new Map(consultations.map((c) => [c.id, c]));

    return toPage(
      rows,
      query.limit,
      (r): VisitRecordDto => {
        const consultation = r.consultationId ? byId.get(r.consultationId) : undefined;
        return {
          key: r.key,
          at: r.at.toISOString(),
          doctor: { id: r.doctorId, name: r.doctorName },
          appointment:
            r.appointmentId && r.appointmentTypeId && r.bookedAt && r.startsAt
              ? {
                  id: r.appointmentId,
                  appointmentTypeId: r.appointmentTypeId,
                  typeLabel: r.typeLabel ?? '',
                  bookedAt: r.bookedAt.toISOString(),
                  startsAt: r.startsAt.toISOString(),
                  checkedInAt: r.checkedInAt?.toISOString() ?? null,
                  startedAt: r.startedAt?.toISOString() ?? null,
                  completedAt: r.completedAt?.toISOString() ?? null,
                  isWalkIn: r.isWalkIn === true,
                }
              : null,
          consultation: consultation ? this.toDto(consultation, principal) : null,
          documents: docs.filter((d) => d.consultationId === r.consultationId && r.consultationId !== null).map(toDocumentDto),
          medicalDocuments: written
            .filter((d) => d.consultationId === r.consultationId && r.consultationId !== null)
            .map((d) => toMedicalDocumentDto(d, principal)),
        };
      },
      (r) => [r.at.toISOString(), r.key],
    );
  }

  async create(patientId: string, input: CreateConsultationRequest, principal: AuthPrincipal): Promise<ConsultationDto> {
    await this.guard(patientId, principal, 'write');
    const { tx, repo } = this.deps;
    const fields = pick(input);

    const saved = await tx.run(async (db) => {
      let doctorId: string;
      let occurredAt: Date;
      if (input.appointmentId) {
        const appt = await repo.findAppointment(input.appointmentId, db);
        if (!appt || appt.patientId !== patientId) throw new NotFoundError('Rendez-vous');
        if (!(await this.deps.access.canActOnAppointment(principal, appt))) {
          throw new ForbiddenError('Ce rendez-vous est sur l’agenda d’un autre médecin.');
        }
        if (appt.status !== 'in_consultation' && appt.status !== 'completed') {
          throw new BusinessRuleError(
            'CONSULTATION_NOT_STARTED',
            'Le compte rendu s’écrit une fois le patient appelé en consultation.',
          );
        }
        doctorId = appt.doctorId;
        occurredAt = appt.consultationStartedAt ?? appt.startsAt;
      } else {
        if (!principal.did) throw new ForbiddenError('Compte sans agenda de médecin.');
        doctorId = principal.did;
        occurredAt = input.occurredAt ? new Date(input.occurredAt) : this.now();
        if (occurredAt.getTime() > this.now().getTime() + CLOCK_SKEW_MS) {
          throw new BusinessRuleError('CONSULTATION_IN_FUTURE', 'Une consultation ne peut pas être datée dans le futur.');
        }
      }

      const id = await repo.insert(
        {
          patientId,
          doctorId,
          appointmentId: input.appointmentId ?? null,
          occurredAt,
          fields,
          authorUserId: principal.sub,
          asReplacement: principal.rep === true,
        },
        db,
      );
      if (!id) {
        throw new ConflictError('CONSULTATION_EXISTS', 'Un compte rendu existe déjà pour ce rendez-vous : corrigez-le plutôt.');
      }
      await this.trace(patientId, id, ['consultation'], 'consultation.created', principal, db);
      if (fields.patientSummary !== null) await this.deps.notices.record(summaryNotice(patientId, doctorId, id), db);
      return (await repo.find(patientId, id, db))!;
    });
    this.log('consultation.created', saved, principal, FIELDS.filter((f) => fields[f] !== null));
    if (saved.patientSummary !== null) await this.deps.notices.push(summaryNotice(patientId, saved.doctorId, saved.id));
    return this.toDto(saved, principal);
  }

  async update(patientId: string, consultationId: string, input: UpdateConsultationRequest, principal: AuthPrincipal): Promise<ConsultationDto> {
    await this.guard(patientId, principal, 'write');
    const { tx, repo } = this.deps;
    const fields = pick(input);

    const { saved, changed, summaryAdded } = await tx.run(async (db) => {
      const current = await repo.find(patientId, consultationId, db, true);
      if (!current) throw new NotFoundError('Consultation');
      if (current.authorUserId !== principal.sub) {
        throw new ForbiddenError(
          'Seul le médecin qui a écrit ce compte rendu peut le corriger. Pour compléter, écrivez un nouveau compte rendu.',
        );
      }
      const changedFields = FIELDS.filter((f) => !isDeepStrictEqual(current[f], fields[f]));
      if (changedFields.length === 0) return { saved: current, changed: changedFields, summaryAdded: false };
      await repo.update(consultationId, fields, db);
      await this.trace(patientId, consultationId, changedFields.map((f) => `consultation.${f}`), 'consultation.updated', principal, db);
      // Prévenu une seule fois : quand le résumé pour le patient apparaît (pas à chaque correction).
      const summaryAdded = current.patientSummary === null && fields.patientSummary !== null;
      if (summaryAdded) await this.deps.notices.record(summaryNotice(patientId, current.doctorId, consultationId), db);
      return { saved: (await repo.find(patientId, consultationId, db))!, changed: changedFields, summaryAdded };
    });
    if (changed.length > 0) this.log('consultation.updated', saved, principal, changed);
    if (summaryAdded) await this.deps.notices.push(summaryNotice(patientId, saved.doctorId, saved.id));
    return this.toDto(saved, principal);
  }

  private toDto(c: ConsultationRecord, principal: AuthPrincipal): ConsultationDto {
    const staff = principal.role === 'doctor' || principal.role === 'intern';
    return {
      id: c.id,
      reason: c.reason,
      patientSummary: c.patientSummary,
      clinical: staff ? { examination: c.examination, diagnosis: c.diagnosis, plan: c.plan } : null,
      author: { name: c.authorName, asReplacement: c.asReplacement },
      createdAt: c.createdAt.toISOString(),
      updatedAt: c.updatedAt.toISOString(),
      canEdit: principal.role === 'doctor' && c.authorUserId === principal.sub,
    };
  }

  private async trace(
    patientId: string,
    consultationId: string,
    fields: string[],
    action: 'consultation.created' | 'consultation.updated',
    principal: AuthPrincipal,
    db: Parameters<MedicalRepository['recordChange']>[1],
  ) {
    await this.deps.medical.recordChange({ patientId, fields, actor: principal }, db);
    await this.deps.activity.record(principal, action, { patientId, subjectId: consultationId }, db);
  }

  private guard(patientId: string, principal: AuthPrincipal, mode: 'read' | 'write' = 'read') {
    const { access, logger, medical } = this.deps;
    return assertHealthDataAccess({ access, logger, patientExists: (id) => medical.patientExists(id) }, patientId, principal, mode);
  }

  /** Jamais le texte : identifiants et noms des rubriques seulement. */
  private log(event: string, c: ConsultationRecord, principal: AuthPrincipal, fields: readonly string[]): void {
    this.deps.logger.info(
      { event, patientId: c.patientId, consultationId: c.id, fields, actorId: principal.sub, asReplacement: principal.rep === true },
      event,
    );
  }
}

const pick = (input: UpdateConsultationRequest): UpdateConsultationRequest => ({
  reason: input.reason,
  examination: input.examination,
  diagnosis: input.diagnosis,
  plan: input.plan,
  patientSummary: input.patientSummary,
});

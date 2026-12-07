import type { ListNotificationsQuery, NotificationDto, Page, UnreadCountDto } from '@cura/shared';
import { NotFoundError } from '../../common/errors';
import { decodeCursor, encodeCursor } from '../../common/pagination';
import type { AuthPrincipal } from '../../common/security/tokens';
import type { PatientAccess } from '../family/patient-access';
import { z } from 'zod';
import type { NotificationRow, NotificationScope, NotificationsRepository } from './notifications.repository';

const IdCursor = z.tuple([z.string().regex(/^[1-9][0-9]{0,18}$/)]);

export function toNotificationDto(r: NotificationRow): NotificationDto {
  return {
    id: r.id,
    kind: r.kind,
    createdAt: r.createdAt.toISOString(),
    read: r.read,
    patient: { id: r.patientId, firstName: r.patientFirstName, lastName: r.patientLastName },
    doctorId: r.doctorId,
    appointmentId: r.appointmentId,
    appointmentTypeId: r.appointmentTypeId,
    startsAt: r.startsAt ? r.startsAt.toISOString() : null,
    document: r.documentId && r.documentCategory ? { id: r.documentId, category: r.documentCategory } : null,
    medicalDocument: r.medicalDocumentId && r.medicalDocumentKind ? { id: r.medicalDocumentId, kind: r.medicalDocumentKind } : null,
    consultationId: r.consultationId,
    charge:
      r.kind === 'acts_declared' && r.invoiceId && r.invoiceTotalCents !== null
        ? { invoiceId: r.invoiceId, acts: r.invoiceActs ?? [], totalCents: r.invoiceTotalCents } : null,
    payment: r.paymentCents !== null && r.remainingCents !== null ? { amountCents: r.paymentCents, remainingCents: Math.max(0, r.remainingCents) } : null,
  };
}

export class NotificationsService {
  constructor(private readonly deps: { notifications: NotificationsRepository; access: PatientAccess }) {}

  /** Personnel : les notifications du cabinet. Patient : celles de son dossier et des proches qu'il gère. */
  private async scope(principal: AuthPrincipal): Promise<NotificationScope> {
    if (principal.role !== 'patient') return { audience: 'cabinet', clinician: principal.role === 'doctor' || principal.role === 'intern' };
    return { audience: 'patient', patientIds: await this.deps.access.managedPatientIds(principal) };
  }

  async list(principal: AuthPrincipal, query: ListNotificationsQuery): Promise<Page<NotificationDto>> {
    const before = decodeCursor(query.cursor, IdCursor)?.[0];
    const rows = await this.deps.notifications.list(principal.sub, await this.scope(principal), {
      limit: query.limit,
      before,
      unreadOnly: query.unread,
    });
    const hasMore = rows.length > query.limit;
    const page = hasMore ? rows.slice(0, query.limit) : rows;
    return {
      data: page.map(toNotificationDto),
      page: { limit: query.limit, hasMore, nextCursor: hasMore ? encodeCursor([page.at(-1)!.id]) : null },
    };
  }

  async unreadCount(principal: AuthPrincipal): Promise<UnreadCountDto> {
    return { count: await this.deps.notifications.unreadCount(principal.sub, await this.scope(principal)) };
  }

  async markRead(principal: AuthPrincipal, id: string): Promise<void> {
    if (!(await this.deps.notifications.markRead(principal.sub, await this.scope(principal), id))) throw new NotFoundError('Notification');
  }

  async markAllRead(principal: AuthPrincipal): Promise<void> {
    await this.deps.notifications.markAllRead(principal.sub, await this.scope(principal));
  }
}

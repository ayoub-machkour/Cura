import {
  AVAILABILITY_EVENT,
  DOCUMENT_ADDED_EVENT,
  DocumentAddedEvent,
  FAMILY_MEMBER_ADDED_EVENT,
  FamilyMemberAddedEvent,
  RealtimeEnvelope,
} from '@cura/shared';
import type { AppLogger } from '../../infra/logger';
import type { EventPublisher } from './outbox.relay';
import type { OutboxRecord } from './outbox.repository';
import { type RealtimeServer, rooms } from './realtime.gateway';

/**
 * Diffuse un événement de l'outbox vers les salles concernées :
 * l'agenda du médecin et le patient lui-même, personne d'autre.
 * Le contenu est revalidé par le contrat partagé avant émission.
 */
export class SocketIoPublisher implements EventPublisher {
  constructor(
    private readonly io: RealtimeServer,
    private readonly logger: AppLogger,
  ) {}

  publish(event: OutboxRecord): boolean {
    if (event.eventType === DOCUMENT_ADDED_EVENT) return this.publishDocument(event);
    if (event.eventType === FAMILY_MEMBER_ADDED_EVENT) return this.publishFamily(event);
    const parsed = RealtimeEnvelope.safeParse({
      id: event.id,
      type: event.eventType,
      occurredAt: event.createdAt.toISOString(),
      data: event.payload,
    });
    if (!parsed.success) {
      this.logger.error({ eventId: event.id, eventType: event.eventType, issues: parsed.error.issues }, 'invalid outbox event');
      return false;
    }
    const envelope = parsed.data;
    this.io.to(rooms.doctor(envelope.data.doctorId)).to(rooms.patient(envelope.data.patientId)).emit(envelope.type, envelope);

    // Disponibilité d'un créneau : pris à la réservation, libéré à l'annulation. Sans donnée personnelle.
    const { slotId, doctorId, startsAt } = envelope.data;
    if (slotId && (envelope.type === 'appointment.booked' || envelope.type === 'appointment.cancelled')) {
      this.io.to(rooms.availability(doctorId)).emit(AVAILABILITY_EVENT, {
        doctorId,
        slotId,
        startsAt,
        available: envelope.type === 'appointment.cancelled',
      });
    }
    return true;
  }

  /** Document du médecin → le patient ; document du patient → les soignants. Jamais le secrétariat. */
  private publishDocument(event: OutboxRecord): boolean {
    const parsed = DocumentAddedEvent.safeParse({
      id: event.id,
      type: event.eventType,
      occurredAt: event.createdAt.toISOString(),
      data: event.payload,
    });
    if (!parsed.success) {
      this.logger.error({ eventId: event.id, eventType: event.eventType, issues: parsed.error.issues }, 'invalid outbox event');
      return false;
    }
    const { data } = parsed.data;
    const room = data.uploadedByRole === 'patient' ? rooms.clinicians : rooms.patient(data.patientId);
    this.io.to(room).emit(DOCUMENT_ADDED_EVENT, parsed.data);
    return true;
  }

  /** Proche ajouté depuis l'application → tout le cabinet (accueil compris : aucune donnée de santé). */
  private publishFamily(event: OutboxRecord): boolean {
    const parsed = FamilyMemberAddedEvent.safeParse({
      id: event.id,
      type: event.eventType,
      occurredAt: event.createdAt.toISOString(),
      data: event.payload,
    });
    if (!parsed.success) {
      this.logger.error({ eventId: event.id, eventType: event.eventType, issues: parsed.error.issues }, 'invalid outbox event');
      return false;
    }
    this.io.to(rooms.cabinet).emit(FAMILY_MEMBER_ADDED_EVENT, parsed.data);
    return true;
  }
}

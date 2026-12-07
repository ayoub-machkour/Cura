import {
  AVAILABILITY_EVENT,
  DOCUMENT_ADDED_EVENT,
  DocumentAddedEvent,
  FAMILY_MEMBER_ADDED_EVENT,
  FamilyMemberAddedEvent,
  NOTICE_EVENT,
  NoticeEvent,
  RealtimeEnvelope,
  WAITLIST_OFFERED_EVENT,
  WaitlistOfferedEvent,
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
    if (event.eventType === WAITLIST_OFFERED_EVENT) return this.publishWaitlistOffer(event);
    if (event.eventType === NOTICE_EVENT) return this.publishNotice(event);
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

  /** Nouvelle notification : le patient (et ses proches) ou tout le cabinet rechargent leur cloche. */
  private publishNotice(event: OutboxRecord): boolean {
    const parsed = NoticeEvent.safeParse({
      id: event.id,
      type: event.eventType,
      occurredAt: event.createdAt.toISOString(),
      data: event.payload,
    });
    if (!parsed.success) {
      this.logger.error({ eventId: event.id, eventType: event.eventType, issues: parsed.error.issues }, 'invalid outbox event');
      return false;
    }
    const { audience, patientId } = parsed.data.data;
    this.io.to(audience === 'patient' ? rooms.patient(patientId) : rooms.cabinet).emit(NOTICE_EVENT, parsed.data);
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

  /**
   * Place libérée proposée à un inscrit : son application la montre aussitôt, le cabinet voit sa liste
   * changer ; pour les autres patients, le créneau redevient indisponible le temps de la proposition.
   */
  private publishWaitlistOffer(event: OutboxRecord): boolean {
    const parsed = WaitlistOfferedEvent.safeParse({
      id: event.id,
      type: event.eventType,
      occurredAt: event.createdAt.toISOString(),
      data: event.payload,
    });
    if (!parsed.success) {
      this.logger.error({ eventId: event.id, eventType: event.eventType, issues: parsed.error.issues }, 'invalid outbox event');
      return false;
    }
    const { patientId, doctorId, slotId, startsAt } = parsed.data.data;
    this.io.to(rooms.patient(patientId)).to(rooms.doctor(doctorId)).emit(WAITLIST_OFFERED_EVENT, parsed.data);
    this.io.to(rooms.availability(doctorId)).emit(AVAILABILITY_EVENT, { doctorId, slotId, startsAt, available: false });
    return true;
  }
}

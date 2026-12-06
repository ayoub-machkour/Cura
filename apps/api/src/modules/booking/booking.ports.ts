import type { Db } from '../../infra/db/transaction';

/**
 * Port de pré-réservation : le service en dépend sans connaître Redis (Dependency Inversion).
 * Couche UX uniquement, la garantie d'unicité reste dans PostgreSQL.
 */
export interface SlotHold {
  ownerId: string;
  token: string;
  expiresAt: Date;
}

/**
 * Liste d'attente, vue de la réservation : une place libérée est proposée au prochain inscrit, une place
 * proposée est réservée à son inscrit (en ligne), une réservation satisfait l'inscription.
 */
export interface WaitlistHooks<Offer = unknown> {
  isOfferedToOthers(slotId: string, patientId: string, db: Db): Promise<boolean>;
  onBooked(patientId: string, doctorId: string, slotId: string, startsAt: Date, db: Db): Promise<void>;
  /** Même transaction que l'annulation ; la proposition retournée est notifiée après le commit. */
  onSlotFreed(slotId: string, db: Db): Promise<Offer | null>;
  notify(offer: Offer): Promise<void>;
}

export interface SlotHoldStore {
  acquire(slotId: string, ownerId: string, ttlMs: number): Promise<SlotHold | null>;
  getHolder(slotId: string): Promise<SlotHold | null>;
  release(slotId: string, ownerId: string, token: string): Promise<void>;
  /** Parmi `slotIds`, ceux tenus par quelqu'un d'autre que `ownerId`. */
  heldByOthers(slotIds: readonly string[], ownerId: string): Promise<Set<string>>;
}

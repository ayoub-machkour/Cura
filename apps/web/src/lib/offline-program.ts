/**
 * Programme du jour gardé sur ce poste pour une coupure d'internet : la secrétaire voit au moins qui est
 * en consultation, qui attend et qui est attendu, même si la page est rechargée sans connexion.
 *
 * Données limitées au strict nécessaire (noms, heures, soins), d'un seul jour : ignorées le lendemain,
 * effacées à la déconnexion et à la fin de la session. Jamais de note ni de donnée de santé.
 */
import { localDate, type QueueDto, type QueueEntryDto, type SlotDto } from '@cura/shared';
import { useEffect, useState } from 'react';

const KEY = 'cura.offlineProgram';

type Entry = Pick<
  QueueEntryDto,
  | 'appointmentId'
  | 'patientId'
  | 'patientFirstName'
  | 'patientLastName'
  | 'startsAt'
  | 'status'
  | 'position'
  | 'isWalkIn'
  | 'isLate'
  | 'checkedInAt'
  | 'consultationStartedAt'
  | 'appointmentTypeId'
>;

export interface OfflineProgram {
  userId: string;
  doctorId: string;
  doctorName: string;
  timezone: string;
  /** Jour local du cabinet (AAAA-MM-JJ). */
  day: string;
  savedAt: string;
  inConsultation: Entry | null;
  waiting: Entry[];
  expected: Entry[];
  free: Pick<SlotDto, 'id' | 'startsAt' | 'endsAt'>[];
  /** Libellés des soins (id → libellé). */
  cares: Record<string, string>;
}

const keep = (e: QueueEntryDto): Entry => ({
  appointmentId: e.appointmentId,
  patientId: e.patientId,
  patientFirstName: e.patientFirstName,
  patientLastName: e.patientLastName,
  startsAt: e.startsAt,
  status: e.status,
  position: e.position,
  isWalkIn: e.isWalkIn,
  isLate: e.isLate,
  checkedInAt: e.checkedInAt,
  consultationStartedAt: e.consultationStartedAt,
  appointmentTypeId: e.appointmentTypeId,
});

function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function saveOfflineProgram(input: {
  userId: string;
  doctor: { id: string; firstName: string; lastName: string; timezone: string };
  queue: QueueDto;
  free: SlotDto[];
  cares: Record<string, string>;
  now?: Date;
}): void {
  const now = input.now ?? new Date();
  const program: OfflineProgram = {
    userId: input.userId,
    doctorId: input.doctor.id,
    doctorName: `${input.doctor.firstName} ${input.doctor.lastName}`,
    timezone: input.doctor.timezone,
    day: localDate(now, input.doctor.timezone),
    savedAt: now.toISOString(),
    inConsultation: input.queue.inConsultation ? keep(input.queue.inConsultation) : null,
    waiting: input.queue.waiting.map(keep),
    expected: input.queue.expected.map(keep),
    free: input.free.map((s) => ({ id: s.id, startsAt: s.startsAt, endsAt: s.endsAt })),
    cares: input.cares,
  };
  try {
    storage()?.setItem(KEY, JSON.stringify(program));
  } catch {
    // Stockage plein ou interdit : le mode hors ligne n'est qu'un filet de secours.
  }
}

/** Le programme enregistré, s'il est bien celui d'aujourd'hui ; sinon il est effacé. */
export function loadOfflineProgram(now = new Date()): OfflineProgram | null {
  const raw = storage()?.getItem(KEY);
  if (!raw) return null;
  try {
    const p = JSON.parse(raw) as OfflineProgram;
    if (p.day === localDate(now, p.timezone)) return p;
  } catch {
    // Contenu illisible : effacé ci-dessous.
  }
  clearOfflineProgram();
  return null;
}

export function clearOfflineProgram(): void {
  try {
    storage()?.removeItem(KEY);
  } catch {
    // Rien à effacer.
  }
}

/** Le navigateur a-t-il une connexion ? (mis à jour en direct). */
export function useOnline(): boolean {
  const [online, setOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine));
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);
  return online;
}

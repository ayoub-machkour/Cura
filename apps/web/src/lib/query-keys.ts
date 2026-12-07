/** Clés de cache centralisées : une mise à jour temps réel invalide exactement ce qui dépend d'un médecin. */
export const keys = {
  queue: (doctorId: string) => ['doctor', doctorId, 'queue'] as const,
  agenda: (doctorId: string, from: string, to: string) => ['doctor', doctorId, 'agenda', from, to] as const,
  slots: (doctorId: string, from: string, to: string) => ['doctor', doctorId, 'slots', from, to] as const,
  /** Tout ce qui concerne un médecin (file, agenda, créneaux). */
  doctor: (doctorId: string) => ['doctor', doctorId] as const,
  appointmentTypes: (doctorId: string | null) => ['appointment-types', doctorId] as const,
  patients: (q: string) => ['patients', 'list', q] as const,
  patient: (id: string) => ['patients', 'detail', id] as const,
  patientAppointments: (id: string, scope: string) => ['patients', 'detail', id, 'appointments', scope] as const,
  medicalProfile: (id: string) => ['patients', 'detail', id, 'medical'] as const,
  healthProfile: (id: string) => ['patients', 'detail', id, 'health'] as const,
  documents: (id: string) => ['patients', 'detail', id, 'documents'] as const,
  /** Suivi des consultations (comptes rendus et leurs documents). */
  consultations: (id: string) => ['patients', 'detail', id, 'consultations'] as const,
  /** Ordonnances, arrêts, certificats et lettres rédigés dans Cura. */
  medicalDocuments: (id: string) => ['patients', 'detail', id, 'medical-documents'] as const,
  /** Papier à en-tête d'un médecin (textes ; les images suivent son `updatedAt`). */
  letterhead: (doctorId: string) => ['doctor-letterhead', doctorId] as const,
  invoices: (patientId: string) => ['patients', 'detail', patientId, 'invoices'] as const,
  /** Caisse : jour et restes à payer d'un médecin (tout est rechargé après un encaissement). */
  billing: ['billing'] as const,
  cashDay: (doctorId: string, date: string) => ['billing', 'day', doctorId, date] as const,
  outstanding: (doctorId: string) => ['billing', 'outstanding', doctorId] as const,
  /** Liens famille d'un dossier (un rattachement change aussi la fiche du titulaire : invalider tous les « family »). */
  patientFamily: (id: string) => ['patients', 'detail', id, 'family'] as const,
  appAccess: (id: string) => ['patients', 'detail', id, 'app-access'] as const,
  /** Centre de notifications (historique + compteur) : invalidé à chaque événement temps réel. */
  notifications: ['notifications'] as const,
  notificationsList: ['notifications', 'list'] as const,
  notificationsUnread: ['notifications', 'unread'] as const,
};

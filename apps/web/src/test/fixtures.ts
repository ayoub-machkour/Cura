import type { DoctorDto, UserDto } from '@cura/shared';
import { http, HttpResponse } from 'msw';

export const api = (path: string) => `*/api/v1${path}`;

export const DOCTOR: DoctorDto = {
  id: '11111111-1111-4111-8111-111111111111',
  firstName: 'Karim',
  lastName: 'Alaoui',
  specialty: 'Médecine générale',
  registrationNumber: 'CNOM-1234',
  // UTC : tests déterministes (les décalages futurs du Maroc dépendent de la base tz du système).
  timezone: 'UTC',
  isActive: true,
  isTitular: true,
};
export const DOCTOR_2: DoctorDto = {
  ...DOCTOR,
  id: '22222222-2222-4222-8222-222222222222',
  firstName: 'Salma',
  lastName: 'Bennani',
  specialty: 'Pédiatrie',
  isTitular: false,
};

export const USERS = {
  secretary: {
    id: 'aaaaaaaa-0000-4000-8000-000000000001',
    email: 'accueil@cabinet.ma',
    role: 'secretary',
    patientId: null,
    doctorId: null,
  },
  doctor: {
    id: 'aaaaaaaa-0000-4000-8000-000000000002',
    email: 'dr.alaoui@cabinet.ma',
    role: 'doctor',
    patientId: null,
    doctorId: DOCTOR.id,
  },
  intern: {
    id: 'aaaaaaaa-0000-4000-8000-000000000005',
    email: 'stagiaire@cabinet.ma',
    role: 'intern',
    patientId: null,
    doctorId: null,
    access: { kind: 'intern', endsOn: '2030-09-30' },
  },
  patient: {
    id: 'aaaaaaaa-0000-4000-8000-000000000004',
    email: 'amina@mail.ma',
    role: 'patient',
    patientId: 'bbbbbbbb-0000-4000-8000-000000000001',
    doctorId: null,
  },
} satisfies Record<string, UserDto>;

export const page = <T>(data: T[], nextCursor: string | null = null) => ({
  data,
  page: { limit: 20, nextCursor, hasMore: nextCursor !== null },
});

const unauthenticated = () => HttpResponse.json({ code: 'UNAUTHENTICATED', message: 'Authentification requise' }, { status: 401 });

/** Session : connecté avec `user`, ou aucune session (`null`). */
export function sessionHandlers(user: UserDto | null) {
  return [
    http.get(api('/auth/me'), () => (user ? HttpResponse.json(user) : unauthenticated())),
    http.post(api('/auth/refresh'), () =>
      HttpResponse.json({ code: 'INVALID_REFRESH_TOKEN', message: 'Session expirée' }, { status: 401 }),
    ),
    http.post(api('/auth/logout'), () => new HttpResponse(null, { status: 204 })),
    // Cabinet déjà installé, sauf si le test dit le contraire.
    http.get(api('/setup/status'), () => HttpResponse.json({ installed: true })),
    http.get(api('/practice'), () => HttpResponse.json({ name: 'Cabinet Atlas' })),
    // Créneaux libres (file d'attente, agenda) : aucun, sauf si le test en déclare.
    http.get(api('/doctors/:id/slots'), () => HttpResponse.json(page([]))),
    http.get(api('/waitlist'), () => HttpResponse.json({ data: [] })),
    // Aucun retard annoncé aujourd'hui, sauf si le test en déclare.
    http.get(api('/doctors/:id/delay-announcements/today'), () => HttpResponse.json({ last: null })),
    http.get(api('/doctors'), () => HttpResponse.json(page([DOCTOR, DOCTOR_2]))),
    // Données lues par toutes les pages (alertes de réservation) : aucun soin, sauf si le test en déclare.
    http.get(api('/appointment-types'), () => HttpResponse.json(page([]))),
    // Fiche patient : sans lien famille sauf si le test en déclare.
    http.get(api('/patients/:id/family'), () => HttpResponse.json({ managedBy: [], manages: [] })),
    http.get(api('/patients/:id/app-access'), () => HttpResponse.json({ entries: [], pendingCode: null })),
    // Profil du médecin (couvertures acceptées, lu à la réservation) : vide sauf si le test en déclare.
    http.get(api('/public/doctors/:id/profile'), ({ params }) =>
      HttpResponse.json({
        doctorId: params.id,
        firstName: '',
        lastName: '',
        specialty: '',
        bio: null,
        languages: [],
        insurances: [],
        credentials: [],
        cabinet: { address: null, city: null, accessInfo: null, phone: null, location: null },
        updatedAt: null,
      }),
    ),
    // Profil santé (médecin) : vide sauf si le test en déclare.
    http.get(api('/patients/:id/health'), ({ params }) =>
      HttpResponse.json({
        patientId: params.id,
        entries: [],
        lifestyle: { tobacco: null, alcohol: null, activity: null, updatedAt: null },
        measurements: [],
      }),
    ),
    // Documents (médecin) : aucun sauf si le test en déclare.
    http.get(api('/patients/:id/documents'), () => HttpResponse.json(page([]))),
    http.get(api('/patients/:id/documents/usage'), () =>
      HttpResponse.json({ usedBytes: 0, quotaBytes: 3 * 1024 ** 3, maxFileBytes: 30 * 1024 ** 2 }),
    ),
    // Suivi des consultations (médecin) : aucune sauf si le test en déclare.
    http.get(api('/patients/:id/consultations'), () => HttpResponse.json(page([]))),
    // Ordonnances et certificats rédigés (médecin) : aucun sauf si le test en déclare.
    http.get(api('/patients/:id/medical-documents'), () => HttpResponse.json(page([]))),
    http.get(api('/patients/:id/invoices'), () => HttpResponse.json(page([]))),
    // Centre de notifications (cloche de l'en-tête) : vide sauf si le test en déclare.
    http.get(api('/notifications/unread-count'), () => HttpResponse.json({ count: 0 })),
    http.get(api('/notifications'), () => HttpResponse.json(page([]))),
  ];
}

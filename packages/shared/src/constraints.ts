/**
 * SOURCE UNIQUE DES RÈGLES DE VALIDATION.
 *
 * Chaque règle existe deux fois, volontairement :
 *  - ici, consommée par les schémas Zod (API, app cabinet, app mobile) ;
 *  - dans les migrations SQL (CHECK constraints), dernier rempart côté base.
 *
 * Toute modification ici DOIT être répercutée dans une nouvelle migration.
 * Le test `apps/api/test/integration/db-constraints.contract.test.ts` vérifie
 * que la base rejette exactement ce que Zod rejette.
 */

export const LIMITS = {
  personName: { min: 1, max: 100 },
  email: { max: 254 },
  password: { min: 12, max: 128 },
  nationalId: { min: 4, max: 32 },
  registrationNumber: { min: 3, max: 32 },
  specialty: { min: 2, max: 100 },
  /** Nom d'un soin : court, il s'affiche dans l'agenda, la file et les listes. */
  appointmentTypeLabel: { min: 2, max: 60 },
  appointmentDurationMinutes: { min: 5, max: 240, step: 5 },
  slotDurationMinutes: { min: 5, max: 240 },
  priceCents: { min: 0, max: 100_000_000 },
  note: { max: 500 },
  cancelReason: { max: 300 },
  timezone: { max: 64 },
  birthDateMin: "1900-01-01",
  slotGenerationMaxDays: 92,
  pagination: { defaultLimit: 20, maxLimit: 100 },
  searchQuery: { min: 2, max: 100 },
  medicalNotes: { max: 2000 },
  /** Compte rendu de consultation : motif, examen, diagnostic, conduite à tenir, résumé pour le patient. */
  consultationReason: { max: 300 },
  consultationExamination: { max: 4000 },
  consultationDiagnosis: { max: 1000 },
  consultationPlan: { max: 4000 },
  consultationSummary: { max: 2000 },
  /** Personnes à charge gérables par un même compte. */
  maxDependents: 10,
  /** Comptes de secrétariat ACTIFS gérés par le médecin (un cabinet en a 1 à 3 en général). */
  maxSecretaries: 5,
  /** Profil santé : libellé (« Diabète de type 2 »), précision libre, année d'un événement. */
  healthLabel: { min: 1, max: 120 },
  healthDetail: { max: 500 },
  healthYear: { min: 1900, max: 2100 },
  healthEntriesPerKind: 50,
  /** Mesures : bornes physiologiques larges (nourrisson à adulte). Décimales : 1 chiffre. */
  heightCm: { min: 20, max: 260 },
  weightKg: { min: 0.5, max: 400 },
  /** Documents : titre, nom du fichier d'origine, taille d'un fichier (30 Mo) et quota par patient (3 Go). */
  documentTitle: { min: 1, max: 120 },
  documentFileName: { min: 1, max: 255 },
  documentMaxBytes: 30 * 1024 * 1024,
  documentQuotaBytes: 3 * 1024 * 1024 * 1024,
  /** Profil public du médecin : présentation, diplômes et expériences, adresse du cabinet. */
  doctorBio: { max: 600 },
  credentialTitle: { min: 2, max: 120 },
  credentialInstitution: { max: 120 },
  credentialYear: { min: 1950, max: 2100 },
  credentialsPerDoctor: 20,
  cabinetAddress: { min: 5, max: 200 },
  cabinetCity: { min: 2, max: 80 },
  cabinetAccessInfo: { max: 200 },
  practiceName: { min: 2, max: 100 },
  setupCode: { min: 16, max: 128 },
} as const;

/** Langues parlées au cabinet (profil du médecin). Miroir de ck_doctor_profiles_languages. */
export const DOCTOR_LANGUAGES = ["ar", "ber", "fr", "en", "es"] as const;
export type DoctorLanguageValue = (typeof DOCTOR_LANGUAGES)[number];
export const DOCTOR_LANGUAGE_LABELS: Record<DoctorLanguageValue, string> = {
  ar: "Arabe / darija",
  ber: "Amazigh",
  fr: "Français",
  en: "Anglais",
  es: "Espagnol",
};

/** Couvertures acceptées (profil du médecin). Miroir de ck_doctor_profiles_insurances. */
export const INSURANCES = [
  "cnops",
  "cnss",
  "amo_tadamon",
  "far",
  "private",
] as const;
export type InsuranceValue = (typeof INSURANCES)[number];
export const INSURANCE_LABELS: Record<InsuranceValue, string> = {
  cnops: "CNOPS",
  cnss: "CNSS (AMO)",
  amo_tadamon: "AMO Tadamon",
  far: "Mutuelle des FAR",
  private: "Assurances privées",
};

/**
 * Couverture du patient : les mêmes que celles acceptées par le médecin, ou aucune.
 * Le type seulement, jamais le numéro d'immatriculation. Miroir de ck_patients_coverage.
 */
export const PATIENT_COVERAGES = [...INSURANCES, "none"] as const;
export type PatientCoverageValue = (typeof PATIENT_COVERAGES)[number];
export const COVERAGE_LABELS: Record<PatientCoverageValue, string> = {
  ...INSURANCE_LABELS,
  none: "Aucune couverture",
};

/** Parcours du médecin : diplôme (faculté, année) ou expérience (poste, lieu, période). */
export const CREDENTIAL_KINDS = ["diploma", "experience"] as const;
export type CredentialKindValue = (typeof CREDENTIAL_KINDS)[number];

/**
 * Profil santé (façon carnet de santé) : chaque sorte d'élément du patient.
 * Miroir de la contrainte ck_health_entries_kind en SQL.
 */
export const HEALTH_ENTRY_KINDS = [
  "condition",
  "medication",
  "allergy",
  "family_history",
  "surgery",
  "vaccine",
] as const;
export type HealthEntryKindValue = (typeof HEALTH_ENTRY_KINDS)[number];
export const HEALTH_ENTRY_LABELS: Record<
  HealthEntryKindValue,
  { title: string; question: string; add: string }
> = {
  condition: {
    title: "Antécédents médicaux",
    question: "Avez-vous des problèmes de santé de longue durée ?",
    add: "Ajouter un antécédent",
  },
  medication: {
    title: "Traitements réguliers",
    question: "Prenez-vous un traitement régulièrement ?",
    add: "Ajouter un traitement",
  },
  allergy: {
    title: "Allergies",
    question: "Avez-vous des allergies ?",
    add: "Ajouter une allergie",
  },
  family_history: {
    title: "Antécédents familiaux",
    question: "Avez-vous des antécédents dans votre famille ?",
    add: "Ajouter un antécédent familial",
  },
  surgery: {
    title: "Opérations chirurgicales",
    question: "Avez-vous eu des opérations ?",
    add: "Ajouter une opération",
  },
  vaccine: {
    title: "Vaccins",
    question: "Avez-vous reçu des vaccins ?",
    add: "Ajouter un vaccin",
  },
};

/** État actuel d'un antécédent médical. */
export const CONDITION_STATUSES = ["active", "remission", "resolved"] as const;
export const CONDITION_STATUS_LABELS: Record<
  (typeof CONDITION_STATUSES)[number],
  string
> = {
  active: "En cours",
  remission: "En rémission",
  resolved: "Terminé",
};

/** Membre de la famille concerné par un antécédent familial. */
export const FAMILY_RELATIVES = [
  "mother",
  "father",
  "sibling",
  "grandparent",
  "child",
  "other",
] as const;
export const FAMILY_RELATIVE_LABELS: Record<
  (typeof FAMILY_RELATIVES)[number],
  string
> = {
  mother: "Mère",
  father: "Père",
  sibling: "Frère ou sœur",
  grandparent: "Grand-parent",
  child: "Enfant",
  other: "Autre membre de la famille",
};

/** Habitudes de vie. */
export const TOBACCO_HABITS = ["never", "former", "current"] as const;
export const TOBACCO_LABELS: Record<(typeof TOBACCO_HABITS)[number], string> = {
  never: "Jamais",
  former: "Ancien fumeur",
  current: "Fumeur (tabac ou nicotine)",
};
export const ALCOHOL_HABITS = ["never", "occasional", "regular"] as const;
export const ALCOHOL_LABELS: Record<(typeof ALCOHOL_HABITS)[number], string> = {
  never: "Jamais",
  occasional: "Occasionnellement",
  regular: "Régulièrement",
};
export const ACTIVITY_LEVELS = [
  "never",
  "weekly_1_2",
  "weekly_3_4",
  "weekly_5_plus",
] as const;
export const ACTIVITY_LABELS: Record<(typeof ACTIVITY_LEVELS)[number], string> =
  {
    never: "Jamais",
    weekly_1_2: "1 à 2 fois par semaine",
    weekly_3_4: "3 à 4 fois par semaine",
    weekly_5_plus: "5 fois par semaine ou plus",
  };

export const FAMILY_RELATIONSHIPS = [
  "child",
  "parent",
  "spouse",
  "sibling",
  "other",
] as const;
/** « X est ___ du titulaire » : libellés partagés par le cabinet et l'application. */
export const RELATIONSHIP_LABELS: Record<
  (typeof FAMILY_RELATIONSHIPS)[number],
  string
> = {
  child: "Enfant",
  parent: "Parent",
  spouse: "Conjoint(e)",
  sibling: "Frère ou sœur",
  other: "Autre proche",
};
export const BLOOD_TYPES = [
  "A+",
  "A-",
  "B+",
  "B-",
  "AB+",
  "AB-",
  "O+",
  "O-",
] as const;

/**
 * Expressions régulières : la forme JS (Zod) et la forme PostgreSQL (CHECK) sont
 * côte à côte pour rester synchronisées.
 */
export const PATTERNS = {
  /**
   * Téléphone MAROCAIN au format E.164 : +212 puis 5 (fixe), 6 ou 7 (mobile), puis 8 chiffres.
   * Pour accepter l'international plus tard : revenir à ^\+[1-9][0-9]{6,14}$ (et une migration).
   */
  phoneE164: {
    js: /^\+212[5-7][0-9]{8}$/,
    sql: String.raw`^\+212[5-7][0-9]{8}$`,
  },
  /** Nom de personne : pas de chiffre, pas de chevron, pas de caractère de contrôle. */
  personName: {
    js: /^[^0-9<>\p{Cc}]+$/u,
    sql: "^[^0-9<>[:cntrl:]]+$",
  },
  /** Anti-XSS pour le texte libre : refuse tout ce qui ressemble à une balise HTML (`<a`, `</`, `<!`, `<?`), mais accepte « tension < 12 ». */
  noHtmlTag: {
    js: /<[a-zA-Z/!?]/,
    sql: "<[a-zA-Z/!?]",
  },
  /** Au moins une lettre (latine ou arabe) : refuse « 0000… » ou « --- » comme nom. */
  hasLetter: {
    js: /\p{L}/u,
    sql: "[[:alpha:]]",
  },
  email: {
    js: /^[^@\s]+@[^@\s]+\.[^@\s]+$/,
    sql: String.raw`^[^@\s]+@[^@\s]+\.[^@\s]+$`,
  },
  nationalId: {
    js: /^[A-Za-z0-9-]+$/,
    sql: "^[A-Za-z0-9-]+$",
  },
  registrationNumber: {
    js: /^[A-Za-z0-9/-]+$/,
    sql: "^[A-Za-z0-9/-]+$",
  },
  appointmentTypeCode: {
    js: /^[A-Z0-9_]{2,32}$/,
    sql: "^[A-Z0-9_]{2,32}$",
  },
  hexColor: {
    js: /^#[0-9A-Fa-f]{6}$/,
    sql: "^#[0-9A-Fa-f]{6}$",
  },
  currency: {
    js: /^[A-Z]{3}$/,
    sql: "^[A-Z]{3}$",
  },
  /** Heure locale HH:MM (génération de créneaux). */
  localTime: {
    js: /^([01][0-9]|2[0-3]):[0-5][0-9]$/,
    sql: "^([01][0-9]|2[0-3]):[0-5][0-9]$",
  },
} as const;

/**
 * Pas de rôle administrateur : le médecin titulaire administre son cabinet.
 * intern : stagiaire, accès temporaire en LECTURE SEULE (agenda, file, dossiers).
 */
export const USER_ROLES = ["doctor", "secretary", "patient", "intern"] as const;
export type Role = (typeof USER_ROLES)[number];
/** Personnel qui AGIT (crée, modifie, réserve). */
export const STAFF_ROLES = [
  "doctor",
  "secretary",
] as const satisfies readonly Role[];
/** Tout le personnel du cabinet, stagiaire compris : CONSULTATION (agenda, file, dossiers). */
export const CABINET_ROLES = [
  ...STAFF_ROLES,
  "intern",
] as const satisfies readonly Role[];

export const APPOINTMENT_STATUSES = [
  "scheduled",
  "confirmed",
  "checked_in",
  "in_consultation",
  "completed",
  "cancelled",
  "no_show",
] as const;
export type AppointmentStatusValue = (typeof APPOINTMENT_STATUSES)[number];

export const BOOKING_SOURCES = ["mobile", "desk", "phone"] as const;
export const EVENT_ACTORS = ["patient", "cabinet"] as const;

/**
 * Notifications (miroir de ck_notifications_kind). Le cabinet est prévenu des actions des patients,
 * le patient (et ses proches qui gèrent son dossier) des actions du cabinet.
 */
export const CABINET_NOTIFICATION_KINDS = [
  "booked_online",
  "cancelled_by_patient",
  "confirmed_by_patient",
  "document_added_by_patient",
  "family_member_added",
  "rescheduled_by_patient",
  "acts_declared",
] as const;
export const PATIENT_NOTIFICATION_KINDS = [
  "booked_by_cabinet",
  "follow_up_scheduled",
  "cancelled_by_cabinet",
  "confirmed_by_cabinet",
  "document_added_by_cabinet",
  "waitlist_offer",
  "rescheduled_by_cabinet",
  "medical_document_written",
  "visit_summary_written",
  "payment_received",
] as const;
/**
 * Notifications de documents : une donnée de SANTÉ (la catégorie du document). Au cabinet, seuls
 * les soignants (médecin, stagiaire) les voient, jamais le secrétariat.
 */
export const DOCUMENT_NOTIFICATION_KINDS = [
  "document_added_by_patient",
  "document_added_by_cabinet",
] as const;
export const NOTIFICATION_KINDS = [
  ...CABINET_NOTIFICATION_KINDS,
  ...PATIENT_NOTIFICATION_KINDS,
] as const;
export type NotificationKindValue = (typeof NOTIFICATION_KINDS)[number];
export const SEXES = ["F", "M"] as const;
export type SexValue = (typeof SEXES)[number];
/** Libellés affichés partout (cabinet et application) : une seule source. */
export const SEX_LABELS: Record<SexValue, string> = { F: "Femme", M: "Homme" };
export const SEX_OPTIONS = SEXES.map((value) => ({
  value,
  label: SEX_LABELS[value],
}));

/**
 * Documents du dossier (ordonnances, analyses, imagerie…). Miroir de ck_patient_documents_* en SQL.
 * Formats : PDF, JPEG, PNG uniquement, vérifiés sur le CONTENU du fichier (pas seulement l'extension).
 */
/** Documents rédigés dans Cura (imprimés au cabinet, copie dans l'application du patient). */
export const MEDICAL_DOCUMENT_KINDS = [
  "prescription",
  "sick_leave",
  "certificate",
  "referral",
] as const;
/** Moyens de paiement proposés à l'accueil (« insurance » reste réservé au tiers payant). */
export const PAYMENT_METHODS = ["cash", "card", "check", "transfer"] as const;
export const PAYMENT_METHOD_LABELS: Record<
  (typeof PAYMENT_METHODS)[number],
  string
> = {
  cash: "Espèces",
  card: "Carte",
  check: "Chèque",
  transfer: "Virement",
};
/** Monnaie des notes d'honoraires (dirham). */
export const BILLING_CURRENCY = "MAD";

export const MEDICAL_DOCUMENT_KIND_LABELS: Record<
  (typeof MEDICAL_DOCUMENT_KINDS)[number],
  string
> = {
  prescription: "Ordonnance",
  sick_leave: "Arrêt de travail",
  certificate: "Certificat médical",
  referral: "Lettre d’orientation",
};

export const DOCUMENT_CATEGORIES = [
  "prescription",
  "lab_result",
  "imaging",
  "report",
  "certificate",
  "other",
] as const;
export const DOCUMENT_CATEGORY_LABELS: Record<
  (typeof DOCUMENT_CATEGORIES)[number],
  string
> = {
  prescription: "Ordonnance",
  lab_result: "Analyses",
  imaging: "Imagerie",
  report: "Compte rendu",
  certificate: "Certificat",
  other: "Autre",
};
export const DOCUMENT_MIME_TYPES = [
  "application/pdf",
  "image/jpeg",
  "image/png",
] as const;

/**
 * Journal d'activité du cabinet : actions du personnel (jamais les valeurs saisies).
 * Miroir de la contrainte ck_activity_log_action (migration 0015).
 */
export const ACTIVITY_ACTIONS = [
  "patient.created",
  "patient.updated",
  "medical.updated",
  "health.updated",
  "document.added",
  "document.updated",
  "document.deleted",
  "appointment.booked",
  "appointment.cancelled",
  "appointment.checked_in",
  "appointment.started",
  "appointment.completed",
  "appointment.no_show",
  "appointment.confirmed",
  "appointment.walk_in",
  "appointment.rescheduled",
  "care.created",
  "care.updated",
  "invitation.created",
  "app_access.revoked",
  "app_access.blocked",
  "app_access.unblocked",
  "consultation.created",
  "consultation.updated",
  "medical_document.issued",
  "medical_document.cancelled",
  "invoice.issued",
  "invoice.voided",
  "payment.received",
  "payment.cancelled",
] as const;
export const ACTIVITY_ACTION_LABELS: Record<
  (typeof ACTIVITY_ACTIONS)[number],
  string
> = {
  "patient.created": "Dossier créé",
  "patient.updated": "Identité ou coordonnées modifiées",
  "medical.updated": "Profil médical modifié",
  "health.updated": "Profil santé modifié",
  "document.added": "Document ajouté",
  "document.updated": "Document renommé ou reclassé",
  "document.deleted": "Document supprimé",
  "appointment.booked": "Rendez-vous pris",
  "appointment.cancelled": "Rendez-vous annulé",
  "appointment.checked_in": "Arrivée enregistrée",
  "appointment.started": "Consultation commencée",
  "appointment.completed": "Consultation terminée",
  "appointment.no_show": "Patient déclaré absent",
  "appointment.confirmed": "Présence confirmée",
  "appointment.walk_in": "Patient sans rendez-vous enregistré",
  "appointment.rescheduled": "Rendez-vous déplacé",
  "care.created": "Soin ajouté",
  "care.updated": "Soin ou tarif modifié",
  "invitation.created": "Code d’application généré",
  "app_access.revoked": "Accès à l’application retiré",
  "app_access.blocked": "Compte de l’application bloqué",
  "app_access.unblocked": "Compte de l’application débloqué",
  "consultation.created": "Compte rendu de consultation écrit",
  "consultation.updated": "Compte rendu de consultation corrigé",
  "medical_document.issued": "Ordonnance ou certificat rédigé",
  "medical_document.cancelled": "Ordonnance ou certificat annulé",
  "invoice.issued": "Note d’honoraires émise",
  "invoice.voided": "Note d’honoraires annulée",
  "payment.received": "Paiement encaissé",
  "payment.cancelled": "Paiement annulé",
};

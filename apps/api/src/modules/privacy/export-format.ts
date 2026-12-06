/**
 * Mise en forme de l'export « Mes données » : lisible par une personne ET par une machine.
 *  - toujours le même ordre des champs ;
 *  - heures dans le fuseau du cabinet, avec leur décalage (2026-12-02T17:00:00+01:00) : l'heure lue est
 *    celle du rendez-vous, et reste exacte pour un logiciel ;
 *  - à côté de chaque code (« confirmed »), son libellé dans la langue du compte (« Confirmé ») ;
 *  - rien d'interne : ni identifiant, ni nom de fichier stocké.
 * Fonctions pures.
 */
import { labelsFor, type Locale } from '@cura/shared';

type Stamp = Date;
type Day = string;

export interface RawPerson {
  identity: {
    firstName: string;
    lastName: string;
    birthDate: Day | null;
    sex: string | null;
    phone: string | null;
    email: string | null;
    nationalId: string | null;
    coverage: string | null;
    createdAt: Stamp;
  };
  appointments: {
    startsAt: Stamp;
    endsAt: Stamp;
    status: string;
    care: string;
    doctor: string;
    bookedFrom: string;
    walkIn: boolean;
    cancelledAt: Stamp | null;
    cancelReason: string | null;
    note: string | null;
  }[];
  healthEntries: {
    kind: string;
    label: string;
    year: number | null;
    month: number | null;
    status: string | null;
    relative: string | null;
    detail: string | null;
    updatedAt: Stamp;
  }[];
  measurements: { measuredOn: Day; heightCm: number | null; weightKg: number | null }[];
  lifestyle: { tobacco: string | null; alcohol: string | null; activity: string | null; updatedAt: Stamp } | null;
  medicalProfile: {
    bloodType: string | null;
    emergencyContactName: string | null;
    emergencyContactPhone: string | null;
    notes: string | null;
    updatedAt: Stamp;
  } | null;
  documents: {
    title: string;
    category: string;
    type: string;
    sizeBytes: number;
    documentDate: Day | null;
    addedBy: string;
    addedAt: Stamp;
  }[];
  waitlist: { doctor: string; from: Day; to: Day; moment: string; status: string; createdAt: Stamp }[];
}

/** Libellés propres à l'export (les autres viennent des libellés partagés du cabinet et de l'application). */
const EXPORT_LABELS = {
  fr: {
    appointmentStatus: {
      scheduled: 'Prévu',
      confirmed: 'Confirmé',
      checked_in: 'Arrivé au cabinet',
      in_consultation: 'En consultation',
      completed: 'Terminé',
      cancelled: 'Annulé',
      no_show: 'Absent',
    },
    bookedFrom: { mobile: 'Depuis l’application', desk: 'Au cabinet', phone: 'Par téléphone' },
    addedBy: { patient: 'Vous', doctor: 'Le médecin', secretary: 'Le secrétariat', admin: 'Le cabinet', intern: 'Le cabinet' },
    moment: { any: 'Toute la journée', morning: 'Le matin', afternoon: 'L’après-midi' },
    waitlistStatus: { waiting: 'En attente', booked: 'Place obtenue', cancelled: 'Retiré', expired: 'Période passée' },
    about:
      'Vos données Cura, et celles des proches dont vous gérez le dossier. Les heures sont celles du cabinet. Chaque code est suivi de son libellé.',
  },
  ar: {
    appointmentStatus: {
      scheduled: 'مبرمج',
      confirmed: 'مأكد',
      checked_in: 'وصل للعيادة',
      in_consultation: 'فالفحص',
      completed: 'سالا',
      cancelled: 'ملغي',
      no_show: 'ماجاش',
    },
    bookedFrom: { mobile: 'من التطبيق', desk: 'فالعيادة', phone: 'بالتيليفون' },
    addedBy: { patient: 'نتا', doctor: 'الطبيب', secretary: 'السكريتارية', admin: 'العيادة', intern: 'العيادة' },
    moment: { any: 'النهار كامل', morning: 'الصباح', afternoon: 'العشية' },
    waitlistStatus: { waiting: 'كيتسنى', booked: 'خدا البلاصة', cancelled: 'تحيد', expired: 'فاتت المدة' },
    about: 'المعطيات ديالك فCura، وديال الناس اللي كتسير الملف ديالهم. الساعات هي ديال العيادة. كل رمز موراه المعنى ديالو.',
  },
} satisfies Record<Locale, unknown>;

/** Libellé d'un code, ou le code lui-même s'il est inconnu (jamais d'erreur dans un export). */
const label = (dict: Record<string, string>, code: string | null): string | null => (code === null ? null : (dict[code] ?? code));

/** Instant dans le fuseau donné, avec son décalage : « 2026-12-02T17:00:00+01:00 » (à la seconde). */
export function localStamp(date: Date, timeZone: string): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    })
      .formatToParts(date)
      .map((p) => [p.type, p.value]),
  );
  const wall = `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}`;
  const seconds = Math.floor(date.getTime() / 1000) * 1000;
  const offset = Math.round((Date.parse(`${wall}Z`) - seconds) / 60_000);
  const sign = offset < 0 ? '-' : '+';
  const abs = Math.abs(offset);
  return `${wall}${sign}${String(Math.floor(abs / 60)).padStart(2, '0')}:${String(abs % 60).padStart(2, '0')}`;
}

/** Retire les champs vides (null) : l'export ne montre que ce qui est renseigné, dans l'ordre donné. */
function compact<T extends Record<string, unknown>>(o: T): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null && v !== undefined)) as Partial<T>;
}

export interface ExportAccount {
  email: string;
  createdAt: Date;
  locale: Locale;
}

export function formatExport(input: {
  now: Date;
  timeZone: string;
  account: ExportAccount;
  people: (RawPerson & { relationship: string | null })[];
}) {
  const { now, timeZone, account } = input;
  const locale = account.locale;
  const shared = labelsFor(locale);
  const own = EXPORT_LABELS[locale];
  function at(d: Date): string;
  function at(d: Date | null): string | null;
  function at(d: Date | null) {
    return d === null ? null : localStamp(d, timeZone);
  }

  return {
    format: 'cura-mes-donnees/2' as const,
    about: own.about,
    exportedAt: at(now),
    timeZone,
    language: locale,
    account: { email: account.email, createdAt: at(account.createdAt) },
    people: input.people.map((p) => ({
      relationship: p.relationship,
      relationshipLabel: label(shared.relationship, p.relationship),
      identity: compact({
        firstName: p.identity.firstName,
        lastName: p.identity.lastName,
        birthDate: p.identity.birthDate,
        sex: p.identity.sex,
        sexLabel: label(shared.sex, p.identity.sex),
        phone: p.identity.phone,
        email: p.identity.email,
        nationalId: p.identity.nationalId,
        coverage: p.identity.coverage,
        coverageLabel: label(shared.coverage, p.identity.coverage),
        createdAt: at(p.identity.createdAt),
      }),
      appointments: p.appointments.map((a) =>
        compact({
          startsAt: at(a.startsAt),
          endsAt: at(a.endsAt),
          care: a.care,
          doctor: a.doctor,
          status: a.status,
          statusLabel: label(own.appointmentStatus, a.status),
          walkIn: a.walkIn,
          bookedFrom: a.bookedFrom,
          bookedFromLabel: label(own.bookedFrom, a.bookedFrom),
          note: a.note,
          cancelledAt: at(a.cancelledAt),
          cancelReason: a.cancelReason,
        }),
      ),
      healthEntries: p.healthEntries.map((h) =>
        compact({
          kind: h.kind,
          kindLabel: shared.healthEntry[h.kind as keyof typeof shared.healthEntry]?.title ?? h.kind,
          label: h.label,
          year: h.year,
          month: h.month,
          status: h.status,
          statusLabel: label(shared.conditionStatus, h.status),
          relative: h.relative,
          relativeLabel: label(shared.familyRelative, h.relative),
          detail: h.detail,
          updatedAt: at(h.updatedAt),
        }),
      ),
      measurements: p.measurements.map((m) => compact({ measuredOn: m.measuredOn, heightCm: m.heightCm, weightKg: m.weightKg })),
      lifestyle:
        p.lifestyle &&
        compact({
          tobacco: p.lifestyle.tobacco,
          tobaccoLabel: label(shared.tobacco, p.lifestyle.tobacco),
          alcohol: p.lifestyle.alcohol,
          alcoholLabel: label(shared.alcohol, p.lifestyle.alcohol),
          activity: p.lifestyle.activity,
          activityLabel: label(shared.activity, p.lifestyle.activity),
          updatedAt: at(p.lifestyle.updatedAt),
        }),
      medicalProfile:
        p.medicalProfile &&
        compact({
          bloodType: p.medicalProfile.bloodType,
          emergencyContactName: p.medicalProfile.emergencyContactName,
          emergencyContactPhone: p.medicalProfile.emergencyContactPhone,
          notes: p.medicalProfile.notes,
          updatedAt: at(p.medicalProfile.updatedAt),
        }),
      documents: p.documents.map((d) =>
        compact({
          title: d.title,
          category: d.category,
          categoryLabel: label(shared.documentCategory, d.category),
          documentDate: d.documentDate,
          type: d.type,
          sizeBytes: d.sizeBytes,
          addedBy: d.addedBy,
          addedByLabel: label(own.addedBy, d.addedBy),
          addedAt: at(d.addedAt),
        }),
      ),
      waitlist: p.waitlist.map((w) =>
        compact({
          doctor: w.doctor,
          from: w.from,
          to: w.to,
          moment: w.moment,
          momentLabel: label(own.moment, w.moment),
          status: w.status,
          statusLabel: label(own.waitlistStatus, w.status),
          createdAt: at(w.createdAt),
        }),
      ),
    })),
  };
}

export type DataExport = ReturnType<typeof formatExport>;

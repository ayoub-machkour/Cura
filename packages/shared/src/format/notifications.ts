import {
  CABINET_NOTIFICATION_KINDS,
  type NotificationKindValue,
} from "../constraints";
import { arCount, getDisplayLocale, type Locale } from "../i18n/locale";
import {
  formatDateShort,
  formatDayLong,
  formatPrice,
  formatTime,
} from "./dates";

export interface NotificationView {
  title: string;
  body: string;
}

const TITLES: Record<Locale, Record<NotificationKindValue, string>> = {
  fr: {
    booked_online: "Nouveau rendez-vous en ligne",
    cancelled_by_patient: "Rendez-vous annulé par le patient",
    confirmed_by_patient: "Présence confirmée par le patient",
    booked_by_cabinet: "Nouveau rendez-vous",
    follow_up_scheduled: "Rendez-vous de contrôle fixé par le médecin",
    cancelled_by_cabinet: "Rendez-vous annulé par le cabinet",
    confirmed_by_cabinet: "Rendez-vous confirmé par le cabinet",
    document_added_by_patient: "Nouveau document du patient",
    family_member_added: "Proche ajouté depuis l’application",
    acts_declared: "Actes à encaisser",
    document_added_by_cabinet: "Nouveau document de votre médecin",
    waitlist_offer: "Une place s’est libérée : réservez-la vite",
    rescheduled_by_patient: "Rendez-vous déplacé par le patient",
    rescheduled_by_cabinet: "Rendez-vous déplacé par le cabinet",
    medical_document_written: "Votre médecin vous a rédigé un document",
    visit_summary_written: "Résumé de votre consultation",
    payment_received: "Merci pour votre règlement",
  },
  ar: {
    booked_online: "موعد جديد من التطبيق",
    cancelled_by_patient: "المريض لغى الموعد",
    confirmed_by_patient: "المريض أكد بلي غادي يجي",
    booked_by_cabinet: "موعد جديد",
    follow_up_scheduled: "الطبيب حدد موعد ديال المراقبة",
    cancelled_by_cabinet: "العيادة لغات الموعد",
    confirmed_by_cabinet: "العيادة أكدات الموعد",
    document_added_by_patient: "وثيقة جديدة من المريض",
    family_member_added: "تزاد فرد من العائلة من التطبيق",
    acts_declared: "خدمات خاصها تتخلص",
    document_added_by_cabinet: "وثيقة جديدة من الطبيب ديالك",
    waitlist_offer: "تخوات بلاصة: حجزها دابا",
    rescheduled_by_patient: "المريض بدّل الموعد",
    rescheduled_by_cabinet: "العيادة بدّلات الموعد",
    medical_document_written: "الطبيب كتب ليك وثيقة",
    visit_summary_written: "ملخص الفحص ديالك",
    payment_received: "شكرا على الخلاص ديالك",
  },
};

/** Texte latin dans une phrase arabe : isolé (FSI … PDI) pour garder le bon ordre de lecture. */
const isolate = (text: string) => `\u2068${text}\u2069`;

/** Actes déclarés : « Consultation + ECG · 400,00 MAD », ou « … · Gratuit ». */
export function chargeSummary(charge: {
  acts: readonly string[];
  totalCents: number;
}): string {
  const free = getDisplayLocale() === "ar" ? "بلاش" : "Gratuit";
  const acts = charge.acts.join(" + ");
  const price = charge.totalCents === 0 ? free : formatPrice(charge.totalCents);
  return getDisplayLocale() === "ar"
    ? `${isolate(acts)} · ${price}`
    : `${acts} · ${price}`;
}

/** Règlement : « Reçu 200,00 MAD · Reste à régler 100,00 MAD » (ou « Tout est réglé »). */
export function paymentSummary(payment: {
  amountCents: number;
  remainingCents: number;
}): string {
  if (getDisplayLocale() === "ar") {
    const paid = `خلصتي ${formatPrice(payment.amountCents)}`;
    return payment.remainingCents > 0
      ? `${paid} وباقي ليك ${formatPrice(payment.remainingCents)}`
      : `${paid}، كلشي مخلص`;
  }
  const received = `Reçu ${formatPrice(payment.amountCents)}`;
  return payment.remainingCents > 0
    ? `${received} · Reste à régler ${formatPrice(payment.remainingCents)}`
    : `${received} · Tout est réglé`;
}

/** « Le 4 décembre à 09:05 », dans la langue d'affichage. */
export function formatWhen(iso: string, tz: string): string {
  return `${formatDayLong(iso, tz)} ${getDisplayLocale() === "ar" ? "على" : "à"} ${formatTime(iso, tz)}`;
}

/**
 * Texte d'une notification, identique sur le site et dans l'application, dans la langue d'affichage.
 * `who` : nom affiché du patient (« Amina El Amrani » au cabinet ; le prénom d'un proche côté patient).
 * `forSelf` : côté patient, la notification le concerne lui-même (« Pour vous »).
 */
export function describeNotification(
  n: { kind: NotificationKindValue; startsAt: string | null },
  ctx: {
    who: string;
    tz: string;
    service?: string;
    /** Notifications de documents : catégorie affichée (« Ordonnance », « Analyses »…). */
    category?: string;
    doctor?: string;
    forSelf?: boolean;
    /** Actes déclarés par le médecin : « Consultation + ECG · 400,00 MAD ». */
    charge?: string;
    /** Règlement reçu : « Reçu 200,00 MAD · Reste à régler 100,00 MAD ». */
    payment?: string;
  },
): NotificationView {
  const locale = getDisplayLocale();
  const when = n.startsAt ? formatWhen(n.startsAt, ctx.tz) : "";
  const detail = [
    when,
    ctx.category,
    ctx.charge,
    ctx.payment,
    ctx.service,
    ctx.doctor,
  ]
    .filter(Boolean)
    .join(" · ");
  const line = (subject: string) =>
    [subject, detail].filter(Boolean).join(" · ");
  const title = TITLES[locale][n.kind];
  const toCabinet = (CABINET_NOTIFICATION_KINDS as readonly string[]).includes(
    n.kind,
  );
  if (locale === "ar") {
    // Cabinet en darija : le nom du patient et le soin restent (indispensables), isolés pour
    // que l'ordre de lecture ne se mélange pas avec l'arabe.
    if (toCabinet) {
      const isolated = [
        isolate(ctx.who),
        when,
        ctx.category,
        ctx.charge,
        ctx.service && isolate(ctx.service),
      ];
      return { title, body: isolated.filter(Boolean).join(" · ") };
    }
    // Patient en darija : ni nom ni mot en français.
    if (n.kind === "payment_received" && ctx.payment)
      return { title, body: ctx.payment };
    const subject = ctx.forSelf ? "ليك نتا" : "لواحد من العائلة ديالك";
    return {
      title,
      body: [subject, when, ctx.category].filter(Boolean).join(" · "),
    };
  }
  if (toCabinet) return { title, body: line(ctx.who) };
  return {
    title,
    body: line(ctx.forSelf ? "Pour vous" : `Pour ${ctx.who}`),
  };
}

/**
 * Ancienneté d'une notification, façon fil d'actualité : « à l’instant », « il y a 5 min »,
 * « il y a 3 h », « hier à 14:05 », puis la date (dans le fuseau du cabinet).
 */
export function formatTimeAgo(
  iso: string,
  tz: string,
  now: Date = new Date(),
): string {
  const ar = getDisplayLocale() === "ar";
  const at = ar ? "على" : "à";
  const minutes = Math.floor(
    (now.getTime() - new Date(iso).getTime()) / 60_000,
  );
  if (minutes < 1) return ar ? "دابا" : "à l’instant";
  if (minutes < 60)
    return ar
      ? `هادي ${minutes} ${arCount(minutes, "دقيقة", "دقايق")}`
      : `il y a ${minutes} min`;
  if (minutes < 6 * 60) {
    const h = Math.floor(minutes / 60);
    return ar ? `هادي ${h} ${arCount(h, "ساعة", "سوايع")}` : `il y a ${h} h`;
  }
  const day = (d: string | Date) => formatDateShort(d, tz);
  if (day(iso) === day(now))
    return `${ar ? "اليوم" : "aujourd’hui"} ${at} ${formatTime(iso, tz)}`;
  if (day(iso) === day(new Date(now.getTime() - 86_400_000)))
    return `${ar ? "البارح" : "hier"} ${at} ${formatTime(iso, tz)}`;
  return `${day(iso)} ${at} ${formatTime(iso, tz)}`;
}

/** Pastille des non lues : « 99+ » au-delà (le serveur plafonne le décompte à 100). */
export const unreadBadge = (count: number) =>
  count > 99 ? "99+" : String(count);

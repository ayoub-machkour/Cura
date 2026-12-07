/**
 * Le patient est prévenu de ce que son médecin lui a rédigé : un document envoyé dans l'application
 * (ordonnance, arrêt, certificat, lettre), le résumé de sa consultation, ou un règlement reçu par le
 * cabinet (merci, et le reste à régler).
 *  - dans la transaction de l'écriture : la notification (cloche de l'application) et l'événement
 *    temps réel, enregistrés ou annulés avec elle ;
 *  - après l'enregistrement : une notification sur ses téléphones (et ceux des proches qui gèrent son
 *    dossier). Simple information : un échec n'empêche jamais le médecin d'écrire.
 * Aucune donnée médicale dans le texte : le type de document au plus, jamais son contenu.
 */
import { type CarePushData, formatPrice, labelsFor, type Locale, type MedicalDocumentKind, type PaymentPushData } from '@cura/shared';
import type { Db } from '../../infra/db/transaction';
import type { AppLogger } from '../../infra/logger';
import type { PushSender } from '../../infra/push';
import type { PushRepository } from '../push/push.repository';
import type { NotificationsRepository } from './notifications.repository';

export type CareNotice =
  | { kind: 'medical_document_written'; patientId: string; doctorId: string; medicalDocumentId: string; documentKind: MedicalDocumentKind }
  | { kind: 'visit_summary_written'; patientId: string; doctorId: string; consultationId: string }
  | {
      kind: 'payment_received';
      patientId: string;
      doctorId: string;
      invoiceId: string;
      paymentId: string;
      amountCents: number;
      /** Reste à régler juste après ce paiement (0 : tout est réglé). */
      remainingCents: number;
    };

interface Deps {
  notifications: NotificationsRepository;
  pushDevices: PushRepository;
  push: PushSender;
  enabled: boolean;
  logger: AppLogger;
}

export function careNoticeText(notice: CareNotice, names: { patientFirstName: string; doctorLastName: string }, locale: Locale) {
  const { patientFirstName: who, doctorLastName: dr } = names;
  if (notice.kind === 'medical_document_written') {
    const label = labelsFor(locale).medicalDocumentKind[notice.documentKind];
    return locale === 'ar'
      ? { title: `${label} من الدكتور ${dr}`, body: `${who}، الدكتور ${dr} كتب ليك: ${label}. تلقاها فالتطبيق، فـ«الصحة».` }
      : { title: `${label} du Dr ${dr}`, body: `${who}, le Dr ${dr} vous a rédigé : ${label}. À retrouver dans l’application, rubrique Santé.` };
  }
  if (notice.kind === 'payment_received') {
    const paid = formatPrice(notice.amountCents, 'MAD', locale);
    const rest = formatPrice(notice.remainingCents, 'MAD', locale);
    if (locale === 'ar') {
      // Ni nom ni mot en français : mélangés à l'arabe, ils brouillent l'ordre de lecture.
      return {
        title: 'شكرا على الخلاص ديالك',
        body:
          notice.remainingCents > 0
            ? `شكرا على الثقة ديالك، خلصتي ${paid} وباقي ليك ${rest} حتى المرة الجاية إن شاء الله.`
            : `شكرا على الثقة ديالك، خلصتي ${paid} وكلشي مخلص. الله يعطيك الصحة.`,
      };
    }
    return {
      title: 'Merci pour votre règlement',
      body:
        notice.remainingCents > 0
          ? `${who}, le cabinet du Dr ${dr} a bien reçu ${paid}. Il reste ${rest} à régler. Merci pour votre confiance !`
          : `${who}, le cabinet du Dr ${dr} a bien reçu ${paid}. Tout est réglé. Merci pour votre confiance et bonne santé !`,
    };
  }
  return locale === 'ar'
    ? { title: 'ملخص الفحص ديالك', body: `${who}، الدكتور ${dr} كتب ليك ملخص الفحص. تلقاه فالتطبيق، فـ«الصحة».` }
    : { title: 'Résumé de votre consultation', body: `${who}, le Dr ${dr} a écrit le résumé de votre consultation. Retrouvez-le dans l’application, rubrique Santé.` };
}

export class CareNotices {
  constructor(private readonly deps: Deps) {}

  /** Dans la transaction de l'écriture. */
  async record(notice: CareNotice, db: Db): Promise<void> {
    const { notifications } = this.deps;
    const sourceEventId = await notifications.insertNoticeEvent(
      { audience: 'patient', kind: notice.kind, patientId: notice.patientId, doctorId: notice.doctorId },
      db,
    );
    await notifications.insert(
      {
        audience: 'patient',
        kind: notice.kind,
        doctorId: notice.doctorId,
        patientId: notice.patientId,
        appointmentId: null,
        appointmentTypeId: null,
        startsAt: null,
        medicalDocumentId: notice.kind === 'medical_document_written' ? notice.medicalDocumentId : null,
        consultationId: notice.kind === 'visit_summary_written' ? notice.consultationId : null,
        invoiceId: notice.kind === 'payment_received' ? notice.invoiceId : null,
        paymentId: notice.kind === 'payment_received' ? notice.paymentId : null,
        sourceEventId,
      },
      db,
    );
  }

  /** Après l'enregistrement. Ne lève jamais. */
  async push(notice: CareNotice): Promise<void> {
    const { notifications, pushDevices, push, enabled, logger } = this.deps;
    if (!enabled) return;
    try {
      const devices = await pushDevices.devicesForPatient(notice.patientId);
      if (devices.length === 0) return;
      const names = await notifications.noticeNames(notice.patientId, notice.doctorId);
      if (!names) return;
      const data: CarePushData | PaymentPushData =
        notice.kind === 'payment_received'
          ? { type: 'payment_notice', patientId: notice.patientId }
          : { type: 'care_notice', patientId: notice.patientId };
      const tickets = await push.send(
        devices.map((d) => ({ to: d.token, ...careNoticeText(notice, names, d.locale), data, channelId: 'reminders' as const })),
      );
      await pushDevices.disable(tickets.flatMap((t, i) => (!t.ok && t.deviceNotRegistered ? [devices[i]!.id] : [])));
      logger.info({ event: 'care.push_sent', kind: notice.kind, sent: tickets.filter((t) => t.ok).length }, 'care notice sent');
    } catch (err) {
      logger.warn({ event: 'care.push_failed', kind: notice.kind, err: { message: err instanceof Error ? err.message : String(err) } }, 'care notice failed');
    }
  }
}

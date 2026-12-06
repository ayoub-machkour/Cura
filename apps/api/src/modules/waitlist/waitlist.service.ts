/**
 * Liste d'attente.
 *
 *  - Inscription : le patient (pour lui ou un proche) depuis l'application, ou le cabinet.
 *  - Une place se libère (annulation) : elle est PROPOSÉE au plus ancien inscrit qui correspond, réservée
 *    pour lui WAITLIST_OFFER_MINUTES minutes (les autres patients ne la voient plus), et son téléphone
 *    est prévenu. Le cabinet garde la main : le secrétariat peut la donner à quelqu'un d'autre.
 *  - Un créneau DÉJÀ libre correspond (à l'inscription, ou ouvert plus tard) : proposé de la même façon.
 *  - Pas réservée à temps : proposée au suivant (balayage périodique). Réservée : inscription satisfaite.
 */
import { type CreateWaitlistEntryRequest, localDate, type Locale, WAITLIST_OFFER_MINUTES, type WaitlistEntryDto, type WaitlistPushData } from '@cura/shared';
import type { Clock } from '../../common/clock';
import { BusinessRuleError, ConflictError, ForbiddenError, NotFoundError } from '../../common/errors';
import type { AuthPrincipal } from '../../common/security/tokens';
import { type Db, isConstraintViolation, isPgError, PgErrorCode, type TransactionManager } from '../../infra/db/transaction';
import type { AppLogger } from '../../infra/logger';
import type { PushSender } from '../../infra/push';
import type { AppointmentTypesRepository } from '../appointment-types/appointment-types.repository';
import type { DoctorsRepository } from '../doctors/doctors.repository';
import type { PatientAccess } from '../family/patient-access';
import type { PushRepository } from '../push/push.repository';
import type { SlotsRepository } from '../slots/slots.repository';
import type { OfferRow, WaitlistRepository, WaitlistRow } from './waitlist.repository';

/** En deçà, la proposition n'aurait pas le temps d'être vue : le créneau reste simplement libre. */
const MIN_OFFER_MINUTES = 5;
/**
 * Créneau déjà libre : un inscrit qui n'a pas pris la place précédente n'en reçoit pas d'autre avant ce
 * délai (pas une notification toutes les 30 minutes). Une place libérée par une annulation, elle, est
 * toujours proposée.
 */
export const OPEN_SLOT_QUIET_MINUTES = 120;

export const toWaitlistDto = (r: WaitlistRow): WaitlistEntryDto => ({
  id: r.id,
  patientId: r.patientId,
  patientFirstName: r.patientFirstName,
  patientLastName: r.patientLastName,
  doctorId: r.doctorId,
  appointmentTypeId: r.appointmentTypeId,
  fromDate: r.fromDate,
  toDate: r.toDate,
  dayPeriod: r.dayPeriod,
  createdAt: r.createdAt.toISOString(),
  position: r.position,
  addedByPatient: r.addedByPatient,
  offer:
    r.offerSlotId && r.offerStartsAt && r.offerEndsAt && r.offerExpiresAt
      ? { slotId: r.offerSlotId, startsAt: r.offerStartsAt.toISOString(), endsAt: r.offerEndsAt.toISOString(), expiresAt: r.offerExpiresAt.toISOString() }
      : null,
});

const PUSH_TEXT: Record<Locale, (o: OfferRow, when: string) => { title: string; body: string }> = {
  fr: (o, when) => ({
    title: 'Une place s’est libérée',
    body: `${o.patientFirstName} : Dr ${o.doctorLastName}, ${when}. Réservée pour vous ${WAITLIST_OFFER_MINUTES} minutes, ouvrez l’application pour la prendre.`,
  }),
  ar: (o, when) => ({
    title: 'تخوات بلاصة',
    body: `${o.patientFirstName}: الدكتور ${o.doctorLastName}، ${when}. محجوزة ليك ${WAITLIST_OFFER_MINUTES} دقيقة، حل التطبيق باش تاخدها.`,
  }),
};

const formatWhen = (o: OfferRow, locale: Locale) =>
  o.startsAt.toLocaleString(locale === 'ar' ? 'ar-MA' : 'fr-FR', {
    timeZone: o.timezone,
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    hour: '2-digit',
    minute: '2-digit',
  });

interface Deps {
  tx: TransactionManager;
  repo: WaitlistRepository;
  slots: SlotsRepository;
  doctors: DoctorsRepository;
  types: AppointmentTypesRepository;
  access: PatientAccess;
  push: PushSender;
  pushDevices: PushRepository;
  pushEnabled: boolean;
  clock: Clock;
  logger: AppLogger;
  config: { minLeadMinutes: number; sweepIntervalMs: number };
  /** Jour férié ou congé : aucune place n'y est proposée. */
  closures?: { isClosed(doctorId: string, at: Date, db?: Db): Promise<boolean> };
}

export class WaitlistService {
  private timer: NodeJS.Timeout | undefined;
  private running: Promise<unknown> | undefined;

  constructor(private readonly deps: Deps) {}

  async create(body: CreateWaitlistEntryRequest, principal: AuthPrincipal): Promise<WaitlistEntryDto> {
    const { repo, clock } = this.deps;
    let patientId: string;
    if (principal.role === 'patient') {
      if (!principal.pid) throw new ForbiddenError('Aucun dossier patient lié à ce compte');
      patientId = body.patientId ?? principal.pid;
      if (!(await this.deps.access.canAccessPatient(principal, patientId))) {
        throw new ForbiddenError('Vous pouvez inscrire vous-même ou un proche ajouté à votre famille dans l’application.');
      }
    } else {
      if (!body.patientId) throw new BusinessRuleError('PATIENT_REQUIRED', 'Indiquez le patient à inscrire.');
      if (principal.role === 'doctor' && body.doctorId !== principal.did) throw new ForbiddenError('Vous ne gérez que votre propre liste d’attente');
      patientId = body.patientId;
    }
    const doctor = await this.deps.doctors.findById(body.doctorId);
    if (!doctor || !doctor.isActive) throw new NotFoundError('Médecin');
    if (body.appointmentTypeId) {
      const type = await this.deps.types.findById(body.appointmentTypeId);
      if (!type || !type.isActive || (type.doctorId !== null && type.doctorId !== doctor.id)) {
        throw new BusinessRuleError('TYPE_NOT_OFFERED', 'Ce soin n’est pas proposé par ce médecin. Choisissez un soin de sa liste.');
      }
    }
    if (body.fromDate < localDate(clock.now(), doctor.timezone)) {
      throw new BusinessRuleError('PAST_DATE', 'La période doit commencer aujourd’hui ou plus tard.');
    }
    let id: string;
    try {
      id = await this.deps.tx.run((db) => repo.insert({ ...body, patientId, createdBy: principal.sub }, db));
    } catch (err) {
      if (isConstraintViolation(err, 'uq_waitlist_active')) {
        throw new ConflictError('ALREADY_ON_WAITLIST', 'Ce patient est déjà sur la liste d’attente de ce médecin. Modifiez ou retirez son inscription.');
      }
      if (isPgError(err) && err.code === PgErrorCode.ForeignKeyViolation) throw new NotFoundError('Patient');
      throw err;
    }
    this.deps.logger.info({ event: 'waitlist.joined', entryId: id, doctorId: body.doctorId, actorId: principal.sub }, 'waitlist entry created');
    // Une place libre correspond déjà ? Proposée tout de suite, sans attendre une annulation.
    await this.offerOpenSlots(body.doctorId, 3).catch((err: unknown) => this.deps.logger.warn({ err }, 'waitlist open-slot offer failed'));
    return toWaitlistDto((await repo.get(id, clock.now()))!);
  }

  async listForDoctor(doctorId: string): Promise<WaitlistEntryDto[]> {
    return (await this.deps.repo.listForDoctor(doctorId, this.deps.clock.now())).map(toWaitlistDto);
  }

  async listMine(principal: AuthPrincipal): Promise<WaitlistEntryDto[]> {
    const ids = await this.deps.access.managedPatientIds(principal);
    return (await this.deps.repo.listForPatients(ids, this.deps.clock.now())).map(toWaitlistDto);
  }

  /** Retrait (patient ou cabinet) : une place qui lui était proposée passe aussitôt au suivant. */
  async cancel(id: string, principal: AuthPrincipal): Promise<void> {
    const entry = await this.deps.repo.findById(id);
    const allowed =
      entry !== null &&
      (principal.role === 'patient'
        ? await this.deps.access.canAccessPatient(principal, entry.patientId)
        : principal.role !== 'doctor' || entry.doctorId === principal.did);
    if (!entry || !allowed) throw new NotFoundError('Inscription');
    if (entry.status !== 'waiting') return;
    const offer = (await this.deps.repo.get(id, this.deps.clock.now()))?.offerSlotId ?? null;
    const next = await this.deps.tx.run(async (db) => {
      await this.deps.repo.setStatus(id, 'cancelled', db);
      return offer ? this.offerFreedSlot(offer, db, { releasedEntryId: id }) : null;
    });
    if (next) await this.notify(next);
    this.deps.logger.info({ event: 'waitlist.left', entryId: id, actorId: principal.sub }, 'waitlist entry cancelled');
  }

  /**
   * Un créneau vient de se libérer (même transaction que l'annulation) : le propose au prochain inscrit.
   * Retourne la proposition, à notifier APRÈS le commit (notify).
   */
  async offerFreedSlot(slotId: string, db: Db, opts: { releasedEntryId?: string; quietMinutes?: number } = {}): Promise<OfferRow | null> {
    const { slots, repo, clock, config } = this.deps;
    const now = clock.now();
    if (opts.releasedEntryId) {
      await repo.endOffers(opts.releasedEntryId, now, db);
    }
    const slot = await slots.lockForBooking(slotId, db);
    if (!slot || slot.status !== 'open' || !slot.onlineBookable) return null;
    if (await slots.hasActiveAppointment(slotId, db)) return null;
    if (await this.deps.closures?.isClosed(slot.doctorId, slot.startsAt, db)) return null;
    await repo.lockDoctorOffers(slot.doctorId, db);
    // Proposée entre-temps par une autre transaction (balayage, inscription) : rien à faire.
    if (await repo.hasActiveOffer(slotId, now, db)) return null;
    const latest = slot.startsAt.getTime() - config.minLeadMinutes * 60_000;
    const expiresAt = new Date(Math.min(now.getTime() + WAITLIST_OFFER_MINUTES * 60_000, latest));
    if (expiresAt.getTime() - now.getTime() < MIN_OFFER_MINUTES * 60_000) return null;
    const offer = await repo.offerToNext(slotId, now, expiresAt, db, opts.quietMinutes ?? null);
    if (offer) await repo.insertOfferEvent(offer, db);
    return offer;
  }

  /** Prévient les téléphones du patient et de ses proches. Ne lève jamais : la proposition est déjà enregistrée. */
  async notify(offer: OfferRow): Promise<void> {
    const { push, pushDevices, pushEnabled, logger, repo } = this.deps;
    logger.info({ event: 'waitlist.offered', entryId: offer.entryId, slotId: offer.slotId }, 'waitlist slot offered');
    if (!pushEnabled) return;
    try {
      const devices = await repo.pushTokens(offer.patientId);
      if (devices.length === 0) return;
      const data: WaitlistPushData = { type: 'waitlist_offer', entryId: offer.entryId, doctorId: offer.doctorId, slotId: offer.slotId, patientId: offer.patientId };
      const tickets = await push.send(
        devices.map((d) => ({ to: d.token, ...PUSH_TEXT[d.locale](offer, formatWhen(offer, d.locale)), data, channelId: 'reminders' })),
      );
      await pushDevices.disable(tickets.flatMap((t, i) => (!t.ok && t.deviceNotRegistered ? [devices[i]!.id] : [])));
    } catch (err) {
      logger.warn({ event: 'waitlist.push_failed', entryId: offer.entryId, err: { message: err instanceof Error ? err.message : String(err) } }, 'waitlist push failed');
    }
  }

  /** Balayage : plages passées closes, places non prises proposées au suivant. Public pour les tests. */
  async sweep(): Promise<number> {
    const { repo, clock, tx } = this.deps;
    const now = clock.now();
    await repo.expireEnded(now);
    let offered = 0;
    for (const slotId of await repo.expiredOfferSlots(now, 50)) {
      const offer = await tx.run((db) => this.offerFreedSlot(slotId, db));
      if (offer) {
        offered++;
        await this.notify(offer);
      }
    }
    return offered + (await this.offerOpenSlots());
  }

  /** Créneaux déjà libres qui correspondent à un inscrit : proposés comme une place libérée. */
  async offerOpenSlots(doctorId: string | null = null, limit = 50): Promise<number> {
    const { repo, clock, tx, config } = this.deps;
    const now = clock.now();
    const earliest = new Date(now.getTime() + (config.minLeadMinutes + MIN_OFFER_MINUTES) * 60_000);
    let offered = 0;
    for (const slotId of await repo.openSlotsForWaiting(now, earliest, OPEN_SLOT_QUIET_MINUTES, limit, doctorId)) {
      const offer = await tx.run((db) => this.offerFreedSlot(slotId, db, { quietMinutes: OPEN_SLOT_QUIET_MINUTES }));
      if (offer) {
        offered++;
        await this.notify(offer);
      }
    }
    return offered;
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      if (this.running) return;
      this.running = this.sweep()
        .catch((err: unknown) => this.deps.logger.error({ err }, 'waitlist sweep failed'))
        .finally(() => (this.running = undefined));
    }, this.deps.config.sweepIntervalMs);
    this.timer.unref();
  }

  async stop(): Promise<void> {
    clearInterval(this.timer);
    this.timer = undefined;
    await this.running;
  }
}

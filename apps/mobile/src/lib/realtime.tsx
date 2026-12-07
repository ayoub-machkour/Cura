/**
 * Temps réel (Socket.io), contrat dans @cura/shared/schemas/realtime.
 *
 * Sert à AFFICHER en direct ce qui change (un créneau vient d'être pris ou libéré) ; les conflits
 * de réservation, eux, sont empêchés par la base de données côté serveur, même sans temps réel.
 * Le jeton d'accès est transmis à chaque (re)connexion via `auth` (pas de cookie sur mobile).
 */
import {
  AVAILABILITY_EVENT,
  type AvailabilityEvent,
  DOCUMENT_ADDED_EVENT,
  NOTICE_EVENT,
  type NoticeEvent,
  WAITLIST_OFFERED_EVENT,
  type DocumentAddedEvent,
  REALTIME_EVENTS,
  REALTIME_PATH,
  type RealtimeEnvelope,
} from '@cura/shared';
import { createContext, type ReactNode, useContext, useEffect, useState } from 'react';
import { io } from 'socket.io-client';
import { API_ORIGIN } from './config';
import { useApi } from './session';

export interface RealtimeSocket {
  readonly connected: boolean;
  on(event: string, listener: (...args: never[]) => void): unknown;
  off(event: string, listener: (...args: never[]) => void): unknown;
  emit(event: string, payload: unknown): unknown;
  connect(): unknown;
  disconnect(): unknown;
}

export type SocketFactory = (getToken: () => string | null) => RealtimeSocket;

let socketFactory: SocketFactory = (getToken) =>
  io(API_ORIGIN, {
    path: REALTIME_PATH,
    transports: ['websocket'],
    reconnection: false, // la reconnexion est pilotée ici (délais croissants, jeton renouvelé)
    auth: (cb: (data: object) => void) => cb({ token: getToken() }),
  }) as unknown as RealtimeSocket;

/** Remplaçable en test (socket simulé). */
export function setSocketFactory(factory: SocketFactory): void {
  socketFactory = factory;
}

/** Délai avant le n-ième nouvel essai : 1 s, 2 s, 4 s… plafonné à 30 s. */
export const reconnectDelay = (attempt: number) => Math.min(30_000, 1000 * 2 ** attempt);
const REFRESH_MIN_INTERVAL_MS = 60_000;

const Ctx = createContext<RealtimeSocket | null>(null);

export function RealtimeProvider({ children }: { children: ReactNode }) {
  const api = useApi();
  // Connexion créée une fois ; l'effet ne fait que s'abonner, (re)connecter et fermer.
  const [socket] = useState(() => socketFactory(() => api.token));

  useEffect(() => {
    const s = socket;
    if (!s.connected) s.connect();
    let attempts = 0;
    let lastRefresh = Number.NEGATIVE_INFINITY;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let closed = false;

    const retry = (renewFirst: boolean) => {
      clearTimeout(timer);
      const delay = renewFirst ? 0 : reconnectDelay(attempts);
      attempts++;
      timer = setTimeout(async () => {
        if (closed) return;
        if (renewFirst || Date.now() - lastRefresh > REFRESH_MIN_INTERVAL_MS) {
          lastRefresh = Date.now();
          if (!(await api.refresh())) return; // session terminée : l'application revient à l'accueil
        }
        if (!closed) s.connect();
      }, delay);
    };
    const onConnect = () => {
      attempts = 0;
    };
    const onError = () => retry(false);
    const onDisconnect = () => retry(false);
    const onExpired = () => retry(true);
    s.on('connect', onConnect);
    s.on('connect_error', onError);
    s.on('disconnect', onDisconnect);
    s.on('session.expired', onExpired);
    return () => {
      closed = true;
      clearTimeout(timer);
      s.off('connect', onConnect);
      s.off('connect_error', onError);
      s.off('disconnect', onDisconnect);
      s.off('session.expired', onExpired);
      s.disconnect();
    };
  }, [api, socket]);

  return <Ctx.Provider value={socket}>{children}</Ctx.Provider>;
}

/** Disponibilités en direct d'un médecin : appelé à chaque créneau pris ou libéré. */
export function useAvailability(doctorId: string | undefined, onChange: (event: AvailabilityEvent) => void): void {
  const socket = useContext(Ctx);
  useEffect(() => {
    if (!socket || !doctorId) return;
    const watch = () => socket.emit('watch_availability', { doctorId });
    const onEvent = (event: AvailabilityEvent) => {
      if (event.doctorId === doctorId) onChange(event);
    };
    if (socket.connected) watch();
    socket.on('connect', watch);
    socket.on(AVAILABILITY_EVENT, onEvent);
    return () => {
      socket.off('connect', watch);
      socket.off(AVAILABILITY_EVENT, onEvent);
      if (socket.connected) socket.emit('unwatch_availability', { doctorId });
    };
  }, [socket, doctorId, onChange]);
}

/**
 * Mes rendez-vous (et ceux de mes proches) changent côté cabinet : arrivée enregistrée, appel en
 * consultation, annulation… Le serveur place automatiquement le patient dans sa salle.
 */
export function useMyAppointmentEvents(onChange: (event: RealtimeEnvelope) => void): void {
  const socket = useContext(Ctx);
  useEffect(() => {
    if (!socket) return;
    for (const type of REALTIME_EVENTS) socket.on(type, onChange);
    return () => {
      for (const type of REALTIME_EVENTS) socket.off(type, onChange);
    };
  }, [socket, onChange]);
}

/** Liste d'attente : une place libérée vient d'être proposée (à moi ou à un proche que je gère). */
export function useWaitlistOffers(onOffer: () => void): void {
  const socket = useContext(Ctx);
  useEffect(() => {
    if (!socket) return;
    socket.on(WAITLIST_OFFERED_EVENT, onOffer);
    return () => void socket.off(WAITLIST_OFFERED_EVENT, onOffer);
  }, [socket, onOffer]);
}

/** Nouvelle notification sans autre événement (document rédigé, résumé de consultation). */
export function useMyNotices(onNotice: (event: NoticeEvent) => void): void {
  const socket = useContext(Ctx);
  useEffect(() => {
    if (!socket) return;
    socket.on(NOTICE_EVENT, onNotice);
    return () => void socket.off(NOTICE_EVENT, onNotice);
  }, [socket, onNotice]);
}

/** Le médecin vient d'ajouter un document au dossier (le mien ou celui d'un proche que je gère). */
export function useMyDocumentEvents(onAdded: (event: DocumentAddedEvent) => void): void {
  const socket = useContext(Ctx);
  useEffect(() => {
    if (!socket) return;
    socket.on(DOCUMENT_ADDED_EVENT, onAdded);
    return () => void socket.off(DOCUMENT_ADDED_EVENT, onAdded);
  }, [socket, onAdded]);
}

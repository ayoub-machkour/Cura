/**
 * Temps réel (Socket.io), contrat dans @cura/shared/schemas/realtime.
 *
 * Les événements servent de SIGNAL D'INVALIDATION : on recharge la file / l'agenda du médecin
 * concerné plutôt que d'appliquer l'événement (livraison « au moins une fois », ordre non garanti).
 * Une reconnexion recharge aussi tout, pour rattraper ce qui a pu être manqué pendant la coupure.
 */
import {
  DOCUMENT_ADDED_EVENT,
  NOTICE_EVENT,
  type NoticeEvent,
  FAMILY_MEMBER_ADDED_EVENT,
  type FamilyMemberAddedEvent,
  INTERCOM_EVENT,
  type IntercomEvent,
  type DocumentAddedEvent,
  REALTIME_EVENTS,
  REALTIME_PATH,
  type RealtimeEnvelope,
  type SubscribeAck,
} from '@cura/shared';
import { useQueryClient } from '@tanstack/react-query';
import { createContext, type ReactNode, useContext, useEffect, useState } from 'react';
import { io } from 'socket.io-client';
import { useApi } from './api/provider';
import { keys } from './query-keys';

/** Ce dont l'application a besoin d'une connexion temps réel (Socket.io, ou un double en test). */
export interface RealtimeSocket {
  readonly connected: boolean;
  on(event: string, listener: (...args: never[]) => void): unknown;
  off(event: string, listener: (...args: never[]) => void): unknown;
  emit(event: string, payload: unknown, ack?: (res: SubscribeAck) => void): unknown;
  connect(): unknown;
  disconnect(): unknown;
}

export type SocketFactory = () => RealtimeSocket;

const defaultFactory: SocketFactory = () =>
  io({ path: REALTIME_PATH, withCredentials: true, transports: ['websocket'], reconnectionDelayMax: 10_000 }) as unknown as RealtimeSocket;

/** Fabrique de connexion : Socket.io en production, remplaçable en test. */
export const SocketFactoryContext = createContext<SocketFactory>(defaultFactory);

export type LiveStatus = 'connecting' | 'live' | 'offline';

/** Délai avant le n-ième nouvel essai : 1 s, 2 s, 4 s… plafonné à 30 s. */
export const reconnectDelay = (attempt: number) => Math.min(30_000, 1000 * 2 ** attempt);
const REFRESH_MIN_INTERVAL_MS = 60_000;

/**
 * Abonnements aux médecins, COMPTÉS : plusieurs écrans (file, agenda, notifications) peuvent suivre
 * le même médecin ; on ne se désabonne côté serveur que lorsque plus personne ne l'écoute.
 */
export class DoctorSubscriptions {
  private readonly counts = new Map<string, number>();
  constructor(private readonly socket: Pick<RealtimeSocket, 'connected' | 'emit'>) {}

  acquire(doctorId: string): () => void {
    const n = this.counts.get(doctorId) ?? 0;
    this.counts.set(doctorId, n + 1);
    if (n === 0 && this.socket.connected) this.socket.emit('subscribe', { doctorId });
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const left = (this.counts.get(doctorId) ?? 1) - 1;
      if (left > 0) {
        this.counts.set(doctorId, left);
        return;
      }
      this.counts.delete(doctorId);
      if (this.socket.connected) this.socket.emit('unsubscribe', { doctorId });
    };
  }

  /** Après une (re)connexion, le serveur a oublié les abonnements : on les rétablit tous. */
  resubscribeAll(): void {
    for (const doctorId of this.counts.keys()) this.socket.emit('subscribe', { doctorId });
  }
}

const Ctx = createContext<{ socket: RealtimeSocket | null; status: LiveStatus; subscriptions: DoctorSubscriptions | null }>({
  socket: null,
  status: 'offline',
  subscriptions: null,
});

export function RealtimeProvider({ children }: { children: ReactNode }) {
  const api = useApi();
  const factory = useContext(SocketFactoryContext);
  const [socket, setSocket] = useState<RealtimeSocket | null>(null);
  const [subscriptions, setSubscriptions] = useState<DoctorSubscriptions | null>(null);
  const [status, setStatus] = useState<LiveStatus>('connecting');

  useEffect(() => {
    const s = factory();
    let attempts = 0;
    let lastRefresh = Number.NEGATIVE_INFINITY;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let closed = false;

    /**
     * Reconnexion après refus (jeton expiré, serveur redémarré…) : la session n'est renouvelée
     * qu'une fois par minute au plus, et les essais s'espacent (1 s, 2 s, 4 s… 30 s).
     * Sans ce frein, un refus persistant déclenchait une boucle de reconnexions et de renouvellements.
     */
    const retry = (renewFirst: boolean) => {
      clearTimeout(timer);
      const delay = renewFirst ? 0 : reconnectDelay(attempts);
      attempts++;
      timer = setTimeout(async () => {
        if (closed) return;
        if (renewFirst || Date.now() - lastRefresh > REFRESH_MIN_INTERVAL_MS) {
          lastRefresh = Date.now();
          if (!(await api.refresh())) {
            setStatus('offline'); // session terminée : l'application revient à la connexion
            return;
          }
        }
        if (!closed) s.connect();
      }, delay);
    };

    const subs = new DoctorSubscriptions(s);
    const onConnect = () => {
      attempts = 0;
      subs.resubscribeAll();
      setStatus('live');
    };
    const onDisconnect = () => setStatus('connecting');
    const onError = () => {
      setStatus('offline');
      retry(false);
    };
    // Le serveur prévient juste avant l'expiration du jeton : on renouvelle tout de suite.
    const onExpired = () => retry(true);
    s.on('connect', onConnect);
    s.on('disconnect', onDisconnect);
    s.on('connect_error', onError);
    s.on('session.expired', onExpired);
    setSocket(s);
    setSubscriptions(subs);
    return () => {
      closed = true;
      clearTimeout(timer);
      s.off('connect', onConnect);
      s.off('disconnect', onDisconnect);
      s.off('connect_error', onError);
      s.off('session.expired', onExpired);
      s.disconnect();
    };
  }, [factory, api]);

  return <Ctx.Provider value={{ socket, status, subscriptions }}>{children}</Ctx.Provider>;
}

export const useLiveStatus = () => useContext(Ctx).status;

/** Suit en direct la file et l'agenda d'un médecin. */
export function useDoctorLive(doctorId: string | undefined): void {
  const { socket, subscriptions } = useContext(Ctx);
  const qc = useQueryClient();

  useEffect(() => {
    if (!socket || !subscriptions || !doctorId) return;
    const refresh = () => void qc.invalidateQueries({ queryKey: keys.doctor(doctorId) });
    const onEvent = (event: RealtimeEnvelope) => {
      if (event.data.doctorId === doctorId) refresh();
    };
    const release = subscriptions.acquire(doctorId);
    // Reconnexion : on recharge tout, pour rattraper ce qui a pu être manqué pendant la coupure.
    socket.on('connect', refresh);
    for (const type of REALTIME_EVENTS) socket.on(type, onEvent);
    return () => {
      socket.off('connect', refresh);
      for (const type of REALTIME_EVENTS) socket.off(type, onEvent);
      release();
    };
  }, [socket, subscriptions, doctorId, qc]);
}

/** Reçoit les événements temps réel d'un médecin (abonnement compté, partagé avec les autres écrans). */
export function useRealtimeEvents(doctorId: string | undefined, onEvent: (event: RealtimeEnvelope) => void): void {
  const { socket, subscriptions } = useContext(Ctx);
  useEffect(() => {
    if (!socket || !subscriptions || !doctorId) return;
    const handler = (event: RealtimeEnvelope) => {
      if (event.data.doctorId === doctorId) onEvent(event);
    };
    const release = subscriptions.acquire(doctorId);
    for (const type of REALTIME_EVENTS) socket.on(type, handler);
    return () => {
      for (const type of REALTIME_EVENTS) socket.off(type, handler);
      release();
    };
  }, [socket, subscriptions, doctorId, onEvent]);
}

/**
 * Document ajouté par un patient (reçu par les soignants seulement) : la liste des documents de
 * ce dossier est rechargée, puis `onEvent` (alerte) est appelé.
 */
export function useDocumentEvents(onEvent: (event: DocumentAddedEvent) => void): void {
  const { socket } = useContext(Ctx);
  const qc = useQueryClient();
  useEffect(() => {
    if (!socket) return;
    const handler = (event: DocumentAddedEvent) => {
      void qc.invalidateQueries({ queryKey: keys.documents(event.data.patientId) });
      onEvent(event);
    };
    socket.on(DOCUMENT_ADDED_EVENT, handler);
    return () => void socket.off(DOCUMENT_ADDED_EVENT, handler);
  }, [socket, qc, onEvent]);
}

/** Nouvelle notification sans autre événement (actes déclarés par le médecin…). */
export function useNoticeEvents(onEvent: (event: NoticeEvent) => void): void {
  const { socket } = useContext(Ctx);
  useEffect(() => {
    if (!socket) return;
    socket.on(NOTICE_EVENT, onEvent);
    return () => void socket.off(NOTICE_EVENT, onEvent);
  }, [socket, onEvent]);
}

/** Proche ajouté par un patient depuis l'application (tout le cabinet le reçoit). */
export function useFamilyEvents(onEvent: (event: FamilyMemberAddedEvent) => void): void {
  const { socket } = useContext(Ctx);
  const qc = useQueryClient();
  useEffect(() => {
    if (!socket) return;
    const handler = (event: FamilyMemberAddedEvent) => {
      void qc.invalidateQueries({ queryKey: ['patients'] });
      onEvent(event);
    };
    socket.on(FAMILY_MEMBER_ADDED_EVENT, handler);
    return () => void socket.off(FAMILY_MEMBER_ADDED_EVENT, handler);
  }, [socket, qc, onEvent]);
}

/** Appel interne reçu (médecin ↔ secrétariat). */
export function useIntercomEvents(onEvent: (event: IntercomEvent) => void): void {
  const { socket } = useContext(Ctx);
  useEffect(() => {
    if (!socket) return;
    socket.on(INTERCOM_EVENT, onEvent);
    return () => void socket.off(INTERCOM_EVENT, onEvent);
  }, [socket, onEvent]);
}

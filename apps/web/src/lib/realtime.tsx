/**
 * Temps réel (Socket.io) — contrat dans @cura/shared/schemas/realtime.
 *
 * Les événements servent de SIGNAL D'INVALIDATION : on recharge la file / l'agenda du médecin
 * concerné plutôt que d'appliquer l'événement (livraison « au moins une fois », ordre non garanti).
 * Une reconnexion recharge aussi tout, pour rattraper ce qui a pu être manqué pendant la coupure.
 */
import { REALTIME_EVENTS, REALTIME_PATH, type RealtimeEnvelope, type SubscribeAck } from '@cura/shared';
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

const Ctx = createContext<{ socket: RealtimeSocket | null; status: LiveStatus }>({ socket: null, status: 'offline' });

export function RealtimeProvider({ children }: { children: ReactNode }) {
  const api = useApi();
  const factory = useContext(SocketFactoryContext);
  const [socket, setSocket] = useState<RealtimeSocket | null>(null);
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

    const onConnect = () => {
      attempts = 0;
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

  return <Ctx.Provider value={{ socket, status }}>{children}</Ctx.Provider>;
}

export const useLiveStatus = () => useContext(Ctx).status;

/** Suit en direct la file et l'agenda d'un médecin. */
export function useDoctorLive(doctorId: string | undefined): void {
  const { socket } = useContext(Ctx);
  const qc = useQueryClient();

  useEffect(() => {
    if (!socket || !doctorId) return;
    const refresh = () => void qc.invalidateQueries({ queryKey: keys.doctor(doctorId) });
    const subscribe = () => {
      socket.emit('subscribe', { doctorId });
      refresh();
    };
    const onEvent = (event: RealtimeEnvelope) => {
      if (event.data.doctorId === doctorId) refresh();
    };
    if (socket.connected) socket.emit('subscribe', { doctorId });
    socket.on('connect', subscribe);
    for (const type of REALTIME_EVENTS) socket.on(type, onEvent);
    return () => {
      socket.off('connect', subscribe);
      for (const type of REALTIME_EVENTS) socket.off(type, onEvent);
      if (socket.connected) socket.emit('unsubscribe', { doctorId });
    };
  }, [socket, doctorId, qc]);
}

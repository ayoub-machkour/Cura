import type { RealtimeSocket } from '@/lib/realtime';

/** Double de Socket.io : le test « émet côté serveur » et inspecte ce que le client a envoyé. */
export class FakeSocket implements RealtimeSocket {
  connected = false;
  readonly sent: { event: string; payload: unknown }[] = [];
  private readonly listeners = new Map<string, Set<(...args: never[]) => void>>();

  on(event: string, listener: (...args: never[]) => void) {
    if (!this.listeners.has(event)) this.listeners.set(event, new Set());
    this.listeners.get(event)!.add(listener);
    return this;
  }
  off(event: string, listener: (...args: never[]) => void) {
    this.listeners.get(event)?.delete(listener);
    return this;
  }
  emit(event: string, payload: unknown) {
    this.sent.push({ event, payload });
    return this;
  }
  connect() {
    this.serverConnect();
    return this;
  }
  disconnect() {
    this.connected = false;
    return this;
  }

  /** Côté serveur : connexion acceptée. */
  serverConnect() {
    this.connected = true;
    this.fire('connect');
  }
  /** Côté serveur : envoi d'un événement au client. */
  fire(event: string, ...args: unknown[]) {
    for (const l of this.listeners.get(event) ?? []) (l as (...a: unknown[]) => void)(...args);
  }
}

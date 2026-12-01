/**
 * Envoi de notifications push via le service Expo (qui relaie vers APNs / FCM).
 * Le métier dépend du port `PushSender` : changer de fournisseur ne touche pas aux rappels.
 *
 * Expo : 100 messages max par requête ; un « ticket » par message (accepté ou refusé) ;
 * l'accusé de réception final se consulte ~15 min plus tard (getReceipts) — c'est souvent
 * là qu'un appareil désinstallé est signalé (DeviceNotRegistered).
 */
import { z } from 'zod';

export interface PushMessage {
  to: string;
  title: string;
  body: string;
  data: Record<string, unknown>;
  categoryId?: string;
  channelId?: string;
}

export type PushTicket = { ok: true; ticketId: string } | { ok: false; error: string; deviceNotRegistered: boolean };
export type PushReceipt = { ok: true } | { ok: false; error: string; deviceNotRegistered: boolean };

export interface PushSender {
  /** Un ticket par message, dans le même ordre. Lève une erreur si le service est injoignable. */
  send(messages: PushMessage[]): Promise<PushTicket[]>;
  getReceipts(ticketIds: string[]): Promise<Map<string, PushReceipt>>;
}

export const MAX_MESSAGES_PER_REQUEST = 100;
const MAX_RECEIPTS_PER_REQUEST = 1000;
const TIMEOUT_MS = 10_000;

const ErrorDetails = z.object({ error: z.string().optional() }).passthrough().optional();
const Ticket = z.union([
  z.object({ status: z.literal('ok'), id: z.string() }),
  z.object({ status: z.literal('error'), message: z.string(), details: ErrorDetails }),
]);
const SendResponse = z.object({ data: z.array(Ticket) });
const Receipt = z.union([
  z.object({ status: z.literal('ok') }),
  z.object({ status: z.literal('error'), message: z.string(), details: ErrorDetails }),
]);
const ReceiptsResponse = z.object({ data: z.record(z.string(), Receipt) });

const isUnregistered = (details: z.infer<typeof ErrorDetails>) => details?.error === 'DeviceNotRegistered';

export class ExpoPushSender implements PushSender {
  constructor(
    private readonly baseUrl: string,
    private readonly accessToken?: string,
  ) {}

  async send(messages: PushMessage[]): Promise<PushTicket[]> {
    const tickets: PushTicket[] = [];
    for (let i = 0; i < messages.length; i += MAX_MESSAGES_PER_REQUEST) {
      const chunk = messages.slice(i, i + MAX_MESSAGES_PER_REQUEST);
      const body = chunk.map((m) => ({ ...m, sound: 'default', priority: 'high' }));
      const parsed = SendResponse.parse(await this.post('/send', body));
      if (parsed.data.length !== chunk.length) throw new Error(`Expo : ${parsed.data.length} tickets pour ${chunk.length} messages`);
      for (const t of parsed.data) {
        tickets.push(
          t.status === 'ok' ? { ok: true, ticketId: t.id } : { ok: false, error: t.message, deviceNotRegistered: isUnregistered(t.details) },
        );
      }
    }
    return tickets;
  }

  async getReceipts(ticketIds: string[]): Promise<Map<string, PushReceipt>> {
    const receipts = new Map<string, PushReceipt>();
    for (let i = 0; i < ticketIds.length; i += MAX_RECEIPTS_PER_REQUEST) {
      const parsed = ReceiptsResponse.parse(await this.post('/getReceipts', { ids: ticketIds.slice(i, i + MAX_RECEIPTS_PER_REQUEST) }));
      for (const [id, r] of Object.entries(parsed.data)) {
        receipts.set(id, r.status === 'ok' ? { ok: true } : { ok: false, error: r.message, deviceNotRegistered: isUnregistered(r.details) });
      }
    }
    return receipts;
  }

  private async post(path: string, body: unknown): Promise<unknown> {
    const res = await fetch(`${this.baseUrl}${path}`, {
      method: 'POST',
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
        ...(this.accessToken ? { authorization: `Bearer ${this.accessToken}` } : {}),
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`Expo push : HTTP ${res.status}`);
    return res.json();
  }
}

/** Push désactivé (PUSH_ENABLED=false) : le canal est ignoré. */
export class DisabledPushSender implements PushSender {
  async send(messages: PushMessage[]): Promise<PushTicket[]> {
    return messages.map(() => ({ ok: false, error: 'push disabled', deviceNotRegistered: false }));
  }
  async getReceipts(): Promise<Map<string, PushReceipt>> {
    return new Map();
  }
}

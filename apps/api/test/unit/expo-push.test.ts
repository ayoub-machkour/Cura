/**
 * Client Expo testé contre un faux service Expo local (format exact, auth, découpage, erreurs).
 */
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ExpoPushSender, MAX_MESSAGES_PER_REQUEST } from '../../src/infra/push';

interface Call {
  path: string;
  headers: IncomingMessage['headers'];
  body: unknown;
}

let server: Server;
let baseUrl: string;
const calls: Call[] = [];
/** Réponse du faux service pour la prochaine requête. */
let respond: (call: Call) => { status: number; body: unknown };

beforeAll(async () => {
  server = createServer((req, res) => {
    let raw = '';
    req.on('data', (c: Buffer) => (raw += c.toString()));
    req.on('end', () => {
      const call = { path: req.url ?? '', headers: req.headers, body: JSON.parse(raw) };
      calls.push(call);
      const { status, body } = respond(call);
      res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/--/api/v2/push`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));
beforeEach(() => {
  calls.length = 0;
});

const message = (i: number) => ({ to: `ExponentPushToken[device${i}abcdef]`, title: 'Rappel', body: 'Demain à 10:00', data: { i } });

describe('ExpoPushSender', () => {
  it('envoie au format Expo (son, priorité, Bearer) et renvoie un ticket par message', async () => {
    respond = () => ({ status: 200, body: { data: [{ status: 'ok', id: 't1' }, { status: 'error', message: 'gone', details: { error: 'DeviceNotRegistered' } }] } });
    const tickets = await new ExpoPushSender(baseUrl, 'expo-secret').send([message(1), message(2)]);
    expect(tickets).toEqual([
      { ok: true, ticketId: 't1' },
      { ok: false, error: 'gone', deviceNotRegistered: true },
    ]);
    expect(calls[0]!.path).toBe('/--/api/v2/push/send');
    expect(calls[0]!.headers.authorization).toBe('Bearer expo-secret');
    expect((calls[0]!.body as { sound: string; priority: string }[])[0]).toMatchObject({ sound: 'default', priority: 'high', title: 'Rappel' });
  });

  it('découpe par paquets de 100 messages (limite Expo)', async () => {
    respond = (call) => ({ status: 200, body: { data: (call.body as unknown[]).map((_, i) => ({ status: 'ok', id: `t${i}` })) } });
    const tickets = await new ExpoPushSender(baseUrl).send(Array.from({ length: 250 }, (_, i) => message(i)));
    expect(tickets).toHaveLength(250);
    expect(calls.map((c) => (c.body as unknown[]).length)).toEqual([MAX_MESSAGES_PER_REQUEST, MAX_MESSAGES_PER_REQUEST, 50]);
    expect(calls[0]!.headers.authorization).toBeUndefined(); // pas de jeton d'accès configuré
  });

  it('accusés de réception : appareil désinscrit détecté', async () => {
    respond = () => ({ status: 200, body: { data: { a: { status: 'ok' }, b: { status: 'error', message: 'no', details: { error: 'DeviceNotRegistered' } } } } });
    const receipts = await new ExpoPushSender(baseUrl).getReceipts(['a', 'b']);
    expect(calls[0]!.body).toEqual({ ids: ['a', 'b'] });
    expect(receipts.get('a')).toEqual({ ok: true });
    expect(receipts.get('b')).toEqual({ ok: false, error: 'no', deviceNotRegistered: true });
  });

  it('erreur HTTP, réponse non conforme ou nombre de tickets incohérent → exception (le worker réessaiera)', async () => {
    const sender = new ExpoPushSender(baseUrl);
    respond = () => ({ status: 503, body: {} });
    await expect(sender.send([message(1)])).rejects.toThrow('HTTP 503');
    respond = () => ({ status: 200, body: { unexpected: true } });
    await expect(sender.send([message(1)])).rejects.toThrow();
    respond = () => ({ status: 200, body: { data: [] } });
    await expect(sender.send([message(1)])).rejects.toThrow('0 tickets pour 1 messages');
  });

  it('service injoignable → exception', async () => {
    await expect(new ExpoPushSender('http://127.0.0.1:1').send([message(1)])).rejects.toThrow();
  });
});

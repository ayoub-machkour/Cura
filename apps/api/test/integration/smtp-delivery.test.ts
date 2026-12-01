/**
 * Chaîne d'envoi RÉELLE : vrai client SMTP (nodemailer) → serveur SMTP local de test,
 * et worker en fonctionnement continu (start/stop), sans tick() manuel.
 */
import type { AddressInfo } from 'node:net';
import { randomUUID } from 'node:crypto';
import { SMTPServer } from 'smtp-server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Clock } from '../../src/common/clock';
import { SmtpEmailSender } from '../../src/infra/email';
import { createReminderDispatcher } from '../../src/modules/reminders/create-dispatcher';
import { createTestContext, registerPatient, resetState, seedAppointmentType, seedDoctor, seedSlots, type TestContext, as } from './helpers';

interface Received {
  from: string;
  to: string[];
  raw: string;
}

let smtp: SMTPServer;
let port: number;
const inbox: Received[] = [];

beforeAll(async () => {
  smtp = new SMTPServer({
    authOptional: true,
    disabledCommands: ['STARTTLS'],
    onData(stream, session, callback) {
      let raw = '';
      stream.on('data', (chunk: Buffer) => (raw += chunk.toString('utf8')));
      stream.on('end', () => {
        inbox.push({
          from: session.envelope.mailFrom ? session.envelope.mailFrom.address : '',
          to: session.envelope.rcptTo.map((r) => r.address),
          raw,
        });
        callback();
      });
    },
  });
  await new Promise<void>((resolve) => smtp.listen(0, '127.0.0.1', resolve));
  port = (smtp.server.address() as AddressInfo).port;
});
afterAll(async () => {
  await new Promise<void>((resolve) => smtp.close(() => resolve()));
});

describe('client SMTP réel', () => {
  it('envoie un email multipart (texte + HTML) avec l’expéditeur configuré', async () => {
    const sender = new SmtpEmailSender({ SMTP_HOST: '127.0.0.1', SMTP_PORT: port, SMTP_SECURE: false }, 'Cabinet Cura <no-reply@cura.test>');
    try {
      await sender.send({ to: 'patient@cura.test', subject: 'Rappel : rendez-vous', text: 'Bonjour', html: '<p>Bonjour</p>' });
    } finally {
      await sender.close();
    }
    const mail = inbox.at(-1)!;
    expect(mail.from).toBe('no-reply@cura.test');
    expect(mail.to).toEqual(['patient@cura.test']);
    expect(mail.raw).toContain('multipart/alternative');
    expect(mail.raw).toContain('<p>Bonjour</p>');
  });

  it('serveur injoignable → erreur remontée (le worker la traitera comme un échec à réessayer)', async () => {
    const sender = new SmtpEmailSender({ SMTP_HOST: '127.0.0.1', SMTP_PORT: 1, SMTP_SECURE: false }, 'x@cura.test');
    await expect(sender.send({ to: 'a@cura.test', subject: 's', text: 't', html: 'h' })).rejects.toThrow();
    await sender.close();
  });
});

describe('worker en fonctionnement continu', () => {
  let ctx: TestContext;
  let current = new Date('2030-01-15T08:00:00Z');
  const clock: Clock = { now: () => current };

  beforeAll(async () => {
    ctx = await createTestContext({}, { clock });
  });
  afterAll(async () => ctx.close());

  it('start() envoie les rappels dus sans intervention, via le vrai SMTP ; stop() termine proprement', async () => {
    await resetState(ctx);
    const doctorId = await seedDoctor(ctx.c.pool, 'Europe/Paris');
    const typeId = await seedAppointmentType(ctx.c.pool);
    const [slot] = await seedSlots(ctx.c.pool, doctorId, new Date('2030-01-20T09:00:00Z'), 1);
    const patient = await registerPatient(ctx.app);
    const res = await ctx.app.inject({ method: 'POST', url: '/api/v1/appointments', headers: as(patient), payload: { slotId: slot, appointmentTypeId: typeId, idempotencyKey: randomUUID() } });
    expect(res.statusCode).toBe(201);

    // Conteneur pointé vers le serveur SMTP de test, boucle rapide.
    const realSmtp = new SmtpEmailSender({ SMTP_HOST: '127.0.0.1', SMTP_PORT: port, SMTP_SECURE: false }, 'Cabinet Cura <no-reply@cura.test>');
    const dispatcher = createReminderDispatcher({ ...ctx.c, email: realSmtp, env: { ...ctx.c.env, REMINDER_POLL_INTERVAL_MS: 50 } });
    const before = inbox.length;
    current = new Date('2030-01-19T09:00:00Z');
    dispatcher.start();
    try {
      const deadline = Date.now() + 5000;
      while (inbox.length === before && Date.now() < deadline) await new Promise((r) => setTimeout(r, 25));
    } finally {
      await dispatcher.stop();
      await realSmtp.close();
    }
    expect(inbox.length).toBe(before + 1);
    expect(inbox.at(-1)!.to).toEqual([patient.user.email]);
    expect(inbox.at(-1)!.raw).toContain('Rappel');
  });
});

import { afterEach, describe, expect, it, vi } from 'vitest';
import type { EmailMessage, EmailSender } from '../../src/infra/email';
import { OpsAlerts } from '../../src/infra/ops-alerts';
import { backupCheck, type Check, type CheckResult, diskCheck, httpCheck, Watchdog } from '../../src/modules/ops/watchdog';

class FakeEmail implements EmailSender {
  sent: EmailMessage[] = [];
  fail = false;
  async send(m: EmailMessage) {
    if (this.fail) throw new Error('smtp down');
    this.sent.push(m);
  }
  async close() {}
}

function fakeCheck(id: string, results: CheckResult[]): Check & { calls: number } {
  const c = {
    id,
    label: `Contrôle ${id}`,
    advice: 'redémarrer',
    calls: 0,
    async run() {
      const r = results[Math.min(c.calls, results.length - 1)]!;
      c.calls += 1;
      return r;
    },
  };
  return c;
}

const KO: CheckResult = { ok: false, detail: 'réponse HTTP 503' };
const OK: CheckResult = { ok: true };
const HOUR = 3600_000;

describe('Watchdog', () => {
  function setup(results: CheckResult[], extra: Partial<ConstructorParameters<typeof Watchdog>[0]> = {}) {
    let now = Date.UTC(2030, 0, 1, 2, 0);
    const email = new FakeEmail();
    const heartbeat = vi.fn(async () => {});
    const watchdog = new Watchdog({
      checks: [fakeCheck('api', results)],
      email,
      alertTo: 'medecin@example.ma',
      clinicName: 'Cabinet Test',
      now: () => now,
      heartbeat,
      ...extra,
    });
    return { watchdog, email, heartbeat, advance: (ms: number) => (now += ms) };
  }

  it("n'alerte qu'après 3 échecs de suite, avec la cause et quoi faire", async () => {
    const { watchdog, email } = setup([KO]);
    await watchdog.tick();
    await watchdog.tick();
    expect(email.sent).toHaveLength(0);
    await watchdog.tick();
    expect(email.sent).toHaveLength(1);
    expect(email.sent[0]!.to).toBe('medecin@example.ma');
    expect(email.sent[0]!.subject).toBe('[Cabinet Test] Problème : Contrôle api');
    expect(email.sent[0]!.text).toContain('Cause technique : réponse HTTP 503');
    expect(email.sent[0]!.text).toContain('Que faire : redémarrer');
    expect(email.sent[0]!.text).toContain('3 échecs de suite');
  });

  it('un échec isolé suivi d’un succès ne déclenche rien', async () => {
    const { watchdog, email } = setup([KO, KO, OK, KO, KO, OK]);
    for (let i = 0; i < 6; i++) await watchdog.tick();
    expect(email.sent).toHaveLength(0);
  });

  it('rappelle toutes les 6 h tant que la panne dure, pas avant', async () => {
    const { watchdog, email, advance } = setup([KO]);
    for (let i = 0; i < 3; i++) await watchdog.tick();
    advance(5 * HOUR);
    await watchdog.tick();
    expect(email.sent).toHaveLength(1);
    advance(HOUR);
    await watchdog.tick();
    expect(email.sent).toHaveLength(2);
    expect(email.sent[1]!.subject).toBe('[Cabinet Test] Toujours en panne : Contrôle api');
  });

  it('envoie « Rétabli » au retour, une seule fois', async () => {
    const { watchdog, email } = setup([KO, KO, KO, OK]);
    for (let i = 0; i < 5; i++) await watchdog.tick();
    expect(email.sent.map((m) => m.subject)).toEqual(['[Cabinet Test] Problème : Contrôle api', '[Cabinet Test] Rétabli : Contrôle api']);
  });

  it('signal de vie seulement quand tout va bien', async () => {
    const { watchdog, heartbeat } = setup([OK, KO, OK]);
    await watchdog.tick();
    await watchdog.tick();
    await watchdog.tick();
    expect(heartbeat).toHaveBeenCalledTimes(2);
  });

  it("ne lève jamais : contrôle qui plante, email en panne, signal de vie en échec", async () => {
    const email = new FakeEmail();
    email.fail = true;
    const log = vi.fn();
    const watchdog = new Watchdog({
      checks: [
        {
          id: 'boom',
          label: 'Boom',
          advice: '-',
          run: async () => {
            throw new Error('kaput');
          },
        },
      ],
      email,
      alertTo: 'a@b.ma',
      clinicName: 'C',
      failuresBeforeAlert: 1,
      heartbeat: async () => {
        throw new Error('offline');
      },
      log,
    });
    await expect(watchdog.tick()).resolves.toBeUndefined();
    expect(log).toHaveBeenCalledWith('watchdog.alert_failed', expect.objectContaining({ err: 'smtp down' }));
  });
});

describe('contrôles', () => {
  it('httpCheck : statut, redirection acceptée si demandé, absence de réponse', async () => {
    const res = (status: number) => vi.fn(async () => new Response(null, { status })) as unknown as typeof fetch;
    const opts = { id: 'api', label: 'API', advice: '-', url: 'http://api/health' };
    expect(await httpCheck(opts, res(200)).run()).toEqual({ ok: true });
    expect(await httpCheck(opts, res(503)).run()).toEqual({ ok: false, detail: 'réponse HTTP 503' });
    expect(await httpCheck({ ...opts, okStatus: (s) => s < 400 }, res(301)).run()).toEqual({ ok: true });
    const timeout = vi.fn(async () => {
      throw Object.assign(new Error('t'), { name: 'TimeoutError' });
    }) as unknown as typeof fetch;
    expect(await httpCheck(opts, timeout).run()).toEqual({ ok: false, detail: 'pas de réponse en 5 s' });
    const refused = vi.fn(async () => {
      throw new TypeError('fetch failed');
    }) as unknown as typeof fetch;
    expect(await httpCheck(opts, refused).run()).toEqual({ ok: false, detail: 'connexion impossible' });
  });

  it('backupCheck : témoin récent, trop vieux ou absent', async () => {
    const now = () => Date.UTC(2030, 0, 2, 9);
    const at = (hoursAgo: number) => async () => ({ mtimeMs: now() - hoursAgo * HOUR });
    expect(await backupCheck({ markerPath: '/b' }, at(7), now).run()).toEqual({ ok: true });
    expect(await backupCheck({ markerPath: '/b' }, at(30), now).run()).toEqual({ ok: false, detail: 'dernière sauvegarde réussie il y a 30 h' });
    const missing = async () => {
      throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
    };
    expect(await backupCheck({ markerPath: '/b' }, missing, now).run()).toEqual({ ok: false, detail: 'aucune sauvegarde réussie trouvée' });
  });

  it('diskCheck : seuil de place libre', async () => {
    expect(await diskCheck({ path: '/' }, async () => ({ bavail: 50, blocks: 100 })).run()).toEqual({ ok: true });
    expect(await diskCheck({ path: '/' }, async () => ({ bavail: 5, blocks: 100 })).run()).toEqual({
      ok: false,
      detail: 'il ne reste que 5.0 % de place libre',
    });
  });
});

describe('OpsAlerts (erreurs inattendues de l’API)', () => {
  afterEach(() => vi.useRealTimers());

  const err = (n: number) => ({ method: 'POST', route: '/patients/:id/invoices', requestId: `req-${n}`, kind: 'TypeError' });

  it('la première part tout de suite, les suivantes sont regroupées', async () => {
    let now = 0;
    const email = new FakeEmail();
    const alerts = new OpsAlerts({ email, alertTo: 'm@x.ma', clinicName: 'Cabinet Test', now: () => now });
    alerts.unexpected(err(1));
    await vi.waitFor(() => expect(email.sent).toHaveLength(1));
    expect(email.sent[0]!.subject).toBe('[Cabinet Test] Erreur sur le serveur');
    expect(email.sent[0]!.text).toContain('1 × POST /patients/:id/invoices (TypeError)');
    expect(email.sent[0]!.text).toContain('req-1');

    now = 60_000;
    alerts.unexpected(err(2));
    alerts.unexpected(err(3));
    expect(email.sent).toHaveLength(1);
    await alerts.flush();
    expect(email.sent).toHaveLength(2);
    expect(email.sent[1]!.subject).toBe('[Cabinet Test] 2 nouvelles erreurs sur le serveur');
    expect(email.sent[1]!.text).toContain('2 × POST /patients/:id/invoices (TypeError)');
    expect(email.sent[1]!.text).toContain('req-2, req-3');
  });

  it('le résumé part seul à la fin de la fenêtre', async () => {
    vi.useFakeTimers();
    let now = 0;
    const email = new FakeEmail();
    const alerts = new OpsAlerts({ email, alertTo: 'm@x.ma', clinicName: 'C', windowMs: 1000, now: () => now });
    alerts.unexpected(err(1));
    now = 100;
    alerts.unexpected(err(2));
    await vi.advanceTimersByTimeAsync(1000);
    expect(email.sent).toHaveLength(2);
  });

  it('un email en panne ne lève pas', async () => {
    const email = new FakeEmail();
    email.fail = true;
    const alerts = new OpsAlerts({ email, alertTo: 'm@x.ma', clinicName: 'C' });
    expect(() => alerts.unexpected(err(1))).not.toThrow();
    await alerts.flush();
  });
});

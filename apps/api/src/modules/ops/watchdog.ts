/**
 * Surveillance du serveur : vérifie chaque minute que Cura répond (API, base, Redis, site), que la
 * sauvegarde de la nuit a bien eu lieu et qu'il reste de la place sur le disque. Quand un contrôle
 * échoue plusieurs fois de suite, un email part au responsable ; un rappel toutes les quelques
 * heures tant que ça dure ; un email « rétabli » quand tout revient.
 *
 * Si le serveur entier s'arrête, il ne peut plus rien envoyer : un service externe gratuit
 * (« dead man's switch », par ex. healthchecks.io) reçoit un signal de vie à chaque tour réussi et
 * prévient, lui, quand ce signal cesse (HEARTBEAT_URL).
 *
 * Aucune donnée de patient dans les messages : seulement le nom du contrôle et la cause technique.
 */
import type { EmailSender } from '../../infra/email';

export interface CheckResult {
  ok: boolean;
  /** Cause lisible (« pas de réponse en 5 s », « HTTP 503 », « dernière sauvegarde il y a 30 h »). */
  detail?: string;
}

export interface Check {
  id: string;
  /** Ce que voit le cabinet : « Le serveur Cura (API) ». */
  label: string;
  /** Ce qu'il faut faire, en clair, dans l'email. */
  advice: string;
  run(): Promise<CheckResult>;
}

interface CheckState {
  failures: number;
  alertedAt: number | null;
  detail: string | undefined;
}

export interface WatchdogDeps {
  checks: Check[];
  email: EmailSender;
  alertTo: string;
  clinicName: string;
  now?: () => number;
  /** Signal de vie vers un service externe, appelé quand tout va bien. */
  heartbeat?: () => Promise<void>;
  failuresBeforeAlert?: number;
  remindEveryMs?: number;
  log?: (event: string, data: Record<string, unknown>) => void;
}

export class Watchdog {
  private readonly state = new Map<string, CheckState>();
  private readonly failuresBeforeAlert: number;
  private readonly remindEveryMs: number;
  private readonly now: () => number;

  constructor(private readonly deps: WatchdogDeps) {
    this.failuresBeforeAlert = deps.failuresBeforeAlert ?? 3;
    this.remindEveryMs = deps.remindEveryMs ?? 6 * 3600_000;
    this.now = deps.now ?? Date.now;
    for (const c of deps.checks) this.state.set(c.id, { failures: 0, alertedAt: null, detail: undefined });
  }

  /** Un tour de contrôles. Ne lève jamais (une panne de la surveillance ne doit pas l'arrêter). */
  async tick(): Promise<void> {
    const results = await Promise.all(
      this.deps.checks.map(async (check) => {
        try {
          return { check, result: await check.run() };
        } catch (err) {
          return { check, result: { ok: false, detail: err instanceof Error ? err.message : String(err) } };
        }
      }),
    );
    for (const { check, result } of results) await this.apply(check, result);
    if (results.every((r) => r.result.ok) && this.deps.heartbeat) {
      await this.deps.heartbeat().catch((err: unknown) => this.log('watchdog.heartbeat_failed', { err: String(err) }));
    }
  }

  private async apply(check: Check, result: CheckResult): Promise<void> {
    const s = this.state.get(check.id)!;
    const now = this.now();
    if (result.ok) {
      if (s.alertedAt !== null) {
        await this.send(
          `[${this.deps.clinicName}] Rétabli : ${check.label}`,
          [`${check.label} fonctionne de nouveau.`, '', `Problème signalé à ${time(s.alertedAt)}, rétabli à ${time(now)}.`],
        );
      }
      this.state.set(check.id, { failures: 0, alertedAt: null, detail: undefined });
      return;
    }
    s.failures += 1;
    s.detail = result.detail;
    this.log('watchdog.check_failed', { check: check.id, failures: s.failures, detail: result.detail });
    const due = s.alertedAt === null ? s.failures >= this.failuresBeforeAlert : now - s.alertedAt >= this.remindEveryMs;
    if (!due) return;
    const reminder = s.alertedAt !== null;
    s.alertedAt = now;
    await this.send(`[${this.deps.clinicName}] ${reminder ? 'Toujours en panne' : 'Problème'} : ${check.label}`, [
      `${check.label} ne fonctionne pas${reminder ? ' depuis plusieurs heures' : ''}.`,
      '',
      `Cause technique : ${result.detail ?? 'inconnue'}`,
      `Contrôlé à ${time(now)}, ${s.failures} échec${s.failures > 1 ? 's' : ''} de suite.`,
      '',
      `Que faire : ${check.advice}`,
      '',
      'Un email « Rétabli » vous sera envoyé dès que tout refonctionne.',
    ]);
  }

  private async send(subject: string, lines: string[]): Promise<void> {
    const text = lines.join('\n');
    const html = `<div style="font-family:sans-serif">${lines.map((l) => (l ? `<p>${escapeHtml(l)}</p>` : '')).join('')}</div>`;
    try {
      await this.deps.email.send({ to: this.deps.alertTo, subject, text, html });
      this.log('watchdog.alert_sent', { subject });
    } catch (err) {
      // L'email lui-même peut être en panne : on le note, le prochain tour réessaiera le rappel.
      this.log('watchdog.alert_failed', { subject, err: err instanceof Error ? err.message : String(err) });
    }
  }

  private log(event: string, data: Record<string, unknown>) {
    this.deps.log?.(event, data);
  }
}

const time = (ms: number) =>
  new Intl.DateTimeFormat('fr-FR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Africa/Casablanca' }).format(new Date(ms));

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

// --- Contrôles ---------------------------------------------------------------------------

/** Une adresse HTTP répond en moins de `timeoutMs` avec un statut attendu (redirection comprise). */
export function httpCheck(
  opts: { id: string; label: string; advice: string; url: string; timeoutMs?: number; okStatus?: (status: number) => boolean },
  fetchImpl: typeof fetch = fetch,
): Check {
  const okStatus = opts.okStatus ?? ((s) => s >= 200 && s < 300);
  return {
    id: opts.id,
    label: opts.label,
    advice: opts.advice,
    async run() {
      const timeoutMs = opts.timeoutMs ?? 5000;
      try {
        const res = await fetchImpl(opts.url, { redirect: 'manual', signal: AbortSignal.timeout(timeoutMs) });
        return okStatus(res.status) ? { ok: true } : { ok: false, detail: `réponse HTTP ${res.status}` };
      } catch (err) {
        const timedOut = err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
        return { ok: false, detail: timedOut ? `pas de réponse en ${timeoutMs / 1000} s` : 'connexion impossible' };
      }
    },
  };
}

/** La sauvegarde de la nuit a eu lieu : le fichier témoin a moins de `maxAgeHours`. */
export function backupCheck(
  opts: { markerPath: string; maxAgeHours?: number },
  stat: (path: string) => Promise<{ mtimeMs: number }>,
  now: () => number = Date.now,
): Check {
  const maxAgeHours = opts.maxAgeHours ?? 26;
  return {
    id: 'backup',
    label: 'La sauvegarde automatique de la nuit',
    advice:
      'vérifier le service de sauvegarde (docker compose logs backup) et la place sur le disque ; tant que la sauvegarde ne passe pas, les données de la journée ne sont protégées que sur ce serveur.',
    async run() {
      try {
        const { mtimeMs } = await stat(opts.markerPath);
        const ageHours = (now() - mtimeMs) / 3600_000;
        return ageHours <= maxAgeHours ? { ok: true } : { ok: false, detail: `dernière sauvegarde réussie il y a ${Math.floor(ageHours)} h` };
      } catch {
        return { ok: false, detail: 'aucune sauvegarde réussie trouvée' };
      }
    },
  };
}

/** Assez de place libre sur le disque (sauvegardes, documents, base). */
export function diskCheck(
  opts: { path: string; minFreePercent?: number },
  statfs: (path: string) => Promise<{ bavail: number; blocks: number }>,
): Check {
  const min = opts.minFreePercent ?? 10;
  return {
    id: 'disk',
    label: 'La place libre sur le disque du serveur',
    advice: 'libérer de la place (anciennes sauvegardes déjà copiées ailleurs) ou agrandir le disque, avant que la base ne puisse plus écrire.',
    async run() {
      const s = await statfs(opts.path);
      const free = s.blocks > 0 ? (s.bavail / s.blocks) * 100 : 0;
      return free >= min ? { ok: true } : { ok: false, detail: `il ne reste que ${free.toFixed(1)} % de place libre` };
    },
  };
}

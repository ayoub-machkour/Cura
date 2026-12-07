/**
 * Erreurs inattendues de l'API (500) signalées par email au responsable, sans inonder sa boîte :
 * la première part tout de suite, les suivantes sont regroupées dans un résumé toutes les
 * `windowMs` (30 min par défaut).
 *
 * Jamais de donnée de patient : seulement la route (modèle, sans les identifiants), le type
 * d'erreur et l'identifiant de requête pour retrouver le détail dans les journaux du serveur.
 */
import type { EmailSender } from './email';

export interface UnexpectedError {
  method: string;
  /** Modèle de route (« /patients/:id/invoices »), jamais l'URL réelle. */
  route: string;
  requestId: string;
  /** Nom de l'erreur ou code PostgreSQL (« TypeError », « 23505 ») ; jamais son message. */
  kind: string;
}

export interface OpsAlertsDeps {
  email: EmailSender;
  alertTo: string;
  clinicName: string;
  windowMs?: number;
  now?: () => number;
  log?: (event: string, data: Record<string, unknown>) => void;
}

export class OpsAlerts {
  private lastSentAt: number | null = null;
  private pending: UnexpectedError[] = [];
  private timer: NodeJS.Timeout | null = null;
  private readonly windowMs: number;
  private readonly now: () => number;

  constructor(private readonly deps: OpsAlertsDeps) {
    this.windowMs = deps.windowMs ?? 30 * 60_000;
    this.now = deps.now ?? Date.now;
  }

  /** Appelé par le gestionnaire d'erreurs. Ne lève jamais, ne bloque pas la réponse. */
  unexpected(error: UnexpectedError): void {
    const now = this.now();
    if (this.lastSentAt === null || now - this.lastSentAt >= this.windowMs) {
      this.lastSentAt = now;
      void this.send([error], false);
      return;
    }
    this.pending.push(error);
    if (!this.timer) {
      this.timer = setTimeout(() => void this.flush(), this.lastSentAt + this.windowMs - now);
      this.timer.unref();
    }
  }

  /** Envoie le résumé en attente (public pour les tests et l'arrêt du serveur). */
  async flush(): Promise<void> {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (this.pending.length === 0) return;
    const batch = this.pending;
    this.pending = [];
    this.lastSentAt = this.now();
    await this.send(batch, true);
  }

  private async send(errors: UnexpectedError[], summary: boolean): Promise<void> {
    const n = errors.length;
    const subject = summary
      ? `[${this.deps.clinicName}] ${n} nouvelle${n > 1 ? 's' : ''} erreur${n > 1 ? 's' : ''} sur le serveur`
      : `[${this.deps.clinicName}] Erreur sur le serveur`;
    const byRoute = new Map<string, number>();
    for (const e of errors) byRoute.set(`${e.method} ${e.route} (${e.kind})`, (byRoute.get(`${e.method} ${e.route} (${e.kind})`) ?? 0) + 1);
    const lines = [
      summary
        ? `Ces erreurs inattendues se sont produites depuis le dernier message :`
        : `Une action a échoué sur le serveur à cause d'une erreur inattendue. La personne concernée a vu « Une erreur inattendue est survenue ».`,
      '',
      ...[...byRoute].map(([what, count]) => `${count} × ${what}`),
      '',
      `Identifiants à donner au support (détail dans les journaux du serveur) : ${errors
        .slice(0, 10)
        .map((e) => e.requestId)
        .join(', ')}${n > 10 ? '…' : ''}`,
      '',
      `Les erreurs suivantes seront regroupées : au plus un message toutes les ${Math.round(this.windowMs / 60_000)} minutes.`,
    ];
    try {
      await this.deps.email.send({
        to: this.deps.alertTo,
        subject,
        text: lines.join('\n'),
        html: `<div style="font-family:sans-serif">${lines.map((l) => (l ? `<p>${escapeHtml(l)}</p>` : '')).join('')}</div>`,
      });
      this.deps.log?.('ops.alert_sent', { errors: n });
    } catch (err) {
      this.deps.log?.('ops.alert_failed', { err: err instanceof Error ? err.message : String(err) });
    }
  }
}

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

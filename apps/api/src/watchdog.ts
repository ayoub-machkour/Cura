/**
 * Processus de surveillance (conteneur « watchdog » en production, même image que l'API) :
 * contrôle l'API, le site, la sauvegarde de la nuit et le disque toutes les minutes ; prévient
 * par email (ALERT_EMAIL_TO) et envoie un signal de vie à un service externe (HEARTBEAT_URL).
 *
 * Configuration propre et minimale : il ne connaît ni la base ni les secrets de l'API.
 */
import { stat, statfs } from 'node:fs/promises';
import { z } from 'zod';
import { SmtpEmailSender } from './infra/email';
import { backupCheck, type Check, diskCheck, httpCheck, Watchdog } from './modules/ops/watchdog';

const bool = z.enum(['true', 'false']).transform((v) => v === 'true');
const optional = <T extends z.ZodType>(schema: T) => z.preprocess((v) => (v === '' ? undefined : v), schema.optional());

const Env = z.object({
  ALERT_EMAIL_TO: z.email(),
  EMAIL_FROM: z.string().min(3),
  SMTP_HOST: z.string().min(1),
  SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(587),
  SMTP_SECURE: bool.default(false),
  SMTP_USER: optional(z.string()),
  SMTP_PASSWORD: optional(z.string()),
  CLINIC_NAME: z.string().min(1).default('Cura'),
  WATCH_API_URL: z.url().default('http://api:3000/health/ready'),
  WATCH_WEB_URL: optional(z.url()),
  BACKUP_MARKER: optional(z.string().min(1)),
  DISK_PATH: optional(z.string().min(1)),
  DISK_MIN_FREE_PERCENT: z.coerce.number().min(1).max(90).default(10),
  HEARTBEAT_URL: optional(z.url()),
  WATCH_INTERVAL_SECONDS: z.coerce.number().int().min(15).max(3600).default(60),
});

function log(event: string, data: Record<string, unknown> = {}) {
  process.stdout.write(`${JSON.stringify({ time: new Date().toISOString(), event, ...data })}\n`);
}

async function main() {
  const parsed = Env.safeParse(process.env);
  if (!parsed.success) {
    log('watchdog.invalid_config', { issues: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`) });
    process.exit(1);
  }
  const env = parsed.data;

  const checks: Check[] = [
    httpCheck({
      id: 'api',
      label: 'Le serveur Cura (API, base de données, Redis)',
      advice:
        'redémarrer les services (docker compose -f docker-compose.prod.yml up -d) puis lire les journaux (docker compose logs api postgres redis). Pendant la panne, le cabinet ne peut ni réserver ni encaisser.',
      url: env.WATCH_API_URL,
    }),
  ];
  if (env.WATCH_WEB_URL) {
    checks.push(
      httpCheck({
        id: 'web',
        label: 'Le site du cabinet (Nginx)',
        advice: 'vérifier le conteneur nginx (docker compose logs nginx) et le certificat HTTPS.',
        url: env.WATCH_WEB_URL,
        // Le port 80 redirige vers HTTPS : une redirection prouve que Nginx répond.
        okStatus: (s) => s >= 200 && s < 400,
      }),
    );
  }
  if (env.BACKUP_MARKER) checks.push(backupCheck({ markerPath: env.BACKUP_MARKER }, (p) => stat(p)));
  if (env.DISK_PATH) checks.push(diskCheck({ path: env.DISK_PATH, minFreePercent: env.DISK_MIN_FREE_PERCENT }, (p) => statfs(p)));

  const email = new SmtpEmailSender(env, env.EMAIL_FROM);
  const heartbeatUrl = env.HEARTBEAT_URL;
  const watchdog = new Watchdog({
    checks,
    email,
    alertTo: env.ALERT_EMAIL_TO,
    clinicName: env.CLINIC_NAME,
    log,
    heartbeat: heartbeatUrl
      ? async () => {
          await fetch(heartbeatUrl, { signal: AbortSignal.timeout(10_000) });
        }
      : undefined,
  });

  log('watchdog.started', { checks: checks.map((c) => c.id), intervalSeconds: env.WATCH_INTERVAL_SECONDS });
  let running = true;
  const stop = () => {
    running = false;
  };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
  while (running) {
    await watchdog.tick();
    await new Promise((r) => setTimeout(r, env.WATCH_INTERVAL_SECONDS * 1000));
  }
  await email.close();
  log('watchdog.stopped');
}

void main();

/**
 * Configuration dynamique (complète app.json) : notifications Android via Firebase (FCM).
 * google-services.json (console Firebase, application « ma.cura.patient ») est pris en compte
 * seulement s'il est fourni : sans lui, l'application se construit, sans notifications push.
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { ConfigContext, ExpoConfig } from 'expo/config';

const LOCAL_GOOGLE_SERVICES = './google-services.json';

/**
 * Sur les serveurs EAS : fichier secret GOOGLE_SERVICES_JSON (eas env:create --type file), jamais
 * dans Git. Sur ce PC : le fichier local, ignoré par Git.
 */
function googleServicesFile(): string | undefined {
  if (process.env.GOOGLE_SERVICES_JSON) return process.env.GOOGLE_SERVICES_JSON;
  return existsSync(join(__dirname, LOCAL_GOOGLE_SERVICES)) ? LOCAL_GOOGLE_SERVICES : undefined;
}

export default ({ config }: ConfigContext): ExpoConfig => {
  const file = googleServicesFile();
  return {
    ...(config as ExpoConfig),
    android: { ...config.android, ...(file ? { googleServicesFile: file } : {}) },
  };
};

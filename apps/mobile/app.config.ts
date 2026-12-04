/**
 * Configuration dynamique (complète app.json) : notifications Android via Firebase (FCM).
 * google-services.json (console Firebase, application « ma.cura.patient ») est pris en compte
 * seulement s'il est présent : sans lui, l'application se construit, sans notifications push.
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { ConfigContext, ExpoConfig } from 'expo/config';

const GOOGLE_SERVICES = './google-services.json';

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...(config as ExpoConfig),
  android: {
    ...config.android,
    ...(existsSync(join(__dirname, GOOGLE_SERVICES)) ? { googleServicesFile: GOOGLE_SERVICES } : {}),
  },
});

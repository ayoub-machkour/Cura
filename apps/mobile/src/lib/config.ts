import Constants from 'expo-constants';

/** Port de Nginx (API) dans la stack docker compose de développement. */
export const DEV_API_PORT = 8080;

/**
 * Adresse de l'API :
 * 1. EXPO_PUBLIC_API_URL si elle est définie (production, ou adresse imposée) ;
 * 2. sinon, en développement, le PC qui sert l'application : le téléphone le joint déjà pour charger
 *    le code (Expo), on garde son adresse et on vise Nginx (:8080). Plus rien à modifier quand
 *    l'adresse Wi-Fi du PC change.
 */
export function resolveApiOrigin(explicitUrl: string | undefined, devHostUri: string | undefined): string {
  if (explicitUrl) return explicitUrl.replace(/\/$/, '');
  const host = devHostUri?.split(':')[0];
  if (host) return `http://${host}:${DEV_API_PORT}`;
  return `http://localhost:${DEV_API_PORT}`;
}

export const API_ORIGIN = resolveApiOrigin(process.env.EXPO_PUBLIC_API_URL, Constants.expoConfig?.hostUri);
export const API_BASE = `${API_ORIGIN}/api/v1`;

/**
 * Adresse de l'API (inlinée au build par Expo). En développement : l'adresse Wi-Fi du PC qui
 * fait tourner docker compose, ex. EXPO_PUBLIC_API_URL=http://192.168.1.10:8080 dans apps/mobile/.env.
 */
const origin = (process.env.EXPO_PUBLIC_API_URL ?? 'http://localhost:8080').replace(/\/$/, '');

export const API_ORIGIN = origin;
export const API_BASE = `${origin}/api/v1`;

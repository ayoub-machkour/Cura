/**
 * Notifications push (rappels de rendez-vous) : l'appareil est enregistré à l'ouverture de la
 * session et retiré à la déconnexion. Le contenu ne porte jamais de motif médical (écran
 * verrouillé) ; le bouton « Confirmer » appelle l'API authentifiée (aucun secret dans la notification).
 *
 * Expo Go ne reçoit pas les notifications distantes (Android, SDK 53 et suivants) : il faut une
 * version de développement (expo-dev-client). Dans Expo Go, l'enregistrement est simplement ignoré.
 */
import {
  CarePushData,
  type Locale,
  PaymentPushData,
  ReminderPushData,
  VisitPushData,
  WaitlistPushData,
  type RegisterPushTokenRequest,
} from '@cura/shared';
import Constants, { ExecutionEnvironment } from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import type { ApiClient } from './api';
import { getLocale, messages } from '@/i18n';

/** Canal Android déclaré par l'API dans ses rappels (channelId). */
export const REMINDERS_CHANNEL = 'reminders';
/**
 * Catégorie envoyée par l'API (categoryId) pour un rappel avec le bouton « Confirmer ». Un rappel
 * déjà confirmé n'a pas de catégorie : Android refuse une catégorie sans action.
 */
export const REMINDER_CATEGORY = 'appointment_reminder';
export const CONFIRM_ACTION = 'confirm';

let configured: Promise<void> | null = null;
let configuredLocale: Locale | null = null;

/**
 * Affichage au premier plan, canal Android et bouton « Confirmer » : une fois par langue (les
 * textes du canal et du bouton suivent la langue de l'application).
 */
export function configureNotifications(): Promise<void> {
  if (configuredLocale !== getLocale()) configured = null;
  configuredLocale = getLocale();
  const t = messages().push;
  configured ??= (async () => {
    Notifications.setNotificationHandler({
      handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
    });
    if (Platform.OS === 'android') {
      // Avant toute demande de jeton : sans canal, Android 13+ n'affiche pas la demande d'autorisation.
      await Notifications.setNotificationChannelAsync(REMINDERS_CHANNEL, {
        name: t.channelName,
        description: t.channelDescription,
        // eslint-disable-next-line import/namespace -- enum réexporté par « export * » (vérifié par TypeScript)
        importance: Notifications.AndroidImportance.HIGH,
      });
    }
    await Notifications.setNotificationCategoryAsync(REMINDER_CATEGORY, [
      { identifier: CONFIRM_ACTION, buttonTitle: t.confirmButton, options: { opensAppToForeground: true } },
    ]);
  })().catch((err: unknown) => {
    configured = null;
    throw err;
  });
  return configured;
}

const isExpoGo = () => Constants.executionEnvironment === ExecutionEnvironment.StoreClient;
const projectId = (): string | undefined => Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;

/** Jeton enregistré pour cette session (retiré à la déconnexion). */
let registeredToken: string | null = null;

export type PushRegistration = 'registered' | 'denied' | 'unavailable';

/**
 * Demande l'autorisation (une seule fois : le système ne redemande pas après un refus) et
 * enregistre l'appareil auprès de l'API. Ne lève jamais : les rappels restent aussi par email.
 */
export async function registerPushDevice(api: ApiClient): Promise<PushRegistration> {
  if (Platform.OS !== 'ios' && Platform.OS !== 'android') return 'unavailable';
  const id = projectId();
  if (isExpoGo() || !id) return 'unavailable';
  try {
    await configureNotifications();
    const current = await Notifications.getPermissionsAsync();
    const granted = current.granted || (current.canAskAgain && (await Notifications.requestPermissionsAsync()).granted);
    if (!granted) return 'denied';
    const token = (await Notifications.getExpoPushTokenAsync({ projectId: id })).data;
    await api.put<void>('/me/push-tokens', { token, platform: Platform.OS } satisfies RegisterPushTokenRequest);
    registeredToken = token;
    return 'registered';
  } catch (err) {
    // Cause technique visible en développement (ex. Firebase non configuré) ; jamais le jeton.
    if (__DEV__) console.warn('[push] enregistrement impossible :', err instanceof Error ? err.message : err);
    return 'unavailable';
  }
}

/** Déconnexion : cet appareil ne reçoit plus les rappels du compte (avant de fermer la session). */
export async function unregisterPushDevice(api: ApiClient): Promise<void> {
  const token = registeredToken;
  if (!token) return;
  registeredToken = null;
  await api.post<void>('/me/push-tokens/unregister', { token }).catch(() => undefined);
}

export type PushResponseOutcome =
  { kind: 'open' } | { kind: 'notifications' } | { kind: 'health'; patientId: string } | { kind: 'confirmed' } | { kind: 'ignored' };

/**
 * Appui sur une notification de rappel : ouvre l'application sur les rendez-vous ;
 * bouton « Confirmer » : confirme la présence (l'API vérifie que le RDV est bien à ce compte).
 */
export async function handlePushResponse(api: ApiClient, response: Notifications.NotificationResponse): Promise<PushResponseOutcome> {
  const content = response.notification.request.content.data;
  // « Le médecin vous appelle », remerciement, excuses pour le retard : simples informations, l'appui ouvre l'accueil.
  if (VisitPushData.safeParse(content).success) return { kind: 'open' };
  // Place libérée (liste d'attente) : l'accueil la montre en premier, avec « Réserver cette place ».
  if (WaitlistPushData.safeParse(content).success) return { kind: 'open' };
  // Document rédigé ou résumé de consultation : la rubrique Santé de la personne concernée.
  // Règlement reçu (merci, reste à régler) : la liste des notifications.
  if (PaymentPushData.safeParse(content).success) return { kind: 'notifications' };
  const care = CarePushData.safeParse(content);
  if (care.success) return { kind: 'health', patientId: care.data.patientId };
  const data = ReminderPushData.safeParse(content);
  if (!data.success) return { kind: 'ignored' };
  if (response.actionIdentifier === CONFIRM_ACTION && data.data.canConfirm) {
    await api.post(`/appointments/${data.data.appointmentId}/confirm`, {});
    return { kind: 'confirmed' };
  }
  return { kind: 'open' };
}

/** État des rappels sur ce téléphone (Profil) : activés, à activer, bloqués dans les réglages. */
export type PushStatus = 'on' | 'ask' | 'blocked' | 'unavailable';

export async function pushStatus(): Promise<PushStatus> {
  if ((Platform.OS !== 'ios' && Platform.OS !== 'android') || isExpoGo() || !projectId()) return 'unavailable';
  const p = await Notifications.getPermissionsAsync();
  return p.granted ? 'on' : p.canAskAgain ? 'ask' : 'blocked';
}

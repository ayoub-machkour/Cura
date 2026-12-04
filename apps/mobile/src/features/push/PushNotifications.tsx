/**
 * Rappels push dans l'espace connecté : enregistre l'appareil, puis répond aux notifications
 * (appui : les rendez-vous ; « Confirmer ma présence » : confirmé sans autre étape).
 * Fonctionne aussi quand l'application est ouverte DEPUIS la notification (démarrage à froid).
 */
import { useQueryClient } from '@tanstack/react-query';
import * as Notifications from 'expo-notifications';
import { router } from 'expo-router';
import { useEffect, useRef } from 'react';
import { Alert } from 'react-native';
import { bookingKeys } from '@/features/booking/api';
import { handlePushResponse, registerPushDevice } from '@/lib/push';
import { useApi } from '@/lib/session';

export function PushNotifications() {
  const api = useApi();
  const qc = useQueryClient();
  const response = Notifications.useLastNotificationResponse();
  const handled = useRef(new Set<string>());

  useEffect(() => {
    void registerPushDevice(api);
  }, [api]);

  useEffect(() => {
    if (!response) return;
    const key = `${response.notification.request.identifier}:${response.actionIdentifier}`;
    if (handled.current.has(key)) return;
    handled.current.add(key);
    void Notifications.clearLastNotificationResponseAsync().catch(() => undefined);
    void handlePushResponse(api, response)
      .then((outcome) => {
        if (outcome.kind === 'ignored') return;
        if (outcome.kind === 'confirmed') Alert.alert('Présence confirmée', 'Merci, le cabinet est prévenu.');
        void qc.invalidateQueries({ queryKey: bookingKeys.myAppointments });
        router.navigate('/');
      })
      .catch((err: unknown) => {
        Alert.alert('Confirmation impossible', err instanceof Error ? err.message : 'Réessayez depuis vos rendez-vous.');
        router.navigate('/');
      });
  }, [api, qc, response]);

  return null;
}

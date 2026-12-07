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
import { useLocale, useT } from '@/i18n';
import { ApiError } from '@/lib/api';
import { configureNotifications, handlePushResponse, registerPushDevice } from '@/lib/push';
import { useApi } from '@/lib/session';
import { errorText } from '@/ui/errors';

export function PushNotifications() {
  const api = useApi();
  const qc = useQueryClient();
  const response = Notifications.useLastNotificationResponse();
  const handled = useRef(new Set<string>());
  const t = useT();
  const locale = useLocale();

  useEffect(() => {
    void registerPushDevice(api);
  }, [api]);

  // Changement de langue : canal Android et bouton « Confirmer » renommés.
  useEffect(() => {
    void configureNotifications().catch(() => undefined);
  }, [locale]);

  useEffect(() => {
    if (!response) return;
    const key = `${response.notification.request.identifier}:${response.actionIdentifier}`;
    if (handled.current.has(key)) return;
    handled.current.add(key);
    void Notifications.clearLastNotificationResponseAsync().catch(() => undefined);
    void handlePushResponse(api, response)
      .then((outcome) => {
        if (outcome.kind === 'ignored') return;
        if (outcome.kind === 'notifications') {
          router.navigate('/notifications');
          return;
        }
        if (outcome.kind === 'health') {
          router.navigate({ pathname: '/sante', params: { vue: 'documents', personne: outcome.patientId } });
          return;
        }
        if (outcome.kind === 'confirmed') Alert.alert(t.push.confirmedTitle, t.push.confirmedMessage);
        void qc.invalidateQueries({ queryKey: bookingKeys.myAppointments });
        router.navigate('/');
      })
      .catch((err: unknown) => {
        Alert.alert(t.push.confirmFailedTitle, err instanceof ApiError ? errorText(err) : t.push.confirmFailedMessage);
        router.navigate('/');
      });
  }, [api, qc, response, t]);

  return null;
}

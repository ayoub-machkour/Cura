/**
 * Profil : rappels sur ce téléphone. Après un refus, le système ne redemande plus l'autorisation :
 * on explique où la rétablir (réglages du téléphone). Les rappels par email restent envoyés.
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Linking } from 'react-native';
import { pushStatus, registerPushDevice } from '@/lib/push';
import { useApi } from '@/lib/session';
import { AppText, Badge, Button, Card } from '@/ui/components';

const KEY = ['device', 'push-status'] as const;

export function PushSettings() {
  const api = useApi();
  const qc = useQueryClient();
  const status = useQuery({ queryKey: KEY, queryFn: pushStatus });
  if (!status.data || status.data === 'unavailable') return null;
  const on = status.data === 'on';

  return (
    <Card>
      <AppText variant="label">Rappels sur ce téléphone</AppText>
      <Badge label={on ? 'Activés' : 'Désactivés'} tone={on ? 'success' : 'neutral'} />
      <AppText variant="small">
        {on
          ? 'Une notification la veille et deux heures avant chaque rendez-vous, avec un bouton pour confirmer votre présence.'
          : status.data === 'ask'
            ? 'Recevez une notification la veille et deux heures avant chaque rendez-vous. Les rappels par email continuent dans tous les cas.'
            : 'Les notifications de Cura sont bloquées sur ce téléphone. Autorisez-les dans les réglages pour recevoir les rappels.'}
      </AppText>
      {status.data === 'ask' && (
        <Button
          title="Activer les rappels"
          variant="secondary"
          onPress={() => void registerPushDevice(api).finally(() => qc.invalidateQueries({ queryKey: KEY }))}
        />
      )}
      {status.data === 'blocked' && <Button title="Ouvrir les réglages" variant="secondary" onPress={() => void Linking.openSettings()} />}
    </Card>
  );
}

/**
 * Profil : rappels sur ce téléphone. Après un refus, le système ne redemande plus l'autorisation :
 * on explique où la rétablir (réglages du téléphone). Les rappels par email restent envoyés.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Linking } from 'react-native';
import { pushStatus, registerPushDevice } from '@/lib/push';
import { useApi } from '@/lib/session';
import { useT } from '@/i18n';
import { AppText, Badge, Banner, Button, Card } from '@/ui/components';

const KEY = ['device', 'push-status'] as const;

export function PushSettings() {
  const api = useApi();
  const qc = useQueryClient();
  const t = useT();
  const status = useQuery({ queryKey: KEY, queryFn: pushStatus });
  // Retour visible : sans lui, un échec (refus, Firebase absent) donnait l'impression que rien ne se passait.
  const enable = useMutation({
    mutationFn: () => registerPushDevice(api),
    onSettled: () => qc.invalidateQueries({ queryKey: KEY }),
  });
  const failure = enable.data === 'denied' ? t.push.failedDenied : enable.data === 'unavailable' ? t.push.failedUnavailable : null;
  if (!status.data || status.data === 'unavailable') return null;
  const on = status.data === 'on';

  return (
    <Card>
      <AppText variant="label">{t.push.title}</AppText>
      <Badge label={on ? t.push.on : t.push.off} tone={on ? 'success' : 'neutral'} />
      <AppText variant="small">{on ? t.push.descOn : status.data === 'ask' ? t.push.descAsk : t.push.descBlocked}</AppText>
      {status.data === 'ask' && (
        <Button title={t.push.enable} variant="secondary" loading={enable.isPending} onPress={() => enable.mutate()} />
      )}
      {failure && <Banner message={failure} tone="warning" />}
      {status.data === 'blocked' && <Button title={t.push.openSettings} variant="secondary" onPress={() => void Linking.openSettings()} />}
    </Card>
  );
}

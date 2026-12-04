/**
 * Profil : rappels sur ce téléphone. Après un refus, le système ne redemande plus l'autorisation :
 * on explique où la rétablir (réglages du téléphone). Les rappels par email restent envoyés.
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Linking } from 'react-native';
import { pushStatus, registerPushDevice } from '@/lib/push';
import { useApi } from '@/lib/session';
import { useT } from '@/i18n';
import { AppText, Badge, Button, Card } from '@/ui/components';

const KEY = ['device', 'push-status'] as const;

export function PushSettings() {
  const api = useApi();
  const qc = useQueryClient();
  const t = useT();
  const status = useQuery({ queryKey: KEY, queryFn: pushStatus });
  if (!status.data || status.data === 'unavailable') return null;
  const on = status.data === 'on';

  return (
    <Card>
      <AppText variant="label">{t.push.title}</AppText>
      <Badge label={on ? t.push.on : t.push.off} tone={on ? 'success' : 'neutral'} />
      <AppText variant="small">{on ? t.push.descOn : status.data === 'ask' ? t.push.descAsk : t.push.descBlocked}</AppText>
      {status.data === 'ask' && (
        <Button
          title={t.push.enable}
          variant="secondary"
          onPress={() => void registerPushDevice(api).finally(() => qc.invalidateQueries({ queryKey: KEY }))}
        />
      )}
      {status.data === 'blocked' && <Button title={t.push.openSettings} variant="secondary" onPress={() => void Linking.openSettings()} />}
    </Card>
  );
}

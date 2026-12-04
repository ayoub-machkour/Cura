/**
 * Itinéraire vers le cabinet : ouvre Google Maps ou Waze (déjà installés) en mode navigation.
 * Cura ne calcule rien et ne lit jamais la position du patient : simples liens.
 */
import { directionsLinks, type GeoPoint } from '@cura/shared';
import { Alert, Linking, View } from 'react-native';
import { messages, useT } from '@/i18n';
import { Button } from '@/ui/components';
import { space } from '@/ui/theme';

export async function openExternal(url: string): Promise<void> {
  try {
    await Linking.openURL(url);
  } catch {
    Alert.alert(messages().doctorProfile.openFailed);
  }
}

export function Directions({ location, light = false }: { location: GeoPoint; light?: boolean }) {
  const t = useT().doctorProfile;
  const links = directionsLinks(location);
  return (
    <View style={{ flexDirection: 'row', gap: space.sm }}>
      <View style={{ flex: 1 }}>
        <Button
          title={t.googleMaps}
          variant={light ? 'outlineLight' : 'secondary'}
          accessibilityHint={t.directions}
          onPress={() => void openExternal(links.googleMaps)}
        />
      </View>
      <View style={{ flex: 1 }}>
        <Button
          title={t.waze}
          variant={light ? 'outlineLight' : 'secondary'}
          accessibilityHint={t.directions}
          onPress={() => void openExternal(links.waze)}
        />
      </View>
    </View>
  );
}

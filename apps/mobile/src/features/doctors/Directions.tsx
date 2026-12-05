/**
 * Itinéraire vers le cabinet : ouvre Google Maps ou Waze (déjà installés) en mode navigation.
 * Cura ne calcule rien et ne lit jamais la position du patient : simples liens.
 */
import { directionsLinks, type GeoPoint } from '@cura/shared';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Alert, Linking, Text, View } from 'react-native';
import { messages, useT } from '@/i18n';
import { Button } from '@/ui/components';
import { space, useTheme } from '@/ui/theme';

export async function openExternal(url: string): Promise<void> {
  try {
    await Linking.openURL(url);
  } catch {
    Alert.alert(messages().doctorProfile.openFailed);
  }
}

export function Directions({ location, light = false }: { location: GeoPoint; light?: boolean }) {
  const t = useT().doctorProfile;
  const { colors } = useTheme();
  const links = directionsLinks(location);
  const color = light ? colors.onHero : colors.primary;
  return (
    <View style={{ gap: space.xs }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.xs }}>
        <Ionicons name="navigate" size={16} color={color} accessible={false} />
        <Text style={{ color, fontSize: 14, fontWeight: '600' }} accessibilityRole="header">
          {t.directions}
        </Text>
      </View>
      <View style={{ flexDirection: 'row', gap: space.sm }}>
        <View style={{ flex: 1 }}>
          <Button
            title={t.googleMaps}
            icon="map-outline"
            variant={light ? 'outlineLight' : 'secondary'}
            accessibilityHint={t.directions}
            onPress={() => void openExternal(links.googleMaps)}
          />
        </View>
        <View style={{ flex: 1 }}>
          <Button
            title={t.waze}
            icon="car-outline"
            variant={light ? 'outlineLight' : 'secondary'}
            accessibilityHint={t.directions}
            onPress={() => void openExternal(links.waze)}
          />
        </View>
      </View>
    </View>
  );
}

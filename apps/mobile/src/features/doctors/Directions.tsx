/**
 * Itinéraire vers le cabinet : un seul bouton, et c'est le téléphone qui propose les applications de
 * navigation réellement installées (Google Maps, Waze, autre), au lieu d'imposer l'une d'elles.
 *  - Android : lien « geo: », le système ouvre le choix des applications (ou celle choisie par défaut) ;
 *  - iPhone : petit menu Plans, Google Maps, Waze (liens universels : l'application si elle est là, sinon le site).
 * Cura ne calcule rien et ne lit jamais la position du patient : simples liens.
 */
import { directionsLinks, type GeoPoint } from '@cura/shared';
import { ActionSheetIOS, Alert, Linking, Platform } from 'react-native';
import { messages, useT } from '@/i18n';
import { Button } from '@/ui/components';

export async function openExternal(url: string): Promise<void> {
  try {
    await Linking.openURL(url);
  } catch {
    Alert.alert(messages().doctorProfile.openFailed);
  }
}

const coords = (p: GeoPoint) => `${p.latitude.toFixed(6)},${p.longitude.toFixed(6)}`;

/** « geo: » avec le point et son nom : compris par Google Maps, Waze, Maps.me, OsmAnd… */
export const geoUri = (p: GeoPoint, label: string) => `geo:${coords(p)}?q=${coords(p)}(${encodeURIComponent(label)})`;

export async function openDirections(location: GeoPoint, label: string): Promise<void> {
  const t = messages().doctorProfile;
  const links = directionsLinks(location);
  if (Platform.OS === 'android') {
    try {
      await Linking.openURL(geoUri(location, label));
    } catch {
      // Aucune application de cartes : Google Maps dans le navigateur.
      await openExternal(links.googleMaps);
    }
    return;
  }
  if (Platform.OS === 'ios') {
    const choices = [
      { title: t.appleMaps, url: `https://maps.apple.com/?daddr=${coords(location)}` },
      { title: t.googleMaps, url: links.googleMaps },
      { title: t.waze, url: links.waze },
    ];
    ActionSheetIOS.showActionSheetWithOptions(
      { title: t.directions, options: [...choices.map((c) => c.title), messages().common.cancel], cancelButtonIndex: choices.length },
      (index) => {
        const choice = choices[index];
        if (choice) void openExternal(choice.url);
      },
    );
    return;
  }
  await openExternal(links.googleMaps);
}

export function Directions({ location, label, light = false }: { location: GeoPoint; label: string; light?: boolean }) {
  const t = useT().doctorProfile;
  return (
    <Button
      title={t.directions}
      icon="navigate-outline"
      variant={light ? 'outlineLight' : 'secondary'}
      accessibilityHint={t.directionsHint}
      onPress={() => void openDirections(location, label)}
    />
  );
}

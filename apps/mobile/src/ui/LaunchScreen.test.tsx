import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import * as SplashScreen from 'expo-splash-screen';
import { AccessibilityInfo } from 'react-native';
import { LaunchScreen } from './LaunchScreen';

const Splash = SplashScreen as jest.Mocked<typeof SplashScreen>;

describe('écran de lancement', () => {
  it('prend le relais de l’écran natif, reste en place tant que la session s’ouvre, puis disparaît', async () => {
    jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false);
    const { rerender } = await render(<LaunchScreen ready={false} />);
    // Purement décoratif : invisible pour les lecteurs d'écran.
    expect(screen.queryByText('Cura')).toBeNull();
    // La vue de l'écran de lancement elle-même (« layout » ne remonte pas l'arbre).
    let overlay = screen.getByText('Cura', { includeHiddenElements: true }).parent;
    while (overlay && overlay.props.pointerEvents !== 'none') overlay = overlay.parent;
    await fireEvent(overlay!, 'layout', { nativeEvent: { layout: { width: 390, height: 844, x: 0, y: 0 } } });
    expect(Splash.hide).toHaveBeenCalled();

    await rerender(<LaunchScreen ready />);
    await waitFor(() => expect(screen.queryByText('Cura', { includeHiddenElements: true })).toBeNull(), { timeout: 4000 });
  });

  it('« réduire les animations » : simple fondu', async () => {
    jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
    await render(<LaunchScreen ready />);
    await waitFor(() => expect(screen.queryByText('Cura', { includeHiddenElements: true })).toBeNull(), { timeout: 1000 });
  });
});

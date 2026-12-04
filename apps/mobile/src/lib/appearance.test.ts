import * as SecureStore from 'expo-secure-store';
import { Appearance } from 'react-native';
import { restoreAppearance, setAppearance } from './appearance';

jest.mock('expo-secure-store', () => {
  const store = new Map<string, string>();
  return {
    getItemAsync: jest.fn(async (k: string) => store.get(k) ?? null),
    setItemAsync: jest.fn(async (k: string, v: string) => void store.set(k, v)),
  };
});

describe('apparence', () => {
  const setColorScheme = jest.spyOn(Appearance, 'setColorScheme').mockImplementation(() => undefined);
  beforeEach(() => setColorScheme.mockClear());

  it('applique et enregistre le choix ; « Système » rend la main au téléphone', async () => {
    await setAppearance('dark');
    expect(setColorScheme).toHaveBeenLastCalledWith('dark');
    expect(SecureStore.setItemAsync).toHaveBeenLastCalledWith('cura.appearance', 'dark');

    await setAppearance('system');
    expect(setColorScheme).toHaveBeenLastCalledWith('unspecified');
  });

  it('reprend le choix enregistré au lancement, et ignore une valeur inconnue', async () => {
    await SecureStore.setItemAsync('cura.appearance', 'light');
    await restoreAppearance();
    expect(setColorScheme).toHaveBeenLastCalledWith('light');

    setColorScheme.mockClear();
    await SecureStore.setItemAsync('cura.appearance', 'sepia');
    await restoreAppearance();
    expect(setColorScheme).not.toHaveBeenCalled();
  });
});

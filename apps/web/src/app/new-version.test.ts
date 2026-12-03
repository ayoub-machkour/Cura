import { describe, expect, it, vi } from 'vitest';
import { isStaleChunkError, reloadOnceForNewVersion } from './new-version';

describe('nouvelle version déployée pendant que la page est ouverte', () => {
  it('reconnaît l’erreur de fichier disparu (Chrome, Firefox, Safari)', () => {
    expect(isStaleChunkError(new TypeError('Failed to fetch dynamically imported module: http://x/assets/AgendaPage-1.js'))).toBe(true);
    expect(isStaleChunkError(new TypeError('error loading dynamically imported module'))).toBe(true);
    expect(isStaleChunkError(new TypeError('Importing a module script failed.'))).toBe(true);
    expect(isStaleChunkError(new Error('Cannot read properties of undefined'))).toBe(false);
  });

  it('recharge une seule fois : pas de boucle si le problème persiste', () => {
    const store = new Map<string, string>();
    const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
    const reload = vi.fn();
    expect(reloadOnceForNewVersion(storage, reload)).toBe(true);
    expect(reloadOnceForNewVersion(storage, reload)).toBe(false);
    expect(reload).toHaveBeenCalledOnce();
  });
});

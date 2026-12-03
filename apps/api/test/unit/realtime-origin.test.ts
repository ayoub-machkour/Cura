import { describe, expect, it } from 'vitest';
import { originAllowed } from '../../src/modules/realtime/realtime.gateway';

const allowed = new Set(['https://cabinet.example.ma', 'http://localhost:5173']);

describe('origine du temps réel (anti détournement de WebSocket)', () => {
  it.each([
    [undefined, '192.168.1.6:8080', true, 'client natif sans Origin'],
    ['https://cabinet.example.ma', 'api.internal', true, 'site du cabinet (liste blanche)'],
    ['http://192.168.1.6:8080', '192.168.1.6:8080', true, 'appli Android : le serveur lui-même'],
    ['http://192.168.1.105:8080', '192.168.1.105:8080', true, 'adresse du PC changée : toujours acceptée'],
    ['https://cabinet.example.ma', 'CABINET.example.ma', true, 'casse de l’hôte ignorée'],
    ['https://evil.example', 'cabinet.example.ma', false, 'site tiers'],
    ['http://192.168.1.6:9999', '192.168.1.6:8080', false, 'même machine, autre port : autre site'],
    ['http://192.168.1.6:8080', undefined, false, 'hôte inconnu'],
    ['null', '192.168.1.6:8080', false, 'Origin « null » (iframe sandbox, fichier local)'],
  ] as [string | undefined, string | undefined, boolean, string][])('%s vers %s → %s (%s)', (origin, host, expected) => {
    expect(originAllowed(origin, host, allowed)).toBe(expected);
  });
});

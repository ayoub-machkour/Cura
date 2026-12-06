/**
 * Son discret des alertes, synthétisé (Web Audio) : aucun fichier à charger ni à mettre en cache.
 * Deux notes montantes pour une réservation, descendantes pour une annulation : on distingue
 * les deux à l'oreille sans regarder l'écran.
 *
 * Les navigateurs n'autorisent le son qu'après une interaction avec la page (clic, touche) :
 * c'est toujours le cas au cabinet (connexion), sinon l'alerte reste simplement silencieuse.
 */
export type ChimeKind = 'booked' | 'cancelled' | 'team' | 'intercom';

const NOTES: Record<ChimeKind, readonly number[]> = {
  booked: [659.25, 987.77], // mi5 → si5
  cancelled: [783.99, 523.25], // sol5 → do5
  team: [698.46], // fa5 seul : simple information d'équipe
  intercom: [880, 880, 1046.5], // la5 la5 do6 : on vous appelle
};
const NOTE_S = 0.16;
const VOLUME = 0.12;

let context: AudioContext | null = null;

function audio(): AudioContext | null {
  if (typeof window === 'undefined' || typeof window.AudioContext !== 'function') return null;
  context ??= new window.AudioContext();
  return context;
}

export function playChime(kind: ChimeKind): void {
  try {
    const ctx = audio();
    if (!ctx) return;
    if (ctx.state === 'suspended') void ctx.resume().catch(() => undefined);
    NOTES[kind].forEach((frequency, i) => {
      const start = ctx.currentTime + i * NOTE_S;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = frequency;
      // Attaque et extinction douces : pas de « clic » audible.
      gain.gain.setValueAtTime(0, start);
      gain.gain.linearRampToValueAtTime(VOLUME, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + NOTE_S * 2);
      osc.connect(gain).connect(ctx.destination);
      osc.start(start);
      osc.stop(start + NOTE_S * 2);
    });
  } catch {
    // Son indisponible (navigateur, politique d'autoplay) : l'alerte visuelle suffit.
  }
}

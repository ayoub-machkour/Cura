import { z } from 'zod';
// Seule la locale française est embarquée (`z.locales` contient toutes les langues).
import fr from 'zod/v4/locales/fr.js';

/** Messages Zod par défaut en français (les messages métier des schémas partagés le sont déjà). */
z.config(fr());

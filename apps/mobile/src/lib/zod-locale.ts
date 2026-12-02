import { z } from 'zod';
// Seule la locale française est embarquée.
// Version CommonJS : chargeable par Metro (application) comme par Jest (tests).
import fr from 'zod/v4/locales/fr.cjs';

/** Messages Zod par défaut en français (les messages métier des schémas partagés le sont déjà). */
z.config(fr());

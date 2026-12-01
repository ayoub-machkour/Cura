import { z } from 'zod';

/** Messages Zod par défaut en français (les messages métier des schémas partagés le sont déjà). */
z.config(z.locales.fr());

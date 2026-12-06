/**
 * Modules natifs ajoutés après la première version de l'application : chargés à la demande, pour qu'une
 * application installée avant leur ajout ne plante pas (elle prend le repli prévu). null si absent.
 * Isolés ici pour être remplacés dans les tests (Jest ne charge pas les imports dynamiques).
 */
export const loadIntentLauncher = () => import('expo-intent-launcher').catch(() => null);

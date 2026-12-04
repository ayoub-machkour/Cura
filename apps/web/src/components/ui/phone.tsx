import { formatPhone } from '@cura/shared';

/**
 * Numéro de téléphone toujours lu de gauche à droite, même dans une page en arabe : sans cela,
 * « +212 6 12 34 56 78 » s'affiche à l'envers (blocs de chiffres inversés, « + » à la fin).
 */
export function PhoneNumber({ value, className }: { value: string; className?: string }) {
  return (
    <bdi dir="ltr" className={className}>
      {formatPhone(value)}
    </bdi>
  );
}

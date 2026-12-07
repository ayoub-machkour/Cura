/** Adresse imprimée dans le QR code : la page publique de vérification de ce cabinet. */
export const verificationUrl = (code: string) => `${window.location.origin}/verifier/${code}`;

/** « cabinet.ma/verifier » : ce qu'on lit sous le QR code, pour taper l'adresse à la main. */
export const verificationSite = () => `${window.location.host}/verifier`;

/**
 * Page publique lue par une pharmacie, un employeur ou une assurance (au Maroc, en français) :
 * elle dit si le papier présenté a bien été délivré par le cabinet, sans rien de médical.
 */
export const verifyText = {
  title: 'Vérifier un document médical',
  intro:
    'Ordonnance, arrêt de travail, certificat ou lettre : scannez le QR code imprimé en bas du document, ou saisissez le code écrit à côté.',
  code: 'Code imprimé sous le QR code',
  codeHint: '16 caractères, par exemple ABCD-EFGH-JKMN-PQRS',
  submit: 'Vérifier ce document',
  another: 'Vérifier un autre document',
  checking: 'Vérification…',
  validTitle: 'Document authentique',
  valid: 'Ce document a bien été délivré par ce cabinet et n’a pas été annulé.',
  cancelledTitle: 'Document annulé',
  cancelled: (date: string) => `Le médecin a annulé ce document le ${date}. Il ne doit plus être accepté.`,
  unknownTitle: 'Aucun document ne correspond à ce code',
  unknown:
    'Vérifiez le code saisi. S’il est recopié sans erreur, ce papier n’a pas été délivré par ce cabinet : ne l’acceptez pas sans contacter le cabinet.',
  badCode: 'Ce code n’a pas le bon format : 16 caractères, chiffres et lettres.',
  kind: 'Type',
  issuedOn: 'Date du document',
  doctor: 'Médecin',
  order: (n: string) => `Ordre des médecins n° ${n}`,
  replacement: (name: string) => `Signé par le Dr ${name}, médecin remplaçant`,
  patient: 'Patient (initiales)',
  lines: 'Médicaments prescrits',
  lineCount: (n: number) => (n === 1 ? '1 ligne' : `${n} lignes`),
  compare:
    'Comparez avec le papier : le type, la date, le médecin, les initiales et le nombre de lignes doivent correspondre. Une ligne ajoutée à la main se repère ainsi. Le contenu médical n’est jamais affiché ici.',
};

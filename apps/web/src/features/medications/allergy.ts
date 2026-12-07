/**
 * Alerte « allergie connue » pendant la rédaction de l'ordonnance.
 *
 * Les allergies du dossier sont du texte libre (« Pénicilline », « Augmentin », « AINS »,
 * « aspirine, choc en 2019 »). On les compare au médicament de la ligne de trois façons :
 * 1. le même principe actif ou le même nom commercial ;
 * 2. la même famille (pénicillines, céphalosporines, AINS, sulfamides…) ;
 * 3. une allergie croisée connue (pénicilline → céphalosporine, rare mais possible).
 *
 * C'est une aide : elle ne remplace pas la vérification du médecin et ne bloque rien.
 */
import { activeIngredients, findMedication, type Medication, type MedicationCatalog, normalizeDrugText } from './catalog';

interface DrugClass {
  id: string;
  /** « une pénicilline », pour la phrase d'alerte. */
  member: string;
  /** Mots qui, dans l'allergie notée, désignent la famille entière (début de mot). */
  aliases: string[];
  /** Le principe actif (normalisé) appartient-il à la famille ? */
  has: (ingredient: string) => boolean;
}

const among =
  (...names: string[]) =>
  (i: string) =>
    names.some((n) => i === n || i.startsWith(`${n} `));

const CLASSES: DrugClass[] = [
  {
    id: 'penicillin',
    member: 'une pénicilline',
    aliases: ['PENICILLINE', 'BETALACTAMINE', 'BETA LACTAMINE'],
    has: (i) => /CILLINE\b/.test(i),
  },
  {
    id: 'cephalosporin',
    member: 'une céphalosporine',
    aliases: ['CEPHALOSPORINE'],
    has: (i) => /^(CEF|CEPH)/.test(i),
  },
  {
    id: 'nsaid',
    member: 'un anti-inflammatoire (AINS)',
    aliases: ['AINS', 'ANTI INFLAMMATOIRE', 'ANTIINFLAMMATOIRE', 'ASPIRINE'],
    has: among(
      'ACIDE ACETYLSALICYLIQUE',
      'ACETYLSALICYLATE DE LYSINE',
      'IBUPROFENE',
      'KETOPROFENE',
      'DEXKETOPROFENE',
      'FLURBIPROFENE',
      'NAPROXENE',
      'DICLOFENAC',
      'ACECLOFENAC',
      'PIROXICAM',
      'MELOXICAM',
      'TENOXICAM',
      'LORNOXICAM',
      'CELECOXIB',
      'ETORICOXIB',
      'INDOMETACINE',
      'ACIDE MEFENAMIQUE',
      'ACIDE NIFLUMIQUE',
      'ACIDE TIAPROFENIQUE',
      'NIMESULIDE',
      'KETOROLAC',
      'ETODOLAC',
      'SULINDAC',
    ),
  },
  {
    id: 'sulfonamide',
    member: 'un sulfamide antibiotique',
    aliases: ['SULFAMIDE', 'SULFA', 'COTRIMOXAZOLE', 'BACTRIM'],
    has: (i) => /^SULFA(METHOXAZOLE|DIAZINE|SALAZINE|GUANIDINE|CETAMIDE|DOXINE)/.test(i),
  },
  {
    id: 'macrolide',
    member: 'un macrolide',
    aliases: ['MACROLIDE'],
    has: among('AZITHROMYCINE', 'CLARITHROMYCINE', 'ERYTHROMYCINE', 'SPIRAMYCINE', 'ROXITHROMYCINE', 'JOSAMYCINE'),
  },
  {
    id: 'quinolone',
    member: 'une quinolone',
    aliases: ['QUINOLONE', 'FLUOROQUINOLONE'],
    has: (i) => /FLOXACINE\b/.test(i) || i.startsWith('ACIDE NALIDIXIQUE') || i.startsWith('ACIDE PIPEMIDIQUE'),
  },
  {
    id: 'tetracycline',
    member: 'une cycline',
    aliases: ['CYCLINE', 'TETRACYCLINE'],
    has: (i) => /CYCLINE\b/.test(i),
  },
  {
    id: 'aminoglycoside',
    member: 'un aminoside',
    aliases: ['AMINOSIDE'],
    has: among('GENTAMICINE', 'AMIKACINE', 'TOBRAMYCINE', 'NEOMYCINE', 'STREPTOMYCINE', 'NETILMICINE', 'FRAMYCETINE'),
  },
  {
    id: 'iodine',
    member: 'un produit iodé',
    aliases: ['IODE', 'PRODUIT DE CONTRASTE', 'BETADINE'],
    has: (i) => /\bIOD/.test(i) || i.startsWith('POVIDONE'),
  },
];

/** Allergies croisées connues : allergique à la première famille → prudence avec la seconde. */
const CROSS: { from: string; to: string; note: string }[] = [
  { from: 'penicillin', to: 'cephalosporin', note: 'allergie croisée possible avec les pénicillines (rare)' },
];

/** Mots d'une allergie notée qui ne désignent pas un produit. */
const STOP = new Set([
  'ALLERGIE',
  'ALLERGIES',
  'ALLERGIQUE',
  'INTOLERANCE',
  'REACTION',
  'SEVERE',
  'GRAVE',
  'LEGERE',
  'CHOC',
  'ANAPHYLACTIQUE',
  'OEDEME',
  'QUINCKE',
  'URTICAIRE',
  'ERUPTION',
  'CUTANEE',
  'BOUTONS',
  'DEPUIS',
  'ENFANCE',
  'CONNUE',
  'NOTEE',
  'TOUS',
  'TOUTES',
  'AVEC',
  'SANS',
  'FAMILLE',
  'CLASSE',
  'MEDICAMENT',
  'MEDICAMENTS',
  'PRODUIT',
  'PRODUITS',
  'ACIDE',
  // « Anti-inflammatoires » : la famille est reconnue par son nom entier (CLASSES), pas par « anti ».
  'ANTI',
]);

export interface AllergyAlert {
  /** L'allergie telle qu'elle est notée au dossier. */
  allergy: string;
  /** Pourquoi : « AUGMENTIN contient de l'amoxicilline, une pénicilline ». */
  reason: string;
}

const words = (s: string) => s.split(' ').filter((w) => w.length >= 4 && !STOP.has(w) && !/^\d/.test(w));
const startsWord = (hay: string, needle: string) => ` ${hay} `.includes(` ${needle}`);
const lower = (s: string) => s.toLowerCase();

/** Familles et principes actifs désignés par une allergie notée (y compris par nom commercial). */
function allergen(label: string, catalog: MedicationCatalog | null) {
  const text = normalizeDrugText(label);
  const ingredients = new Set<string>();
  for (const w of words(text)) {
    if (!catalog) continue;
    catalog.index.forEach(({ name }, i) => {
      if (name === w || name.startsWith(`${w} `)) for (const ing of activeIngredients(catalog.items[i]!)) ingredients.add(ing);
    });
  }
  const classes = new Set(
    CLASSES.filter((c) => c.aliases.some((a) => startsWord(text, a)) || [...ingredients].some((ing) => c.has(ing))).map((c) => c.id),
  );
  // Un principe actif écrit en toutes lettres (« amoxicilline ») désigne aussi sa famille.
  for (const c of CLASSES) if (words(text).some((w) => c.has(w))) classes.add(c.id);
  return { text, ingredients, classes };
}

/**
 * Alertes pour une ligne d'ordonnance. `medication` est le texte de la ligne ; `known` le
 * médicament choisi dans la liste quand il y en a un (sinon on le retrouve depuis le texte).
 */
export function allergyAlerts(
  medication: string,
  allergies: readonly string[],
  catalog: MedicationCatalog | null,
  known?: Medication | null,
): AllergyAlert[] {
  const text = normalizeDrugText(medication);
  if (!text || allergies.length === 0) return [];
  const drug = known ?? (catalog ? findMedication(catalog, medication) : null);
  const ingredients = drug ? activeIngredients(drug) : [];
  const shown = drug?.name ?? medication.trim();
  const alerts: AllergyAlert[] = [];

  for (const label of allergies) {
    const a = allergen(label, catalog);
    // 1. Même produit : nom commercial ou principe actif écrit dans l'allergie.
    const same =
      ingredients.find((ing) => a.ingredients.has(ing) || words(a.text).some((w) => startsWord(ing, w))) ??
      (words(a.text).some((w) => startsWord(text, w)) ? '' : undefined);
    if (same !== undefined) {
      alerts.push({ allergy: label, reason: same ? `${shown} contient ${lower(same)}` : `${shown} correspond à cette allergie` });
      continue;
    }
    // 2. Même famille.
    const family = CLASSES.find((c) => a.classes.has(c.id) && ingredients.some((ing) => c.has(ing)));
    if (family) {
      const ing = ingredients.find((i) => family.has(i))!;
      alerts.push({ allergy: label, reason: `${shown} contient ${lower(ing)}, ${family.member}` });
      continue;
    }
    // 3. Allergie croisée.
    const cross = CROSS.find((x) => a.classes.has(x.from) && ingredients.some((ing) => CLASSES.find((c) => c.id === x.to)!.has(ing)));
    if (cross) {
      const to = CLASSES.find((c) => c.id === cross.to)!;
      const ing = ingredients.find((i) => to.has(i))!;
      alerts.push({ allergy: label, reason: `${shown} contient ${lower(ing)}, ${to.member} : ${cross.note}` });
    }
  }
  return alerts;
}

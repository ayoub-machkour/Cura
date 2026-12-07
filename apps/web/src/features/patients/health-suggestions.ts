/**
 * Suggestions pour écrire le profil santé (allergies, antécédents, opérations, vaccins) :
 * listes courtes des cas fréquents en consultation de médecine générale au Maroc, en français
 * médical courant. Une aide à la saisie : le texte libre reste toujours possible.
 *
 * Les traitements réguliers viennent de la liste des médicaments (CNOPS), les allergies
 * aussi pour les substances, en plus de la liste ci-dessous. Les intitulés des allergies
 * médicamenteuses sont choisis pour être reconnus par l'alerte de l'ordonnance (allergy.ts).
 */
import type { HealthEntryKind } from '@cura/shared';
import { type MedicationCatalog, normalizeDrugText } from '@/features/medications/catalog';

export interface HealthSuggestion {
  label: string;
  /** Rubrique affichée sous l'intitulé (« Médicament », « Aliment »…). */
  group: string;
}

/** [intitulé, autres mots qui le retrouvent (abréviations, noms courants)] */
type Entry = readonly [label: string, also?: string];
type Groups = readonly (readonly [group: string, entries: readonly Entry[]])[];

const ALLERGIES: Groups = [
  [
    'Médicament',
    [
      ['Pénicillines', 'amoxicilline augmentin bêtalactamines'],
      ['Céphalosporines', 'céfixime ceftriaxone'],
      ['Aspirine'],
      ['Anti-inflammatoires (AINS)', 'ibuprofène diclofénac kétoprofène'],
      ['Sulfamides (Bactrim)', 'cotrimoxazole'],
      ['Macrolides', 'azithromycine clarithromycine'],
      ['Quinolones', 'ciprofloxacine lévofloxacine'],
      ['Cyclines', 'doxycycline'],
      ['Aminosides', 'gentamicine amikacine'],
      ['Produits de contraste iodés', 'iode scanner radiologie'],
      ['Povidone iodée (Bétadine)', 'iode antiseptique'],
      ['Chlorhexidine', 'antiseptique'],
      ['Paracétamol'],
      ['Codéine'],
      ['Morphine', 'opioïde'],
      ['Tramadol', 'opioïde'],
      ['Anesthésiques locaux (lidocaïne)', 'xylocaïne dentiste'],
      ['Curares (anesthésie générale)'],
      ['Héparine'],
      ['Carbamazépine'],
      ['Allopurinol'],
    ],
  ],
  [
    'Aliment',
    [
      ['Arachide', 'cacahuète'],
      ['Fruits à coque', 'amande noix noisette pistache cajou'],
      ['Lait de vache', 'protéines de lait'],
      ['Œuf', 'oeuf'],
      ['Poisson'],
      ['Crustacés et fruits de mer', 'crevette'],
      ['Blé (gluten)'],
      ['Soja'],
      ['Sésame'],
      ['Fraise'],
      ['Kiwi'],
    ],
  ],
  [
    'Environnement',
    [
      ['Acariens', 'poussière'],
      ['Pollens de graminées', 'rhume des foins'],
      ["Pollen d'olivier"],
      ['Pollens de cyprès'],
      ['Poils de chat'],
      ['Poils de chien'],
      ['Moisissures'],
      ['Blattes (cafards)'],
    ],
  ],
  [
    'Autre',
    [
      ['Latex', 'gants'],
      ["Venin d'abeille", 'piqûre'],
      ['Venin de guêpe', 'piqûre'],
      ['Nickel (bijoux, boucles)', 'métal'],
      ['Parfums'],
      ['Henné noir (PPD)', 'teinture'],
    ],
  ],
];

const CONDITIONS: Groups = [
  [
    'Cœur et vaisseaux',
    [
      ['Hypertension artérielle', 'HTA tension'],
      ['Insuffisance cardiaque', 'cœur'],
      ['Infarctus du myocarde', 'crise cardiaque coronaire'],
      ['Angine de poitrine (angor)', 'coronaire'],
      ['Fibrillation auriculaire', 'arythmie ACFA FA'],
      ['Rhumatisme articulaire aigu (RAA)', 'valvulopathie'],
      ['Valvulopathie', 'valve mitrale aortique'],
      ['Phlébite (thrombose veineuse)', 'TVP'],
      ['Embolie pulmonaire'],
      ['Artériopathie des membres inférieurs', 'AOMI artérite'],
      ['Hypercholestérolémie', 'cholestérol dyslipidémie'],
      ['Hypertriglycéridémie', 'triglycérides dyslipidémie'],
    ],
  ],
  [
    'Hormones et métabolisme',
    [
      ['Diabète de type 2', 'DT2 sucre'],
      ['Diabète de type 1', 'DT1 insuline sucre'],
      ['Diabète gestationnel', 'grossesse sucre'],
      ['Hypothyroïdie', 'thyroïde Hashimoto'],
      ['Hyperthyroïdie', 'thyroïde Basedow'],
      ['Goitre', 'thyroïde nodule'],
      ['Obésité'],
      ['Goutte', 'acide urique'],
      ['Syndrome des ovaires polykystiques', 'SOPK'],
    ],
  ],
  [
    'Poumons',
    [
      ['Asthme'],
      ['BPCO (bronchopneumopathie chronique obstructive)', 'bronchite chronique'],
      ['Tuberculose pulmonaire', 'TB BK'],
      ['Tuberculose (autre localisation)', 'TB ganglionnaire'],
      ['Rhinite allergique'],
      ['Apnée du sommeil', 'SAOS ronflement'],
      ['Sinusite chronique'],
    ],
  ],
  [
    'Digestif et foie',
    [
      ['Reflux gastro-œsophagien', 'RGO brûlures'],
      ['Ulcère gastrique ou duodénal', 'estomac'],
      ['Gastrite chronique', 'Helicobacter estomac'],
      ['Maladie cœliaque', 'gluten'],
      ['Maladie de Crohn', 'MICI'],
      ['Rectocolite hémorragique', 'RCH MICI'],
      ["Syndrome de l'intestin irritable", 'colopathie côlon'],
      ['Hépatite B chronique', 'VHB foie'],
      ['Hépatite C', 'VHC foie'],
      ['Cirrhose', 'foie'],
      ['Stéatose hépatique', 'foie gras NASH'],
      ['Calculs biliaires', 'lithiase vésicule'],
      ['Hémorroïdes'],
    ],
  ],
  [
    'Reins et voies urinaires',
    [
      ['Insuffisance rénale chronique', 'IRC rein dialyse'],
      ['Calculs rénaux', 'lithiase colique néphrétique'],
      ['Infections urinaires à répétition', 'cystite'],
      ['Hypertrophie bénigne de la prostate', 'HBP adénome'],
    ],
  ],
  [
    'Système nerveux',
    [
      ['Épilepsie', 'convulsions'],
      ['Migraine'],
      ['AVC (accident vasculaire cérébral)', 'attaque cérébrale'],
      ['AIT (accident ischémique transitoire)'],
      ['Maladie de Parkinson'],
      ["Maladie d'Alzheimer", 'démence mémoire'],
      ['Sclérose en plaques', 'SEP'],
      ['Neuropathie périphérique'],
    ],
  ],
  [
    'Santé mentale',
    [
      ['Dépression'],
      ['Trouble anxieux', 'anxiété angoisse'],
      ['Trouble bipolaire'],
      ['Schizophrénie'],
      ['Insomnie chronique', 'sommeil'],
      ["Trouble du déficit de l'attention (TDAH)"],
    ],
  ],
  [
    'Os, articulations et muscles',
    [
      ['Arthrose'],
      ['Polyarthrite rhumatoïde', 'PR'],
      ['Spondylarthrite ankylosante'],
      ['Lupus'],
      ['Lombalgie chronique', 'dos'],
      ['Hernie discale', 'sciatique'],
      ['Ostéoporose'],
      ['Fibromyalgie'],
    ],
  ],
  [
    'Sang',
    [
      ['Anémie ferriprive', 'fer'],
      ['Thalassémie'],
      ['Drépanocytose'],
      ['Déficit en G6PD', 'favisme fèves'],
      ['Hémophilie'],
      ['Trouble de la coagulation'],
    ],
  ],
  [
    'Peau, yeux, oreilles',
    [
      ['Eczéma (dermatite atopique)'],
      ['Psoriasis'],
      ['Vitiligo'],
      ['Glaucome', 'œil tension oculaire'],
      ['Cataracte', 'œil'],
      ['Surdité', 'audition'],
    ],
  ],
  ['Femme', [['Endométriose'], ['Fibrome utérin', 'myome'], ['Prééclampsie', 'grossesse tension']]],
  ['Infections', [['VIH', 'sida'], ['Brucellose']]],
  [
    'Cancer',
    [
      ['Cancer du sein'],
      ['Cancer du côlon ou du rectum', 'colorectal'],
      ['Cancer de la prostate'],
      ['Cancer du poumon'],
      ['Cancer de la thyroïde'],
      ["Cancer du col de l'utérus"],
      ["Cancer de l'estomac"],
      ['Cancer de la vessie'],
      ['Lymphome'],
      ['Leucémie'],
    ],
  ],
];

const FAMILY: Groups = [
  [
    'Cœur et vaisseaux',
    [
      ['Hypertension artérielle', 'HTA tension'],
      ['Infarctus ou maladie coronaire', 'crise cardiaque angine de poitrine'],
      ['Mort subite', 'décès brutal'],
      ['AVC (accident vasculaire cérébral)', 'attaque cérébrale'],
      ['Hypercholestérolémie', 'cholestérol'],
      ['Phlébite ou embolie pulmonaire', 'thrombose'],
    ],
  ],
  ['Hormones et métabolisme', [['Diabète', 'sucre'], ['Maladie de la thyroïde', 'goitre'], ['Obésité']]],
  [
    'Cancer',
    [
      ['Cancer du sein'],
      ["Cancer de l'ovaire"],
      ['Cancer du côlon ou du rectum', 'colorectal'],
      ['Cancer de la prostate'],
      ['Cancer du poumon'],
      ["Cancer de l'estomac"],
      ['Cancer (autre)'],
    ],
  ],
  [
    'Système nerveux et santé mentale',
    [
      ["Maladie d'Alzheimer", 'démence mémoire'],
      ['Maladie de Parkinson'],
      ['Épilepsie'],
      ['Dépression'],
      ['Trouble bipolaire'],
      ['Schizophrénie'],
    ],
  ],
  [
    'Maladie héréditaire',
    [['Thalassémie'], ['Drépanocytose'], ['Déficit en G6PD', 'favisme'], ['Hémophilie'], ['Polykystose rénale', 'rein'], ['Surdité']],
  ],
  ['Autre', [['Asthme'], ['Allergies'], ['Glaucome', 'œil'], ['Maladie cœliaque', 'gluten'], ['Ostéoporose'], ['Tuberculose']]],
];

const SURGERIES: Groups = [
  [
    'Ventre',
    [
      ['Appendicectomie', 'appendicite'],
      ['Cholécystectomie (ablation de la vésicule)', 'calculs biliaires'],
      ['Cure de hernie inguinale', 'aine'],
      ['Cure de hernie ombilicale', 'nombril'],
      ["Sleeve ou bypass (chirurgie de l'obésité)", 'gastrectomie'],
      ['Colectomie', 'côlon intestin'],
      ['Hémorroïdectomie', 'hémorroïdes'],
      ['Fistule anale'],
      ['Kyste pilonidal (sacro-coccygien)'],
      ['Splénectomie (ablation de la rate)'],
    ],
  ],
  [
    'Femme',
    [
      ['Césarienne', 'accouchement'],
      ['Hystérectomie', 'utérus'],
      ['Myomectomie', 'fibrome'],
      ['Kystectomie ovarienne', 'ovaire kyste'],
      ['Ligature des trompes'],
      ['Curetage ou aspiration utérine', 'fausse couche'],
      ['Mastectomie', 'sein'],
      ['Tumorectomie du sein', 'sein'],
    ],
  ],
  [
    'Homme et voies urinaires',
    [
      ['Circoncision'],
      ['Résection de prostate', 'RTUP adénome'],
      ['Prostatectomie'],
      ["Cure d'hydrocèle"],
      ['Cure de varicocèle'],
      ['Ablation de calcul rénal', 'lithotritie urétéroscopie'],
      ['Néphrectomie', 'rein'],
      ['Greffe de rein', 'transplantation'],
    ],
  ],
  [
    'ORL, cou, yeux',
    [
      ['Amygdalectomie', 'amygdales'],
      ['Adénoïdectomie (végétations)'],
      ['Aérateurs transtympaniques (yoyos)', 'oreille'],
      ['Septoplastie (cloison nasale)', 'nez'],
      ['Thyroïdectomie', 'thyroïde'],
      ['Chirurgie de la cataracte', 'œil'],
      ['Chirurgie réfractive (laser)', 'myopie LASIK œil'],
      ['Extraction des dents de sagesse', 'dentiste'],
    ],
  ],
  [
    'Os et articulations',
    [
      ['Prothèse totale de hanche', 'PTH'],
      ['Prothèse totale de genou', 'PTG'],
      ['Fracture opérée (plaque, vis, broches)', 'ostéosynthèse'],
      ['Arthroscopie du genou (ménisque, ligament croisé)', 'LCA'],
      ['Opération du canal carpien', 'poignet main'],
      ['Opération de hernie discale', 'discectomie dos'],
      ['Hallux valgus', 'oignon pied'],
    ],
  ],
  [
    'Cœur et vaisseaux',
    [
      ['Angioplastie coronaire (stent)', 'ressort'],
      ['Pontage coronarien', 'cœur'],
      ['Remplacement de valve cardiaque', 'cœur valve'],
      ['Pose de pacemaker (stimulateur cardiaque)'],
      ['Chirurgie des varices', 'veines'],
    ],
  ],
];

const VACCINES: Groups = [
  [
    'Enfant (programme national)',
    [
      ['BCG (tuberculose)'],
      ['Hépatite B'],
      ['Polio oral (VPO)', 'poliomyélite'],
      ['Polio injectable (VPI)', 'poliomyélite'],
      ['Pentavalent (diphtérie, tétanos, coqueluche, Hib, hépatite B)', 'DTC'],
      ['Pneumocoque', 'pneumonie'],
      ['Rotavirus', 'diarrhée'],
      ['Rougeole et rubéole (RR)'],
      ['Rappel diphtérie, tétanos, coqueluche (DTC)'],
      ['Papillomavirus (HPV)', 'col utérus'],
    ],
  ],
  [
    'Adulte et voyage',
    [
      ['Tétanos (rappel)', 'dT'],
      ['Grippe saisonnière'],
      ['COVID-19', 'coronavirus'],
      ['Rougeole, oreillons, rubéole (ROR)'],
      ['Méningocoque ACYW (Hajj, Omra)', 'méningite'],
      ['Méningocoque B', 'méningite'],
      ['Hépatite A'],
      ['Varicelle'],
      ['Zona'],
      ['Fièvre jaune'],
      ['Typhoïde'],
      ['Rage (après morsure)', 'chien'],
    ],
  ],
];

interface Indexed extends HealthSuggestion {
  /** Mots normalisés de l'intitulé, puis tous les mots qui le retrouvent (précédés d'un espace). */
  name: string;
  hay: string;
}

const build = (groups: Groups): Indexed[] =>
  groups.flatMap(([group, entries]) =>
    entries.map(([label, also = '']) => {
      const name = normalizeDrugText(label);
      return { label, group, name, hay: ` ${name} ${normalizeDrugText(also)}` };
    }),
  );

const LISTS: Partial<Record<HealthEntryKind, Indexed[]>> = {
  allergy: build(ALLERGIES),
  condition: build(CONDITIONS),
  family_history: build(FAMILY),
  surgery: build(SURGERIES),
  vaccine: build(VACCINES),
};

/** Le nombre de suggestions affichées en même temps. */
const LIMIT = 10;

/**
 * Suggestions pour le texte tapé, dans l'ordre : l'intitulé commence par la saisie, puis un mot
 * de l'intitulé, puis un autre mot qui le retrouve (« HTA » → « Hypertension artérielle »).
 * Saisie vide : les premières de la liste (les plus courantes). Allergies : les substances
 * de la liste des médicaments s'ajoutent à partir de 3 lettres.
 */
export function searchHealthSuggestions(
  kind: HealthEntryKind,
  query: string,
  catalog: MedicationCatalog | null = null,
): HealthSuggestion[] {
  const list = LISTS[kind] ?? [];
  const q = normalizeDrugText(query);
  if (!q) return list.slice(0, LIMIT).map(strip);
  const words = q.split(' ');
  const scored: { score: number; i: number }[] = [];
  list.forEach(({ name, hay }, i) => {
    if (!words.every((w) => hay.includes(` ${w}`))) return;
    const score = name.startsWith(q) ? 0 : ` ${name}`.includes(` ${words[0]}`) ? 1 : 2;
    scored.push({ score, i });
  });
  scored.sort((a, b) => a.score - b.score || a.i - b.i);
  const found = scored.slice(0, LIMIT).map((s) => strip(list[s.i]!));
  if (kind === 'allergy' && catalog && q.length >= 3 && found.length < LIMIT) {
    const taken = new Set(found.map((f) => normalizeDrugText(f.label)));
    for (const label of substances(catalog)) {
      if (found.length >= LIMIT) break;
      const n = normalizeDrugText(label);
      if (taken.has(n) || !words.every((w) => ` ${n}`.includes(` ${w}`))) continue;
      found.push({ label, group: 'Substance (liste des médicaments)' });
    }
  }
  return found;
}

const strip = ({ label, group }: Indexed): HealthSuggestion => ({ label, group });

let substanceCache: { catalog: MedicationCatalog; labels: string[] } | null = null;

/** Principes actifs de la liste des médicaments, un par un, écrits en minuscules (« Amoxicilline »). */
function substances(catalog: MedicationCatalog): string[] {
  if (substanceCache?.catalog === catalog) return substanceCache.labels;
  const seen = new Set<string>();
  for (const m of catalog.items)
    for (const part of m.dci.split('/')) {
      const t = part.trim().toLowerCase();
      if (t.length >= 3) seen.add(t.charAt(0).toUpperCase() + t.slice(1));
    }
  const labels = [...seen].sort((a, b) => a.localeCompare(b, 'fr'));
  substanceCache = { catalog, labels };
  return labels;
}

/**
 * Médicaments commercialisés au Maroc, pour la saisie de l'ordonnance.
 *
 * Source : « Référentiel des médicaments » de la CNOPS, publié sur data.gov.ma (mise à jour du
 * 18/12/2017), sous licence ODbL. Le fichier `cnops-medications.json` en est un extrait compact
 * (nom, DCI, dosage, forme, générique), sans les prix (anciens). Il est chargé à part, seulement
 * quand une ordonnance est ouverte, et cherché sur le poste : rien ne part sur le réseau.
 */

export interface Medication {
  /** Nom commercial, tel qu'enregistré (majuscules) : « DOLIPRANE ». */
  name: string;
  /** Principe(s) actif(s), séparés par « / » : « AMOXICILLINE / ACIDE CLAVULANIQUE ». */
  dci: string;
  /** « 1 g », « 500 mg / 62,5 mg » ; vide si inconnu. */
  strength: string;
  /** « comprimé sécable ». */
  form: string;
  generic: boolean;
}

export interface MedicationCatalog {
  items: readonly Medication[];
  source: string;
  /** Textes normalisés une fois pour toutes (même ordre que `items`), pour chercher vite. */
  index: readonly { name: string; dci: string; line: string; hay: string }[];
}

interface RawCatalog {
  source: string;
  forms: string[];
  items: [name: string, dci: string, strength: string, form: number, generic: 0 | 1][];
}

export function buildCatalog(raw: RawCatalog): MedicationCatalog {
  const items: Medication[] = raw.items.map(([name, dci, strength, form, generic]) => ({
    name,
    dci,
    strength,
    form: raw.forms[form] ?? '',
    generic: generic === 1,
  }));
  const index = items.map((m) => {
    const name = normalizeDrugText(m.name);
    const dci = normalizeDrugText(m.dci);
    return {
      name,
      dci,
      line: normalizeDrugText(prescriptionLine(m).medication),
      hay: ` ${name} ${dci} ${normalizeDrugText(m.strength)} ${normalizeDrugText(m.form)}`,
    };
  });
  return { source: raw.source, items, index };
}

let loading: Promise<MedicationCatalog> | null = null;

/** Charge le catalogue une seule fois (fichier séparé du reste de l'application). */
export function loadMedicationCatalog(): Promise<MedicationCatalog> {
  loading ??= import('./cnops-medications.json').then((m) => buildCatalog(m.default as RawCatalog));
  return loading;
}

/** Majuscules sans accents ni ponctuation : « Pénicilline » → « PENICILLINE ». */
export function normalizeDrugText(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim();
}

/** Principes actifs d'un médicament, normalisés : « AMOXICILLINE », « ACIDE CLAVULANIQUE ». */
export const activeIngredients = (m: Pick<Medication, 'dci'>): string[] => m.dci.split('/').map(normalizeDrugText).filter(Boolean);

/**
 * Recherche par nom commercial ou par DCI, en tapant le début des mots, sans se soucier des
 * accents ni des majuscules (« amox 500 », « dolip »). Les noms qui commencent par la saisie
 * passent en premier, puis les DCI, puis le reste. La forme compte aussi (« doliprane sirop »).
 */
export function searchMedications(catalog: MedicationCatalog, query: string, limit = 12): Medication[] {
  const q = normalizeDrugText(query);
  if (q.length < 2) return [];
  const words = q.split(' ');
  const scored: { score: number; i: number }[] = [];
  catalog.index.forEach(({ name, dci, hay }, i) => {
    if (!words.every((w) => hay.includes(` ${w}`))) return;
    const score = name.startsWith(q) ? 0 : dci.startsWith(q) ? 1 : name.startsWith(words[0]!) ? 2 : 3;
    scored.push({ score, i });
  });
  scored.sort((a, b) => a.score - b.score || a.i - b.i);
  return scored.slice(0, limit).map((s) => catalog.items[s.i]!);
}

/** Ce qui est écrit sur l'ordonnance quand on choisit un médicament de la liste. */
export function prescriptionLine(m: Medication): { medication: string; dosage: string } {
  return { medication: m.form ? `${m.name}, ${m.form}` : m.name, dosage: m.strength };
}

/**
 * Retrouve le médicament d'une ligne déjà écrite (choisie dans la liste ou tapée), pour en
 * connaître la DCI : d'abord le texte exact proposé par la liste, puis le nom commercial seul.
 */
export function findMedication(catalog: MedicationCatalog, text: string): Medication | null {
  const t = normalizeDrugText(text);
  if (!t) return null;
  const exact = catalog.index.findIndex((e) => e.line === t);
  if (exact >= 0) return catalog.items[exact]!;
  // Nom commercial suivi d'autre chose (« Augmentin 1 g sachet ») : le nom le plus long qui correspond.
  let best = -1;
  catalog.index.forEach(({ name }, i) => {
    if ((t === name || t.startsWith(`${name} `)) && (best < 0 || name.length > catalog.index[best]!.name.length)) best = i;
  });
  return best >= 0 ? catalog.items[best]! : null;
}

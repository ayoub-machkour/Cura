/**
 * PDF : refus du contenu ACTIF. Un PDF médical (compte rendu, analyses, ordonnance) n'a besoin que
 * de texte et d'images ; un script, un fichier joint ou une action qui lance un programme n'a rien
 * à y faire et sert surtout à attaquer la visionneuse de celui qui l'ouvre (médecin ou patient).
 *
 * Analyse prudente, sans exécuter le fichier :
 *  - les NOMS des dictionnaires (/JavaScript, /Launch…) sont lus après décodage des échappements
 *    `#xx` (/J#61vaScript = /JavaScript) ;
 *  - le contenu binaire des flux (images, pages) est ignoré, sauf les flux d'objets (/ObjStm), qui
 *    contiennent des dictionnaires compressés : ils sont décompressés (avec un plafond) et analysés ;
 *  - un flux d'objets qu'on ne sait pas lire (filtre inconnu, chiffré) → refus : on ne laisse pas
 *    passer ce qu'on n'a pas pu vérifier.
 */
import { inflateSync } from 'node:zlib';

/** Actions et contenus actifs refusés (noms exacts, sensibles à la casse comme le veut le format). */
const ACTIVE_NAMES = new Set([
  'JavaScript',
  'JS',
  'Launch',
  'EmbeddedFile',
  'EmbeddedFiles',
  'RichMedia',
  'XFA',
  'SubmitForm',
  'ImportData',
  'GoToE',
]);

/** Plafond de décompression (protection contre les « bombes » de compression). */
const MAX_INFLATED_BYTES = 64 * 1024 * 1024;

export type PdfVerdict = { ok: true } | { ok: false; reason: 'active_content' | 'unverifiable' };

/** Noms PDF : `/` suivi de caractères ordinaires (ni blanc, ni délimiteur). */
const NAME = /\/([^\s()<>[\]{}/%]*)/g;

function decodeName(raw: string): string {
  return raw.replace(/#([0-9a-fA-F]{2})/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
}

function hasActiveName(text: string): boolean {
  for (const m of text.matchAll(NAME)) {
    if (ACTIVE_NAMES.has(decodeName(m[1]!))) return true;
  }
  return false;
}

/** Début des données d'un flux : après `stream` et sa fin de ligne (CRLF ou LF). */
function dataStart(text: string, keyword: number): number {
  let i = keyword + 'stream'.length;
  if (text[i] === '\r') i++;
  if (text[i] === '\n') i++;
  return i;
}

export function inspectPdf(content: Buffer): PdfVerdict {
  // latin1 : un octet = un caractère, positions identiques à celles du fichier.
  const text = content.toString('latin1');
  const outside: string[] = [];
  let budget = MAX_INFLATED_BYTES;
  let cursor = 0;
  const STREAM = /(?<![A-Za-z])stream(?=\r?\n)/g;

  for (let m = STREAM.exec(text); m; m = STREAM.exec(text)) {
    const end = text.indexOf('endstream', m.index);
    if (end < 0) break;
    // Dictionnaire du flux : depuis le dernier « obj » qui précède.
    const dictStart = text.lastIndexOf('obj', m.index);
    const dict = text.slice(dictStart < cursor ? cursor : dictStart, m.index);
    outside.push(text.slice(cursor, m.index));

    // Le dictionnaire lui-même est analysé avec le reste (`outside`) ; les données d'un flux
    // ordinaire (image, dessin d'une page) sont ignorées, celles d'un flux d'objets décompressées.
    if (/\/Type\s*\/ObjStm\b/.test(dict)) {
      const filters = dict.match(/\/Filter\s*(\[[^\]]*\]|\/\w+)/)?.[1] ?? '';
      const names = [...filters.matchAll(/\/(\w+)/g)].map((f) => f[1]);
      if (names.length > 1 || (names.length === 1 && names[0] !== 'FlateDecode') || /\/DecodeParms/.test(dict)) {
        return { ok: false, reason: 'unverifiable' };
      }
      const raw = content.subarray(dataStart(text, m.index), end);
      let decoded: Buffer;
      try {
        decoded = names.length === 0 ? raw : inflateSync(raw, { maxOutputLength: budget });
      } catch {
        return { ok: false, reason: 'unverifiable' };
      }
      budget -= decoded.length;
      if (hasActiveName(decoded.toString('latin1'))) return { ok: false, reason: 'active_content' };
    }
    cursor = end + 'endstream'.length;
    STREAM.lastIndex = cursor;
  }
  outside.push(text.slice(cursor));
  return hasActiveName(outside.join('\n')) ? { ok: false, reason: 'active_content' } : { ok: true };
}

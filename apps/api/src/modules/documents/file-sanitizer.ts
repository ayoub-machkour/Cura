/**
 * Contrôle du CONTENU des fichiers déposés (jamais seulement l'extension ou le type annoncé) et
 * nettoyage des images : les photos de téléphone contiennent souvent la position GPS, le modèle
 * de l'appareil, la date… On retire ces métadonnées, en gardant seulement l'orientation
 * (sinon la photo d'une ordonnance s'afficherait couchée).
 */
import type { DocumentMimeType } from '@cura/shared';

export class UnreadableFileError extends Error {
  constructor() {
    super('unreadable file');
  }
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** Format réel d'après les premiers octets (« nombres magiques »). */
export function detectMime(head: Buffer): DocumentMimeType | null {
  if (head.subarray(0, 5).toString('latin1') === '%PDF-') return 'application/pdf';
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return 'image/jpeg';
  if (head.subarray(0, 8).equals(PNG_SIGNATURE)) return 'image/png';
  return null;
}

/** Retire les métadonnées d'une image ; un PDF est rendu tel quel. */
export function stripMetadata(mime: DocumentMimeType, content: Buffer): Buffer {
  if (mime === 'image/jpeg') return stripJpeg(content);
  if (mime === 'image/png') return stripPng(content);
  return content;
}

// --- JPEG ----------------------------------------------------------------------------------

const SOI = 0xd8;
const SOS = 0xda;
const EOI = 0xd9;
const APP1 = 0xe1;
/** Segments retirés : EXIF/XMP (APP1), IPTC/Photoshop (APP13), commentaires (COM). */
const DROPPED = new Set([APP1, 0xed, 0xfe]);

function stripJpeg(src: Buffer): Buffer {
  if (src[0] !== 0xff || src[1] !== SOI) throw new UnreadableFileError();
  const kept: Buffer[] = [src.subarray(0, 2)];
  let orientation = 1;
  let i = 2;
  for (;;) {
    if (i + 4 > src.length || src[i] !== 0xff) throw new UnreadableFileError();
    const marker = src[i + 1]!;
    // Octets de remplissage 0xFF entre segments.
    if (marker === 0xff) {
      i++;
      continue;
    }
    if (marker === EOI) {
      kept.push(src.subarray(i, i + 2));
      break;
    }
    const length = src.readUInt16BE(i + 2);
    if (length < 2 || i + 2 + length > src.length) throw new UnreadableFileError();
    const segment = src.subarray(i, i + 2 + length);
    if (marker === SOS) {
      // Données de l'image : copiées telles quelles jusqu'à la fin.
      kept.push(src.subarray(i));
      break;
    }
    if (DROPPED.has(marker)) {
      if (marker === APP1) orientation = exifOrientation(segment.subarray(4)) ?? orientation;
    } else {
      kept.push(segment);
    }
    i += 2 + length;
  }
  if (orientation !== 1) kept.splice(1, 0, orientationSegment(orientation));
  return Buffer.concat(kept);
}

/** Orientation (balise 0x0112 de l'IFD0) d'un bloc EXIF, ou null. */
function exifOrientation(payload: Buffer): number | null {
  if (payload.subarray(0, 6).toString('latin1') !== 'Exif\0\0') return null;
  const tiff = payload.subarray(6);
  if (tiff.length < 8) return null;
  const order = tiff.subarray(0, 2).toString('latin1');
  if (order !== 'II' && order !== 'MM') return null;
  const u16 = (o: number) => (order === 'II' ? tiff.readUInt16LE(o) : tiff.readUInt16BE(o));
  const u32 = (o: number) => (order === 'II' ? tiff.readUInt32LE(o) : tiff.readUInt32BE(o));
  const ifd = u32(4);
  if (ifd + 2 > tiff.length) return null;
  const count = u16(ifd);
  for (let n = 0; n < count; n++) {
    const entry = ifd + 2 + n * 12;
    if (entry + 12 > tiff.length) return null;
    if (u16(entry) === 0x0112) {
      const value = u16(entry + 8);
      return value >= 1 && value <= 8 ? value : null;
    }
  }
  return null;
}

/** Bloc EXIF minimal ne contenant QUE l'orientation. */
function orientationSegment(orientation: number): Buffer {
  const tiff = Buffer.alloc(26);
  tiff.write('MM', 0, 'latin1');
  tiff.writeUInt16BE(42, 2);
  tiff.writeUInt32BE(8, 4); // IFD0 juste après l'en-tête
  tiff.writeUInt16BE(1, 8); // une seule balise
  tiff.writeUInt16BE(0x0112, 10); // Orientation
  tiff.writeUInt16BE(3, 12); // SHORT
  tiff.writeUInt32BE(1, 14); // une valeur
  tiff.writeUInt16BE(orientation, 18);
  tiff.writeUInt32BE(0, 22); // pas d'IFD suivant
  const payload = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff]);
  const header = Buffer.from([0xff, APP1, 0, 0]);
  header.writeUInt16BE(payload.length + 2, 2);
  return Buffer.concat([header, payload]);
}

// --- PNG -----------------------------------------------------------------------------------

/** Blocs retirés : EXIF, textes (auteur, logiciel, commentaires…), date de modification. */
const PNG_DROPPED = new Set(['eXIf', 'tEXt', 'zTXt', 'iTXt', 'tIME']);

function stripPng(src: Buffer): Buffer {
  if (!src.subarray(0, 8).equals(PNG_SIGNATURE)) throw new UnreadableFileError();
  const kept: Buffer[] = [src.subarray(0, 8)];
  let i = 8;
  for (;;) {
    if (i + 12 > src.length) throw new UnreadableFileError();
    const length = src.readUInt32BE(i);
    const type = src.subarray(i + 4, i + 8).toString('latin1');
    const end = i + 12 + length;
    if (end > src.length) throw new UnreadableFileError();
    if (!PNG_DROPPED.has(type)) kept.push(src.subarray(i, end));
    i = end;
    if (type === 'IEND') break;
  }
  return Buffer.concat(kept);
}

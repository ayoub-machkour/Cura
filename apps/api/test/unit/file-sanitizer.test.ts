import { describe, expect, it } from 'vitest';
import { detectMime, stripMetadata, UnreadableFileError } from '../../src/modules/documents/file-sanitizer';

const segment = (marker: number, payload: Buffer) => {
  const header = Buffer.from([0xff, marker, 0, 0]);
  header.writeUInt16BE(payload.length + 2, 2);
  return Buffer.concat([header, payload]);
};

/** Bloc EXIF (petit-boutiste) : orientation + une balise « GPS » factice. */
function exif(orientation: number): Buffer {
  const tiff = Buffer.alloc(8 + 2 + 24 + 4 + 16);
  tiff.write('II', 0, 'latin1');
  tiff.writeUInt16LE(42, 2);
  tiff.writeUInt32LE(8, 4);
  tiff.writeUInt16LE(2, 8);
  tiff.writeUInt16LE(0x8825, 10); // GPSInfo
  tiff.writeUInt16LE(4, 12);
  tiff.writeUInt32LE(1, 14);
  tiff.writeUInt32LE(38, 18);
  tiff.writeUInt16LE(0x0112, 22); // Orientation
  tiff.writeUInt16LE(3, 24);
  tiff.writeUInt32LE(1, 26);
  tiff.writeUInt16LE(orientation, 30);
  tiff.write('GPS-33.5731-7.58', 38, 'latin1');
  return Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff]);
}

function jpeg(orientation: number): Buffer {
  return Buffer.concat([
    Buffer.from([0xff, 0xd8]),
    segment(0xe0, Buffer.from('JFIF\0\x01\x01\0\0\x01\0\x01\0\0', 'latin1')),
    segment(0xe1, exif(orientation)),
    segment(0xe1, Buffer.from('http://ns.adobe.com/xap/1.0/\0<x:xmpmeta>Casablanca</x:xmpmeta>', 'latin1')),
    segment(0xfe, Buffer.from('iPhone de Amina', 'latin1')),
    segment(0xdb, Buffer.alloc(65, 1)), // table de quantification
    segment(0xda, Buffer.from([1, 1, 0, 0, 0x3f, 0])),
    Buffer.from([0x12, 0x34, 0xff, 0x00, 0x56]), // données de l'image
    Buffer.from([0xff, 0xd9]),
  ]);
}

const chunk = (type: string, data: Buffer) => {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'latin1');
  data.copy(out, 8);
  return out; // CRC non vérifiée ici : recopiée telle quelle
};
const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const png = () =>
  Buffer.concat([
    PNG_SIG,
    chunk('IHDR', Buffer.alloc(13, 1)),
    chunk('tEXt', Buffer.from('Author\0Amina', 'latin1')),
    chunk('eXIf', exif(1).subarray(6)),
    chunk('IDAT', Buffer.from([1, 2, 3])),
    chunk('tIME', Buffer.alloc(7)),
    chunk('IEND', Buffer.alloc(0)),
  ]);

describe('format réel d’un fichier', () => {
  it('reconnaît PDF, JPEG et PNG par leurs premiers octets, rien d’autre', () => {
    expect(detectMime(Buffer.from('%PDF-1.7\n'))).toBe('application/pdf');
    expect(detectMime(jpeg(1))).toBe('image/jpeg');
    expect(detectMime(png())).toBe('image/png');
    expect(detectMime(Buffer.from('MZ\x90\0'))).toBeNull(); // exécutable Windows
    expect(detectMime(Buffer.from('<html><script>'))).toBeNull();
    expect(detectMime(Buffer.alloc(0))).toBeNull();
  });
});

describe('nettoyage des images', () => {
  it('JPEG : EXIF (GPS), XMP et commentaires retirés ; image et tables intactes', () => {
    const out = stripMetadata('image/jpeg', jpeg(1));
    const text = out.toString('latin1');
    for (const secret of ['GPS-33.5731', 'Casablanca', 'iPhone', 'Exif']) expect(text).not.toContain(secret);
    expect(text).toContain('JFIF');
    expect(out.subarray(-7).equals(Buffer.from([0x12, 0x34, 0xff, 0x00, 0x56, 0xff, 0xd9]))).toBe(true);
  });

  it('JPEG : l’orientation est conservée (photo d’ordonnance prise de côté), seule', () => {
    const out = stripMetadata('image/jpeg', jpeg(6));
    const text = out.toString('latin1');
    expect(text).not.toContain('GPS-33.5731');
    const at = out.indexOf(Buffer.from('Exif\0\0', 'latin1'));
    expect(at).toBeGreaterThan(0);
    const tiff = out.subarray(at + 6);
    expect(tiff.subarray(0, 2).toString('latin1')).toBe('MM');
    expect(tiff.readUInt16BE(8)).toBe(1); // une seule balise
    expect(tiff.readUInt16BE(10)).toBe(0x0112);
    expect(tiff.readUInt16BE(18)).toBe(6);
  });

  it('PNG : textes, EXIF et date retirés ; en-tête, image et fin conservés', () => {
    const text = stripMetadata('image/png', png()).toString('latin1');
    for (const removed of ['tEXt', 'eXIf', 'tIME', 'Amina']) expect(text).not.toContain(removed);
    for (const kept of ['IHDR', 'IDAT', 'IEND']) expect(text).toContain(kept);
  });

  it('fichier tronqué ou déguisé : illisible', () => {
    expect(() => stripMetadata('image/jpeg', jpeg(1).subarray(0, 30))).toThrow(UnreadableFileError);
    expect(() => stripMetadata('image/png', png().subarray(0, 20))).toThrow(UnreadableFileError);
    expect(() => stripMetadata('image/jpeg', Buffer.from('%PDF-1.7'))).toThrow(UnreadableFileError);
  });

  it('PDF : rendu tel quel', () => {
    const pdf = Buffer.from('%PDF-1.7\n%%EOF');
    expect(stripMetadata('application/pdf', pdf)).toBe(pdf);
  });
});

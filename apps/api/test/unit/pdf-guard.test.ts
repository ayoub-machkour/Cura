/**
 * Contenu actif des PDF : script, fichier joint, lancement de programme → refusés ; un PDF ordinaire
 * (texte, images, liens) passe, même si ses images contiennent par hasard les octets « /JS ».
 */
import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { inspectPdf } from '../../src/modules/documents/pdf-guard';

const pdf = (...objects: (string | Buffer)[]) =>
  Buffer.concat([Buffer.from('%PDF-1.7\n'), ...objects.map((o) => (typeof o === 'string' ? Buffer.from(`${o}\n`, 'latin1') : o)), Buffer.from('%%EOF\n')]);

const CATALOG = '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj';
const PAGES = '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj';
const PAGE = '3 0 obj << /Type /Page /Parent 2 0 R /Annots [<< /Subtype /Link /A << /S /URI /URI (https://cabinet.ma) >> >>] >> endobj';
const stream = (dict: string, data: Buffer) =>
  Buffer.concat([Buffer.from(`${dict}\nstream\n`, 'latin1'), data, Buffer.from('\nendstream\nendobj\n', 'latin1')]);

describe('PDF : contenu actif', () => {
  it('PDF ordinaire (pages, lien web, image dont les octets contiennent « /JS ») → accepté', () => {
    const image = stream('4 0 obj << /Type /XObject /Subtype /Image /Filter /DCTDecode /Length 20 >>', Buffer.from('\xff\xd8 /JS /Launch \xff\xd9', 'latin1'));
    expect(inspectPdf(pdf(CATALOG, PAGES, PAGE, image))).toEqual({ ok: true });
  });

  it('script à l’ouverture, lancement de programme, fichier joint → refusés', () => {
    const js = '1 0 obj << /Type /Catalog /Pages 2 0 R /OpenAction << /S /JavaScript /JS (app.alert(1)) >> >> endobj';
    expect(inspectPdf(pdf(js, PAGES))).toEqual({ ok: false, reason: 'active_content' });
    expect(inspectPdf(pdf(CATALOG, PAGES, '5 0 obj << /S /Launch /F (cmd.exe) >> endobj'))).toEqual({ ok: false, reason: 'active_content' });
    expect(inspectPdf(pdf(CATALOG, '6 0 obj << /Names << /EmbeddedFiles 7 0 R >> >> endobj'))).toEqual({ ok: false, reason: 'active_content' });
  });

  it('nom masqué par échappement (/J#61vaScript) → refusé', () => {
    expect(inspectPdf(pdf(CATALOG, '5 0 obj << /S /J#61vaScript /JS (x) >> endobj'))).toEqual({ ok: false, reason: 'active_content' });
  });

  it('script caché dans un flux d’objets compressé (/ObjStm) → refusé ; flux d’objets sain → accepté', () => {
    const hidden = stream('8 0 obj << /Type /ObjStm /N 1 /First 4 /Filter /FlateDecode >>', deflateSync(Buffer.from('9 0 << /S /JavaScript /JS (x) >>')));
    expect(inspectPdf(pdf(CATALOG, PAGES, hidden))).toEqual({ ok: false, reason: 'active_content' });
    const clean = stream('8 0 obj << /Type /ObjStm /N 1 /First 4 /Filter /FlateDecode >>', deflateSync(Buffer.from('9 0 << /Type /Font /Subtype /Type1 >>')));
    expect(inspectPdf(pdf(CATALOG, PAGES, clean))).toEqual({ ok: true });
  });

  it('flux d’objets illisible (filtre inconnu, données corrompues) → refusé : rien ne passe sans vérification', () => {
    const exotic = stream('8 0 obj << /Type /ObjStm /N 1 /First 4 /Filter [/ASCIIHexDecode /FlateDecode] >>', Buffer.from('78da'));
    expect(inspectPdf(pdf(CATALOG, exotic))).toEqual({ ok: false, reason: 'unverifiable' });
    const corrupt = stream('8 0 obj << /Type /ObjStm /N 1 /First 4 /Filter /FlateDecode >>', Buffer.from('pas du zlib'));
    expect(inspectPdf(pdf(CATALOG, corrupt))).toEqual({ ok: false, reason: 'unverifiable' });
  });
});

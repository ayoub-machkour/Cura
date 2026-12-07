import type { MedicalDocumentDto } from '@cura/shared';
import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { type StaffUser, useCurrentUser } from '@/features/auth/session';
import { isReplacement } from '@/app/navigation';
import { useLetterhead, useLetterheadImage } from './api';
import { DocumentSheet } from './DocumentSheet';

/**
 * Le cachet et la signature du titulaire s'impriment seulement quand c'est lui qui imprime un
 * document qu'il a lui-même rédigé (l'API ne les donne qu'à lui).
 */
export const canUseStamp = (user: StaffUser, doc: MedicalDocumentDto) =>
  user.role === 'doctor' && !isReplacement(user) && user.doctorId === doc.doctorId && !doc.author.asReplacement;

/** Charge l'en-tête et ses images d'un document, pour l'aperçu ou l'impression. */
export function useSheet(doc: MedicalDocumentDto) {
  const user = useCurrentUser();
  const letterhead = useLetterhead(doc.doctorId);
  const l = letterhead.data;
  const stampAllowed = canUseStamp(user, doc);
  const version = l?.updatedAt ?? null;
  const logo = useLetterheadImage(doc.doctorId, 'logo', l?.hasLogo ?? false, version);
  const stamp = useLetterheadImage(doc.doctorId, 'stamp', stampAllowed && (l?.hasStamp ?? false), version);
  const signature = useLetterheadImage(doc.doctorId, 'signature', stampAllowed && (l?.hasSignature ?? false), version);
  return {
    letterhead,
    ready: Boolean(l) && logo.ready && stamp.ready && signature.ready,
    images: { logo: logo.url, stamp: stamp.url, signature: signature.url },
  };
}

/**
 * Impression d'un document : la feuille est posée hors de l'application (seule imprimée, voir
 * styles.css), à la taille du papier choisi ; l'impression part quand les images sont chargées.
 */
export function PrintJob({ document: doc, onDone }: { document: MedicalDocumentDto; onDone: () => void }) {
  const { letterhead, ready, images } = useSheet(doc);
  const done = useRef(onDone);
  done.current = onDone;

  useEffect(() => {
    if (letterhead.isError) done.current();
  }, [letterhead.isError]);

  useEffect(() => {
    if (!ready) return;
    const finish = () => done.current();
    window.addEventListener('afterprint', finish, { once: true });
    // Laisse le navigateur dessiner la feuille avant d'ouvrir la fenêtre d'impression.
    const timer = window.setTimeout(() => {
      try {
        window.print();
      } catch {
        finish();
      }
    }, 50);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('afterprint', finish);
    };
  }, [ready]);

  if (!letterhead.data) return null;
  return createPortal(
    <div className="print-root" data-testid="print-root">
      <style>{`@page { size: ${letterhead.data.paperSize}; margin: 0; }`}</style>
      <DocumentSheet letterhead={letterhead.data} document={doc} images={images} />
    </div>,
    document.body,
  );
}

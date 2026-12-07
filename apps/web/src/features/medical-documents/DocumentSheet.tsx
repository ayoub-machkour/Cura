import {
  ageFrom,
  formatBirthDate,
  formatPhone,
  formatVerificationCode,
  type LetterheadDto,
  MEDICAL_DOCUMENT_KIND_LABELS,
  type MedicalDocumentDto,
  patientDesignation,
  sickLeaveText,
} from '@cura/shared';
import type { ReactNode } from 'react';
import { QrCode } from '@/components/ui/qr-code';
import { verificationSite, verificationUrl } from '@/features/document-verification/link';
import { cn } from '@/lib/cn';

/** Images du papier à en-tête déjà chargées (adresses locales) ; null si absentes. */
export interface SheetImages {
  logo: string | null;
  stamp: string | null;
  signature: string | null;
}

/**
 * Une feuille de document médical, à la taille du papier (A5 ou A4) : en-tête du médecin (logo,
 * nom, titres, bloc en arabe), lieu et date, patient, contenu, signature et cachet, pied de page.
 * Sert à l'aperçu à l'écran et à l'impression (mêmes dimensions en millimètres).
 *
 * Rédigé par un remplaçant : signé de son nom « remplaçant du Dr … », sans le cachet ni la
 * signature du titulaire (il signe à la main).
 */
export function DocumentSheet({
  letterhead: l,
  document: d,
  images,
  className,
}: {
  letterhead: LetterheadDto;
  document: MedicalDocumentDto;
  images: SheetImages;
  className?: string;
}) {
  const titular = `${l.firstName} ${l.lastName}`;
  const signer = d.author.asReplacement ? d.author.name : titular;
  const place = l.cabinet.city ? `${l.cabinet.city}, le ` : 'Le ';
  const contact = [
    l.cabinet.address && [l.cabinet.address, l.cabinet.city].filter(Boolean).join(', '),
    l.cabinet.phone && `Tél. ${formatPhone(l.cabinet.phone)}`,
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <div
      className={cn(
        'relative flex flex-col bg-white font-serif text-[11pt] leading-snug text-black',
        l.paperSize === 'A4' ? 'h-[297mm] w-[210mm] p-[16mm]' : 'h-[210mm] w-[148mm] p-[10mm]',
        className,
      )}
      lang="fr"
    >
      <header className="flex items-start justify-between gap-4 border-b border-black pb-3">
        <div className="flex min-w-0 items-start gap-3">
          {images.logo && <img src={images.logo} alt="" className="max-h-[18mm] max-w-[25mm] object-contain" />}
          <div className="min-w-0">
            <p className="text-[13pt] font-bold">Dr {titular}</p>
            <p>{l.specialty}</p>
            {l.titleLines && <Lines text={l.titleLines} className="text-[9pt]" />}
            <p className="text-[9pt]">
              {l.inpe ? `INPE ${l.inpe} · ` : ''}Ordre {l.registrationNumber}
            </p>
          </div>
        </div>
        {l.arabicLines && <Lines text={l.arabicLines} className="shrink-0 text-end font-sans text-[10pt]" dir="rtl" lang="ar" />}
      </header>

      <p className="mt-4 text-end">
        {place}
        {formatBirthDate(d.issuedOn)}
      </p>
      <p className="mt-2">
        {patientDesignation(d.patient)}
        <span className="text-[9pt]"> · {ageFrom(d.patient.birthDate)} ans</span>
      </p>

      <h1 className="mt-5 mb-4 text-center text-[13pt] font-bold tracking-wide uppercase">
        {d.kind === 'certificate' ? d.content.title : MEDICAL_DOCUMENT_KIND_LABELS[d.kind]}
      </h1>

      <div className="flex-1">
        <Body document={d} signer={signer} />
      </div>

      <div className="mt-4 flex items-end justify-between gap-4">
        <Verification code={d.verificationCode} />
        <div className="relative min-h-[30mm] min-w-[55mm] text-center">
          <p className="font-bold">Dr {signer}</p>
          {d.author.asReplacement && <p className="text-[9pt]">Médecin remplaçant du Dr {titular}</p>}
          {!d.author.asReplacement && (images.stamp || images.signature) && (
            <div className="mt-1 flex items-end justify-center gap-2">
              {images.signature && <img src={images.signature} alt="Signature" className="max-h-[18mm] max-w-[35mm] object-contain" />}
              {images.stamp && <img src={images.stamp} alt="Cachet" className="max-h-[28mm] max-w-[40mm] object-contain" />}
            </div>
          )}
        </div>
      </div>

      {(contact || l.footer) && (
        <footer className="mt-4 border-t border-black pt-2 text-center text-[8.5pt]">
          {contact && <p>{contact}</p>}
          {l.footer && <p>{l.footer}</p>}
        </footer>
      )}

      {d.cancelled && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center" aria-hidden>
          <span className="-rotate-30 border-4 border-red-700 px-4 py-1 text-[28pt] font-bold text-red-700 opacity-70">ANNULÉ</span>
        </div>
      )}
    </div>
  );
}

/**
 * QR code et code à recopier : n'importe qui vérifie en ligne que le papier vient du cabinet et
 * n'a pas été annulé (page publique, sans contenu médical). Un faux papier n'a pas de code valide.
 */
function Verification({ code }: { code: string }) {
  return (
    <div className="flex max-w-[60mm] items-end gap-2 font-sans text-[7pt] leading-tight">
      <QrCode value={verificationUrl(code)} label="QR code de vérification" className="size-[20mm] shrink-0" />
      <p>
        Vérifier ce document : scannez le QR code ou allez sur {verificationSite()}
        <br />
        Code <span className="font-mono font-semibold">{formatVerificationCode(code)}</span>
      </p>
    </div>
  );
}

function Body({ document: d, signer }: { document: MedicalDocumentDto; signer: string }): ReactNode {
  switch (d.kind) {
    case 'prescription':
      return (
        <>
          <ol className="space-y-3">
            {d.content.items.map((item, i) => (
              <li key={i}>
                <p className="font-bold">
                  {item.medication}
                  {item.dosage && ` ${item.dosage}`}
                </p>
                <p className="ps-4">
                  {item.instructions}
                  {item.duration && `, pendant ${item.duration}`}
                </p>
              </li>
            ))}
          </ol>
          {d.content.notes && <Lines text={d.content.notes} className="mt-4 italic" />}
        </>
      );
    case 'sick_leave':
      return (
        <div className="space-y-3 text-justify">
          {sickLeaveText(d.content, d.patient, signer).map((p) => (
            <p key={p}>{p}</p>
          ))}
          {d.content.notes && <Lines text={d.content.notes} className="italic" />}
          <p>Certificat remis en main propre à l’intéressé(e) pour servir et valoir ce que de droit.</p>
        </div>
      );
    case 'certificate':
      return <Lines text={d.content.body} className="text-justify" />;
    case 'referral':
      return (
        <div className="space-y-3">
          <p className="font-bold">{d.content.recipient}</p>
          <Lines text={d.content.body} className="text-justify" />
        </div>
      );
  }
}

/** Texte sur plusieurs lignes, tel que saisi. */
function Lines({ text, className, dir, lang }: { text: string; className?: string; dir?: 'rtl'; lang?: string }) {
  return (
    <div className={className} dir={dir} lang={lang}>
      {text.split('\n').map((line, i) => (
        <p key={i}>{line || ' '}</p>
      ))}
    </div>
  );
}

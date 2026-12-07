import qrcode from 'qrcode-generator';
import { useMemo } from 'react';

/** Marge blanche autour du code (4 modules : ce que les lecteurs attendent). */
const QUIET = 4;

/**
 * QR code dessiné en SVG (net à l'impression, sans image ni script tiers). Niveau de correction
 * M : reste lisible si le papier est un peu taché ou plié.
 */
export function QrCode({ value, label, className }: { value: string; label: string; className?: string }) {
  const { size, path } = useMemo(() => {
    const qr = qrcode(0, 'M');
    qr.addData(value);
    qr.make();
    const n = qr.getModuleCount();
    let d = '';
    for (let row = 0; row < n; row++) {
      for (let col = 0; col < n; col++) if (qr.isDark(row, col)) d += `M${col} ${row}h1v1h-1z`;
    }
    return { size: n, path: d };
  }, [value]);
  const full = size + 2 * QUIET;
  return (
    <svg viewBox={`${-QUIET} ${-QUIET} ${full} ${full}`} role="img" aria-label={label} className={className} shapeRendering="crispEdges">
      <rect x={-QUIET} y={-QUIET} width={full} height={full} fill="#fff" />
      <path d={path} fill="#000" />
    </svg>
  );
}

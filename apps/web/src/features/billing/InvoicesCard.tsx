import type { PatientDto } from '@cura/shared';
import { Banknote, Receipt } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { EmptyState, ErrorState, Spinner } from '@/components/ui/feedback';
import { LoadMore } from '@/components/ui/load-more';
import { useCurrentUser } from '@/features/auth/session';
import { useDoctorContext } from '@/features/doctors/doctor-context';
import { useText } from '@/i18n';
import { useInvoices } from './api';
import { ChargeDialog, type ChargeTarget } from './ChargeDialog';
import { InvoiceList } from './InvoiceList';
import { billingText } from './text';

/** Fiche du patient : ses notes d'honoraires, ce qu'il a payé, ce qu'il doit encore. */
export function InvoicesCard({ patient, timezone }: { patient: PatientDto; timezone: string }) {
  const t = useText(billingText);
  const invoices = useInvoices(patient.id);
  const { doctor } = useDoctorContext();
  // Les actes (et leur tarif) sont décidés par le médecin ; l'accueil encaisse.
  const isDoctor = useCurrentUser().role === 'doctor';
  const [charging, setCharging] = useState<ChargeTarget | null>(null);
  const items = invoices.data?.pages.flatMap((p) => p.data) ?? [];
  return (
    <Card>
      <CardHeader
        title={
          <span className="flex items-center gap-2">
            <Receipt className="size-4 text-primary" aria-hidden />
            {t.cardTitle}
          </span>
        }
        description={t.cardHint}
        actions={
          doctor &&
          isDoctor && (
            <Button
              variant="secondary"
              size="sm"
              onClick={() =>
                setCharging({ patientId: patient.id, patientName: `${patient.firstName} ${patient.lastName}`, doctorId: doctor.id })
              }
            >
              <Banknote className="size-3.5" aria-hidden />
              {t.chargeAct}
            </Button>
          )
        }
      />
      <CardBody>
        {invoices.isPending ? (
          <Spinner />
        ) : invoices.isError ? (
          <ErrorState error={invoices.error} onRetry={() => void invoices.refetch()} />
        ) : items.length === 0 ? (
          <EmptyState icon={<Receipt />} title={t.cardEmpty} />
        ) : (
          <>
            <InvoiceList invoices={items} timezone={timezone} />
            <LoadMore hasMore={invoices.hasNextPage} loading={invoices.isFetchingNextPage} onLoad={() => void invoices.fetchNextPage()} />
          </>
        )}
      </CardBody>
      <ChargeDialog target={charging} onClose={() => setCharging(null)} />
    </Card>
  );
}

import {
  AddPaymentRequest,
  CancelPaymentRequest,
  formatBirthDate,
  formatDateShort,
  formatPrice,
  formatTime,
  type InvoiceDto,
  localDate,
  PAYMENT_METHODS,
  type PaymentDto,
  VoidInvoiceRequest,
} from '@cura/shared';
import { Ban, Banknote } from 'lucide-react';
import { useState } from 'react';
import { z } from 'zod';
import { Form, FormError, SelectField, TextareaField, useZodForm } from '@/components/form/form';
import { MoneyField } from '@/components/form/special-fields';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { useText } from '@/i18n';
import { cn } from '@/lib/cn';
import { useAddPayment, useCancelPayment, useVoidInvoice } from './api';
import { billingText } from './text';

const STATUS_TONE = { issued: 'warning', partially_paid: 'warning', paid: 'success', void: 'danger' } as const;
/** Bordure de la carte : vert payé, orange à encaisser, gris annulé. */
const STATUS_BORDER = {
  issued: 'border-warning',
  partially_paid: 'border-warning',
  paid: 'border-success',
  void: 'border-border',
} as const;

type Action =
  | { kind: 'pay'; invoice: InvoiceDto }
  | { kind: 'cancelPayment'; invoice: InvoiceDto; payment: PaymentDto }
  | { kind: 'void'; invoice: InvoiceDto };

/**
 * Notes d'honoraires avec leurs lignes et leurs paiements ; « Encaisser le reste », annuler un
 * paiement ou une note (motif). `showPatient` : liste de plusieurs patients (restes à payer).
 */
export function InvoiceList({
  invoices,
  timezone,
  showPatient = false,
}: {
  invoices: InvoiceDto[];
  timezone: string;
  showPatient?: boolean;
}) {
  const t = useText(billingText);
  const [action, setAction] = useState<Action | null>(null);
  return (
    <>
      <ul className="divide-y divide-border">
        {invoices.map((inv) => {
          const name = `${inv.patient.firstName} ${inv.patient.lastName}`;
          const isVoid = inv.status === 'void';
          return (
            <li
              key={inv.id}
              className={cn('space-y-2 border-s-4 py-3 ps-3', STATUS_BORDER[inv.status], inv.status === 'paid' && 'bg-success-soft')}
              aria-label={showPatient ? `${name} · ${t.note(inv.number)}` : t.note(inv.number)}
            >
              <div className="flex flex-wrap items-center gap-2">
                <p className={cn('font-medium', isVoid && 'text-ink-muted line-through')}>
                  {showPatient && <span className="me-2">{name}</span>}
                  {t.note(inv.number)}{' '}
                  <span className="font-normal text-ink-muted">
                    {t.issuedOn(formatBirthDate(localDate(new Date(inv.issuedAt), timezone)))}
                  </span>
                </p>
                <Badge tone={STATUS_TONE[inv.status]}>{t.statuses[inv.status]}</Badge>
                {inv.isFree && <Badge tone="info">{t.freeBadge}</Badge>}
                <span className="ms-auto text-sm tabular-nums">
                  {t.total} {formatPrice(inv.totalCents)}
                  {inv.dueCents > 0 && (
                    <strong className="ms-3 text-warning">
                      {t.due} {formatPrice(inv.dueCents)}
                    </strong>
                  )}
                </span>
              </div>
              <p className="text-sm text-ink-muted">
                {inv.items.map((i) => `${i.quantity > 1 ? `${i.quantity} × ` : ''}${i.label}`).join(' · ')}
                {inv.note && ` · ${inv.note}`}
              </p>
              {inv.voided && (
                <p className="text-sm text-danger">{t.voidedNote(formatDateShort(inv.voided.at, timezone), inv.voided.reason)}</p>
              )}
              {inv.payments.length > 0 && (
                <ul className="space-y-1 text-sm">
                  {inv.payments.map((p) => (
                    <li key={p.id} className="flex flex-wrap items-center gap-2">
                      <span className={cn('tabular-nums', p.cancelled && 'text-ink-muted line-through')}>
                        {formatDateShort(p.paidAt, timezone)} {formatTime(p.paidAt, timezone)} · {formatPrice(p.amountCents)} ·{' '}
                        {t.methods[p.method]}
                        {p.receivedBy && ` · ${t.receivedBy(p.receivedBy)}`}
                      </span>
                      {p.cancelled && (
                        <span className="text-ink-muted">
                          ({t.cancelledPayment(formatDateShort(p.cancelled.at, timezone), p.cancelled.reason, p.cancelled.by)})
                        </span>
                      )}
                      {p.canCancel && (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => setAction({ kind: 'cancelPayment', invoice: inv, payment: p })}
                          aria-label={t.cancelPaymentOf(formatPrice(p.amountCents))}
                        >
                          {t.cancelPayment}
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              {(inv.dueCents > 0 || inv.canVoid) && (
                <div className="flex flex-wrap gap-2">
                  {inv.dueCents > 0 && (
                    <Button
                      size="sm"
                      onClick={() => setAction({ kind: 'pay', invoice: inv })}
                      aria-label={showPatient ? (inv.paidCents > 0 ? t.payRestOf(name) : t.collectOf(name)) : undefined}
                    >
                      <Banknote className="size-3.5" aria-hidden />
                      {inv.paidCents > 0 ? t.payRest : t.collect}
                    </Button>
                  )}
                  {inv.canVoid && (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => setAction({ kind: 'void', invoice: inv })}
                      aria-label={t.voidNoteOf(inv.number)}
                    >
                      <Ban className="size-3.5" aria-hidden />
                      {t.voidNote}
                    </Button>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
      <Dialog
        open={action !== null}
        onOpenChange={(o) => !o && setAction(null)}
        title={action?.kind === 'pay' ? t.payTitle : action?.kind === 'void' ? t.voidTitle : t.cancelPaymentTitle}
        description={
          action?.kind === 'pay'
            ? t.payFor(action.invoice.number, formatPrice(action.invoice.dueCents))
            : action?.kind === 'void'
              ? t.voidHint
              : t.cancelPaymentHint
        }
      >
        {action?.kind === 'pay' && <PayForm invoice={action.invoice} onDone={() => setAction(null)} />}
        {action?.kind === 'cancelPayment' && (
          <CancelPaymentForm invoice={action.invoice} payment={action.payment} onDone={() => setAction(null)} />
        )}
        {action?.kind === 'void' && <VoidForm invoice={action.invoice} onDone={() => setAction(null)} />}
      </Dialog>
    </>
  );
}

function PayForm({ invoice, onDone }: { invoice: InvoiceDto; onDone: () => void }) {
  const t = useText(billingText);
  const pay = useAddPayment(invoice.patient.id);
  const schema = AddPaymentRequest.refine((v) => v.amountCents <= invoice.dueCents, {
    path: ['amountCents'],
    message: 'Le montant reçu dépasse le reste à encaisser.',
  });
  const form = useZodForm(schema as unknown as z.ZodType<AddPaymentRequest, AddPaymentRequest>, {
    defaultValues: { amountCents: invoice.dueCents, method: 'cash' },
  });
  return (
    <Form
      form={form}
      onSubmit={async (body) => {
        await pay.mutateAsync({ invoiceId: invoice.id, body });
        onDone();
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <MoneyField name="amountCents" label={t.amount} required />
        <SelectField name="method" label={t.method} options={PAYMENT_METHODS.map((m) => ({ value: m, label: t.methods[m] }))} />
      </div>
      <FormError />
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onDone}>
          {t.closeWithout}
        </Button>
        <Button type="submit" loading={form.formState.isSubmitting}>
          {t.savePayment}
        </Button>
      </div>
    </Form>
  );
}

function CancelPaymentForm({ invoice, payment, onDone }: { invoice: InvoiceDto; payment: PaymentDto; onDone: () => void }) {
  const t = useText(billingText);
  const cancel = useCancelPayment(invoice.patient.id);
  const form = useZodForm(CancelPaymentRequest, { defaultValues: { reason: '' } });
  return (
    <Form
      form={form}
      onSubmit={async (body) => {
        await cancel.mutateAsync({ invoiceId: invoice.id, paymentId: payment.id, body });
        onDone();
      }}
    >
      <p className="font-medium tabular-nums">
        {t.note(invoice.number)} · {formatPrice(payment.amountCents)} · {t.methods[payment.method]}
      </p>
      <TextareaField name="reason" label={t.cancelReason} hint={t.cancelReasonHint} rows={2} required />
      <FormError />
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onDone}>
          {t.keep}
        </Button>
        <Button type="submit" variant="danger" loading={form.formState.isSubmitting}>
          {t.confirmCancelPayment}
        </Button>
      </div>
    </Form>
  );
}

function VoidForm({ invoice, onDone }: { invoice: InvoiceDto; onDone: () => void }) {
  const t = useText(billingText);
  const voidInvoice = useVoidInvoice(invoice.patient.id);
  const form = useZodForm(VoidInvoiceRequest, { defaultValues: { reason: '' } });
  return (
    <Form
      form={form}
      onSubmit={async (body) => {
        await voidInvoice.mutateAsync({ invoiceId: invoice.id, body });
        onDone();
      }}
    >
      <p className="font-medium">
        {t.note(invoice.number)} · {formatPrice(invoice.totalCents)}
      </p>
      <TextareaField name="reason" label={t.cancelReason} hint={t.cancelReasonHint} rows={2} required />
      <FormError />
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onDone}>
          {t.keep}
        </Button>
        <Button type="submit" variant="danger" loading={form.formState.isSubmitting}>
          {t.confirmVoid}
        </Button>
      </div>
    </Form>
  );
}

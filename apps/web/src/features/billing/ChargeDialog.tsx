import { formatPrice, invoiceTotal, InvoiceItemInput, PAYMENT_METHODS, PaymentMethod, safeText } from '@cura/shared';
import { Plus, Trash2 } from 'lucide-react';
import { useMemo } from 'react';
import { useFieldArray, useWatch } from 'react-hook-form';
import { z } from 'zod';
import { CheckboxField, Form, FormError, NumberField, SelectField, TextField, useZodForm } from '@/components/form/form';
import { MoneyField } from '@/components/form/special-fields';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { useAppointmentTypes } from '@/features/appointments/api';
import { useText } from '@/i18n';
import { useCreateInvoice } from './api';
import { billingText } from './text';

type Text = typeof billingText.fr;

/** Formulaire : les lignes, la gratuité, puis ce que le patient paie maintenant. */
const chargeSchema = (t: Text) =>
  z
    .object({
      items: z.array(InvoiceItemInput).min(1).max(20),
      free: z.boolean(),
      note: safeText(300).optional(),
      how: z.enum(['all', 'part', 'nothing']),
      amountCents: z.number().int().optional(),
      method: PaymentMethod,
    })
    .superRefine((v, ctx) => {
      const total = invoiceTotal(v.items);
      if (v.free && !v.note) ctx.addIssue({ code: 'custom', path: ['note'], message: 'Obligatoire' });
      if (!v.free && total === 0) ctx.addIssue({ code: 'custom', path: ['free'], message: t.freeVisitHint });
      if (!v.free && v.how === 'part') {
        if (!v.amountCents) ctx.addIssue({ code: 'custom', path: ['amountCents'], message: 'Obligatoire' });
        else if (v.amountCents > total)
          ctx.addIssue({ code: 'custom', path: ['amountCents'], message: 'Le montant reçu dépasse le total.' });
      }
    });

export interface ChargeTarget {
  patientId: string;
  patientName: string;
  doctorId: string;
  /** Visite encaissée, avec son soin et son tarif ; absent pour un acte sans rendez-vous. */
  visit?: { appointmentId: string; appointmentTypeId: string; typeLabel: string; priceCents: number };
}

/**
 * Le MÉDECIN indique les actes réalisés d'une visite (ou un acte sans rendez-vous) : lignes
 * préremplies avec le soin et son tarif, modifiables ; ou visite gratuite avec son motif. L'accueil
 * est prévenu et encaisse ; s'il a été payé directement, le médecin l'indique ici.
 */
/** Fin de consultation : les actes, puis la visite est terminée (ou terminée sans les actes). */
export interface FinishVisit {
  onSaved: () => Promise<void>;
  onSkip: () => void;
}

export function ChargeDialog({ target, onClose, finish }: { target: ChargeTarget | null; onClose: () => void; finish?: FinishVisit }) {
  const t = useText(billingText);
  return (
    <Dialog
      open={target !== null}
      onOpenChange={(o) => !o && onClose()}
      title={finish ? t.finishTitle : t.chargeTitle}
      description={target ? (finish ? t.finishHint(target.patientName) : t.chargeFor(target.patientName)) : undefined}
      size="lg"
    >
      {target && <ChargeForm key={target.visit?.appointmentId ?? target.patientId} target={target} onDone={onClose} finish={finish} />}
    </Dialog>
  );
}

function ChargeForm({ target, onDone, finish }: { target: ChargeTarget; onDone: () => void; finish?: FinishVisit }) {
  const t = useText(billingText);
  const create = useCreateInvoice(target.patientId);
  const cares = (useAppointmentTypes(target.doctorId).data ?? []).filter((c) => c.isActive);
  const schema = useMemo(() => chargeSchema(t), [t]);
  const v = target.visit;
  const form = useZodForm(schema, {
    defaultValues: {
      items: v
        ? [{ label: v.typeLabel, quantity: 1, unitPriceCents: v.priceCents, appointmentTypeId: v.appointmentTypeId }]
        : [{ label: '', quantity: 1, unitPriceCents: undefined as unknown as number }],
      free: false,
      note: '',
      // Le médecin déclare ; c'est l'accueil qui encaisse, sauf s'il a été payé directement.
      how: 'nothing',
      method: 'cash',
    },
  });
  const lines = useFieldArray({ control: form.control, name: 'items' });
  const [items, free, how, amount] = useWatch({ control: form.control, name: ['items', 'free', 'how', 'amountCents'] });
  const total = free
    ? 0
    : invoiceTotal((items ?? []).map((i) => ({ quantity: Number(i?.quantity) || 1, unitPriceCents: Number(i?.unitPriceCents) || 0 })));
  const paidNow = free || how === 'nothing' ? 0 : how === 'all' ? total : Math.min(Number(amount) || 0, total);

  return (
    <Form
      form={form}
      onSubmit={async (values) => {
        const sent = values.free ? values.items.map((i) => ({ ...i, unitPriceCents: 0 })) : values.items;
        const sum = invoiceTotal(sent);
        await create.mutateAsync({
          ...(v ? { appointmentId: v.appointmentId } : { doctorId: target.doctorId }),
          items: sent,
          note: values.note || undefined,
          payment:
            values.free || values.how === 'nothing' || sum === 0
              ? undefined
              : { amountCents: values.how === 'all' ? sum : values.amountCents!, method: values.method },
        });
        if (finish) await finish.onSaved();
        onDone();
      }}
    >
      <fieldset className="space-y-3">
        <legend className="font-medium">{t.lines}</legend>
        <ol className="space-y-3">
          {lines.fields.map((line, i) => (
            <li key={line.id} className="grid items-start gap-3 rounded-lg border border-border p-3 sm:grid-cols-[1fr_6rem_9rem_auto]">
              <TextField name={`items.${i}.label`} label={`${t.label} ${i + 1}`} required autoComplete="off" />
              <NumberField name={`items.${i}.quantity`} label={t.quantity} min={1} max={100} />
              {free ? (
                <p className="pt-8 text-sm text-ink-muted">{formatPrice(0)}</p>
              ) : (
                <MoneyField name={`items.${i}.unitPriceCents`} label={t.unitPrice} required />
              )}
              {lines.fields.length > 1 && (
                <Button size="sm" variant="ghost" className="sm:mt-7" onClick={() => lines.remove(i)} aria-label={t.removeLine(i + 1)}>
                  <Trash2 className="size-3.5" aria-hidden />
                </Button>
              )}
            </li>
          ))}
        </ol>
        <div className="flex flex-wrap items-center gap-2">
          {cares.length > 0 && (
            <label className="flex items-center gap-2 text-sm">
              <span className="sr-only">{t.addCare}</span>
              <select
                aria-label={t.addCare}
                className="h-8 rounded-md border border-border-strong bg-surface px-2 text-sm"
                value=""
                onChange={(e) => {
                  const care = cares.find((c) => c.id === e.target.value);
                  if (care)
                    lines.append({ label: care.label, quantity: 1, unitPriceCents: care.defaultPriceCents, appointmentTypeId: care.id });
                }}
              >
                <option value="">{t.addCare}…</option>
                {cares.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label} · {formatPrice(c.defaultPriceCents)}
                  </option>
                ))}
              </select>
            </label>
          )}
          {lines.fields.length < 20 && (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => lines.append({ label: '', quantity: 1, unitPriceCents: undefined as unknown as number })}
            >
              <Plus className="size-3.5" aria-hidden />
              {t.addFreeLine}
            </Button>
          )}
        </div>
      </fieldset>

      <CheckboxField name="free" label={t.freeVisit} hint={t.freeVisitHint} />
      {free ? (
        <TextField name="note" label={t.reason} hint={t.reasonHint} required autoComplete="off" />
      ) : (
        <TextField name="note" label={t.noteField} hint={t.noteHint} autoComplete="off" />
      )}

      <p className="flex items-baseline justify-between border-t border-border pt-3 text-lg font-semibold">
        <span>{t.total}</span>
        <span className="tabular-nums">{formatPrice(total)}</span>
      </p>

      {!free && total > 0 && (
        <fieldset className="space-y-3">
          <legend className="font-medium">{t.howPaid}</legend>
          <div className="flex flex-col gap-2">
            {(
              [
                ['all', t.payAll(formatPrice(total))],
                ['part', t.payPart],
                ['nothing', t.payNothing],
              ] as const
            ).map(([value, label]) => (
              <label key={value} className="flex items-center gap-2">
                <input type="radio" value={value} className="size-4 accent-primary" {...form.register('how')} />
                {label}
              </label>
            ))}
          </div>
          {how !== 'nothing' && (
            <div className="grid gap-4 sm:grid-cols-2">
              {how === 'part' && <MoneyField name="amountCents" label={t.amount} required />}
              <SelectField name="method" label={t.method} options={PAYMENT_METHODS.map((m) => ({ value: m, label: t.methods[m] }))} />
            </div>
          )}
          <p className="text-sm text-ink-muted">{t.remaining(formatPrice(Math.max(0, total - paidNow)))}</p>
        </fieldset>
      )}

      <FormError />
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={finish ? finish.onSkip : onDone}>
          {finish ? t.finishSkip : t.closeWithout}
        </Button>
        <Button type="submit" loading={form.formState.isSubmitting}>
          {finish ? t.finishSave : t.save}
        </Button>
      </div>
    </Form>
  );
}

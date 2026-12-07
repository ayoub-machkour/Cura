import type {
  AddPaymentRequest,
  CancelPaymentRequest,
  CashDayDto,
  CreateInvoiceRequest,
  InvoiceDto,
  Page,
  VoidInvoiceRequest,
} from '@cura/shared';
import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useApi } from '@/lib/api/provider';
import { keys } from '@/lib/query-keys';

export function useCashDay(doctorId: string | null, date: string) {
  const api = useApi();
  return useQuery({
    queryKey: keys.cashDay(doctorId ?? '', date),
    enabled: Boolean(doctorId),
    queryFn: ({ signal }) => api.get<CashDayDto>('/billing/day', { doctorId: doctorId!, date }, signal),
  });
}

/** Restes à payer, le plus récent d'abord ; `q` : nom du patient ou n° de note. */
export function useOutstanding(doctorId: string | null, q = '') {
  const api = useApi();
  return useInfiniteQuery({
    queryKey: [...keys.outstanding(doctorId ?? ''), q],
    enabled: Boolean(doctorId),
    placeholderData: keepPreviousData,
    queryFn: ({ pageParam, signal }) =>
      api.get<Page<InvoiceDto>>('/billing/outstanding', { doctorId: doctorId!, cursor: pageParam, limit: 20, ...(q ? { q } : {}) }, signal),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.page.nextCursor ?? undefined,
  });
}

export function useInvoices(patientId: string) {
  const api = useApi();
  return useInfiniteQuery({
    queryKey: keys.invoices(patientId),
    queryFn: ({ pageParam, signal }) =>
      api.get<Page<InvoiceDto>>(`/patients/${patientId}/invoices`, { cursor: pageParam, limit: 10 }, signal),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.page.nextCursor ?? undefined,
  });
}

/** Après chaque écriture : la caisse et la fiche du patient se rechargent. */
function useBillingMutation<TVars>(patientId: string, request: (vars: TVars) => Promise<InvoiceDto>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: request,
    onSuccess: () =>
      Promise.all([qc.invalidateQueries({ queryKey: keys.billing }), qc.invalidateQueries({ queryKey: keys.invoices(patientId) })]),
  });
}

export function useCreateInvoice(patientId: string) {
  const api = useApi();
  return useBillingMutation(patientId, (body: CreateInvoiceRequest) => api.post<InvoiceDto>(`/patients/${patientId}/invoices`, body));
}

export function useAddPayment(patientId: string) {
  const api = useApi();
  return useBillingMutation(patientId, ({ invoiceId, body }: { invoiceId: string; body: AddPaymentRequest }) =>
    api.post<InvoiceDto>(`/patients/${patientId}/invoices/${invoiceId}/payments`, body),
  );
}

export function useCancelPayment(patientId: string) {
  const api = useApi();
  return useBillingMutation(
    patientId,
    ({ invoiceId, paymentId, body }: { invoiceId: string; paymentId: string; body: CancelPaymentRequest }) =>
      api.post<InvoiceDto>(`/patients/${patientId}/invoices/${invoiceId}/payments/${paymentId}/cancel`, body),
  );
}

export function useVoidInvoice(patientId: string) {
  const api = useApi();
  return useBillingMutation(patientId, ({ invoiceId, body }: { invoiceId: string; body: VoidInvoiceRequest }) =>
    api.post<InvoiceDto>(`/patients/${patientId}/invoices/${invoiceId}/void`, body),
  );
}

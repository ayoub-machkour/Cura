/**
 * Page publique (sans compte) ouverte par le QR code d'un document imprimé : authentique ou
 * annulé, type, date, médecin, initiales du patient, nombre de lignes d'une ordonnance. Jamais le
 * contenu médical. L'API limite le débit : un code ne se devine pas en essayant.
 */
import {
  type DocumentVerificationDto,
  formatBirthDate,
  formatVerificationCode,
  MEDICAL_DOCUMENT_KIND_LABELS,
  VerificationCodeParams,
} from '@cura/shared';
import { useQuery } from '@tanstack/react-query';
import { ShieldCheck } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { Form, TextField, useZodForm } from '@/components/form/form';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { errorMessage, Spinner } from '@/components/ui/feedback';
import { LogoMark } from '@/components/ui/logo';
import { ApiError } from '@/lib/api/client';
import { useApi } from '@/lib/api/provider';
import { verifyText as t } from './text';

export function VerifyPage() {
  const raw = useParams().code;
  const parsed = raw ? VerificationCodeParams.safeParse({ code: raw }) : null;
  return (
    <div className="flex min-h-screen items-center justify-center p-6" lang="fr">
      <div className="w-full max-w-md">
        <LogoMark className="mx-auto mb-6 size-12" />
        <Card className="p-6">
          <div className="flex items-center gap-3">
            <ShieldCheck className="size-6 text-primary" aria-hidden />
            <h1 className="text-lg font-semibold">{t.title}</h1>
          </div>
          {parsed?.success ? (
            <Result code={parsed.data.code} />
          ) : (
            <>
              {parsed && (
                <Alert tone="danger" className="mt-4">
                  {t.badCode}
                </Alert>
              )}
              <CodeForm />
            </>
          )}
        </Card>
      </div>
    </div>
  );
}

function CodeForm() {
  const navigate = useNavigate();
  const form = useZodForm(VerificationCodeParams);
  return (
    <>
      <p className="mt-2 text-sm text-ink-muted">{t.intro}</p>
      <Form form={form} onSubmit={(v) => navigate(`/verifier/${v.code}`)} className="mt-4">
        <TextField
          name="code"
          label={t.code}
          hint={t.codeHint}
          required
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
        />
        <Button type="submit" className="w-full">
          {t.submit}
        </Button>
      </Form>
    </>
  );
}

function Result({ code }: { code: string }) {
  const api = useApi();
  const check = useQuery({
    queryKey: ['document-verification', code],
    queryFn: ({ signal }) => api.get<DocumentVerificationDto>(`/public/medical-documents/${code}`, undefined, signal),
    retry: false,
    staleTime: 60_000,
  });
  const again = (
    <Link to="/verifier" className="mt-5 block text-center text-sm font-medium text-primary underline-offset-2 hover:underline">
      {t.another}
    </Link>
  );

  if (check.isPending) return <Spinner label={t.checking} />;
  if (check.isError) {
    const unknown = check.error instanceof ApiError && check.error.status === 404;
    return (
      <>
        <p className="mt-2 font-mono text-sm">{formatVerificationCode(code)}</p>
        <Alert tone="danger" title={unknown ? t.unknownTitle : undefined} className="mt-4">
          {unknown ? t.unknown : errorMessage(check.error)}
        </Alert>
        {again}
      </>
    );
  }

  const d = check.data;
  const valid = d.status === 'valid';
  return (
    <>
      <p className="mt-2 font-mono text-sm">{formatVerificationCode(code)}</p>
      <Alert tone={valid ? 'success' : 'danger'} title={valid ? t.validTitle : t.cancelledTitle} className="mt-4">
        {valid ? t.valid : t.cancelled(formatBirthDate(d.cancelledOn ?? d.issuedOn))}
      </Alert>
      <dl className="mt-5 space-y-3">
        <Item label={t.kind}>{MEDICAL_DOCUMENT_KIND_LABELS[d.kind]}</Item>
        <Item label={t.issuedOn}>{formatBirthDate(d.issuedOn)}</Item>
        <Item label={t.doctor}>
          <p>
            Dr {d.doctor.firstName} {d.doctor.lastName}, {d.doctor.specialty}
          </p>
          <p className="text-sm text-ink-muted">{t.order(d.doctor.registrationNumber)}</p>
          {d.replacement && <p className="text-sm text-ink-muted">{t.replacement(d.replacement)}</p>}
        </Item>
        <Item label={t.patient}>{d.patientInitials}</Item>
        {d.lineCount !== null && <Item label={t.lines}>{t.lineCount(d.lineCount)}</Item>}
      </dl>
      <p className="mt-5 text-sm text-ink-muted">{t.compare}</p>
      {again}
    </>
  );
}

function Item({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-xs font-medium tracking-wide text-ink-muted uppercase">{label}</dt>
      <dd className="mt-0.5">{children}</dd>
    </div>
  );
}

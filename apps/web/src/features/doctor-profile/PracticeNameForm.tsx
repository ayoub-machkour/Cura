import { LIMITS, type PracticeDto, UpdatePracticeRequest } from '@cura/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Form, TextField, useZodForm } from '@/components/form/form';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { useText } from '@/i18n';
import { useApi } from '@/lib/api/provider';
import { profileText } from './text';

const PRACTICE_KEY = ['practice'] as const;

/** Nom du cabinet (saisi à l'installation), modifiable par le titulaire ou l'administrateur. */
export function PracticeNameForm() {
  const api = useApi();
  const practice = useQuery({ queryKey: PRACTICE_KEY, queryFn: () => api.get<PracticeDto>('/practice') });
  if (!practice.data) return null;
  return <NameForm key={practice.data.name} name={practice.data.name} />;
}

function NameForm({ name }: { name: string }) {
  const t = useText(profileText);
  const api = useApi();
  const qc = useQueryClient();
  const [saved, setSaved] = useState(false);
  const form = useZodForm(UpdatePracticeRequest, { defaultValues: { name } });
  const rename = useMutation({
    mutationFn: (body: UpdatePracticeRequest) => api.put<PracticeDto>('/practice', body),
    onSuccess: (p) => {
      setSaved(true);
      qc.setQueryData(PRACTICE_KEY, p);
    },
  });
  return (
    <Card className="p-5">
      <Form
        form={form}
        onSubmit={async (values) => {
          setSaved(false);
          await rename.mutateAsync(values);
        }}
        className="flex flex-wrap items-end gap-3"
      >
        <TextField
          name="name"
          label={t.practiceName}
          hint={saved ? t.renamed : t.practiceNameHint}
          maxLength={LIMITS.practiceName.max}
          className="min-w-64 flex-1"
          required
        />
        <Button type="submit" variant="secondary" loading={form.formState.isSubmitting}>
          {t.rename}
        </Button>
      </Form>
    </Card>
  );
}

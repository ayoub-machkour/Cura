import { Search, UserPlus, Users } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { Button } from '@/components/ui/button';
import { useCurrentUser } from '@/features/auth/session';
import { Card } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { EmptyState, ErrorState, Spinner } from '@/components/ui/feedback';
import { Input } from '@/components/ui/input';
import { LoadMore } from '@/components/ui/load-more';
import { ageFrom, formatBirthDate } from '@cura/shared';
import { formatPhone } from '@cura/shared';
import { fullName, searchable, useDebounced, usePatientList } from './api';
import { CreatePatientForm } from './PatientForm';

export function PatientListPage() {
  const user = useCurrentUser();
  const [params, setParams] = useSearchParams();
  const [search, setSearch] = useState(params.get('q') ?? '');
  const debounced = useDebounced(search);
  const list = usePatientList(debounced);
  const [creating, setCreating] = useState(false);
  const navigate = useNavigate();

  const onSearch = (value: string) => {
    setSearch(value);
    setParams(value ? { q: value } : {}, { replace: true });
  };
  const patients = list.data?.pages.flatMap((p) => p.data) ?? [];

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <h1 className="text-xl font-semibold">Patients</h1>
        {user.role !== 'intern' && (
          <Button onClick={() => setCreating(true)}>
            <UserPlus className="size-4" aria-hidden />
            Nouveau patient
          </Button>
        )}
      </div>

      <label className="relative block max-w-md">
        <span className="sr-only">Rechercher un patient</span>
        <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-subtle" aria-hidden />
        <Input
          value={search}
          onChange={(e) => onSearch(e.target.value)}
          placeholder="Nom, prénom ou téléphone…"
          className="pl-9"
          autoFocus
        />
      </label>

      <Card>
        {list.isError ? (
          <ErrorState error={list.error} onRetry={() => void list.refetch()} />
        ) : list.isPending ? (
          <Spinner />
        ) : patients.length === 0 ? (
          <EmptyState icon={<Users />} title={searchable(debounced) ? 'Aucun patient trouvé' : 'Aucun patient pour le moment'} />
        ) : (
          <>
            <table className="w-full text-left">
              <thead className="border-b border-border text-xs text-ink-muted">
                <tr>
                  <th scope="col" className="px-5 py-2.5 font-medium">
                    Patient
                  </th>
                  <th scope="col" className="px-5 py-2.5 font-medium">
                    Naissance
                  </th>
                  <th scope="col" className="px-5 py-2.5 font-medium">
                    Téléphone
                  </th>
                  <th scope="col" className="hidden px-5 py-2.5 font-medium md:table-cell">
                    Email
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {patients.map((p) => (
                  <tr key={p.id} className="relative cursor-pointer hover:bg-surface-muted focus-within:bg-surface-muted">
                    <td className="px-5 py-3">
                      {/* Lien « étiré » : toute la ligne ouvre le dossier, le nom reste un vrai lien (clavier, nouvel onglet). */}
                      <Link to={p.id} className="font-medium text-primary after:absolute after:inset-0 hover:underline">
                        {fullName(p)}
                      </Link>
                    </td>
                    <td className="px-5 py-3 text-ink-muted tabular-nums">
                      {formatBirthDate(p.birthDate)} ({ageFrom(p.birthDate)} ans)
                    </td>
                    <td className="px-5 py-3 tabular-nums">{formatPhone(p.phone)}</td>
                    <td className="hidden truncate px-5 py-3 text-ink-muted md:table-cell">{p.email ?? 'Non renseigné'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <LoadMore hasMore={list.hasNextPage} loading={list.isFetchingNextPage} onLoad={() => void list.fetchNextPage()} />
          </>
        )}
      </Card>

      <Dialog open={creating} onOpenChange={setCreating} title="Nouveau patient" size="lg">
        <CreatePatientForm onCreated={(p) => void navigate(p.id)} onCancel={() => setCreating(false)} />
      </Dialog>
    </div>
  );
}

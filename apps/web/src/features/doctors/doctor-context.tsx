/**
 * Médecin « courant » : la file d'attente et l'agenda sont toujours ceux d'un médecin.
 * - Un médecin voit le sien, sans choix possible.
 * - Le secrétariat et l'admin choisissent ; le choix est mémorisé sur ce poste.
 */
import type { DoctorDto, Page } from '@cura/shared';
import { useQuery } from '@tanstack/react-query';
import { createContext, type ReactNode, useCallback, useContext, useMemo, useState } from 'react';
import { useCurrentUser } from '@/features/auth/session';
import { useApi } from '@/lib/api/provider';
import { getLocale } from '@/i18n';

const STORAGE_KEY = 'cura.selectedDoctorId';

function readStored(): string | null {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}
function store(id: string): void {
  try {
    localStorage.setItem(STORAGE_KEY, id);
  } catch {
    // Stockage indisponible (navigation privée) : le choix n'est simplement pas mémorisé.
  }
}

export const doctorsKey = ['doctors'] as const;

/** Médecins du cabinet (un cabinet en compte quelques-uns : une page suffit). */
export function useDoctors() {
  const api = useApi();
  return useQuery({
    queryKey: doctorsKey,
    queryFn: ({ signal }) => api.get<Page<DoctorDto>>('/doctors', { limit: 100 }, signal),
    select: (page) => page.data,
    staleTime: 5 * 60_000,
  });
}

interface DoctorContextValue {
  doctors: DoctorDto[];
  doctor: DoctorDto | null;
  canChoose: boolean;
  select: (id: string) => void;
  isLoading: boolean;
}

const DoctorContext = createContext<DoctorContextValue | null>(null);

export function DoctorProvider({ children }: { children: ReactNode }) {
  const user = useCurrentUser();
  const { data: doctors = [], isLoading } = useDoctors();
  const [chosen, setChosen] = useState<string | null>(readStored);

  const select = useCallback((id: string) => {
    setChosen(id);
    store(id);
  }, []);

  const value = useMemo<DoctorContextValue>(() => {
    // Cabinet à un médecin titulaire : tout le monde (secrétariat, remplaçant, stagiaire) travaille
    // sur SON agenda. À défaut de titulaire désigné, le médecin choisi ou le premier actif.
    const active = doctors.filter((d) => d.isActive);
    const titular = active.find((d) => d.isTitular);
    const doctor =
      titular ??
      (user.role === 'doctor' ? active.find((d) => d.id === user.doctorId) : undefined) ??
      active.find((d) => d.id === chosen) ??
      active[0] ??
      null;
    return { doctors: active, doctor, canChoose: !titular && user.role !== 'doctor' && active.length > 1, select, isLoading };
  }, [doctors, user, chosen, select, isLoading]);

  return <DoctorContext.Provider value={value}>{children}</DoctorContext.Provider>;
}

export function useDoctorContext(): DoctorContextValue {
  const ctx = useContext(DoctorContext);
  if (!ctx) throw new Error('useDoctorContext doit être utilisé dans <DoctorProvider>');
  return ctx;
}

/** « Dr Benali », ou « الدكتور Benali » en darija. */
export const doctorName = (d: Pick<DoctorDto, 'lastName'>) => (getLocale() === 'ar' ? `الدكتور ${d.lastName}` : `Dr ${d.lastName}`);

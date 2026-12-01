import { CalendarClock, CalendarDays, GitMerge, ListOrdered, type LucideIcon, Stethoscope, UserCog, Users } from 'lucide-react';
import type { StaffRole } from '@/features/auth/session';

export interface NavItem {
  path: string;
  label: string;
  icon: LucideIcon;
  /** Miroir des autorisations de l'API : on n'affiche que ce que le rôle peut réellement faire. */
  roles: readonly StaffRole[];
}

const ALL: readonly StaffRole[] = ['admin', 'doctor', 'secretary'];

export const NAVIGATION = [
  { path: '/file', label: 'File d’attente', icon: ListOrdered, roles: ALL },
  { path: '/agenda', label: 'Agenda', icon: CalendarDays, roles: ALL },
  { path: '/patients', label: 'Patients', icon: Users, roles: ALL },
  { path: '/rapprochements', label: 'Dossiers à rapprocher', icon: GitMerge, roles: ALL },
  { path: '/soins', label: 'Soins et tarifs', icon: Stethoscope, roles: ['admin', 'doctor'] },
  { path: '/creneaux', label: 'Créneaux', icon: CalendarClock, roles: ['admin', 'secretary'] },
  { path: '/personnel', label: 'Personnel', icon: UserCog, roles: ['admin'] },
] as const satisfies readonly NavItem[];

export type NavPath = (typeof NAVIGATION)[number]['path'];

export const navigationFor = (role: StaffRole) => NAVIGATION.filter((item) => (item.roles as readonly StaffRole[]).includes(role));

export const ROLE_LABELS: Record<StaffRole, string> = { admin: 'Administrateur', doctor: 'Médecin', secretary: 'Secrétariat' };

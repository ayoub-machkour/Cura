import {
  Banknote,
  ChartColumn,
  CalendarClock,
  CalendarDays,
  CalendarOff,
  FileSignature,
  GitMerge,
  IdCard,
  ListOrdered,
  type LucideIcon,
  Stethoscope,
  Users,
  UsersRound,
} from 'lucide-react';
import type { StaffRole, StaffUser } from '@/features/auth/session';

export interface NavItem {
  path: string;
  label: string;
  icon: LucideIcon;
  /** Miroir des autorisations de l'API : on n'affiche que ce que le rôle peut réellement faire. */
  roles: readonly StaffRole[];
  /** Réservé au titulaire : masqué pour un médecin remplaçant (l'API le lui refuse aussi). */
  notForReplacement?: boolean;
}

const ALL: readonly StaffRole[] = ['doctor', 'secretary', 'intern'];
const STAFF: readonly StaffRole[] = ['doctor', 'secretary'];

export const NAVIGATION = [
  // Le médecin titulaire administre le cabinet : il démarre ici après l'installation.
  { path: '/file', label: 'File d’attente', icon: ListOrdered, roles: ALL },
  { path: '/agenda', label: 'Agenda', icon: CalendarDays, roles: ALL },
  { path: '/patients', label: 'Patients', icon: Users, roles: ALL },
  { path: '/caisse', label: 'Caisse', icon: Banknote, roles: STAFF },
  { path: '/rapprochements', label: 'Dossiers à rapprocher', icon: GitMerge, roles: STAFF },
  { path: '/soins', label: 'Soins et tarifs', icon: Stethoscope, roles: ['doctor'] },
  { path: '/profil-medecin', label: 'Profil et cabinet', icon: IdCard, roles: ['doctor'], notForReplacement: true },
  { path: '/papier-en-tete', label: 'Papier à en-tête', icon: FileSignature, roles: ['doctor'], notForReplacement: true },
  { path: '/creneaux', label: 'Créneaux', icon: CalendarClock, roles: ['doctor', 'secretary'], notForReplacement: true },
  { path: '/fermetures', label: 'Jours fériés et congés', icon: CalendarOff, roles: STAFF },
  { path: '/equipe', label: 'Équipe', icon: UsersRound, roles: ['doctor'], notForReplacement: true },
  { path: '/tableau-de-bord', label: 'Tableau de bord', icon: ChartColumn, roles: ['doctor'], notForReplacement: true },
] as const satisfies readonly NavItem[];

export type NavPath = (typeof NAVIGATION)[number]['path'];

export const isReplacement = (user: StaffUser) => user.access?.kind === 'replacement';

export const canSee = (item: NavItem, user: StaffUser) =>
  item.roles.includes(user.role) && !(item.notForReplacement && isReplacement(user));

export const navigationFor = (user: StaffUser) => NAVIGATION.filter((item) => canSee(item, user));

/**
 * Page ouverte après la connexion : celle demandée avant (lien, session expirée), si la personne
 * qui se connecte a le droit de l'ouvrir. Sinon la file d'attente : sur un poste partagé, la page
 * laissée par le médecin (« Équipe ») ne doit pas accueillir la secrétaire par « Accès réservé ».
 */
export function landingFor(user: StaffUser, from: string): string {
  const path = from.split(/[?#]/)[0]!;
  if (path === '/' || path === '') return '/file';
  const item = NAVIGATION.find((i) => path === i.path || path.startsWith(`${i.path}/`));
  return item && canSee(item, user) ? from : '/file';
}

export const ROLE_LABELS: Record<StaffRole, string> = {
  doctor: 'Médecin',
  secretary: 'Secrétariat',
  intern: 'Stagiaire',
};

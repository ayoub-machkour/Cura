import { type ClassValue, clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';

/** Fusionne des classes Tailwind (la dernière gagne en cas de conflit). */
export const cn = (...inputs: ClassValue[]) => twMerge(clsx(inputs));

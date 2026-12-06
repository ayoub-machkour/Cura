/**
 * Ajout d'un rendez-vous au calendrier du téléphone, sans permission ni accès au calendrier :
 *  - Android : l'écran « Nouvel événement » de l'application calendrier, déjà rempli (le patient enregistre) ;
 *  - sinon, ou sans application calendrier : un fichier .ics proposé au partage du téléphone.
 */
import { Platform } from 'react-native';
import { shareTextFile } from './files';
import { loadIntentLauncher } from './native-modules';

export interface CalendarEvent {
  /** Identifiant stable : le même rendez-vous ajouté deux fois remplace l'ancien (fichier .ics). */
  id: string;
  title: string;
  startsAt: string;
  endsAt: string;
  location: string | null;
  notes: string;
}

const stamp = (iso: string | Date) =>
  new Date(iso)
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}/, '');
const escapeText = (s: string) => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');

/** Lignes de 75 octets au plus (RFC 5545), coupées entre deux caractères (arabe : 2 octets par lettre). */
function fold(line: string): string {
  const parts: string[] = [];
  let current = '';
  let bytes = 0;
  for (const ch of line) {
    const code = ch.codePointAt(0)!;
    const size = code <= 0x7f ? 1 : code <= 0x7ff ? 2 : code <= 0xffff ? 3 : 4;
    const limit = parts.length === 0 ? 75 : 74; // la suite commence par une espace
    if (bytes + size > limit) {
      parts.push(current);
      current = '';
      bytes = 0;
    }
    current += ch;
    bytes += size;
  }
  parts.push(current);
  return parts.join('\r\n ');
}

/** Fichier iCalendar d'un rendez-vous (heures en UTC : justes dans tous les fuseaux). Fonction pure. */
export function icsFor(event: CalendarEvent, now: Date = new Date()): string {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Cura//Rendez-vous//FR',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${event.id}@cura`,
    `DTSTAMP:${stamp(now)}`,
    `DTSTART:${stamp(event.startsAt)}`,
    `DTEND:${stamp(event.endsAt)}`,
    `SUMMARY:${escapeText(event.title)}`,
    ...(event.location ? [`LOCATION:${escapeText(event.location)}`] : []),
    `DESCRIPTION:${escapeText(event.notes)}`,
    'END:VEVENT',
    'END:VCALENDAR',
  ];
  return `${lines.map(fold).join('\r\n')}\r\n`;
}

async function insertOnAndroid(event: CalendarEvent): Promise<boolean> {
  // Module natif absent (application installée avant son ajout) : repli sur le fichier .ics.
  const launcher = await loadIntentLauncher();
  if (!launcher) return false;
  try {
    await launcher.startActivityAsync('android.intent.action.INSERT', {
      data: 'content://com.android.calendar/events',
      extra: {
        // Horodatages en millisecondes : transmis en entier long par le module.
        beginTime: new Date(event.startsAt).getTime(),
        endTime: new Date(event.endsAt).getTime(),
        title: event.title,
        description: event.notes,
        ...(event.location ? { eventLocation: event.location } : {}),
      },
    });
    return true;
  } catch {
    return false; // aucune application calendrier
  }
}

export async function addToCalendar(event: CalendarEvent, dialogTitle: string): Promise<void> {
  if (Platform.OS === 'android' && (await insertOnAndroid(event))) return;
  await shareTextFile(
    `rendez-vous-${event.startsAt.slice(0, 10)}.ics`,
    icsFor(event),
    'text/calendar',
    dialogTitle,
    'public.calendar-event',
  );
}

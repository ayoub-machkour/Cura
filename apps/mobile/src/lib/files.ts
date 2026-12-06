/**
 * Fichiers du téléphone : choix (document, photo, appareil photo), envoi et ouverture.
 * Regroupé ici pour que le reste de l'application (et les tests) n'en dépende que par ces fonctions.
 *
 *  - Envoi : le fichier part directement du disque du téléphone (pas chargé en mémoire), corps brut.
 *  - Ouverture : téléchargé dans le cache de l'application. Une image s'affiche DANS l'application ;
 *    un PDF s'ouvre en lecture avec un lecteur du téléphone (« Ouvrir avec » sous Android, aperçu
 *    sous iOS). Le serveur a déjà refusé tout PDF à contenu actif (script, fichier joint…).
 */
import { type DocumentMimeType, mimeFromFileName } from '@cura/shared';
import * as DocumentPicker from 'expo-document-picker';
import {
  cacheDirectory,
  deleteAsync,
  downloadAsync,
  FileSystemUploadType,
  getContentUriAsync,
  uploadAsync,
  writeAsStringAsync,
} from 'expo-file-system/legacy';
import * as ImagePicker from 'expo-image-picker';
import * as Sharing from 'expo-sharing';
import { Platform } from 'react-native';
import { UserFacingError } from './errors';
import { loadIntentLauncher } from './native-modules';

export interface PickedFile {
  uri: string;
  name: string;
  mimeType: DocumentMimeType;
  /** Taille en octets si le téléphone la donne. */
  size: number | null;
}

export class UnsupportedPickError extends UserFacingError {
  constructor() {
    super('Formats acceptés : PDF, JPG ou PNG.', 'fileFormats');
  }
}

export class PermissionDeniedError extends UserFacingError {
  constructor(what: 'camera' | 'photos') {
    super(
      what === 'camera'
        ? 'Autorisez l’accès à l’appareil photo dans les réglages du téléphone pour photographier un document.'
        : 'Autorisez l’accès aux photos dans les réglages du téléphone pour choisir une image.',
      what === 'camera' ? 'cameraDenied' : 'photosDenied',
    );
  }
}

/** PDF ou image depuis les fichiers du téléphone. null si l'utilisateur annule. */
export async function pickDocument(): Promise<PickedFile | null> {
  const result = await DocumentPicker.getDocumentAsync({
    type: ['application/pdf', 'image/jpeg', 'image/png'],
    copyToCacheDirectory: true,
    multiple: false,
  });
  if (result.canceled) return null;
  const asset = result.assets[0]!;
  const mimeType = mimeFromFileName(asset.name) ?? knownMime(asset.mimeType);
  if (!mimeType) throw new UnsupportedPickError();
  return { uri: asset.uri, name: asset.name, mimeType, size: asset.size ?? null };
}

/**
 * Photo d'un document : appareil photo ou galerie. Enregistrée en JPEG, sans métadonnées EXIF
 * (le serveur les retire aussi). null si l'utilisateur annule.
 */
export async function pickPhoto(source: 'camera' | 'library'): Promise<PickedFile | null> {
  const permission =
    source === 'camera' ? await ImagePicker.requestCameraPermissionsAsync() : await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!permission.granted) throw new PermissionDeniedError(source === 'camera' ? 'camera' : 'photos');
  const options: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 0.8, exif: false, allowsEditing: false };
  const result = source === 'camera' ? await ImagePicker.launchCameraAsync(options) : await ImagePicker.launchImageLibraryAsync(options);
  if (result.canceled) return null;
  const asset = result.assets[0]!;
  const mimeType = knownMime(asset.mimeType) ?? 'image/jpeg';
  const name = asset.fileName ?? `Photo ${new Date().toISOString().slice(0, 10)}.${mimeType === 'image/png' ? 'png' : 'jpg'}`;
  return { uri: asset.uri, name, mimeType, size: asset.fileSize ?? null };
}

function knownMime(type: string | undefined | null): DocumentMimeType | null {
  return type === 'application/pdf' || type === 'image/jpeg' || type === 'image/png' ? type : null;
}

/** Envoi brut du fichier (Content-Type = son format). Renvoie le statut et le corps de la réponse. */
export async function uploadFile(
  url: string,
  file: PickedFile,
  headers: Record<string, string>,
): Promise<{ status: number; body: string }> {
  const res = await uploadAsync(url, file.uri, {
    httpMethod: 'POST',
    uploadType: FileSystemUploadType.BINARY_CONTENT,
    headers: { ...headers, 'content-type': file.mimeType, accept: 'application/json' },
  });
  return { status: res.status, body: res.body };
}

export class NoViewerError extends UserFacingError {
  constructor() {
    super('Aucune application de ce téléphone ne sait lire ce fichier. Installez un lecteur de PDF.', 'noViewer');
  }
}

/** Télécharge dans le cache de l'application (nom local sûr). `uri` seulement si tout s'est bien passé. */
export async function downloadFile(
  url: string,
  fileName: string,
  headers: Record<string, string>,
): Promise<{ status: number; uri?: string }> {
  // Nom local : seulement des caractères sûrs (jamais de chemin venu du serveur).
  const local = `${cacheDirectory}${Date.now()}-${fileName.replace(/[^\w.\-]+/g, '_')}`;
  const res = await downloadAsync(url, local, { headers });
  if (res.status !== 200) {
    await discardFile(local);
    return { status: res.status };
  }
  return { status: 200, uri: local };
}

/** Données de santé : pas de copie qui traîne dans le cache. */
export async function discardFile(uri: string): Promise<void> {
  await deleteAsync(uri, { idempotent: true });
}

/** Intent Android « VIEW » avec droit de LECTURE seule sur ce fichier (FLAG_GRANT_READ_URI_PERMISSION). */
const GRANT_READ = 1;

/**
 * Ouvre un PDF en LECTURE avec un lecteur du téléphone : sous Android, le choix « Ouvrir avec »
 * (lecteurs de PDF), qui n'a accès qu'à ce fichier, en lecture ; sous iOS, l'aperçu du système.
 * Se termine quand l'utilisateur revient dans l'application.
 */
export async function openWithViewer(uri: string, mimeType: string, title: string): Promise<void> {
  // Application installée avant l'ajout du module natif : repli sur le partage (en attendant la mise à jour).
  const launcher = Platform.OS === 'android' ? await loadIntentLauncher() : null;
  if (launcher) {
    const { startActivityAsync } = launcher;
    const data = await getContentUriAsync(uri);
    try {
      await startActivityAsync('android.intent.action.VIEW', { data, type: mimeType, flags: GRANT_READ });
    } catch {
      // Aucune activité ne sait ouvrir ce type de fichier.
      throw new NoViewerError();
    }
    return;
  }
  await Sharing.shareAsync(uri, { mimeType, dialogTitle: title, UTI: 'com.adobe.pdf' });
}

/** Partage explicite d'une image affichée (bouton « Partager » de la visionneuse). */
export async function shareFile(uri: string, mimeType: string, title: string): Promise<void> {
  await Sharing.shareAsync(uri, { mimeType, dialogTitle: title, UTI: 'public.image' });
}

/**
 * Partage d'un fichier texte produit par l'application (export de mes données, rendez-vous .ics) : écrit dans le cache,
 * proposé au partage du téléphone (enregistrer, envoyer par email…), puis retiré du cache au retour.
 */
export async function shareTextFile(
  fileName: string,
  content: string,
  mimeType: string,
  title: string,
  uti = 'public.json',
): Promise<void> {
  const local = `${cacheDirectory}${fileName.replace(/[^\w.\-]+/g, '_')}`;
  await writeAsStringAsync(local, content);
  try {
    await Sharing.shareAsync(local, { mimeType, dialogTitle: title, UTI: uti });
  } finally {
    await discardFile(local);
  }
}

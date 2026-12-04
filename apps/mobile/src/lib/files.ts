/**
 * Fichiers du téléphone : choix (document, photo, appareil photo), envoi et ouverture.
 * Regroupé ici pour que le reste de l'application (et les tests) n'en dépende que par ces fonctions.
 *
 *  - Envoi : le fichier part directement du disque du téléphone (pas chargé en mémoire), corps brut.
 *  - Ouverture : téléchargé dans le cache de l'application, puis ouvert avec la visionneuse
 *    du téléphone (PDF, image) via la feuille de partage.
 */
import { type DocumentMimeType, mimeFromFileName } from '@cura/shared';
import * as DocumentPicker from 'expo-document-picker';
import { cacheDirectory, deleteAsync, downloadAsync, FileSystemUploadType, uploadAsync } from 'expo-file-system/legacy';
import * as ImagePicker from 'expo-image-picker';
import * as Sharing from 'expo-sharing';
import { UserFacingError } from './errors';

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

/** Télécharge dans le cache puis ouvre avec la visionneuse du téléphone. Le fichier est retiré du cache ensuite. */
export async function downloadAndOpen(
  url: string,
  fileName: string,
  mimeType: string,
  headers: Record<string, string>,
): Promise<{ status: number }> {
  // Nom local : seulement des caractères sûrs (le nom d'origine reste celui proposé au partage).
  const local = `${cacheDirectory}${Date.now()}-${fileName.replace(/[^\w.\-]+/g, '_')}`;
  const res = await downloadAsync(url, local, { headers });
  if (res.status !== 200) {
    await deleteAsync(local, { idempotent: true });
    return { status: res.status };
  }
  try {
    await Sharing.shareAsync(local, {
      mimeType,
      dialogTitle: fileName,
      UTI: mimeType === 'application/pdf' ? 'com.adobe.pdf' : 'public.image',
    });
  } finally {
    // Données de santé : pas de copie qui traîne dans le cache.
    await deleteAsync(local, { idempotent: true });
  }
  return { status: 200 };
}

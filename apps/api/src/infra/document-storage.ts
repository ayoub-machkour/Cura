/**
 * Stockage des documents sur le disque de l'API.
 *
 *  - Chemins faits UNIQUEMENT d'identifiants (<dossier>/<document>) : aucun nom choisi par un
 *    utilisateur n'arrive dans un chemin (pas de traversée « ../ », pas de collision, pas de nom
 *    de patient visible sur le disque ni dans les sauvegardes).
 *  - Écriture atomique : le fichier est d'abord écrit dans « .incoming », synchronisé sur le disque,
 *    puis RENOMMÉ à sa place (même volume) : un fichier n'est jamais visible à moitié écrit.
 *  - La taille est comptée PENDANT la réception : un envoi trop gros est coupé, jamais stocké.
 */
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream, type ReadStream } from 'node:fs';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { type Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const KEY = new RegExp(`^${UUID}/${UUID}$`);
/** Octets lus en tête de fichier pour en reconnaître le format. */
const HEAD_BYTES = 16;

export class FileTooLargeError extends Error {
  constructor() {
    super('file too large');
  }
}

export interface StagedFile {
  path: string;
  sizeBytes: number;
  head: Buffer;
}

export class DiskDocumentStorage {
  private readonly root: string;
  private readonly incoming: string;

  constructor(root: string) {
    this.root = resolve(root);
    this.incoming = join(this.root, '.incoming');
  }

  static keyOf(patientId: string, documentId: string): string {
    return `${patientId}/${documentId}`;
  }

  /** Reçoit le flux dans un fichier temporaire, sans jamais dépasser `maxBytes`. */
  async stage(stream: Readable, maxBytes: number): Promise<StagedFile> {
    await mkdir(this.incoming, { recursive: true, mode: 0o700 });
    const path = join(this.incoming, randomUUID());
    let size = 0;
    let head = Buffer.alloc(0);
    const counter = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        size += chunk.length;
        if (size > maxBytes) return callback(new FileTooLargeError());
        if (head.length < HEAD_BYTES) head = Buffer.concat([head, chunk.subarray(0, HEAD_BYTES - head.length)]);
        callback(null, chunk);
      },
    });
    try {
      await pipeline(stream, counter, createWriteStream(path, { flags: 'wx', mode: 0o600, flush: true }));
    } catch (err) {
      await rm(path, { force: true });
      throw err;
    }
    return { path, sizeBytes: size, head };
  }

  /** Images : relues entières (30 Mo au plus) pour en retirer les métadonnées. */
  read(staged: StagedFile): Promise<Buffer> {
    return readFile(staged.path);
  }

  async replace(staged: StagedFile, content: Buffer): Promise<StagedFile> {
    await writeFile(staged.path, content, { mode: 0o600, flush: true });
    return { ...staged, sizeBytes: content.length };
  }

  async sha256(staged: StagedFile): Promise<string> {
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(staged.path)) hash.update(chunk as Buffer);
    return hash.digest('hex');
  }

  /** Met le fichier à sa place définitive (déjà synchronisé sur le disque à l'écriture : `flush`). */
  async commit(staged: StagedFile, key: string): Promise<void> {
    const target = this.pathOf(key);
    await mkdir(dirname(target), { recursive: true, mode: 0o700 });
    await rename(staged.path, target);
  }

  async discard(staged: StagedFile): Promise<void> {
    await rm(staged.path, { force: true });
  }

  openRead(key: string): ReadStream {
    return createReadStream(this.pathOf(key));
  }

  async remove(key: string): Promise<void> {
    await rm(this.pathOf(key), { force: true });
  }

  /** Clé validée puis résolue : impossible de sortir du dossier racine. */
  private pathOf(key: string): string {
    if (!KEY.test(key)) throw new Error('invalid storage key');
    const path = resolve(this.root, key);
    if (!path.startsWith(this.root + sep)) throw new Error('invalid storage key');
    return path;
  }
}

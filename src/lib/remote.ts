// Endroits où le carnet et le coffre des élèves sont enregistrés en ligne : le compte Carnet prof (Supabase) et, en plus
// si l'enseignant l'a réglé sur l'appareil, son dépôt GitHub privé. Même interface pour les deux : lire un fichier avec
// sa version, l'écrire seulement si la version n'a pas changé (sinon conflit : on relit et on refusionne).

import { GithubError, getFile, getFileAt, listVersions, putFile, type GithubConfig, type RemoteFile } from './github';

export type RemoteName = 'carnet' | 'coffre';

export interface FileVersion {
  id: string;
  date: string;
}

export interface RemoteStore {
  kind: 'account' | 'github';
  get(name: RemoteName): Promise<RemoteFile>;
  put(name: RemoteName, content: string, sha: string | null): Promise<void>;
  /** Le fichier a changé entre la lecture et l'écriture. */
  isConflict(err: unknown): boolean;
  versions(name: RemoteName, max: number): Promise<FileVersion[]>;
  versionAt(name: RemoteName, id: string): Promise<string | null>;
}

// ── GitHub ──────────────────────────────────────────────────────────────────

export const GITHUB_FILES: Record<RemoteName, (cfg: GithubConfig) => string> = {
  carnet: (cfg) => cfg.path,
  coffre: () => 'carnet-eps-eleves.chiffre.json',
};

export function githubStore(cfg: GithubConfig): RemoteStore {
  const at = (name: RemoteName) => ({ ...cfg, path: GITHUB_FILES[name](cfg) });
  return {
    kind: 'github',
    get: (name) => getFile(at(name)),
    async put(name, content, sha) {
      await putFile(at(name), content, sha, name === 'carnet' ? 'Mise à jour du carnet EPS' : 'Coffre des élèves (chiffré)');
    },
    isConflict: (err) => err instanceof GithubError && (err.status === 409 || err.status === 422),
    versions: async (name, max) => (await listVersions(at(name), max)).map((v) => ({ id: v.sha, date: v.date })),
    versionAt: (name, id) => getFileAt(at(name), id),
  };
}

// ── Compte (Supabase) ───────────────────────────────────────────────────────

export class AccountSyncError extends Error {
  constructor(
    message: string,
    public conflict = false,
  ) {
    super(message);
  }
}

/** Accès minimal à la base, pour pouvoir le remplacer dans les tests. */
export interface AccountDb {
  /** Version actuelle du fichier (null s'il n'existe pas). */
  version(name: RemoteName): Promise<number | null>;
  read(name: RemoteName): Promise<{ content: string; version: number } | null>;
  /** Écrit si la version est toujours `version` ; renvoie la nouvelle. Lève AccountSyncError(conflict) sinon. */
  write(name: RemoteName, content: string, version: number | null): Promise<number>;
  history(name: RemoteName, max: number): Promise<FileVersion[]>;
  historyAt(id: string): Promise<string | null>;
}

// Le carnet fait plusieurs Mo de JSON : il part compressé (gzip, puis base64), ce qui le rend environ 8 fois plus léger.
const GZ = 'gz:';

async function pipe(data: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const out = new Response(new Blob([data as BlobPart]).stream().pipeThrough(stream));
  return new Uint8Array(await out.arrayBuffer());
}

function toB64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

export async function pack(text: string): Promise<string> {
  if (typeof CompressionStream === 'undefined') return text;
  return GZ + toB64(await pipe(new TextEncoder().encode(text), new CompressionStream('gzip')));
}

export async function unpack(stored: string): Promise<string> {
  if (!stored.startsWith(GZ)) return stored;
  const bin = atob(stored.slice(GZ.length));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(await pipe(bytes, new DecompressionStream('gzip')));
}

/**
 * Le compte ne renvoie le contenu (plusieurs Mo) que s'il a changé depuis la dernière lecture ou écriture de cet appareil :
 * sinon on demande seulement le numéro de version, ce qui économise la bande passante du projet.
 */
export function accountStore(db: AccountDb): RemoteStore {
  const cache = new Map<RemoteName, { version: number; content: string }>();
  return {
    kind: 'account',
    async get(name) {
      const known = cache.get(name);
      if (known) {
        const v = await db.version(name);
        if (v === known.version) return { content: known.content, sha: String(v) };
      }
      const row = await db.read(name);
      if (!row) {
        cache.delete(name);
        return { content: null, sha: null };
      }
      const content = await unpack(row.content);
      cache.set(name, { version: row.version, content });
      return { content, sha: String(row.version) };
    },
    async put(name, content, sha) {
      const version = await db.write(name, await pack(content), sha === null ? null : Number(sha));
      cache.set(name, { version, content });
    },
    isConflict: (err) => err instanceof AccountSyncError && err.conflict,
    versions: (name, max) => db.history(name, max),
    async versionAt(_name, id) {
      const raw = await db.historyAt(id);
      return raw === null ? null : unpack(raw);
    },
  };
}

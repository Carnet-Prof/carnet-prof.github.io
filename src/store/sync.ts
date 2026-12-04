import { create } from 'zustand';
import type { AppData } from '../types';
import type { GithubConfig } from '../lib/github';
import { githubStore, type RemoteStore } from '../lib/remote';
import { accountRemote, useAccount } from './account';
import { mergeData, sameData } from '../lib/merge';
import { normalizeData, serialize } from './model';
import { useData } from './data';
import { syncVault, useVault } from './vault';
import { checkForUpdate } from '../lib/appUpdate';

const CONFIG_KEY = 'carnet-eps:github';

export const EMPTY_CONFIG: GithubConfig = {
  owner: '',
  repo: '',
  path: 'carnet-eps-data.json',
  branch: 'main',
  token: '',
};

function readConfig(): GithubConfig {
  try {
    const raw = localStorage.getItem(CONFIG_KEY);
    if (raw) return { ...EMPTY_CONFIG, ...JSON.parse(raw) };
  } catch {
    /* ignore */
  }
  return { ...EMPTY_CONFIG };
}

export const isConfigured = (c: GithubConfig) => !!(c.owner && c.repo && c.path && c.branch && c.token);

/** Lieux de synchronisation de cet appareil : le compte, puis le dépôt GitHub s'il est réglé (en plus). */
export function remotes(cfg: GithubConfig = useSync.getState().config): RemoteStore[] {
  const out: RemoteStore[] = [];
  const account = accountRemote();
  if (account) out.push(account);
  if (isConfigured(cfg)) out.push(githubStore(cfg));
  return out;
}

/** Y a-t-il une sauvegarde en ligne sur cet appareil (compte ou GitHub) ? */
export const useHasRemote = () => {
  const user = useAccount((s) => s.user);
  const github = useSync((s) => isConfigured(s.config));
  return !!user || github;
};

type Status = 'idle' | 'syncing' | 'ok' | 'error';

interface SyncState {
  config: GithubConfig;
  status: Status;
  error: string | null;
  lastSync: number | null;
  setConfig: (c: GithubConfig) => void;
  syncNow: (opts?: { silent?: boolean }) => Promise<boolean>;
}

let running: Promise<boolean> | null = null;
/** Demande arrivée pendant une synchro : une seconde passe suit (avec les lieux recalculés). */
let again: Promise<boolean> | null = null;

export const useSync = create<SyncState>((set, get) => ({
  config: readConfig(),
  status: 'idle',
  error: null,
  lastSync: null,

  setConfig(config) {
    try {
      localStorage.setItem(CONFIG_KEY, JSON.stringify(config));
    } catch {
      /* ignore */
    }
    set({ config, status: 'idle', error: null });
  },

  syncNow() {
    // Évite deux synchronisations simultanées : une demande pendant une synchro en relance une à la fin, et c'est
    // celle-là qu'on attend (la modification ou le compte arrivés entre-temps en font partie).
    if (running) {
      again ??= running.catch(() => false).then(() => {
        again = null;
        return get().syncNow();
      });
      return again;
    }
    const list = remotes(get().config);
    if (!list.length) return Promise.resolve(false);
    set({ status: 'syncing', error: null });
    running = (async () => {
      try {
        // Onglet resté sur une ancienne version : il effacerait ce qu'il ne connaît pas. On attend le rechargement.
        if (await checkForUpdate(true)) throw new Error("Nouvelle version de l'application en ligne : rechargez la page pour synchroniser.");
        // Le compte d'abord, puis GitHub : chacun fusionne avec ce qu'a déjà l'appareil.
        const errors: string[] = [];
        for (const store of list) {
          try {
            await runSync(store);
            // Coffre des élèves : fichier chiffré à part, après le carnet.
            await syncVault(store);
          } catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            errors.push(list.length > 1 ? `${store.kind === 'account' ? 'Compte' : 'GitHub'} : ${message}` : message);
          }
        }
        if (errors.length) throw new Error(errors.join(' · '));
        // Tous les lieux ont répondu : on sait s'il existe un coffre en ligne (sinon on peut en créer un).
        if (useVault.getState().status !== 'loading') useVault.setState({ checked: true });
        set({ status: 'ok', lastSync: Date.now(), error: null });
        return true;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        set({ status: 'error', error: message });
        return false;
      } finally {
        running = null;
      }
    })();
    return running;
  },
}));

/** Tire, fusionne, pousse. Réessaie si quelqu'un a écrit entre-temps. */
export async function runSync(store: RemoteStore): Promise<void> {
  for (let attempt = 0; attempt < 4; attempt++) {
    const remote = await store.get('carnet');
    const local: AppData = useData.getState().data;

    let remoteData: AppData | null = null;
    // Le fichier existe (il a une version) mais son contenu n'a pas pu être lu : on n'écrit surtout pas par-dessus.
    if (remote.sha && !remote.content?.trim()) {
      throw new Error('Le carnet en ligne n’a pas pu être lu : synchronisation interrompue pour ne rien écraser. Réessayez dans un moment.');
    }
    if (remote.content) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(remote.content);
      } catch {
        throw new Error("Le fichier distant n'est pas un JSON valide : synchronisation interrompue pour ne rien écraser.");
      }
      // Un JSON qui n'est pas un carnet deviendrait un carnet vide, et la fusion écraserait tout : on s'arrête.
      const p = parsed as { schemaVersion?: unknown; settings?: unknown } | null;
      if (!p || typeof p !== 'object' || p.schemaVersion !== 1 || !p.settings || typeof p.settings !== 'object') {
        throw new Error('Le carnet en ligne n’a pas pu être lu : synchronisation interrompue pour ne rien écraser. Réessayez dans un moment.');
      }
      remoteData = normalizeData(parsed);
    }

    const merged = remoteData ? mergeData(local, remoteData) : local;
    if (!sameData(merged, local)) useData.getState().applyData(merged);

    if (remoteData && sameData(merged, remoteData)) return; // rien à envoyer

    try {
      await store.put('carnet', serialize(merged), remote.sha);
      return;
    } catch (err) {
      if (store.isConflict(err) && attempt < 3) continue;
      throw err;
    }
  }
}

// ── Synchronisation automatique ─────────────────────────────────────────────

let timer: ReturnType<typeof setTimeout> | undefined;

function scheduleAutoSync(delay: number) {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    const s = useSync.getState();
    if (remotes(s.config).length && navigator.onLine) void s.syncNow();
  }, delay);
}

export function startAutoSync() {
  let lastRevision = useData.getState().revision;
  useData.subscribe((state) => {
    if (state.revision !== lastRevision) {
      lastRevision = state.revision;
      scheduleAutoSync(6000);
    }
  });
  let lastVault = useVault.getState().revision;
  useVault.subscribe((state) => {
    if (state.revision !== lastVault) {
      lastVault = state.revision;
      scheduleAutoSync(4000);
    }
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      const { lastSync } = useSync.getState();
      if (!lastSync || Date.now() - lastSync > 60_000) scheduleAutoSync(300);
    }
  });
  window.addEventListener('online', () => scheduleAutoSync(500));
  scheduleAutoSync(1200);
}

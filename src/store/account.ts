import { create } from 'zustand';
import { clear as idbClear, get as idbGet, set as idbSet } from 'idb-keyval';
import { stopPersistence } from './data';
import { stopVaultPersistence } from './vault';
import type { SupabaseClient } from '@supabase/supabase-js';
import { AccountSyncError, accountStore, type AccountDb, type RemoteName, type RemoteStore } from '../lib/remote';

// Comptes Carnet prof : e-mail + mot de passe (service Auth de Supabase, projet propre à Carnet prof, séparé de Road2Fit). Chaque compte garde en ligne son carnet (compressé) et son coffre des élèves (chiffré sur l'appareil avec le
// mot de passe du coffre : le serveur ne voit jamais les noms). Claude passe par la fonction carnet-ai, avec la clé du projet.
// Tables et règles : docs/supabase-comptes.sql.

export const SUPABASE_URL = 'https://ifiqbefhulkuprxlifkv.supabase.co';
/** Clé « publishable » : publique par conception (les règles de la base protègent les données). */
export const SUPABASE_KEY = 'sb_publishable_14rLvB-kNWAZgoPHFw8QgA_ywrQNJFm';
export const AI_URL = `${SUPABASE_URL}/functions/v1/carnet-ai`;

/** Compte à qui appartiennent les données de cet appareil (localStorage, et aussi IndexedDB à côté des données). */
const OWNER_KEY = 'carnet-eps:compte';

/** Compte noté dans IndexedDB avec les données (undefined = données d'avant les comptes, ou appareil vide). */
export async function dataOwner(): Promise<string | undefined> {
  try {
    return await idbGet<string>(OWNER_KEY);
  } catch {
    return undefined;
  }
}
const SESSION_KEY = 'carnet-eps:session';
/** Réglages d'appareil gardés après une déconnexion (thème, choix de parité…). */
const KEEP = new Set(['carnet-eps:prefs', 'carnet-eps:groupes-parite']);

export interface AccountUser {
  id: string;
  email: string;
}

function readOwner(): AccountUser | null {
  try {
    const raw = JSON.parse(localStorage.getItem(OWNER_KEY) ?? 'null');
    return raw && typeof raw.id === 'string' ? { id: raw.id, email: String(raw.email ?? '') } : null;
  } catch {
    return null;
  }
}

let sb: Promise<SupabaseClient> | null = null;
export function supabase(): Promise<SupabaseClient> {
  // Échec de chargement (hors ligne) : on réessaiera au prochain appel au lieu de rester en échec.
  sb ??= import('@supabase/supabase-js')
    .then(({ createClient }) =>
      createClient(SUPABASE_URL, SUPABASE_KEY, {
        auth: { storageKey: SESSION_KEY, persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'pkce' },
      }),
    )
    .catch((e) => {
      sb = null;
      throw e;
    });
  return sb;
}

/** Jeton de la session en cours (rafraîchi si besoin), ou null. */
export async function accessToken(): Promise<string | null> {
  try {
    const { data } = await (await supabase()).auth.getSession();
    return data.session?.access_token ?? null;
  } catch {
    return null;
  }
}

/** Message simple pour une erreur de connexion ou d'inscription. */
export function friendlyAuthError(e: unknown): string {
  const raw = String((e as { message?: string })?.message ?? e ?? '').toLowerCase();
  const code = String((e as { code?: string })?.code ?? '');
  if (/invalid login credentials|invalid_grant/.test(raw) || code === 'invalid_credentials') return 'E-mail ou mot de passe incorrect.';
  if (/already registered|already been registered|user_already_exists/.test(raw)) return 'Un compte existe déjà avec cet e-mail : connectez-vous.';
  if (/database error saving new user|invitation invalide/.test(raw)) return "Code d'invitation incorrect.";
  if (/password should be at least|weak_password|at least 6/.test(raw)) return 'Mot de passe trop court : 8 caractères au moins.';
  if (/email not confirmed/.test(raw)) return "Adresse e-mail pas encore confirmée : ouvrez le message reçu, puis reconnectez-vous ici.";
  if (/rate limit|too many|429/.test(raw)) return 'Trop de tentatives : réessayez dans quelques minutes.';
  if (/valid email|invalid format|email_address_invalid/.test(raw)) return 'Adresse e-mail invalide.';
  if (/fetch|network|failed to/.test(raw)) return 'Pas de connexion internet.';
  return 'Erreur du service de comptes. Réessayez.';
}

export type SignInResult = { ok: true; user: AccountUser; member: boolean } | { ok: false; error: string; info?: boolean };

interface AccountState {
  /** Propriétaire des données de cet appareil (gardé hors ligne). null = écran de connexion. */
  user: AccountUser | null;
  signIn: (email: string, password: string) => Promise<SignInResult>;
  signUp: (email: string, password: string, code: string, library?: boolean) => Promise<SignInResult>;
  /** Compte existant sans accès : devient membre de Carnet prof avec le code. */
  join: (code: string) => Promise<boolean>;
  /** Les données de cet appareil appartiennent désormais à ce compte. */
  adopt: (user: AccountUser) => Promise<void>;
  /** Hors ligne, appareil avec des données d'avant les comptes : ouvrir quand même, sans synchro avec un compte. */
  offline: boolean;
  continueOffline: () => void;
  sendReset: (email: string) => Promise<string | null>;
  setPassword: (password: string) => Promise<string | null>;
  /** Déconnexion : efface les données de cet appareil (elles restent dans le compte) puis recharge. */
  signOut: () => Promise<void>;
}

const isMember = async (client: SupabaseClient) => {
  const { data, error } = await client.rpc('carnet_is_member');
  if (error) throw error;
  return data === true;
};

export const useAccount = create<AccountState>((set) => ({
  user: readOwner(),
  offline: false,
  continueOffline: () => set({ offline: true }),

  async signIn(email, password) {
    try {
      const client = await supabase();
      const { data, error } = await client.auth.signInWithPassword({ email: email.trim(), password });
      if (error || !data.user) return { ok: false, error: friendlyAuthError(error) };
      return { ok: true, user: { id: data.user.id, email: data.user.email ?? email.trim() }, member: await isMember(client) };
    } catch (e) {
      return { ok: false, error: friendlyAuthError(e) };
    }
  },

  async signUp(email, password, code, library = false) {
    try {
      const client = await supabase();
      const { data, error } = await client.auth.signUp({
        email: email.trim(),
        password,
        options: { data: { invite: code.trim(), app: 'carnet-eps', library: library ? 'true' : 'false' }, emailRedirectTo: location.origin + location.pathname },
      });
      if (error || !data.user) return { ok: false, error: friendlyAuthError(error) };
      // Confirmation par e-mail demandée par le projet : pas encore de session.
      if (!data.session)
        return { ok: false, info: true, error: 'Ouvrez l’e-mail de confirmation reçu, puis revenez ici vous connecter.' };
      return { ok: true, user: { id: data.user.id, email: data.user.email ?? email.trim() }, member: await isMember(client) };
    } catch (e) {
      return { ok: false, error: friendlyAuthError(e) };
    }
  },

  async join(code) {
    try {
      const { data, error } = await (await supabase()).rpc('carnet_join', { p_code: code.trim() });
      return !error && data === true;
    } catch {
      return false;
    }
  },

  async adopt(user) {
    try {
      await idbSet(OWNER_KEY, user.id);
    } catch {
      /* rien */
    }
    try {
      localStorage.setItem(OWNER_KEY, JSON.stringify(user));
    } catch {
      /* stockage indisponible */
    }
    store = null;
    set({ user, offline: false });
  },

  async sendReset(email) {
    try {
      const { error } = await (await supabase()).auth.resetPasswordForEmail(email.trim(), { redirectTo: location.origin + location.pathname + '?reset=1' });
      return error ? friendlyAuthError(error) : null;
    } catch (e) {
      return friendlyAuthError(e);
    }
  },

  async setPassword(password) {
    try {
      const { error } = await (await supabase()).auth.updateUser({ password });
      return error ? friendlyAuthError(error) : null;
    } catch (e) {
      return friendlyAuthError(e);
    }
  },

  async signOut() {
    try {
      await (await supabase()).auth.signOut({ scope: 'local' });
    } catch {
      /* hors ligne : la session locale est effacée ci-dessous */
    }
    await wipeDevice();
    location.reload();
  },
}));

/** Efface de cet appareil tout ce qui appartient au compte (carnet, coffre, jeton GitHub, clé d'API, session). */
export async function wipeDevice(keepSession = false) {
  stopPersistence();
  await stopVaultPersistence();
  try {
    await idbClear();
  } catch {
    /* rien */
  }
  try {
    for (const k of Object.keys(localStorage)) if (k.startsWith('carnet-eps:') && !KEEP.has(k) && !(keepSession && k.startsWith(SESSION_KEY))) localStorage.removeItem(k);
    for (const k of Object.keys(sessionStorage)) if (k.startsWith('carnet-eps:')) sessionStorage.removeItem(k);
  } catch {
    /* rien */
  }
}

// ── Fichiers du compte (carnet, coffre) ─────────────────────────────────────

function syncError(e: unknown): AccountSyncError {
  if (e instanceof AccountSyncError) return e;
  const err = e as { code?: string; message?: string; status?: number };
  if (err?.code === '40001') return new AccountSyncError('Conflit : modifié ailleurs.', true);
  if (err?.code === '42501') return new AccountSyncError("Ce compte n'a pas encore accès à Carnet prof : Réglages › Compte, donnez le code d'invitation.");
  if (err?.code === 'PGRST301' || err?.code === 'PGRST303' || err?.status === 401) return new AccountSyncError('Session expirée : reconnectez-vous dans Réglages › Compte.');
  if (/fetch|network|failed to/i.test(err?.message ?? '')) return new AccountSyncError('Pas de connexion au compte.');
  return new AccountSyncError(`Erreur du compte en ligne${err?.message ? ` (${err.message})` : ''}.`);
}

async function signedIn(): Promise<SupabaseClient> {
  const client = await supabase();
  const { data } = await client.auth.getSession();
  const owner = useAccount.getState().user;
  if (!data.session) throw new AccountSyncError('Session expirée : reconnectez-vous dans Réglages › Compte.');
  // Jamais les données de cet appareil dans le compte de quelqu'un d'autre.
  if (!owner || data.session.user.id !== owner.id) throw new AccountSyncError("Ce n'est pas le compte de cet appareil : reconnectez-vous avec le bon compte.");
  return client;
}

const supabaseDb: AccountDb = {
  async version(name: RemoteName) {
    try {
      const { data, error } = await (await signedIn()).from('carnet_files').select('version').eq('name', name).maybeSingle();
      if (error) throw error;
      return data ? Number(data.version) : null;
    } catch (e) {
      throw syncError(e);
    }
  },
  async read(name) {
    try {
      const { data, error } = await (await signedIn()).from('carnet_files').select('content, version').eq('name', name).maybeSingle();
      if (error) throw error;
      return data ? { content: String(data.content), version: Number(data.version) } : null;
    } catch (e) {
      throw syncError(e);
    }
  },
  async write(name, content, version) {
    try {
      const { data, error } = await (await signedIn()).rpc('carnet_put', { p_name: name, p_content: content, p_version: version });
      if (error) throw error;
      return Number(data);
    } catch (e) {
      throw syncError(e);
    }
  },
  async history(name, max) {
    try {
      const { data, error } = await (await signedIn()).from('carnet_files_history').select('id, saved_at').eq('name', name).order('id', { ascending: false }).limit(max);
      if (error) throw error;
      return (data ?? []).map((r) => ({ id: String(r.id), date: String(r.saved_at) }));
    } catch (e) {
      throw syncError(e);
    }
  },
  async historyAt(id) {
    try {
      const { data, error } = await (await signedIn()).from('carnet_files_history').select('content').eq('id', Number(id)).maybeSingle();
      if (error) throw error;
      return data ? String(data.content) : null;
    } catch (e) {
      throw syncError(e);
    }
  },
};

let store: RemoteStore | null = null;
/** Le compte comme lieu de synchronisation (null si personne n'est connecté sur cet appareil). */
export function accountRemote(): RemoteStore | null {
  if (!useAccount.getState().user) return null;
  store ??= accountStore(supabaseDb);
  return store;
}

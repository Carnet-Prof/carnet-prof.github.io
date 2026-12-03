// Bibliothèque collaborative de situations. Chaque enseignant choisit d'y participer (case à l'inscription, interrupteur
// dans Réglages). S'il participe, les situations de sa bibliothèque y sont recopiées par l'application après chaque
// synchronisation réussie du compte, et il voit celles des autres participants, en lecture seule.
// Ses situations restent dans son carnet : la copie commune n'est qu'un miroir. On n'y retire une situation que si elle a
// été supprimée du carnet (pierre tombale), jamais parce qu'un appareil pas encore à jour ne la connaît pas.

import { create } from 'zustand';
import type { Animation, AppData, Arrow, Exercise, Frame, Token, TokenPos } from '../types';
import { supabase, useAccount } from './account';
import { useData } from './data';
import { useSync } from './sync';
import { newExercise } from './model';
import { TOKEN_LABELS } from '../animation/engine';
import { COURTS } from '../lib/defaults';
import { BLOCK_KINDS } from '../lib/defaults';

/** Situation d'un collègue, telle qu'on l'affiche. */
export interface SharedExercise extends Exercise {
  author: string;
  authorName: string;
}

interface Row {
  author: string;
  id: string;
  author_name: string;
  data: unknown;
}

interface SharedState {
  /** null : pas encore su (hors ligne, pas de compte). */
  joined: boolean | null;
  /** Situations des collègues (les siennes sont dans le carnet). */
  items: SharedExercise[];
  loading: boolean;
  error: string | null;
  /** Dernière lecture des situations des collègues. */
  fetchedAt: number;
  refresh: () => Promise<void>;
  /** Relit si la dernière lecture date de plus de quelques minutes. */
  refreshIfStale: () => void;
  setJoined: (on: boolean) => Promise<boolean>;
  publish: () => Promise<void>;
}

const PAGE = 1000;
const BATCH = 100;

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');
const strings = (v: unknown, n: number, max: number) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, n).map((x) => x.slice(0, max)) : []);

const num = (v: unknown, min: number, max: number, def: number) => {
  const n = Number(v);
  return typeof v === 'number' && Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def;
};
const arr = (v: unknown, n: number): Array<Record<string, unknown>> =>
  Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => !!x && typeof x === 'object').slice(0, n) : [];
const ARROWS = ['move', 'pass', 'dribble', 'shoot', 'line'];

/** Schéma animé d'un collègue : reconstruit champ par champ, avec des types sûrs (sinon l'écran planterait). */
export function cleanAnimation(v: unknown): Animation | null {
  if (!v || typeof v !== 'object') return null;
  const a = v as Record<string, unknown>;
  const tokens: Token[] = arr(a.tokens, 80).flatMap((t) =>
    typeof t.id === 'string' && typeof t.kind === 'string' && t.kind in TOKEN_LABELS
      ? [{ id: t.id.slice(0, 40), kind: t.kind as Token['kind'], label: str(t.label, 40), color: str(t.color, 30) || '#2563eb', size: num(t.size, 0.3, 4, 1) }]
      : [],
  );
  const ids = new Set(tokens.map((t) => t.id));
  const frames: Frame[] = arr(a.frames, 40).map((f, i) => {
    const pos: Record<string, TokenPos> = {};
    const raw = f.pos && typeof f.pos === 'object' ? (f.pos as Record<string, Record<string, unknown>>) : {};
    for (const id of ids) {
      const q = raw[id] && typeof raw[id] === 'object' ? raw[id] : {};
      const p: TokenPos = { x: num(q.x, -20, 120, 50), y: num(q.y, -20, 120, 50) };
      if (q.hidden === true) p.hidden = true;
      if (typeof q.carry === 'string' && ids.has(q.carry)) {
        p.carry = q.carry;
        p.dx = num(q.dx, -50, 50, 0);
        p.dy = num(q.dy, -50, 50, 0);
      }
      if (typeof q.rot === 'number') p.rot = num(q.rot, -360, 360, 0);
      pos[id] = p;
    }
    const arrows: Arrow[] = arr(f.arrows, 40).map((r, k) => ({
      id: typeof r.id === 'string' ? r.id.slice(0, 40) : `a${k}`,
      x1: num(r.x1, -20, 120, 0),
      y1: num(r.y1, -20, 120, 0),
      x2: num(r.x2, -20, 120, 0),
      y2: num(r.y2, -20, 120, 0),
      style: (typeof r.style === 'string' && ARROWS.includes(r.style) ? r.style : 'move') as Arrow['style'],
      color: str(r.color, 30) || '#111827',
    }));
    return {
      id: typeof f.id === 'string' ? f.id.slice(0, 40) : `f${i}`,
      caption: str(f.caption, 300),
      holdMs: num(f.holdMs, 0, 20000, 700),
      moveMs: num(f.moveMs, 0, 20000, 1300),
      pos,
      arrows,
    };
  });
  if (!frames.length) return null;
  const court = COURTS.some((c) => c.id === a.court) ? (a.court as Animation['court']) : 'blank';
  return { court, tokens, frames };
}

/** Ce qui part dans la bibliothèque commune : une liste fixe de champs (pas de fiches sur mesure, qui peuvent être pré-remplies). */
export function sharedFields(e: Exercise) {
  return {
    updatedAt: e.updatedAt,
    title: e.title,
    activityId: e.activityId,
    kind: e.kind,
    minutes: e.minutes,
    tags: e.tags,
    text: e.text,
    materials: e.materials,
    animation: e.animation,
    sheets: e.sheets,
    classLevels: e.classLevels,
  };
}

/** Une ligne venue d'un autre compte : on ne garde que des champs attendus, de types sûrs. */
export function toShared(row: Row): SharedExercise | null {
  const d = row.data as Record<string, unknown> | null;
  if (!d || typeof d !== 'object' || typeof row.id !== 'string') return null;
  const base = newExercise();
  const animation = cleanAnimation(d.animation);
  const kind = typeof d.kind === 'string' && d.kind in BLOCK_KINDS ? (d.kind as Exercise['kind']) : base.kind;
  const minutes = Number(d.minutes);
  return {
    ...base,
    id: row.id,
    updatedAt: Number(d.updatedAt) || base.updatedAt,
    title: str(d.title, 200),
    activityId: typeof d.activityId === 'string' ? d.activityId.slice(0, 60) : null,
    kind,
    minutes: Number.isFinite(minutes) && minutes > 0 && minutes <= 240 ? Math.round(minutes) : base.minutes,
    tags: strings(d.tags, 30, 60),
    text: str(d.text, 20000),
    materials: str(d.materials, 5000),
    animation,
    sheets: strings(d.sheets, 30, 60),
    classLevels: strings(d.classLevels, 20, 20),
    author: row.author,
    authorName: str(row.author_name, 80).trim(),
  };
}

/** Les situations de l'exemple de démonstration ne sont pas partagées (tous les nouveaux comptes les ont). */
const SAMPLE_TITLES = new Set(['Passes en triangle', '3 contre 2 en transition', 'Échange en coopération', 'Slalom entre les plots', 'Passe et va (2 contre 1)']);
const isSample = (e: Exercise) => e.tags.includes('exemple') && SAMPLE_TITLES.has(e.title);

/** Ce qu'il faut envoyer et retirer pour que la copie commune suive le carnet. */
export function planPublish(data: Pick<AppData, 'exercises' | 'deleted'>, remote: Map<string, { updatedAt: number; name: string }>): { put: Exercise[]; remove: string[] } {
  const put = Object.values(data.exercises).filter((e) => {
    const r = remote.get(e.id);
    return e.id.length >= 1 && e.id.length <= 40 && !isSample(e) && (!r || e.updatedAt > r.updatedAt);
  });
  // Retirée seulement si elle a été supprimée du carnet après la version en ligne (jamais parce qu'elle manque ici).
  const remove = [...remote.entries()].filter(([id, r]) => !data.exercises[id] && data.deleted[id] !== undefined && data.deleted[id] >= r.updatedAt).map(([id]) => id);
  return { put, remove };
}

async function client() {
  const c = await supabase();
  const { data } = await c.auth.getSession();
  const user = useAccount.getState().user;
  if (!data.session || !user || data.session.user.id !== user.id) throw new Error('Connectez-vous à votre compte pour la bibliothèque commune.');
  return { c, uid: user.id };
}

async function allRows(): Promise<Row[]> {
  const { c } = await client();
  const out: Row[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await c.from('carnet_shared_exercises').select('author,id,author_name,data').order('author').order('id').range(from, from + PAGE - 1);
    if (error) throw error;
    out.push(...((data ?? []) as Row[]));
    if (!data || data.length < PAGE) return out;
  }
}

const teacherName = () => useData.getState().data.settings.teacher.trim().slice(0, 80);
const message = (e: unknown) => (e instanceof Error ? e.message : typeof e === 'object' && e && 'message' in e ? String((e as { message: unknown }).message) : String(e));

let publishing: Promise<void> | null = null;
/** Empreinte du carnet au dernier envoi réussi : rien à envoyer tant qu'elle ne change pas. */
let published = '';
const fingerprint = (d: AppData) =>
  `${teacherName()}|${Object.values(d.exercises)
    .map((e) => `${e.id}:${e.updatedAt}`)
    .sort()
    .join(',')}|${Object.keys(d.deleted).length}`;

export const useSharedLibrary = create<SharedState>((set, get) => ({
  joined: null,
  items: [],
  loading: false,
  error: null,
  fetchedAt: 0,

  refreshIfStale() {
    if (!get().loading && Date.now() - get().fetchedAt > 5 * 60_000) void get().refresh();
  },

  async refresh() {
    if (!useAccount.getState().user) return set({ joined: null, items: [] });
    set({ loading: true, error: null });
    try {
      const { c, uid } = await client();
      const { data: joined, error } = await c.rpc('carnet_in_library');
      if (error) throw error;
      if (!joined) return set({ joined: false, items: [], loading: false, fetchedAt: Date.now() });
      const rows = await allRows();
      const items = rows.filter((r) => r.author !== uid).flatMap((r) => toShared(r) ?? []);
      items.sort((a, b) => a.title.localeCompare(b.title, 'fr'));
      set({ joined: true, items, loading: false, fetchedAt: Date.now() });
    } catch (e) {
      set({ loading: false, error: message(e) });
    }
  },

  async setJoined(on) {
    try {
      const { c } = await client();
      const { error } = await c.rpc('carnet_set_library', { p_on: on });
      if (error) throw error;
      published = '';
      set({ joined: on, items: on ? get().items : [], error: null, fetchedAt: 0 });
      if (on) {
        await get().publish();
        await get().refresh();
      }
      return true;
    } catch (e) {
      set({ error: message(e) });
      return false;
    }
  },

  publish() {
    publishing ??= (async () => {
      try {
        if (!get().joined) return;
        const print = fingerprint(useData.getState().data);
        if (print === published) return;
        const { c, uid } = await client();
        const remote = new Map<string, { updatedAt: number; name: string }>();
        for (let from = 0; ; from += PAGE) {
          const { data, error } = await c
            .from('carnet_shared_exercises')
            .select('id,author_name,updated:data->updatedAt')
            .eq('author', uid)
            .order('id')
            .range(from, from + PAGE - 1);
          if (error) throw error;
          for (const r of (data ?? []) as Array<{ id: string; author_name: string; updated: unknown }>) remote.set(r.id, { updatedAt: Number(r.updated) || 0, name: r.author_name });
          if (!data || data.length < PAGE) break;
        }
        const name = teacherName();
        const { put, remove } = planPublish(useData.getState().data, remote);
        // Lots de 100 au plus et d'environ 1,5 Mo au plus.
        let batch: Array<{ id: string; data: ReturnType<typeof sharedFields> }> = [];
        let size = 0;
        const send = async () => {
          if (!batch.length) return;
          const { error } = await c.rpc('carnet_share_put', { p_items: batch, p_name: name });
          batch = [];
          size = 0;
          if (error) throw error;
        };
        for (const e of put) {
          const item = { id: e.id, data: sharedFields(e) };
          const bytes = JSON.stringify(item).length;
          if (bytes > 190_000) continue;
          if (batch.length >= BATCH || (batch.length && size + bytes > 1_500_000)) await send();
          batch.push(item);
          size += bytes;
        }
        await send();
        if (name !== [...remote.values()][0]?.name && !put.length && remote.size) {
          const { error } = await c.rpc('carnet_share_put', { p_items: [], p_name: name });
          if (error) throw error;
        }
        for (let i = 0; i < remove.length; i += BATCH) {
          const { error } = await c.rpc('carnet_share_delete', { p_ids: remove.slice(i, i + BATCH) });
          if (error) throw error;
        }
        published = print;
      } catch (e) {
        const full = /bibliotheque pleine/.test(message(e));
        // Bibliothèque pleine : inutile de réessayer à chaque synchronisation.
        if (full) published = fingerprint(useData.getState().data);
        set({ error: full ? 'Vos situations dépassent la place prévue dans la bibliothèque commune : les dernières ne sont pas partagées.' : message(e) });
      } finally {
        publishing = null;
      }
    })();
    return publishing;
  },
}));

/** Après chaque synchronisation réussie du compte, on recopie ses situations (celles des collègues sont relues à
 *  l'ouverture de la bibliothèque ou du choix d'une situation). */
export function startSharedLibrary() {
  let last = useSync.getState().lastSync;
  let busy = false;
  useSync.subscribe((s) => {
    if (!s.lastSync || s.lastSync === last || busy) return;
    last = s.lastSync;
    if (!useAccount.getState().user) return;
    busy = true;
    const lib = useSharedLibrary.getState();
    void (async () => {
      try {
        if (lib.joined === null) await lib.refresh();
        if (useSharedLibrary.getState().joined) await useSharedLibrary.getState().publish();
      } finally {
        busy = false;
      }
    })();
  });
  useAccount.subscribe((s, prev) => {
    if (s.user?.id === prev.user?.id) return;
    published = '';
    useSharedLibrary.setState({ joined: null, items: [], error: null, fetchedAt: 0 });
  });
}

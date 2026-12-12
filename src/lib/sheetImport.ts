// Remplir une fiche d'évaluation de l'application depuis un Google Sheet (fait par Claude dans la conversation).
// Tout se passe sur l'appareil : le classeur est téléchargé depuis Google (Sheet partagé « tous ceux qui ont le lien »),
// lu ici, puis les résultats vont dans le coffre chiffré. Rien n'est envoyé à Claude.
//
// Le Sheet porte un onglet caché « Carnet prof » qui dit comment le lire :
//   A1 « carnet-prof »   B1 1 (version)
//   A2 « onglet »        B2 nom de l'onglet des notes (ex. « Évaluation »)
//   A3 « ligne »         B3 première ligne d'élève (ex. 3)
//   A4 « nom »           B4 colonne des noms (ex. A)
//   A5 « fiche »         B5 la fiche (EvalSheetSpec en JSON, sans aucun nom d'élève)
//   A7 en-tête « colonne | bloc | critère | case », puis dès A8 une ligne par colonne lue :
//        colonne (lettre), bloc et critère (noms exacts de la fiche ; bloc « Bonus » pour un bonus, « Absent » pour
//        une case d'absence), case = 1 à 4 pour les critères à 4 cases (vide sinon).
import type { Workbook, Worksheet, CellValue } from 'exceljs';
import type { ID } from '../types';
import { bonusKey, tidyEvalSheet, type EvalCriterion, type EvalSheetSpec } from './evalSheet';
import { parseValue } from './evalCalc';
import { criterionKey, type Student, type StudentMarks } from './privateData';

export const MAP_SHEET = 'Carnet prof';

/** Identifiant d'un Google Sheet dans un lien collé (ou l'identifiant seul). */
export function sheetIdOf(link: string): string | null {
  const t = link.trim();
  const m = /\/spreadsheets\/d\/([\w-]{20,})/.exec(t);
  if (m) return m[1];
  return /^[\w-]{25,}$/.test(t) ? t : null;
}

export const sheetEditUrl = (id: string) => `https://docs.google.com/spreadsheets/d/${id}/edit`;

/** Erreur de lecture ; `PRIVATE` = Sheet non partagé par lien, `NOMAP` = pas d'onglet « Carnet prof ». */
export class SheetReadError extends Error {}

/** Télécharge le classeur (export .xlsx de Google). */
export async function downloadSheet(id: string): Promise<ArrayBuffer> {
  let res: Response;
  try {
    res = await fetch(`https://docs.google.com/spreadsheets/d/${id}/export?format=xlsx`, { credentials: 'omit', cache: 'no-store' });
  } catch {
    // Un Sheet privé renvoie vers la page de connexion Google, que le navigateur refuse : même erreur que hors ligne.
    throw new SheetReadError(navigator.onLine === false ? 'Pas de connexion internet.' : 'PRIVATE');
  }
  if (!res.ok) throw new SheetReadError(res.status === 404 ? 'Ce Sheet est introuvable (lien incomplet ou fichier supprimé).' : 'PRIVATE');
  const buf = await res.arrayBuffer();
  // Un fichier .xlsx commence par « PK » ; sinon c'est une page web (connexion demandée).
  const head = new Uint8Array(buf.slice(0, 2));
  if (head[0] !== 0x50 || head[1] !== 0x4b) throw new SheetReadError('PRIVATE');
  return buf;
}

export async function loadWorkbook(buf: ArrayBuffer): Promise<Workbook> {
  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf);
  return wb;
}

type Plain = string | number | boolean | null;

/** Valeur affichée d'une case (formule → résultat, texte enrichi → texte). */
function plain(v: CellValue): Plain {
  if (v === null || v === undefined) return null;
  if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') return v;
  if (v instanceof Date) return null;
  if (typeof v === 'object') {
    if ('result' in v) return plain((v as { result?: CellValue }).result ?? null);
    if ('richText' in v) return (v as { richText: Array<{ text: string }> }).richText.map((r) => r.text).join('');
    if ('text' in v) return String((v as { text: unknown }).text);
  }
  return null;
}

const isTrue = (v: Plain) => v === true || v === 1 || (typeof v === 'string' && ['true', 'vrai', 'x', '✓', '✔'].includes(v.trim().toLowerCase()));

function toNumber(v: Plain): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string') {
    const t = v.trim().replace(/\s/g, '').replace(',', '.');
    if (!t) return null;
    const n = Number(t);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

/** Nombre d'une case : chrono (« 1:23 » ou heure du tableur) en secondes, sinon nombre (« 7,5 »). */
function valueOf(cell: CellValue, raw: Plain, format: EvalCriterion['format']): number | null {
  const v = cell && typeof cell === 'object' && 'result' in cell ? (cell as { result?: CellValue }).result : cell;
  if (v instanceof Date) {
    // Durée du tableur : jours depuis le 30/12/1899 (exceljs la rend en date UTC).
    const sec = Math.round((v.getTime() - Date.UTC(1899, 11, 30)) / 1000);
    return format === 'time' ? sec : null;
  }
  if (format === 'time' && typeof raw === 'string') return parseValue(raw, 'time');
  if (format === 'time' && typeof raw === 'number' && raw > 0 && raw < 1) return Math.round(raw * 86400);
  return toNumber(raw);
}

export interface ColumnMap {
  col: string;
  block: string;
  criterion: string;
  /** 1 à 4 pour une case d'un critère à 4 cases. */
  box?: number;
}

export interface SheetRowRead {
  name: string;
  /** Valeurs par clé « bloc::critère » (niveau 0-4, case 0/1, nombre). */
  v: Record<string, number>;
  txt: Record<string, string>;
  absent?: boolean;
}

export interface SheetRead {
  spec: EvalSheetSpec;
  rows: SheetRowRead[];
  /** Clés lues (dans la fiche), pour l'import. */
  keys: string[];
  /** Clés de cases à cocher (niveaux, case unique, bonus) : pour elles, 0 veut dire « rien de coché ». */
  boxKeys: string[];
  /** Colonnes connues mais non lues (liste de choix, calcul non modifiable fait par l'application). */
  skipped: string[];
  /** Le Sheet a une colonne d'absence. */
  hasAbsent: boolean;
  /** Colonnes dont le critère n'est pas dans la fiche de la séance (ignorées). */
  unknown: string[];
}

function cellText(ws: Worksheet, ref: string) {
  const v = plain(ws.getCell(ref).value);
  return v === null ? '' : String(v).trim();
}

const isBonus = (m: ColumnMap) => m.block.trim().toLowerCase() === 'bonus';
const isAbsent = (m: ColumnMap) => m.block.trim().toLowerCase() === 'absent';

/** Lit l'onglet « Carnet prof » puis les lignes d'élèves. `current` : la fiche de la séance si elle existe déjà. */
export function readSheet(wb: Workbook, current: EvalSheetSpec | null): SheetRead {
  const meta = wb.worksheets.find((w) => w.name.trim().toLowerCase() === MAP_SHEET.toLowerCase());
  if (!meta || cellText(meta, 'A1').toLowerCase() !== 'carnet-prof') throw new SheetReadError('NOMAP');
  const tab = cellText(meta, 'B2');
  const first = Math.max(1, Math.round(toNumber(plain(meta.getCell('B3').value)) ?? 3));
  const nameCol = (cellText(meta, 'B4') || 'A').toUpperCase();
  let spec = current;
  if (!spec) {
    try {
      spec = tidyEvalSheet(JSON.parse(cellText(meta, 'B5')) as EvalSheetSpec);
    } catch {
      throw new SheetReadError('La fiche décrite dans l’onglet « Carnet prof » du Sheet est illisible.');
    }
  }
  const ws = wb.worksheets.find((w) => w.name === tab) ?? wb.worksheets.find((w) => w.name.trim().toLowerCase() === tab.toLowerCase());
  if (!ws) throw new SheetReadError(`L’onglet « ${tab} » est introuvable dans le Sheet.`);

  const map: ColumnMap[] = [];
  for (let r = 8; r <= meta.rowCount; r++) {
    const col = cellText(meta, `A${r}`).toUpperCase();
    const block = cellText(meta, `B${r}`);
    const criterion = cellText(meta, `C${r}`);
    if (!/^[A-Z]{1,3}$/.test(col) || !block) continue;
    const box = toNumber(plain(meta.getCell(`D${r}`).value));
    map.push({ col, block, criterion, ...(box && box >= 1 && box <= 4 ? { box: Math.round(box) } : {}) });
  }

  // Ce que chaque clé remplit dans la fiche.
  const crits = new Map<string, Pick<EvalCriterion, 'kind' | 'format' | 'editable'>>();
  for (const b of spec.blocks) for (const c of b.criteria) crits.set(criterionKey(b.name, c.label), c);
  for (const b of spec.bonus) crits.set(bonusKey(b.label), { kind: 'single' });
  const keyOf = (m: ColumnMap) => (isBonus(m) ? bonusKey(m.criterion) : criterionKey(m.block, m.criterion));
  const nameOf = (m: ColumnMap) => (isBonus(m) ? `Bonus : ${m.criterion}` : `${m.block} › ${m.criterion}`);
  // Lisibles : cases, valeurs saisies, observations, et calculs que l'enseignant peut remplacer (valeur tapée, pas une formule).
  const readable = (c: Pick<EvalCriterion, 'kind' | 'editable'>) => c.kind !== 'choice' && (c.kind !== 'computed' || !!c.editable);
  const unknown = [...new Set(map.filter((m) => !isAbsent(m) && !crits.has(keyOf(m))).map(nameOf))];
  const skipped = [...new Set(map.filter((m) => !isAbsent(m) && crits.has(keyOf(m)) && !readable(crits.get(keyOf(m))!)).map(nameOf))];
  const keys = [...new Set(map.filter((m) => !isAbsent(m) && crits.has(keyOf(m)) && readable(crits.get(keyOf(m))!)).map(keyOf))];
  const boxKeys = keys.filter((k) => ['levels', 'single'].includes(crits.get(k)!.kind));

  const rows: SheetRowRead[] = [];
  for (let r = first; r <= ws.rowCount; r++) {
    const name = cellText(ws, `${nameCol}${r}`);
    if (!name) continue;
    const row: SheetRowRead = { name, v: {}, txt: {} };
    for (const m of map) {
      const cell = ws.getCell(`${m.col}${r}`).value;
      const raw = plain(cell);
      if (isAbsent(m)) {
        if (isTrue(raw)) row.absent = true;
        continue;
      }
      const key = keyOf(m);
      const c = crits.get(key);
      if (!c || !readable(c)) continue;
      const kind = c.kind;
      if (kind === 'levels') {
        // Cases cumulatives : le niveau est la case cochée la plus à droite.
        row.v[key] = Math.max(row.v[key] ?? 0, isTrue(raw) ? (m.box ?? 1) : 0);
      } else if (kind === 'single') {
        row.v[key] = Math.max(row.v[key] ?? 0, isTrue(raw) ? 1 : 0);
      } else if (kind === 'text') {
        if (raw !== null && String(raw).trim()) row.txt[key] = String(raw).trim();
      } else if (kind === 'number' || kind === 'computed') {
        // Un calcul modifiable n'est repris que s'il a été tapé à la main (sinon l'application recalcule).
        if (kind === 'computed' && cell && typeof cell === 'object' && 'formula' in cell) continue;
        const n = valueOf(cell, raw, c.format);
        if (n !== null) row.v[key] = n;
      }
    }
    rows.push(row);
  }
  return { spec, rows, keys, boxKeys, skipped, hasAbsent: map.some(isAbsent), unknown };
}

const fold = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();
const tokens = (s: string) =>
  fold(s)
    .split(/[^a-z0-9.-]+/)
    .map((t) => t.replace(/^[.-]+|[.-]+$/g, ''))
    .filter(Boolean);

/** Un nom de l'application (« Léa M. », « Léa MARTIN ») correspond-il à un nom du Sheet (« MARTIN DUPONT Léa ») ? */
export function nameScore(appName: string, sheetName: string): number {
  const flat = (s: string) => fold(s).replace(/[^a-z0-9]/g, '');
  if (flat(appName) && flat(appName) === flat(sheetName)) return 100;
  const a = tokens(appName).filter((t) => t !== '-');
  if (!a.length) return 0;
  // Mots du Sheet ; les noms composés (« Jean-Paul ») comptent entiers ou en morceaux.
  const words = tokens(sheetName).map((t) => ({ parts: new Set([t, ...t.split('-')].filter(Boolean)), used: false }));
  let pts = 0;
  // Mots entiers d'abord, puis les initiales sur les mots du Sheet pas encore utilisés (« Mia M. » ≠ « Mia DURAND »).
  const initials: string[] = [];
  for (const t of a) {
    if (t.length === 1) {
      initials.push(t);
      continue;
    }
    const w = words.find((x) => !x.used && x.parts.has(t));
    if (!w) return 0;
    w.used = true;
    pts += 10;
  }
  for (const t of initials) {
    const w = words.find((x) => !x.used && [...x.parts].some((p) => p.startsWith(t)));
    if (!w) return 0;
    w.used = true;
    pts += 3;
  }
  return pts;
}

/** Associe les lignes du Sheet aux élèves de la classe ; un nom ambigu ou inconnu n'est pas associé. */
export function matchStudents(rows: SheetRowRead[], students: Student[]) {
  const pairs: Array<{ row: SheetRowRead; student: Student }> = [];
  const unmatched: string[] = [];
  const taken = new Set<ID>();
  const cand = rows.map((row) => ({
    row,
    scored: students
      .map((st) => ({ st, s: nameScore(st.name, row.name) }))
      .filter((x) => x.s > 0)
      .sort((x, y) => y.s - x.s),
  }));
  // Un élève que deux lignes revendiquent à égalité (deux « Léa » dans le Sheet) n'est donné à aucune des deux.
  const blocked = new Set<ID>();
  for (const st of students) {
    const best = Math.max(0, ...cand.map((c) => c.scored.find((x) => x.st.id === st.id)?.s ?? 0));
    if (best > 0 && cand.filter((c) => (c.scored.find((x) => x.st.id === st.id)?.s ?? 0) === best).length > 1) blocked.add(st.id);
  }
  // Les correspondances les plus sûres d'abord.
  cand.sort((x, y) => (y.scored[0]?.s ?? 0) - (x.scored[0]?.s ?? 0));
  for (const { row, scored } of cand) {
    if (scored[0] && blocked.has(scored[0].st.id)) {
      unmatched.push(row.name);
      continue;
    }
    const free = scored.filter((x) => !taken.has(x.st.id) && !blocked.has(x.st.id));
    if (!free.length || (free.length > 1 && free[0].s === free[1].s)) {
      unmatched.push(row.name);
      continue;
    }
    taken.add(free[0].st.id);
    pairs.push({ row, student: free[0].st });
  }
  const missing = students.filter((s) => !taken.has(s.id)).map((s) => s.name);
  return { pairs, unmatched, missing };
}

export type ImportMode = 'empty' | 'replace';

/**
 * Nouvelles notes d'un élève : `empty` ne remplit que ce qui n'est pas encore saisi dans l'application,
 * `replace` recopie le Sheet pour les colonnes lues. Renvoie null si rien ne change.
 */
export function mergeRow(
  cur: StudentMarks | undefined,
  row: SheetRowRead,
  read: Pick<SheetRead, 'keys' | 'boxKeys' | 'hasAbsent'>,
  mode: ImportMode,
): { next: Omit<StudentMarks, 't'>; changed: number } | null {
  const { keys, hasAbsent } = read;
  const box = new Set(read.boxKeys);
  const v = { ...(cur?.v ?? {}) };
  const txt = { ...(cur?.txt ?? {}) };
  let changed = 0;
  for (const key of keys) {
    const sheetT = row.txt[key];
    if (sheetT !== undefined) {
      if (mode === 'empty' && txt[key]?.trim()) continue;
      if (txt[key] !== sheetT) {
        txt[key] = sheetT;
        changed++;
      }
      continue;
    }
    const sheetV = row.v[key];
    if (sheetV === undefined) continue;
    // Pour une case à cocher, 0 = rien de coché ; pour une valeur (VMA, score), 0 est une vraie valeur.
    const filled = box.has(key) ? v[key] !== undefined && v[key] !== 0 : v[key] !== undefined;
    if (mode === 'empty' && filled) continue;
    // Case vide dans le Sheet et rien dans l'application : rien à écrire.
    if (box.has(key) && sheetV === 0 && !filled) continue;
    if (v[key] !== sheetV) {
      v[key] = sheetV;
      changed++;
    }
  }
  let absent = cur?.absent;
  if (hasAbsent) {
    const want = !!row.absent;
    if (want && !absent) absent = true;
    else if (!want && absent && mode === 'replace') absent = false;
    if (!!absent !== !!cur?.absent) changed++;
  }
  if (!changed) return null;
  return { next: { v, ...(Object.keys(txt).length ? { txt } : {}), ...(absent ? { absent: true } : {}) }, changed };
}

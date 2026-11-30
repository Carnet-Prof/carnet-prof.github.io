import type { ID } from '../types';
import type { Student } from './privateData';

// Groupes d'élèves pour les fiches d'évaluation. Tout se calcule sur l'appareil : rien n'est envoyé à Claude.

export type GroupMode = 'random' | 'homogeneous' | 'heterogeneous';

function shuffle<T>(list: T[], rand: () => number): T[] {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/**
 * Répartit les élèves en `count` groupes :
 * - au hasard ;
 * - homogènes : niveaux proches ensemble (les meilleurs dans le groupe 1) ;
 * - hétérogènes : niveaux mélangés, distribués en serpentin pour équilibrer les groupes.
 * Les élèves sans note (`scores` absent) sont répartis au hasard à la fin, sans déséquilibrer les effectifs.
 */
export function autoGroups(
  students: Student[],
  count: number,
  mode: GroupMode,
  scores: Record<ID, number> = {},
  rand: () => number = Math.random,
  /** Parité filles-garçons : autant de filles et de garçons que possible dans chaque groupe (hasard et hétérogènes). */
  mixSex = false,
): Record<ID, number> {
  const n = Math.max(1, Math.min(count, students.length || 1));
  if (mixSex && mode !== 'homogeneous') return mixedGroups(students, n, mode === 'heterogeneous' ? scores : {}, rand);
  const withScore = students.filter((s) => scores[s.id] !== undefined);
  const without = shuffle(
    students.filter((s) => scores[s.id] === undefined),
    rand,
  );
  const assign: Record<ID, number> = {};
  const sizes = Array.from({ length: n }, () => 0);
  // Taille visée de chaque groupe : les premiers groupes prennent l'élève en plus s'il y a un reste.
  const target = Array.from({ length: n }, (_, i) => Math.floor(students.length / n) + (i < students.length % n ? 1 : 0));

  if (mode === 'random' || !withScore.length) {
    shuffle(students, rand).forEach((s, i) => (assign[s.id] = (i % n) + 1));
    return assign;
  }
  const ranked = [...withScore].sort((a, b) => scores[b.id] - scores[a.id]);
  if (mode === 'homogeneous') {
    let g = 0;
    for (const s of ranked) {
      while (g < n - 1 && sizes[g] >= target[g]) g++;
      assign[s.id] = g + 1;
      sizes[g]++;
    }
  } else {
    // Serpentin : 1, 2, 3, 3, 2, 1, 1, 2… pour que chaque groupe ait des forts et des moins forts.
    ranked.forEach((s, i) => {
      const round = Math.floor(i / n);
      const g = round % 2 === 0 ? i % n : n - 1 - (i % n);
      assign[s.id] = g + 1;
      sizes[g]++;
    });
  }
  // Élèves sans note : dans les groupes les moins remplis.
  for (const s of without) {
    const g = sizes.indexOf(Math.min(...sizes));
    assign[s.id] = g + 1;
    sizes[g]++;
  }
  return assign;
}

/**
 * Groupes mixtes. Les tailles sont fixées d'abord (les groupes qui ont un élève de plus sont tirés au hasard), puis
 * les filles, les garçons et enfin les élèves dont le sexe n'est pas renseigné sont placés un par un dans le groupe
 * qui en a le moins par rapport à sa taille (à égalité : le moins fort jusque-là avec des notes, sinon au hasard).
 * Chaque groupe a donc autant de filles et de garçons que possible, y compris un groupe plus petit, et rien ne
 * dépend de l'ordre de la liste. Avec des notes (groupes hétérogènes), chaque sexe est placé du meilleur au moins bon.
 */
function mixedGroups(students: Student[], n: number, scores: Record<ID, number>, rand: () => number): Record<ID, number> {
  const order = (list: Student[]) => {
    const scored = list.filter((s) => scores[s.id] !== undefined).sort((a, b) => scores[b.id] - scores[a.id]);
    return [...scored, ...shuffle(list.filter((s) => scores[s.id] === undefined), rand)];
  };
  const total = students.length;
  const bigger = new Set(shuffle([...Array(n).keys()], rand).slice(0, total % n));
  const size = Array.from({ length: n }, (_, g) => Math.floor(total / n) + (bigger.has(g) ? 1 : 0));
  const filled = Array.from({ length: n }, () => 0);
  const level = Array.from({ length: n }, () => 0);
  const assign: Record<ID, number> = {};
  for (const list of [order(students.filter((s) => s.sex === 'F')), order(students.filter((s) => s.sex === 'G')), order(students.filter((s) => s.sex !== 'F' && s.sex !== 'G'))]) {
    const count = Array.from({ length: n }, () => 0);
    for (const s of list) {
      let best = -1;
      let bestKey: number[] = [];
      for (const g of shuffle([...Array(n).keys()], rand)) {
        if (filled[g] >= size[g]) continue;
        // Part de ce sexe dans le groupe une fois l'élève ajouté, puis niveau du groupe (hétérogènes).
        const key = [Math.round(((count[g] + 1) / size[g]) * 1e6), level[g]];
        if (best < 0 || key[0] < bestKey[0] || (key[0] === bestKey[0] && key[1] < bestKey[1])) {
          best = g;
          bestKey = key;
        }
      }
      assign[s.id] = best + 1;
      filled[best]++;
      count[best]++;
      level[best] += scores[s.id] ?? 0;
    }
  }
  return assign;
}

/** Élèves rangés par groupe (1, 2… puis « à placer »), dans l'ordre de la liste au sein d'un groupe. */
export function byGroup(students: Student[], assign: Record<ID, number>, count: number): Array<{ group: number | null; students: Student[] }> {
  const out: Array<{ group: number | null; students: Student[] }> = [];
  for (let g = 1; g <= count; g++) out.push({ group: g, students: students.filter((s) => assign[s.id] === g) });
  const rest = students.filter((s) => !assign[s.id] || assign[s.id] > count);
  if (rest.length) out.push({ group: null, students: rest });
  return out;
}

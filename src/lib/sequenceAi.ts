// Nouvelle séquence (cycle) « depuis un document » : Claude lit le PDF ou les photos de l'enseignant et reprend tout ce
// qu'il contient, ni plus ni moins. Un document complet (séances, situations, matériel) donne une séquence complète ; un
// document qui ne donne que les objectifs des séances donne des séances avec leur objectif seulement.
// En deux temps, pour rester sous la limite de durée du serveur : d'abord le plan (séquence et liste des séances), puis le
// détail des séances, quelques-unes à la fois et en parallèle (le document reste en cache chez Claude entre les demandes).

import type { Activity, BlockKind } from '../types';
import { callClaude, type Attachment } from './ai';
import { BLOCK_TEXT_FORMAT, KINDS } from './aiTasks';

const obj = (properties: Record<string, unknown>) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
const nullable = (type: string) => ({ type: [type, 'null'] });
const strings = { type: 'array', items: { type: 'string' } };

const READER = 'claude-sonnet-5-5';

const STYLE = `Tu aides un enseignant français d'EPS. Il te donne un document (sa séquence, sa fiche de cycle, ses séances) que tu reportes dans son carnet en ligne.
Règle principale : tu reprends ce qui est dans le document, sans rien inventer. Ce qui n'y est pas reste vide. Tu peux reformuler pour que ce soit clair et bien présenté, corriger les fautes, mais tu gardes toutes les informations (chiffres, durées, règles, variantes, critères).
Ne mets jamais de nom d'élève. Écris en français. Si quelque chose est illisible ou ambigu, signale-le dans notes, en une phrase simple.`;

export interface SequenceCtx {
  className: string;
  level: string;
  students: number | null;
  activities: Pick<Activity, 'id' | 'name'>[];
}

export interface SequenceLessonPlan {
  title: string;
  objective: string;
  /** Le document décrit le déroulé de cette séance (situations, exercices…). */
  detailed: boolean;
}

export interface SequenceBlock {
  kind: BlockKind;
  title: string;
  minutes: number | null;
  text: string;
  materials: string;
}

export interface SequenceLesson extends SequenceLessonPlan {
  materials: string;
  safety: string;
  blocks: SequenceBlock[];
}

export interface SequenceProposal {
  title: string;
  activityId: string | null;
  objectives: string;
  competences: string;
  evaluation: string;
  cycleNotes: string;
  lessons: SequenceLesson[];
  /** Doutes de Claude, à montrer à l'enseignant. */
  notes: string[];
}

// ── 1. Plan ─────────────────────────────────────────────────────────────────

const planSchema = (activityIds: string[]) =>
  obj({
    title: { type: 'string' },
    activityId: { anyOf: [{ type: 'string', enum: activityIds }, { type: 'null' }] },
    objectives: { type: 'string' },
    competences: { type: 'string' },
    evaluation: { type: 'string' },
    cycleNotes: { type: 'string' },
    lessons: { type: 'array', items: obj({ title: { type: 'string' }, objective: { type: 'string' }, detailed: { type: 'boolean' } }) },
    notes: strings,
  });

const PLAN_SYSTEM = `${STYLE}
Tâche : lis tout le document et donne le plan de la séquence.
- title : titre court de la séquence (« Badminton — jouer en simple »…), d'après le document.
- activityId : l'identifiant de l'activité dans la liste donnée ; null si elle n'y est pas.
- objectives, competences (attendus, AFC / AFL, champ d'apprentissage), evaluation (situation, critères, barème), cycleNotes (organisation, matériel à réserver, groupes) : ce que le document dit de la séquence dans son ensemble, en mini-Markdown (**gras**, listes « - ») ; "" si le document n'en dit rien.
- lessons : une entrée par séance du document, dans l'ordre. title : « Séance N — » suivi du thème si le document en donne un, sinon « Séance N ». objective : l'objectif de la séance s'il est écrit, sinon "". detailed : true si le document décrit le contenu de la séance (échauffement, situations, exercices, jeux, consignes), false s'il ne donne que le titre ou l'objectif.
- Si le document ne découpe pas en séances, lessons = [].
- Si l'enseignant donne une précision ou une correction, applique-la.`;

// ── 2. Détail des séances ───────────────────────────────────────────────────

const LESSONS_SCHEMA = obj({
  lessons: {
    type: 'array',
    items: obj({
      number: { type: 'integer' },
      materials: { type: 'string' },
      safety: { type: 'string' },
      blocks: {
        type: 'array',
        items: obj({
          kind: { type: 'string', enum: KINDS },
          title: { type: 'string' },
          minutes: nullable('integer'),
          text: { type: 'string' },
          materials: { type: 'string' },
        }),
      },
    }),
  },
});

const LESSONS_SYSTEM = `${STYLE}
Tâche : pour les séances demandées (numéros donnés), reporte leur déroulé tel qu'il est dans le document, bloc par bloc, dans l'ordre.
- Un bloc par moment de la séance : kind = warmup (échauffement), situation, skill (atelier technique), game (match, jeu), evaluation, theory (consignes, explication), cooldown (retour au calme, bilan), free (autre).
- title : le nom de la situation ou de l'exercice (6 mots au plus).
- minutes : la durée écrite dans le document ; null si elle n'est pas donnée.
- text : tout ce que le document dit de ce bloc, rédigé et mis en forme comme ceci :
${BLOCK_TEXT_FORMAT}
  N'ajoute pas de section qui n'est pas dans le document : une section absente est simplement omise. Si le document ne donne qu'une phrase, le text tient en une phrase.
- materials du bloc : une ligne par objet, « - 12 plots (usage) », seulement s'il est indiqué ; "" sinon.
- materials et safety de la séance : ce que le document dit pour toute la séance ; "" sinon.
- Une séance dont le document ne dit rien de plus que le titre : blocks = [].`;

/** Revérifie ce que renvoie Claude : types, durées plausibles, textes coupés à une longueur raisonnable. */
export function tidyPlan(raw: Record<string, unknown>, ctx: SequenceCtx): Omit<SequenceProposal, 'lessons'> & { lessons: SequenceLessonPlan[] } {
  const str = (v: unknown, max = 4000) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
  const ids = new Set(ctx.activities.map((a) => a.id));
  const lessons = (Array.isArray(raw.lessons) ? (raw.lessons as Array<Record<string, unknown>>) : []).slice(0, 40).map((l, i) => ({
    title: str(l?.title, 80) || `Séance ${i + 1}`,
    objective: str(l?.objective, 600),
    detailed: l?.detailed === true,
  }));
  return {
    title: str(raw.title, 80),
    activityId: ids.has(String(raw.activityId)) ? String(raw.activityId) : null,
    objectives: str(raw.objectives),
    competences: str(raw.competences),
    evaluation: str(raw.evaluation),
    cycleNotes: str(raw.cycleNotes),
    lessons,
    notes: (Array.isArray(raw.notes) ? raw.notes : []).map((x) => String(x).trim()).filter(Boolean).slice(0, 10),
  };
}

export function tidyLessonDetail(raw: Record<string, unknown>): { materials: string; safety: string; blocks: SequenceBlock[] } {
  const str = (v: unknown, max = 6000) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
  const blocks = (Array.isArray(raw.blocks) ? (raw.blocks as Array<Record<string, unknown>>) : []).slice(0, 15).flatMap((b) => {
    const kind = KINDS.includes(b?.kind as BlockKind) ? (b.kind as BlockKind) : 'free';
    const title = str(b?.title, 80);
    const text = str(b?.text);
    if (!title && !text) return [];
    const m = Number(b?.minutes);
    return [{ kind, title, text, materials: str(b?.materials, 1500), minutes: Number.isInteger(m) && m > 0 && m <= 240 ? m : null }];
  });
  return { materials: str(raw.materials, 1500), safety: str(raw.safety, 1500), blocks };
}

/** Demandes en parallèle, `limit` à la fois. */
async function pool<T>(jobs: Array<() => Promise<T>>, limit: number): Promise<T[]> {
  const out: T[] = new Array(jobs.length);
  let next = 0;
  const run = async () => {
    while (next < jobs.length) {
      const i = next++;
      out[i] = await jobs[i]();
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, jobs.length) }, run));
  return out;
}

export async function aiSequenceFromDoc(input: {
  attachments: Attachment[];
  text: string;
  ctx: SequenceCtx;
  onStep?: (step: string) => void;
}): Promise<SequenceProposal> {
  const { attachments, ctx } = input;
  const context = `Classe : ${ctx.className} (${ctx.level || 'niveau ?'}), ${ctx.students ?? '?'} élèves.\nActivités connues (id : nom) :\n${ctx.activities.map((a) => `${a.id} : ${a.name}`).join('\n')}`;
  const said = input.text.trim() ? `\n\nPrécisions de l'enseignant :\n<texte>${input.text.trim()}</texte>` : '';
  input.onStep?.('Claude lit le document…');
  const plan = tidyPlan(
    await callClaude<Record<string, unknown>>({
      task: 'lesson',
      model: READER,
      system: PLAN_SYSTEM,
      user: `${attachments.length ? 'Document joint : lis toutes les pages.' : 'Pas de document : la séquence est décrite dans les précisions.'}\n\n${context}${said}`,
      schema: planSchema(ctx.activities.map((a) => a.id)),
      attachments,
      cacheDocs: true,
    }),
    ctx,
  );

  const lessons: SequenceLesson[] = plan.lessons.map((l) => ({ ...l, materials: '', safety: '', blocks: [] }));
  const todo = plan.lessons.map((l, i) => (l.detailed ? i + 1 : 0)).filter(Boolean);
  // Deux séances par demande : chaque réponse reste courte (le serveur coupe vers 150 s), et les demandes partent ensemble.
  const groups: number[][] = [];
  for (let i = 0; i < todo.length; i += 2) groups.push(todo.slice(i, i + 2));
  let done = 0;
  if (groups.length) input.onStep?.(`Claude reprend le détail des séances (0 sur ${todo.length})…`);
  const failed: number[] = [];
  await pool(
    groups.map((nums) => async () => {
      try {
        const r = await callClaude<{ lessons: Array<Record<string, unknown>> }>({
          task: 'lesson',
          model: READER,
          system: LESSONS_SYSTEM,
          user: `${attachments.length ? 'Document joint.' : ''}\n\n${context}\n\nPlan de la séquence (pour te repérer) :\n${plan.lessons.map((l, i) => `${i + 1}. ${l.title}`).join('\n')}\n\nSéances à reporter : ${nums.join(', ')}.${said}`,
          schema: LESSONS_SCHEMA,
          attachments,
          cacheDocs: true,
          maxTokens: 24000,
        });
        for (const raw of Array.isArray(r.lessons) ? r.lessons : []) {
          const n = Number(raw?.number);
          if (!nums.includes(n)) continue;
          Object.assign(lessons[n - 1], tidyLessonDetail(raw));
        }
      } catch {
        failed.push(...nums);
      }
      done += nums.length;
      input.onStep?.(`Claude reprend le détail des séances (${done} sur ${todo.length})…`);
    }),
    4,
  );
  const notes = [...plan.notes];
  if (failed.length) notes.push(`Le détail des séances ${failed.sort((a, b) => a - b).join(', ')} n'a pas pu être lu : relancez la lecture, ou complétez-les ensuite.`);
  return { ...plan, lessons, notes };
}

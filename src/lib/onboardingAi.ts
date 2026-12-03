// Guide de démarrage (src/components/Onboarding.tsx) : Claude lit l'emploi du temps et la programmation annuelle
// (PDF, photo, ou texte dicté) et propose des classes et des cycles. Rien n'est créé sans la validation de l'enseignant ;
// tout ce qui revient de Claude est revérifié ici (heures, jours, dates, activités connues).
// Jamais de liste d'élèves envoyée à Claude : elles se collent à la main, dans le coffre chiffré.

import type { Activity, ISODate } from '../types';
import { callClaude, type Attachment } from './ai';

const obj = (properties: Record<string, unknown>) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
const nullable = (type: string) => ({ type: [type, 'null'] });
const strings = { type: 'array', items: { type: 'string' } };

/** Lire un document scanné ou une photo demande un modèle solide. */
const READER = 'claude-sonnet-5-5';

const STYLE = `Tu aides un enseignant français d'EPS à démarrer son carnet de cours en ligne. Tu lis les documents qu'il fournit (emplois du temps, programmations) et ses explications, et tu en extrais des données structurées, sans rien inventer.
Ne mets jamais de nom d'élève. Écris en français. Si quelque chose est illisible ou ambigu, ne devine pas en silence : signale-le dans notes, en une phrase simple.`;

// ── Emploi du temps → classes et créneaux ───────────────────────────────────

export interface ProposedSlot {
  weekday: number;
  start: string;
  end: string;
  place: string;
}

export interface ProposedClass {
  name: string;
  level: string;
  students: number | null;
  sharedWith: string;
  slots: ProposedSlot[];
}

export interface TimetableProposal {
  classes: ProposedClass[];
  notes: string[];
}

const TIMETABLE_SCHEMA = obj({
  classes: {
    type: 'array',
    items: obj({
      name: { type: 'string' },
      level: nullable('string'),
      students: nullable('integer'),
      sharedWith: nullable('string'),
      slots: {
        type: 'array',
        items: obj({ weekday: { type: 'integer' }, start: { type: 'string' }, end: { type: 'string' }, place: nullable('string') }),
      },
    }),
  },
  notes: strings,
});

const TIMETABLE_SYSTEM = `${STYLE}
Tâche : à partir de l'emploi du temps de l'enseignant, liste SES classes d'EPS et leurs créneaux hebdomadaires.
- Une entrée par classe (ou groupe) : name tel qu'écrit (« 6e A », « 2nde 3 », « AS Badminton »…), level = niveau court parmi 6e, 5e, 4e, 3e, 2nde, 1re, Terminale, CAP, Bac Pro, SEGPA, ULIS, UNSS (null si inconnu).
- Créneaux : weekday 1 = lundi … 6 = samedi ; start et end au format HH:MM (24 h). Deux heures qui se suivent pour la même classe = un seul créneau.
- place = lieu indiqué (gymnase, stade, piscine, salle…), sinon null.
- students = effectif s'il est indiqué, sinon null. sharedWith = « un collègue » ou le nom écrit si le cours est partagé, sinon null.
- Ignore ce qui n'est pas un cours de l'enseignant (réunions, permanences, autres matières), sauf l'AS / UNSS, que tu gardes comme une classe.
- Semaines A / B, cours une semaine sur deux, créneaux qui changent en cours d'année : garde le créneau et explique-le dans notes.
- Si l'enseignant donne une correction, applique-la à la proposition précédente et garde tout le reste.`;

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const fixTime = (t: string) => {
  const m = String(t ?? '').trim().replace('h', ':').match(/^(\d{1,2}):?(\d{2})?$/);
  if (!m) return '';
  const out = `${m[1].padStart(2, '0')}:${m[2] ?? '00'}`;
  return HHMM.test(out) ? out : '';
};

/** Remet en ordre ce que propose Claude : heures valides, jours 1–6, classes du même nom réunies. */
export function tidyTimetable(raw: { classes?: unknown; notes?: unknown }): TimetableProposal {
  const byName = new Map<string, ProposedClass>();
  for (const c of Array.isArray(raw.classes) ? (raw.classes as Array<Record<string, unknown>>) : []) {
    const name = String(c?.name ?? '').trim().slice(0, 40);
    if (!name) continue;
    const slots: ProposedSlot[] = [];
    for (const s of Array.isArray(c.slots) ? (c.slots as Array<Record<string, unknown>>) : []) {
      const weekday = Math.round(Number(s?.weekday));
      const start = fixTime(String(s?.start ?? ''));
      const end = fixTime(String(s?.end ?? ''));
      if (!(weekday >= 1 && weekday <= 6) || !start || !end || end <= start) continue;
      slots.push({ weekday, start, end, place: String(s?.place ?? '').trim().slice(0, 60) });
    }
    const key = name.toLowerCase().replace(/\s+/g, ' ');
    const prev = byName.get(key);
    if (prev) {
      for (const s of slots) if (!prev.slots.some((x) => x.weekday === s.weekday && x.start === s.start)) prev.slots.push(s);
      continue;
    }
    const n = Number(c.students);
    byName.set(key, {
      name,
      level: String(c.level ?? '').trim().slice(0, 20),
      students: Number.isInteger(n) && n > 0 && n < 80 ? n : null,
      sharedWith: String(c.sharedWith ?? '').trim().slice(0, 60),
      slots,
    });
  }
  const classes = [...byName.values()];
  for (const c of classes) c.slots.sort((a, b) => a.weekday - b.weekday || a.start.localeCompare(b.start));
  const notes = (Array.isArray(raw.notes) ? raw.notes : []).map((x) => String(x).trim()).filter(Boolean).slice(0, 10);
  return { classes, notes };
}

export async function aiTimetable(input: { attachments: Attachment[]; text: string; previous?: TimetableProposal | null; correction?: string }): Promise<TimetableProposal> {
  const docs = input.attachments;
  const raw = await callClaude<TimetableProposal>({
    task: 'lesson',
    model: READER,
    system: TIMETABLE_SYSTEM,
    user: [
      docs.length ? `Emploi du temps dans les documents joints (${docs.map((d) => d.name).join(', ')}) : lis toutes les pages.` : '',
      input.text.trim() ? `Explications de l'enseignant :\n<texte>${input.text.trim()}</texte>` : '',
      input.previous ? `Proposition précédente :\n${JSON.stringify(input.previous)}` : '',
      input.correction?.trim() ? `Correction demandée par l'enseignant :\n<correction>${input.correction.trim()}</correction>` : '',
    ]
      .filter(Boolean)
      .join('\n\n'),
    schema: TIMETABLE_SCHEMA,
    attachments: docs,
  });
  return tidyTimetable(raw);
}

// ── Programmation annuelle → cycles ─────────────────────────────────────────

export interface ProposedCycle {
  /** Nom de la classe tel qu'il existe dans le carnet. */
  className: string;
  activityId: string | null;
  title: string;
  startDate: ISODate;
  endDate: ISODate;
  /** Jours de la semaine des créneaux utilisés (vide = tous les créneaux de la classe). */
  weekdays: number[];
}

export interface ProgrammeProposal {
  cycles: ProposedCycle[];
  notes: string[];
}

export interface ProgrammeCtx {
  year: { start: ISODate; end: ISODate; holidays: Array<{ label: string; start: ISODate; end: ISODate }> };
  classes: Array<{ name: string; level: string; slots: Array<{ weekday: number; start: string; end: string }> }>;
  activities: Pick<Activity, 'id' | 'name'>[];
}

const programmeSchema = (activityIds: string[]) =>
  obj({
    cycles: {
      type: 'array',
      items: obj({
        className: { type: 'string' },
        activityId: { anyOf: [{ type: 'string', enum: activityIds }, { type: 'null' }] },
        title: { type: 'string' },
        startDate: { type: 'string' },
        endDate: { type: 'string' },
        weekdays: { type: 'array', items: { type: 'integer' } },
      }),
    },
    notes: strings,
  });

const PROGRAMME_SYSTEM = `${STYLE}
Tâche : à partir de la programmation annuelle de l'enseignant (ou de ses explications), liste les cycles (séquences d'une activité) de chaque classe, avec leurs dates.
- className : exactement le nom d'une des classes données (sinon, ne mets pas le cycle et signale-le dans notes).
- activityId : l'identifiant de l'activité dans la liste donnée ; null si elle n'y est pas (dis-le dans notes). title : nom court du cycle (« Badminton », « Demi-fond »…).
- startDate et endDate au format AAAA-MM-JJ, dans l'année scolaire donnée. Une programmation par périodes (« période 1 », « entre les vacances de la Toussaint et de Noël », « trimestre 2 ») se traduit avec les dates des vacances données : un cycle commence le premier jour de classe de la période et finit le dernier.
- weekdays : si la classe a plusieurs créneaux et que deux cycles se déroulent en même temps (par exemple badminton le lundi et natation le jeudi), mets les jours (1 = lundi … 6 = samedi) du créneau de chaque cycle ; sinon [].
- Si l'enseignant donne une correction, applique-la à la proposition précédente et garde tout le reste.`;

/** Revérifie les cycles proposés : classe connue, activité connue, dates dans l'année et dans l'ordre. */
export function tidyProgramme(raw: { cycles?: unknown; notes?: unknown }, ctx: ProgrammeCtx): ProgrammeProposal {
  const names = new Map(ctx.classes.map((c) => [c.name.toLowerCase().replace(/\s+/g, ' '), c.name]));
  const ids = new Set(ctx.activities.map((a) => a.id));
  const iso = /^\d{4}-\d{2}-\d{2}$/;
  const notes = (Array.isArray(raw.notes) ? raw.notes : []).map((x) => String(x).trim()).filter(Boolean).slice(0, 10);
  const cycles: ProposedCycle[] = [];
  for (const c of Array.isArray(raw.cycles) ? (raw.cycles as Array<Record<string, unknown>>) : []) {
    const className = names.get(String(c?.className ?? '').trim().toLowerCase().replace(/\s+/g, ' '));
    if (!className) continue;
    let startDate = String(c.startDate ?? '');
    let endDate = String(c.endDate ?? '');
    if (!iso.test(startDate) || !iso.test(endDate)) continue;
    if (startDate < ctx.year.start) startDate = ctx.year.start;
    if (endDate > ctx.year.end) endDate = ctx.year.end;
    if (endDate < startDate) continue;
    const activityId = ids.has(String(c.activityId)) ? String(c.activityId) : null;
    const title = String(c.title ?? '').trim().slice(0, 60) || ctx.activities.find((a) => a.id === activityId)?.name || 'Cycle';
    const weekdays = [...new Set((Array.isArray(c.weekdays) ? c.weekdays : []).map(Number).filter((d) => d >= 1 && d <= 6))].sort();
    cycles.push({ className, activityId, title, startDate, endDate, weekdays });
  }
  cycles.sort((a, b) => a.className.localeCompare(b.className, 'fr') || a.startDate.localeCompare(b.startDate));
  return { cycles, notes };
}

export async function aiProgramme(input: { attachments: Attachment[]; text: string; ctx: ProgrammeCtx; previous?: ProgrammeProposal | null; correction?: string }): Promise<ProgrammeProposal> {
  const { ctx } = input;
  const raw = await callClaude<ProgrammeProposal>({
    task: 'lesson',
    model: READER,
    system: PROGRAMME_SYSTEM,
    user: [
      `Année scolaire : du ${ctx.year.start} au ${ctx.year.end}. Vacances : ${ctx.year.holidays.map((h) => `${h.label} du ${h.start} au ${h.end}`).join(' ; ') || 'non renseignées'}.`,
      `Classes de l'enseignant (avec leurs créneaux, 1 = lundi) :\n${JSON.stringify(ctx.classes)}`,
      `Activités connues (id : nom) :\n${ctx.activities.map((a) => `${a.id} : ${a.name}`).join('\n')}`,
      input.attachments.length ? `Programmation dans les documents joints (${input.attachments.map((d) => d.name).join(', ')}) : lis toutes les pages.` : '',
      input.text.trim() ? `Explications de l'enseignant :\n<texte>${input.text.trim()}</texte>` : '',
      input.previous ? `Proposition précédente :\n${JSON.stringify(input.previous)}` : '',
      input.correction?.trim() ? `Correction demandée par l'enseignant :\n<correction>${input.correction.trim()}</correction>` : '',
    ]
      .filter(Boolean)
      .join('\n\n'),
    schema: programmeSchema(ctx.activities.map((a) => a.id)),
    attachments: input.attachments,
  });
  return tidyProgramme(raw, ctx);
}

// Guide de démarrage (/bienvenue) : un nouvel enseignant remplit, étape par étape, ce qu'il faut pour utiliser le carnet
// (nom, année scolaire et vacances, lieux, classes et emploi du temps, élèves, programmation des cycles). Pour l'emploi du
// temps et la programmation, il peut joindre un PDF ou une photo, ou dicter : Claude propose, l'enseignant voit, corrige
// (à la main ou en le disant à Claude) puis valide. Rien n'est écrit dans le carnet avant « Valider ».
// Les listes d'élèves ne passent jamais par Claude : elles se collent dans le coffre chiffré.

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Check, FileText, Image, Lock, Paperclip, Plus, RotateCcw, Sparkles, Trash2, Wand2, X } from 'lucide-react';
import type { ID, Klass, Slot, Venue } from '../types';
import type { Attachment } from '../lib/ai';
import { MAX_TOTAL_BYTES, attachmentBytes, fileToAttachment } from '../lib/attachments';
import { aiProgramme, aiTimetable, type ProgrammeProposal, type ProposedClass, type TimetableProposal } from '../lib/onboardingAi';
import { Button, ColorSwatches, Field, IconButton, NumberInput, Select, TextInput } from '../components/ui';
import { ActivitySelect, DateField, SlotsEditor } from '../components/forms';
import { VoiceTextArea, type VoiceTextAreaHandle } from '../components/VoiceTextArea';
import { HolidaysEditor, createYearWithCalendar, defaultYearDates } from '../components/YearModals';
import { StudentsSection } from '../components/StudentsSection';
import { VaultGate } from '../components/VaultGate';
import { useData } from '../store/data';
import { useUi } from '../store/ui';
import { newKlass, newSlot } from '../store/model';
import { createCycleWithLessons } from '../store/actions';
import { sortClasses, useSettings, useYears } from '../store/selectors';
import { CLASS_COLORS, DEFAULT_LEVELS } from '../lib/defaults';
import { currentSchoolYearLabel, formatDM, WEEKDAYS_LONG, WEEKDAYS_SHORT } from '../lib/dates';
import { nextOccurrences } from '../lib/schedule';
import { cls, uid } from '../lib/util';

// ── Progression (gardée sur l'appareil) ─────────────────────────────────────

const STEPS = [
  { id: 'bienvenue', label: 'Bienvenue' },
  { id: 'annee', label: 'Année' },
  { id: 'lieux', label: 'Lieux' },
  { id: 'classes', label: 'Classes' },
  { id: 'eleves', label: 'Élèves' },
  { id: 'cycles', label: 'Cycles' },
  { id: 'fin', label: 'Terminé' },
] as const;
type StepId = (typeof STEPS)[number]['id'];

const KEY = 'carnet-eps:guide';
interface GuideState {
  step: StepId;
  yearId: ID | null;
}
const readGuide = (): GuideState => {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    if (raw && STEPS.some((s) => s.id === raw.step)) return { step: raw.step, yearId: raw.yearId ?? null };
  } catch {
    /* rien */
  }
  return { step: 'bienvenue', yearId: null };
};
const writeGuide = (g: GuideState) => {
  try {
    localStorage.setItem(KEY, JSON.stringify(g));
  } catch {
    /* rien */
  }
};
/** Le guide a été terminé ou quitté : on ne l'ouvre plus tout seul. */
export const guideDismissed = () => {
  try {
    return localStorage.getItem(`${KEY}-fini`) === '1';
  } catch {
    return false;
  }
};
const dismissGuide = () => {
  try {
    localStorage.setItem(`${KEY}-fini`, '1');
  } catch {
    /* rien */
  }
};
/** Relancer le guide depuis le début (Réglages). */
export const restartGuide = () => {
  try {
    localStorage.removeItem(`${KEY}-fini`);
    localStorage.removeItem(KEY);
  } catch {
    /* rien */
  }
};

// ── Page ────────────────────────────────────────────────────────────────────

export function OnboardingPage() {
  const navigate = useNavigate();
  const years = useYears();
  const [guide, setGuide] = useState<GuideState>(readGuide);
  const year = years.find((y) => y.id === guide.yearId) ?? null;
  const index = STEPS.findIndex((s) => s.id === guide.step);

  const go = (step: StepId, patch: Partial<GuideState> = {}) => {
    const next = { ...guide, ...patch, step };
    setGuide(next);
    writeGuide(next);
    window.scrollTo({ top: 0 });
  };
  const next = (patch: Partial<GuideState> = {}) => go(STEPS[Math.min(index + 1, STEPS.length - 1)].id, patch);
  const back = () => go(STEPS[Math.max(index - 1, 0)].id);
  const leave = () => {
    dismissGuide();
    navigate('/');
  };
  // Sans année, les étapes suivantes n'ont pas de sens.
  const needYear = !year && index > 1 && index < STEPS.length - 1;

  return (
    <div className="guide">
      <header className="guide-head">
        <div className="guide-title">
          <strong>Carnet prof</strong> · guide de démarrage
        </div>
        <button type="button" className="guide-quit" onClick={leave}>
          Quitter le guide
        </button>
      </header>
      <ol className="guide-progress" aria-label="Étapes">
        {STEPS.map((s, i) => (
          <li key={s.id} className={cls(i < index && 'done', i === index && 'current')}>
            <span className="guide-dot">{i < index ? <Check size={13} /> : i + 1}</span>
            <span className="guide-step-label">{s.label}</span>
          </li>
        ))}
      </ol>
      <main className="guide-body">
        {guide.step === 'bienvenue' && <WelcomeStep onNext={() => next()} />}
        {guide.step === 'annee' && (
          <YearStep yearId={guide.yearId} onBack={back} onCreated={(yearId) => go('annee', { yearId })} onNext={(yearId) => next({ yearId })} />
        )}
        {needYear ? (
          <StepCard title="Il manque l'année scolaire" actions={<Button variant="primary" onClick={() => go('annee')}>Créer l'année</Button>}>
            <p>Créez d'abord l'année scolaire : les classes et les cycles s'y rangent.</p>
          </StepCard>
        ) : (
          year && (
            <>
              {guide.step === 'lieux' && <VenuesStep onBack={back} onNext={() => next()} />}
              {guide.step === 'classes' && <ClassesStep yearId={year.id} onBack={back} onNext={() => next()} />}
              {guide.step === 'eleves' && <StudentsStep yearId={year.id} onBack={back} onNext={() => next()} />}
              {guide.step === 'cycles' && <CyclesStep yearId={year.id} onBack={back} onNext={() => next()} />}
            </>
          )
        )}
        {guide.step === 'fin' && (
          <DoneStep
            yearId={guide.yearId}
            onOpen={(path) => {
              dismissGuide();
              try {
                localStorage.removeItem(KEY);
              } catch {
                /* rien */
              }
              navigate(path);
            }}
          />
        )}
      </main>
    </div>
  );
}

function StepCard({ title, intro, children, actions }: { title: string; intro?: ReactNode; children?: ReactNode; actions?: ReactNode }) {
  return (
    <section className="guide-card">
      <h1>{title}</h1>
      {intro && <div className="guide-intro">{intro}</div>}
      {children}
      {actions && <div className="guide-actions">{actions}</div>}
    </section>
  );
}

const BackButton = ({ onClick }: { onClick: () => void }) => (
  <Button variant="ghost" icon={<ArrowLeft size={17} />} onClick={onClick}>
    Retour
  </Button>
);

// ── 1. Bienvenue ────────────────────────────────────────────────────────────

function WelcomeStep({ onNext }: { onNext: () => void }) {
  const settings = useSettings();
  const [name, setName] = useState(settings.teacher);
  return (
    <StepCard
      title="Bienvenue dans votre carnet 👋"
      intro={
        <>
          <p>En quelques minutes, ce guide prépare votre carnet pour l'année. À chaque étape, vous pouvez :</p>
          <ul>
            <li>
              <strong>envoyer un document</strong> (PDF ou photo de votre emploi du temps, de votre programmation) : Claude le lit et vous propose
              tout, prêt à vérifier ;
            </li>
            <li>
              ou <strong>l'expliquer en parlant</strong> (bouton micro), ou <strong>remplir à la main</strong>.
            </li>
          </ul>
          <p>Rien n'est enregistré sans votre accord : vous voyez la proposition, vous corrigez ce qui ne va pas, puis vous validez.</p>
        </>
      }
      actions={
        <Button
          variant="primary"
          icon={<ArrowRight size={17} />}
          onClick={() => {
            if (name.trim() !== settings.teacher) useData.getState().patchSettings({ teacher: name.trim() });
            onNext();
          }}
        >
          Commencer
        </Button>
      }
    >
      <Field label="Votre nom (affiché sur les fiches imprimées)" hint="Facultatif. Par exemple « M. Martin ».">
        <TextInput value={name} onChange={setName} placeholder="M. Martin" autoComplete="name" />
      </Field>
    </StepCard>
  );
}

// ── 2. Année scolaire ───────────────────────────────────────────────────────

const ZONES: Array<{ value: 'A' | 'B' | 'C'; label: string; hint: string }> = [
  { value: 'A', label: 'Zone A', hint: 'Besançon, Bordeaux, Clermont-Ferrand, Dijon, Grenoble, Limoges, Lyon, Poitiers' },
  { value: 'B', label: 'Zone B', hint: 'Aix-Marseille, Amiens, Lille, Nancy-Metz, Nantes, Nice, Normandie, Orléans-Tours, Reims, Rennes, Strasbourg' },
  { value: 'C', label: 'Zone C', hint: 'Créteil, Montpellier, Paris, Toulouse, Versailles' },
];

function YearStep({
  yearId,
  onBack,
  onCreated,
  onNext,
}: {
  yearId: ID | null;
  onBack: () => void;
  onCreated: (yearId: ID) => void;
  onNext: (yearId: ID) => void;
}) {
  const years = useYears();
  const setYear = useUi((s) => s.setYear);
  const existing = years.find((y) => y.id === yearId) ?? null;
  const initialLabel = currentSchoolYearLabel();
  const [label, setLabel] = useState(initialLabel);
  const [zone, setZone] = useState<'A' | 'B' | 'C' | ''>('');
  const [busy, setBusy] = useState(false);
  // Une année du même nom existe déjà (guide relancé) : on la reprend au lieu d'en créer une deuxième.
  const same = years.find((y) => y.label === label.trim());

  if (existing) {
    const holidays = existing.holidays.filter((h) => h.kind !== 'ferie');
    return (
      <StepCard
        title={`Année ${existing.label}`}
        intro={
          <p>
            Cours du <strong>{formatDM(existing.start)}</strong> au <strong>{formatDM(existing.end)}</strong>
            {holidays.length ? `, ${holidays.length} périodes de vacances` : ''}. Les séances ne seront jamais placées pendant les vacances ni les
            jours fériés. Corrigez une date si besoin (pont, fermeture…), sinon continuez.
          </p>
        }
        actions={
          <>
            <BackButton onClick={onBack} />
            <Button variant="primary" icon={<ArrowRight size={17} />} onClick={() => onNext(existing.id)}>
              C'est bon, continuer
            </Button>
          </>
        }
      >
        <HolidaysEditor year={existing} />
      </StepCard>
    );
  }

  const create = async () => {
    setBusy(true);
    const dates = defaultYearDates(label.trim());
    const id = same?.id ?? (await createYearWithCalendar(label.trim() || initialLabel, dates.start, dates.end, zone || null));
    setYear(id);
    setBusy(false);
    // On reste sur cette étape pour montrer les vacances importées.
    onCreated(id);
  };

  return (
    <StepCard
      title="Votre année scolaire"
      intro={<p>Choisissez votre zone : les vacances officielles sont importées toutes seules, pour que les séances tombent sur les bons jours.</p>}
      actions={
        <>
          <BackButton onClick={onBack} />
          <Button variant="primary" icon={<Check size={17} />} onClick={create} disabled={busy || !label.trim()}>
            {busy ? 'Import des vacances…' : same ? 'Reprendre cette année' : "Créer l'année"}
          </Button>
        </>
      }
    >
      <Field label="Année scolaire">
        <TextInput value={label} onChange={setLabel} placeholder="2026-2027" />
      </Field>
      <div className="guide-choices">
        {ZONES.map((z) => (
          <button key={z.value} type="button" className={cls('guide-choice', zone === z.value && 'on')} onClick={() => setZone(z.value)}>
            <strong>{z.label}</strong>
            <span className="muted small">{z.hint}</span>
          </button>
        ))}
        <button type="button" className={cls('guide-choice', zone === '' && 'on')} onClick={() => setZone('')}>
          <strong>Autre / je saisirai les vacances</strong>
          <span className="muted small">Corse, outre-mer, étranger…</span>
        </button>
      </div>
    </StepCard>
  );
}

// ── 3. Lieux ────────────────────────────────────────────────────────────────

const VENUE_IDEAS = ['Gymnase', 'Stade', 'Piscine', 'Salle de danse', 'Dojo', 'Plateau extérieur', 'Mur d’escalade'];

function VenuesStep({ onBack, onNext }: { onBack: () => void; onNext: () => void }) {
  const settings = useSettings();
  const [venues, setVenues] = useState<Venue[]>(settings.venues);
  const patch = (id: ID, p: Partial<Venue>) => setVenues((list) => list.map((v) => (v.id === id ? { ...v, ...p } : v)));
  const add = (name = '') => setVenues((list) => [...list, { id: uid(), name, travelMinutes: 0, lockerMinutes: 5 }]);
  const save = () => {
    const clean = venues.map((v) => ({ ...v, name: v.name.trim() })).filter((v) => v.name);
    if (JSON.stringify(clean) !== JSON.stringify(settings.venues)) useData.getState().patchSettings({ venues: clean });
    onNext();
  };
  return (
    <StepCard
      title="Où faites-vous cours ?"
      intro={
        <p>
          Indiquez vos installations. Le <strong>trajet</strong> (aller, à pied avec les élèves) et le <strong>vestiaire</strong> sont retirés du temps
          de chaque séance : le carnet sait combien de minutes il vous reste vraiment. Vous pourrez aussi passer cette étape : les lieux lus dans
          votre emploi du temps seront ajoutés tout seuls.
        </p>
      }
      actions={
        <>
          <BackButton onClick={onBack} />
          <Button variant="primary" icon={<ArrowRight size={17} />} onClick={save}>
            {venues.some((v) => v.name.trim()) ? 'Valider et continuer' : 'Passer cette étape'}
          </Button>
        </>
      }
    >
      <div className="stack">
        {venues.map((v) => (
          <div key={v.id} className="guide-venue">
            <TextInput value={v.name} onChange={(name) => patch(v.id, { name })} placeholder="Nom du lieu" aria-label="Nom du lieu" />
            <label className="guide-mini">
              <span>Trajet (min)</span>
              <NumberInput value={v.travelMinutes} onChange={(n) => patch(v.id, { travelMinutes: n })} min={0} max={90} />
            </label>
            <label className="guide-mini">
              <span>Vestiaire (min)</span>
              <NumberInput value={v.lockerMinutes} onChange={(n) => patch(v.id, { lockerMinutes: n })} min={0} max={30} />
            </label>
            <IconButton label={`Supprimer ${v.name || 'ce lieu'}`} onClick={() => setVenues((list) => list.filter((x) => x.id !== v.id))}>
              <Trash2 size={17} />
            </IconButton>
          </div>
        ))}
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          {VENUE_IDEAS.filter((n) => !venues.some((v) => v.name === n)).map((n) => (
            <button key={n} type="button" className="chip chip-btn" onClick={() => add(n)}>
              <Plus size={13} /> {n}
            </button>
          ))}
          <Button size="sm" icon={<Plus size={15} />} onClick={() => add()}>
            Autre lieu
          </Button>
        </div>
      </div>
    </StepCard>
  );
}

// ── Documents joints + explication dictée (commun aux classes et aux cycles) ──

function DocInput({
  docs,
  setDocs,
  text,
  setText,
  voiceRef,
  placeholder,
  what,
}: {
  docs: Attachment[];
  setDocs: (d: Attachment[]) => void;
  text: string;
  setText: (t: string) => void;
  voiceRef: React.Ref<VoiceTextAreaHandle>;
  placeholder: string;
  what: string;
}) {
  const [reading, setReading] = useState(false);
  const [error, setError] = useState('');
  const addFiles = async (files: File[]) => {
    setError('');
    setReading(true);
    try {
      const added: Attachment[] = [];
      for (const f of files) added.push(await fileToAttachment(f));
      const next = [...docs, ...added];
      if (next.reduce((n, d) => n + attachmentBytes(d), 0) > MAX_TOTAL_BYTES) {
        setError('Documents trop lourds (20 Mo au plus en tout) : joignez moins de pages, ou le PDF seul.');
        return;
      }
      setDocs(next);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Document illisible.');
    } finally {
      setReading(false);
    }
  };
  return (
    <div className="guide-input">
      <label className={cls('guide-drop', docs.length > 0 && 'has')}>
        <Paperclip size={22} />
        <span>
          <strong>{reading ? 'Lecture…' : `Envoyer ${what}`}</strong>
          <span className="muted small">PDF, capture d'écran ou photo (plusieurs pages possibles)</span>
        </span>
        <input
          type="file"
          accept="image/*,application/pdf,.pdf"
          multiple
          hidden
          onChange={(e) => {
            const files = [...(e.target.files ?? [])];
            e.target.value = '';
            void addFiles(files);
          }}
        />
      </label>
      {docs.length > 0 && (
        <ul className="attach-list">
          {docs.map((d, i) => (
            <li key={`${d.name}-${i}`}>
              {d.mediaType === 'application/pdf' ? <FileText size={15} /> : <Image size={15} />}
              <span className="grow">{d.name}</span>
              <span className="muted small">{Math.max(1, Math.round(attachmentBytes(d) / 1024))} Ko</span>
              <IconButton label={`Retirer ${d.name}`} onClick={() => setDocs(docs.filter((_, j) => j !== i))}>
                <X size={14} />
              </IconButton>
            </li>
          ))}
        </ul>
      )}
      {error && <p className="error-text small">{error}</p>}
      <div className="guide-or">et / ou expliquez avec vos mots</div>
      <VoiceTextArea ref={voiceRef} value={text} onChange={setText} placeholder={placeholder} minRows={3} />
    </div>
  );
}

function Notes({ notes }: { notes: string[] }) {
  if (!notes.length) return null;
  return (
    <div className="guide-notes">
      <strong>À vérifier :</strong>
      <ul>
        {notes.map((n, i) => (
          <li key={i}>{n}</li>
        ))}
      </ul>
    </div>
  );
}

/** « Ce n'est pas tout à fait ça » : correction dite ou écrite, renvoyée à Claude avec la proposition actuelle. */
function AskCorrection({ busy, onSend }: { busy: boolean; onSend: (text: string) => Promise<boolean> }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const ref = useRef<VoiceTextAreaHandle>(null);
  if (!open)
    return (
      <Button icon={<Wand2 size={16} />} onClick={() => setOpen(true)}>
        Demander une correction à Claude
      </Button>
    );
  return (
    <div className="guide-correct">
      <VoiceTextArea ref={ref} value={text} onChange={setText} placeholder="Ex. « La 4e B a aussi cours le jeudi de 10 h à 12 h, et la 3e A est au stade. »" />
      <div className="row" style={{ gap: 8 }}>
        <Button variant="ghost" onClick={() => setOpen(false)}>
          Annuler
        </Button>
        <Button
          variant="primary"
          icon={<Sparkles size={16} />}
          disabled={busy}
          onClick={async () => {
            const t = (await ref.current?.finish()) ?? text;
            if (!t.trim()) return;
            if (await onSend(t)) {
              setText('');
              setOpen(false);
            }
          }}
        >
          {busy ? 'Claude corrige…' : 'Envoyer la correction'}
        </Button>
      </div>
    </div>
  );
}

// ── 4. Classes et emploi du temps ───────────────────────────────────────────

interface DraftClass {
  key: string;
  name: string;
  level: string;
  students: number | null;
  color: string;
  sharedWith: string;
  slots: Slot[];
}

const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/** Lieu écrit dans l'emploi du temps → lieu du carnet (créé s'il n'existe pas encore). */
function venueFor(place: string, venues: Venue[], created: Venue[]): ID | null {
  const p = norm(place);
  if (!p) return null;
  const all = [...venues, ...created];
  const found = all.find((v) => norm(v.name) === p) ?? all.find((v) => norm(v.name).includes(p) || p.includes(norm(v.name)));
  if (found) return found.id;
  const v: Venue = { id: uid(), name: place.trim(), travelMinutes: null, lockerMinutes: null };
  created.push(v);
  return v.id;
}

function toDrafts(p: TimetableProposal, offset: number): DraftClass[] {
  const venues = useData.getState().data.settings.venues;
  const created: Venue[] = [];
  const drafts = p.classes.map((c, i) => ({
    key: uid(),
    name: c.name,
    level: DEFAULT_LEVELS.find((l) => norm(l) === norm(c.level)) ?? c.level,
    students: c.students,
    color: CLASS_COLORS[(offset + i) % CLASS_COLORS.length],
    sharedWith: c.sharedWith,
    slots: c.slots.map((s) => ({ ...newSlot(s.weekday, s.start, s.end, venueFor(s.place, venues, created)), place: s.place })),
  }));
  if (created.length) useData.getState().patchSettings({ venues: [...venues, ...created] });
  return drafts;
}

function fromDrafts(drafts: DraftClass[]): TimetableProposal {
  const venues = useData.getState().data.settings.venues;
  return {
    classes: drafts.map<ProposedClass>((d) => ({
      name: d.name,
      level: d.level,
      students: d.students,
      sharedWith: d.sharedWith,
      slots: d.slots.map((s) => ({ weekday: s.weekday, start: s.start, end: s.end, place: venues.find((v) => v.id === s.venueId)?.name ?? s.place })),
    })),
    notes: [],
  };
}

function ClassesStep({ yearId, onBack, onNext }: { yearId: ID; onBack: () => void; onNext: () => void }) {
  const allClasses = useData((s) => s.data.classes);
  const existing = useMemo(() => sortClasses(Object.values(allClasses).filter((k) => k.yearId === yearId)), [allClasses, yearId]);
  const [adding, setAdding] = useState(existing.length === 0);
  const [docs, setDocs] = useState<Attachment[]>([]);
  const [text, setText] = useState('');
  const voice = useRef<VoiceTextAreaHandle>(null);
  const [drafts, setDrafts] = useState<DraftClass[] | null>(null);
  const [manual, setManual] = useState(false);
  const [notes, setNotes] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const ask = async (correction?: string): Promise<boolean> => {
    setError('');
    const said = (await voice.current?.finish()) ?? text;
    if (!correction && !docs.length && !said.trim()) {
      setError('Joignez votre emploi du temps ou expliquez-le, ou bien choisissez « Remplir à la main ».');
      return false;
    }
    setBusy(true);
    try {
      const p = await aiTimetable({ attachments: docs, text: said, previous: correction && drafts ? fromDrafts(drafts) : null, correction });
      if (!p.classes.length) {
        setError("Claude n'a trouvé aucune classe. Vérifiez le document, ou expliquez votre emploi du temps avec vos mots.");
        setNotes(p.notes);
        return false;
      }
      setDrafts(toDrafts(p, existing.length));
      setNotes(p.notes);
      setManual(false);
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Claude est indisponible pour le moment. Vous pouvez remplir à la main.');
      return false;
    } finally {
      setBusy(false);
    }
  };

  const patch = (key: string, p: Partial<DraftClass>) => setDrafts((list) => (list ?? []).map((d) => (d.key === key ? { ...d, ...p } : d)));
  const addDraft = () =>
    setDrafts((list) => [
      ...(list ?? []),
      { key: uid(), name: '', level: '', students: null, color: CLASS_COLORS[(existing.length + (list?.length ?? 0)) % CLASS_COLORS.length], sharedWith: '', slots: [newSlot()] },
    ]);

  const validate = () => {
    const ready = (drafts ?? []).filter((d) => d.name.trim());
    useData.getState().transact((tx) => {
      ready.forEach((d, i) => {
        const k: Klass = {
          ...newKlass(yearId, existing.length + i, d.name.trim(), d.level),
          students: d.students,
          color: d.color,
          sharedWith: d.sharedWith,
          slots: d.slots,
        };
        tx.put('classes', k);
      });
    });
    setDrafts(null);
    setDocs([]);
    setText('');
    setNotes([]);
    setAdding(false);
  };

  // Classes déjà dans le carnet (guide repris, ou proposition validée) : on montre l'emploi du temps.
  if (!adding && !drafts) {
    return (
      <StepCard
        title="Vos classes"
        intro={<p>Voici votre semaine. Tout se modifie plus tard dans « Classes ».</p>}
        actions={
          <>
            <BackButton onClick={onBack} />
            <Button icon={<Plus size={16} />} onClick={() => setAdding(true)}>
              Ajouter d'autres classes
            </Button>
            <Button variant="primary" icon={<ArrowRight size={17} />} onClick={onNext}>
              Continuer
            </Button>
          </>
        }
      >
        <WeekGrid classes={existing} />
      </StepCard>
    );
  }

  if (drafts) {
    const count = drafts.filter((d) => d.name.trim()).length;
    return (
      <StepCard
        title={manual ? 'Vos classes et leurs créneaux' : 'Vérifiez votre emploi du temps'}
        intro={
          <p>
            {manual
              ? 'Ajoutez chaque classe avec ses créneaux de la semaine. L’aperçu se met à jour au fur et à mesure.'
              : 'Voici ce que Claude a compris. Corrigez directement une classe ou un créneau, ou dites à Claude ce qui ne va pas.'}
          </p>
        }
        actions={
          <>
            <Button variant="ghost" icon={<RotateCcw size={16} />} onClick={() => setDrafts(null)}>
              Recommencer
            </Button>
            <Button variant="primary" icon={<Check size={17} />} onClick={validate} disabled={!count}>
              {`Valider ${count} classe${count > 1 ? 's' : ''}`}
            </Button>
          </>
        }
      >
        <WeekGrid classes={drafts} />
        <Notes notes={notes} />
        {!manual && <AskCorrection busy={busy} onSend={(t) => ask(t)} />}
        {error && <p className="error-text">{error}</p>}
        <div className="guide-classes">
          {drafts.map((d) => (
            <div key={d.key} className="guide-class" style={{ borderLeftColor: d.color }}>
              <div className="guide-class-head">
                <TextInput value={d.name} onChange={(name) => patch(d.key, { name })} placeholder="Nom (ex. 6e A)" aria-label="Nom de la classe" />
                <Select<string>
                  value={d.level}
                  onChange={(level) => patch(d.key, { level })}
                  options={[...new Set([...DEFAULT_LEVELS, ...(d.level ? [d.level] : [])])].map((l) => ({ value: l, label: l }))}
                  placeholder="Niveau"
                />
                <label className="guide-mini">
                  <span>Élèves</span>
                  <NumberInput value={d.students} onChange={(students) => patch(d.key, { students })} min={1} max={60} />
                </label>
                <IconButton label={`Retirer ${d.name || 'cette classe'}`} onClick={() => setDrafts(drafts.filter((x) => x.key !== d.key))}>
                  <Trash2 size={17} />
                </IconButton>
              </div>
              <ColorSwatches value={d.color} onChange={(color) => patch(d.key, { color })} colors={CLASS_COLORS} />
              <SlotsEditor slots={d.slots} onChange={(slots) => patch(d.key, { slots })} />
              <Field label="Cours partagé avec un collègue ?" hint="Laissez vide sinon.">
                <TextInput value={d.sharedWith} onChange={(sharedWith) => patch(d.key, { sharedWith })} placeholder="Ex. un collègue" />
              </Field>
            </div>
          ))}
          <div>
            <Button icon={<Plus size={16} />} onClick={addDraft}>
              Ajouter une classe
            </Button>
          </div>
        </div>
      </StepCard>
    );
  }

  return (
    <StepCard
      title="Vos classes et votre emploi du temps"
      intro={<p>Envoyez votre emploi du temps (celui de Pronote ou de l'ENT convient très bien), ou dites simplement vos classes et vos horaires.</p>}
      actions={
        <>
          {existing.length ? (
            <Button variant="ghost" onClick={() => setAdding(false)}>
              Annuler
            </Button>
          ) : (
            <BackButton onClick={onBack} />
          )}
          <Button
            onClick={() => {
              setNotes([]);
              setError('');
              setManual(true);
              setDrafts([]);
              addDraft();
            }}
          >
            Remplir à la main
          </Button>
          <Button variant="primary" icon={<Sparkles size={17} />} onClick={() => void ask()} disabled={busy}>
            {busy ? 'Claude lit votre emploi du temps…' : 'Proposer avec Claude'}
          </Button>
        </>
      }
    >
      <DocInput
        docs={docs}
        setDocs={setDocs}
        text={text}
        setText={setText}
        voiceRef={voice}
        what="mon emploi du temps"
        placeholder="Ex. « J'ai une 6e A le lundi de 8 h à 10 h au gymnase et le jeudi de 14 h à 15 h au stade, une 4e B le mardi… »"
      />
      {busy && <p className="muted small">Cela prend en général 20 à 60 secondes.</p>}
      {error && <p className="error-text">{error}</p>}
    </StepCard>
  );
}

const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

/** Créneaux qui se chevauchent le même jour (deux classes à la même heure) : côte à côte plutôt que l'un sur l'autre. */
function lanes<T extends { s: Slot }>(items: T[]): Array<T & { lane: number; of: number }> {
  const sorted = [...items].sort((a, b) => a.s.start.localeCompare(b.s.start));
  const out: Array<T & { lane: number; of: number }> = [];
  let group: Array<T & { lane: number; of: number }> = [];
  let groupEnd = '';
  const close = () => {
    const of = Math.max(1, ...group.map((g) => g.lane + 1));
    for (const g of group) g.of = of;
    out.push(...group);
    group = [];
  };
  for (const it of sorted) {
    if (group.length && it.s.start >= groupEnd) close();
    const used = new Set(group.filter((g) => g.s.end > it.s.start).map((g) => g.lane));
    let lane = 0;
    while (used.has(lane)) lane++;
    group.push({ ...it, lane, of: 1 });
    if (it.s.end > groupEnd || group.length === 1) groupEnd = group.length === 1 ? it.s.end : it.s.end > groupEnd ? it.s.end : groupEnd;
  }
  if (group.length) close();
  return out;
}

/** Aperçu de la semaine : une colonne par jour, un bloc coloré par créneau. */
function WeekGrid({ classes }: { classes: Array<Pick<DraftClass, 'name' | 'color' | 'slots'>> }) {
  const venues = useSettings().venues;
  const all = classes.flatMap((c) => c.slots.map((s) => ({ c, s })));
  if (!all.length) return <p className="muted">Aucun créneau pour l'instant.</p>;
  const days = all.some((x) => x.s.weekday === 6) ? [1, 2, 3, 4, 5, 6] : [1, 2, 3, 4, 5];
  const from = Math.floor(Math.min(...all.map((x) => toMin(x.s.start))) / 60) * 60;
  const to = Math.ceil(Math.max(...all.map((x) => toMin(x.s.end))) / 60) * 60;
  const span = Math.max(60, to - from);
  const hours = Array.from({ length: span / 60 + 1 }, (_, i) => from / 60 + i);
  return (
    <div className="week-grid" style={{ gridTemplateColumns: `34px repeat(${days.length}, 1fr)` }}>
      <div />
      {days.map((d) => (
        <div key={d} className="week-day">
          {WEEKDAYS_SHORT[d - 1]}
        </div>
      ))}
      <div className="week-hours" style={{ height: span * 0.9 }}>
        {hours.map((h) => (
          <span key={h} style={{ top: (h * 60 - from) * 0.9 }}>
            {h}h
          </span>
        ))}
      </div>
      {days.map((d) => (
        <div key={d} className="week-col" style={{ height: span * 0.9 }}>
          {lanes(all.filter((x) => x.s.weekday === d)).map(({ c, s, lane, of }) => (
              <div
                key={s.id}
                className="week-slot"
                title={`${c.name} · ${WEEKDAYS_LONG[d - 1]} ${s.start}–${s.end}`}
                style={{
                  top: (toMin(s.start) - from) * 0.9,
                  height: Math.max(18, (toMin(s.end) - toMin(s.start)) * 0.9 - 2),
                  left: `calc(${(lane / of) * 100}% + 2px)`,
                  width: `calc(${100 / of}% - 4px)`,
                  background: c.color,
                }}
              >
                <strong>{c.name || '?'}</strong>
                <span>
                  {s.start}–{s.end}
                </span>
                <span className="week-place">{venues.find((v) => v.id === s.venueId)?.name ?? s.place}</span>
              </div>
            ))}
        </div>
      ))}
    </div>
  );
}

// ── 5. Élèves (facultatif, jamais envoyés à Claude) ─────────────────────────

function StudentsStep({ yearId, onBack, onNext }: { yearId: ID; onBack: () => void; onNext: () => void }) {
  const allClasses = useData((s) => s.data.classes);
  const classes = useMemo(() => sortClasses(Object.values(allClasses).filter((k) => k.yearId === yearId)), [allClasses, yearId]);
  return (
    <StepCard
      title="Vos élèves (facultatif)"
      intro={
        <>
          <p>
            Les listes d'élèves servent à remplir les fiches d'évaluation, faire des groupes ou des tournois. Copiez la liste depuis Pronote ou
            École Directe et collez-la dans chaque classe (« Coller une liste »).
          </p>
          <p className="guide-private">
            <Lock size={15} />
            <span>
              Les noms sont <strong>chiffrés avec un mot de passe que vous seul connaissez</strong>. Ils ne sont jamais envoyés à Claude : c'est
              pour cela qu'ici, on ne lit pas de document.
            </span>
          </p>
        </>
      }
      actions={
        <>
          <BackButton onClick={onBack} />
          <Button variant="primary" icon={<ArrowRight size={17} />} onClick={onNext}>
            Continuer
          </Button>
        </>
      }
    >
      {classes.length === 0 && <p className="muted">Aucune classe pour l'instant : revenez à l'étape précédente.</p>}
      {/* Un seul coffre pour toutes les classes : le mot de passe se choisit une fois, au-dessus de la liste. */}
      <VaultGate>
        <div className="stack">
          {classes.map((k) => (
            <div key={k.id} className="guide-students" style={{ borderLeftColor: k.color }}>
              <h3>{k.name}</h3>
              <StudentsSection klass={k} />
            </div>
          ))}
        </div>
      </VaultGate>
    </StepCard>
  );
}

// ── 6. Programmation des cycles ─────────────────────────────────────────────

interface DraftCycle {
  key: string;
  classId: ID;
  activityId: ID | null;
  title: string;
  startDate: string;
  endDate: string;
  weekdays: number[];
}

function CyclesStep({ yearId, onBack, onNext }: { yearId: ID; onBack: () => void; onNext: () => void }) {
  const settings = useSettings();
  const year = useData((s) => s.data.years[yearId]);
  const allClasses = useData((s) => s.data.classes);
  const allCycles = useData((s) => s.data.cycles);
  const classes = useMemo(() => sortClasses(Object.values(allClasses).filter((k) => k.yearId === yearId)), [allClasses, yearId]);
  const existingCount = Object.values(allCycles).filter((c) => classes.some((k) => k.id === c.classId)).length;
  const [docs, setDocs] = useState<Attachment[]>([]);
  const [text, setText] = useState('');
  const voice = useRef<VoiceTextAreaHandle>(null);
  const [drafts, setDrafts] = useState<DraftCycle[] | null>(null);
  const [manual, setManual] = useState(false);
  const [notes, setNotes] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(0);

  const ctx = () => ({
    year: { start: year.start, end: year.end, holidays: year.holidays.filter((h) => h.kind !== 'ferie').map((h) => ({ label: h.label, start: h.start, end: h.end })) },
    classes: classes.map((k) => ({ name: k.name, level: k.level, slots: k.slots.map((s) => ({ weekday: s.weekday, start: s.start, end: s.end })) })),
    activities: settings.activities.map((a) => ({ id: a.id, name: a.name })),
  });
  const toProposal = (list: DraftCycle[]): ProgrammeProposal => ({
    cycles: list.map((d) => ({
      className: classes.find((k) => k.id === d.classId)?.name ?? '',
      activityId: d.activityId,
      title: d.title,
      startDate: d.startDate,
      endDate: d.endDate,
      weekdays: d.weekdays,
    })),
    notes: [],
  });

  const ask = async (correction?: string): Promise<boolean> => {
    setError('');
    const said = (await voice.current?.finish()) ?? text;
    if (!correction && !docs.length && !said.trim()) {
      setError('Joignez votre programmation ou expliquez-la, ou bien choisissez « Remplir à la main ».');
      return false;
    }
    setBusy(true);
    try {
      const p = await aiProgramme({ attachments: docs, text: said, ctx: ctx(), previous: correction && drafts ? toProposal(drafts) : null, correction });
      setNotes(p.notes);
      if (!p.cycles.length) {
        setError("Claude n'a trouvé aucun cycle pour vos classes. Vérifiez le document, ou expliquez votre programmation avec vos mots.");
        return false;
      }
      setManual(false);
      setDrafts(
        p.cycles.map((c) => ({
          key: uid(),
          classId: classes.find((k) => k.name === c.className)!.id,
          activityId: c.activityId,
          title: c.title,
          startDate: c.startDate,
          endDate: c.endDate,
          weekdays: c.weekdays,
        })),
      );
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Claude est indisponible pour le moment. Vous pouvez remplir à la main.');
      return false;
    } finally {
      setBusy(false);
    }
  };

  const patch = (key: string, p: Partial<DraftCycle>) => setDrafts((list) => (list ?? []).map((d) => (d.key === key ? { ...d, ...p } : d)));
  const slotsOf = (k: Klass, weekdays: number[]) => (weekdays.length ? k.slots.filter((s) => weekdays.includes(s.weekday)) : k.slots);
  const lessonsOf = (d: DraftCycle) => {
    const k = classes.find((x) => x.id === d.classId);
    if (!k || !d.startDate || !d.endDate || d.endDate < d.startDate) return 0;
    return nextOccurrences(slotsOf(k, d.weekdays), d.startDate, year.holidays, { until: d.endDate }).length;
  };

  const validate = () => {
    let n = 0;
    for (const d of drafts ?? []) {
      const k = classes.find((x) => x.id === d.classId);
      const count = lessonsOf(d);
      if (!k || !count) continue;
      const slotIds = d.weekdays.length ? slotsOf(k, d.weekdays).map((s) => s.id) : [];
      createCycleWithLessons(k.id, { title: d.title.trim() || 'Cycle', activityId: d.activityId, startDate: d.startDate, count, slotIds });
      n++;
    }
    setDone(n);
    setDrafts(null);
    setDocs([]);
    setText('');
    setNotes([]);
  };

  if (drafts) {
    const valid = drafts.filter((d) => lessonsOf(d) > 0).length;
    return (
      <StepCard
        title="Vérifiez votre programmation"
        intro={<p>Chaque cycle crée ses séances, datées sur vos créneaux et en dehors des vacances. Corrigez ce qui ne va pas, puis validez.</p>}
        actions={
          <>
            <Button variant="ghost" icon={<RotateCcw size={16} />} onClick={() => setDrafts(null)}>
              Recommencer
            </Button>
            <Button variant="primary" icon={<Check size={17} />} onClick={validate} disabled={!valid}>
              {`Créer ${valid} cycle${valid > 1 ? 's' : ''}`}
            </Button>
          </>
        }
      >
        <Notes notes={notes} />
        {!manual && <AskCorrection busy={busy} onSend={(t) => ask(t)} />}
        {error && <p className="error-text">{error}</p>}
        {classes.map((k) => {
          const mine = drafts.filter((d) => d.classId === k.id).sort((a, b) => a.startDate.localeCompare(b.startDate));
          const days = [...new Set(k.slots.map((s) => s.weekday))].sort();
          return (
            <div key={k.id} className="guide-class" style={{ borderLeftColor: k.color }}>
              <h3>{k.name}</h3>
              {mine.length === 0 && <p className="muted small">Aucun cycle.</p>}
              {mine.map((d) => {
                const n = lessonsOf(d);
                return (
                  <div key={d.key} className="guide-cycle">
                    <div className="guide-cycle-row">
                      <ActivitySelect
                        value={d.activityId}
                        onChange={(activityId) => {
                          const a = settings.activities.find((x) => x.id === activityId);
                          patch(d.key, { activityId, ...(a && (!d.title || settings.activities.some((x) => x.name === d.title)) ? { title: a.name } : {}) });
                        }}
                      />
                      <TextInput value={d.title} onChange={(title) => patch(d.key, { title })} placeholder="Titre du cycle" aria-label="Titre du cycle" />
                      <IconButton label="Retirer ce cycle" onClick={() => setDrafts(drafts.filter((x) => x.key !== d.key))}>
                        <Trash2 size={17} />
                      </IconButton>
                    </div>
                    <div className="guide-cycle-row">
                      <label className="guide-mini">
                        <span>Du</span>
                        <DateField value={d.startDate} min={year.start} max={year.end} onChange={(v) => v && patch(d.key, { startDate: v })} />
                      </label>
                      <label className="guide-mini">
                        <span>Au</span>
                        <DateField value={d.endDate} min={year.start} max={year.end} onChange={(v) => v && patch(d.key, { endDate: v })} />
                      </label>
                      <span className={cls('guide-count', !n && 'error-text')}>{n ? `${n} séance${n > 1 ? 's' : ''}` : 'aucune séance'}</span>
                    </div>
                    {days.length > 1 && (
                      <div className="row small" style={{ gap: 10, flexWrap: 'wrap' }}>
                        <span className="muted">Créneaux :</span>
                        {days.map((w) => (
                          <label key={w} className="check">
                            <input
                              type="checkbox"
                              checked={!d.weekdays.length || d.weekdays.includes(w)}
                              onChange={() => {
                                const cur = d.weekdays.length ? d.weekdays : days;
                                const nextDays = cur.includes(w) ? cur.filter((x) => x !== w) : [...cur, w].sort();
                                patch(d.key, { weekdays: nextDays.length === days.length || !nextDays.length ? [] : nextDays });
                              }}
                            />
                            {WEEKDAYS_LONG[w - 1]}
                          </label>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
              <div>
                <Button
                  size="sm"
                  icon={<Plus size={15} />}
                  onClick={() => {
                    const last = mine[mine.length - 1];
                    const start = last ? last.endDate : year.start;
                    // Six semaines par défaut, à ajuster.
                    const six = new Date(Date.parse(`${start}T12:00:00Z`) + 42 * 86400000).toISOString().slice(0, 10);
                    const end = six > year.end ? year.end : six;
                    setDrafts([...drafts, { key: uid(), classId: k.id, activityId: null, title: '', startDate: start, endDate: end, weekdays: [] }]);
                  }}
                >
                  Ajouter un cycle
                </Button>
              </div>
            </div>
          );
        })}
      </StepCard>
    );
  }

  return (
    <StepCard
      title="Votre programmation de l'année (facultatif)"
      intro={
        <>
          {done > 0 && (
            <p className="guide-ok">
              <Check size={16} /> {done} cycle{done > 1 ? 's' : ''} créé{done > 1 ? 's' : ''}, avec leurs séances datées.
            </p>
          )}
          <p>
            Envoyez votre programmation (tableau des APSA par classe et par période) ou dites-la : « En 6e A, badminton jusqu'à la Toussaint, puis
            gymnastique jusqu'à Noël… ». Claude crée les cycles, et chaque cycle ses séances, sur vos créneaux.
          </p>
          {existingCount > 0 && <p className="muted small">Déjà {existingCount} cycle{existingCount > 1 ? 's' : ''} dans vos classes.</p>}
        </>
      }
      actions={
        <>
          <BackButton onClick={onBack} />
          <Button
            onClick={() => {
              setNotes([]);
              setError('');
              setManual(true);
              setDrafts([]);
            }}
            disabled={!classes.length}
          >
            Remplir à la main
          </Button>
          <Button variant="primary" icon={<Sparkles size={17} />} onClick={() => void ask()} disabled={busy || !classes.length}>
            {busy ? 'Claude lit votre programmation…' : 'Proposer avec Claude'}
          </Button>
          <Button variant="ghost" icon={<ArrowRight size={17} />} onClick={onNext}>
            {done || existingCount ? 'Continuer' : 'Passer cette étape'}
          </Button>
        </>
      }
    >
      {!classes.length ? (
        <p className="muted">Créez d'abord vos classes (étape « Classes »).</p>
      ) : (
        <DocInput
          docs={docs}
          setDocs={setDocs}
          text={text}
          setText={setText}
          voiceRef={voice}
          what="ma programmation"
          placeholder="Ex. « Toutes les 5e : demi-fond de la rentrée à la Toussaint, puis handball jusqu'à Noël, natation au 2e trimestre… »"
        />
      )}
      {busy && <p className="muted small">Cela prend en général 20 à 60 secondes.</p>}
      {error && <p className="error-text">{error}</p>}
    </StepCard>
  );
}

// ── 7. Terminé ──────────────────────────────────────────────────────────────

function DoneStep({ yearId, onOpen }: { yearId: ID | null; onOpen: (path: string) => void }) {
  const data = useData((s) => s.data);
  const classes = Object.values(data.classes).filter((k) => k.yearId === yearId);
  const cycles = Object.values(data.cycles).filter((c) => classes.some((k) => k.id === c.classId));
  const lessons = Object.values(data.lessons).filter((l) => classes.some((k) => k.id === l.classId));
  useEffect(() => dismissGuide(), []);
  return (
    <StepCard
      title="Votre carnet est prêt 🎉"
      intro={
        <p>
          {classes.length} classe{classes.length > 1 ? 's' : ''}, {cycles.length} cycle{cycles.length > 1 ? 's' : ''} et {lessons.length} séance
          {lessons.length > 1 ? 's' : ''} datée{lessons.length > 1 ? 's' : ''}.
        </p>
      }
      actions={
        <Button variant="primary" icon={<ArrowRight size={17} />} onClick={() => onOpen('/')}>
          Ouvrir mon carnet
        </Button>
      }
    >
      <ul className="guide-tips">
        <li>
          <strong>Préparer une séance</strong> : ouvrez-la et touchez « Dicter la séance » : racontez-la, Claude la met en forme (échauffement,
          situations, matériel…).
        </li>
        <li>
          <strong>Préparer tout un cycle</strong> : dans un cycle, « Générer les séances » propose un plan ou des séances complètes.
        </li>
        <li>
          <strong>Le jour J</strong> : le bouton « Mode cours » d'une séance la déroule minute par minute. Sur téléphone, ouvrir le carnet pendant
          un cours affiche directement la séance du moment.
        </li>
        <li>
          Ce guide se relance depuis <strong>Réglages › Compte et sauvegarde</strong>.
        </li>
      </ul>
    </StepCard>
  );
}

// Onglet « Depuis un document » de la création d'une séquence : l'enseignant envoie sa séquence (PDF, photos) et/ou
// l'explique ; Claude reprend tout ce que le document contient (objectifs, attendus, évaluation, séances, situations).
// L'enseignant voit la proposition, la corrige, puis crée la séquence : les séances sont datées sur ses créneaux.

import { useRef, useState } from 'react';
import { Check, RotateCcw, Sparkles, Trash2 } from 'lucide-react';
import type { ID, Klass } from '../types';
import type { Attachment } from '../lib/ai';
import { aiSequenceFromDoc, type SequenceProposal } from '../lib/sequenceAi';
import { Button, Field, IconButton, TextArea, TextInput } from './ui';
import { ActivitySelect } from './forms';
import { AskCorrection, DocInput, Notes } from './DocAsk';
import { Markdown } from './Markdown';
import { type VoiceTextAreaHandle } from './VoiceTextArea';
import { useData } from '../store/data';
import { activityOf, cycleLessons } from '../store/selectors';
import { createCycleWithLessons } from '../store/actions';
import { newBlock } from '../store/model';
import { BLOCK_KINDS } from '../lib/defaults';
import { DEFAULT_MINUTES } from './BlockEditor';
import { toast } from '../store/ui';

/** Crée la séquence et ses séances, puis y reporte tout ce que Claude a lu. */
export function createSequence(klass: Klass, p: SequenceProposal, start: string | null, slotIds: ID[], fallbackCount: number): ID {
  const data = useData.getState().data;
  const count = p.lessons.length || Math.max(1, fallbackCount);
  const id = createCycleWithLessons(klass.id, {
    title: p.title.trim() || activityOf(data, p.activityId)?.name || 'Nouvelle séquence',
    activityId: p.activityId,
    startDate: start,
    count,
    slotIds,
  });
  const lessons = cycleLessons(useData.getState().data, id);
  useData.getState().transact((tx) => {
    tx.patch('cycles', id, { objectives: p.objectives, competences: p.competences, evaluation: p.evaluation, notes: p.cycleNotes });
    p.lessons.forEach((src, i) => {
      const l = lessons[i];
      if (!l) return;
      tx.patch('lessons', l.id, {
        title: src.title || l.title,
        objective: src.objective,
        materials: src.materials,
        safety: src.safety,
        blocks: src.blocks.map((b) => ({
          ...newBlock(b.kind, b.title, b.minutes ?? DEFAULT_MINUTES[b.kind]),
          text: b.text,
          materials: b.materials,
        })),
      });
    });
  });
  return id;
}

export function SequenceFromDoc({
  klass,
  proposal,
  setProposal,
}: {
  klass: Klass;
  proposal: SequenceProposal | null;
  setProposal: (p: SequenceProposal | null) => void;
}) {
  const settings = useData((s) => s.data.settings);
  const [docs, setDocs] = useState<Attachment[]>([]);
  const [text, setText] = useState('');
  const voice = useRef<VoiceTextAreaHandle>(null);
  const [step, setStep] = useState('');
  const [error, setError] = useState('');

  const read = async (correction?: string): Promise<boolean> => {
    setError('');
    const said = (await voice.current?.finish()) ?? text;
    if (!docs.length && !said.trim()) {
      setError('Joignez votre séquence (PDF ou photos), ou décrivez-la.');
      return false;
    }
    setStep('Claude lit le document…');
    try {
      const p = await aiSequenceFromDoc({
        attachments: docs,
        text: [said.trim(), correction?.trim() ? `Correction : ${correction.trim()}` : ''].filter(Boolean).join('\n'),
        ctx: { className: klass.name, level: klass.level, students: klass.students, activities: settings.activities.map((a) => ({ id: a.id, name: a.name })) },
        onStep: setStep,
      });
      if (correction) setText([said.trim(), correction.trim()].filter(Boolean).join('\n'));
      setProposal(p);
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Claude est indisponible pour le moment.');
      return false;
    } finally {
      setStep('');
    }
  };

  if (!proposal) {
    return (
      <div className="stack">
        <p className="muted small">
          Claude reprend tout ce qui est dans votre document : s'il détaille chaque séance (situations, consignes, matériel), tout est reporté ; s'il ne
          donne que les objectifs des séances, seuls les objectifs sont remplis. Vous vérifiez avant de créer la séquence.
        </p>
        <DocInput
          docs={docs}
          setDocs={setDocs}
          text={text}
          setText={setText}
          voiceRef={voice}
          what="ma séquence"
          placeholder="Facultatif. Ex. « Ne garde que les 8 premières séances », « l'évaluation est en séance 9 »…"
        />
        {error && <p className="error-text">{error}</p>}
        <div>
          <Button variant="primary" icon={<Sparkles size={16} />} onClick={() => void read()} disabled={!!step}>
            {step || 'Lire avec Claude'}
          </Button>
        </div>
        {step && <p className="muted small">Un document de plusieurs pages demande souvent 1 à 2 minutes.</p>}
      </div>
    );
  }

  const p = proposal;
  const set = (patch: Partial<SequenceProposal>) => setProposal({ ...p, ...patch });
  const setLesson = (i: number, patch: Partial<SequenceProposal['lessons'][number]>) =>
    set({ lessons: p.lessons.map((l, j) => (j === i ? { ...l, ...patch } : l)) });
  const found = [
    p.objectives && 'objectifs',
    p.competences && 'attendus',
    p.evaluation && 'évaluation',
    p.cycleNotes && 'organisation',
  ].filter(Boolean);
  const detailed = p.lessons.filter((l) => l.blocks.length).length;

  return (
    <div className="stack">
      <div className="callout">
        <Check size={15} /> Lu dans le document : {p.lessons.length} séance{p.lessons.length > 1 ? 's' : ''}
        {detailed ? `, dont ${detailed} avec leur déroulé` : ''}
        {found.length ? ` ; pour la séquence : ${found.join(', ')}` : ''}.
      </div>
      <Notes notes={p.notes} />
      <div className="grid grid-2">
        <Field label="Activité">
          <ActivitySelect value={p.activityId} onChange={(activityId) => set({ activityId })} />
        </Field>
        <Field label="Titre de la séquence">
          <TextInput value={p.title} onChange={(title) => set({ title })} />
        </Field>
      </div>
      {found.length > 0 && (
        <details className="seq-details">
          <summary>Objectifs, attendus et évaluation de la séquence</summary>
          {p.objectives && <Markdown text={`**Objectifs**\n${p.objectives}`} />}
          {p.competences && <Markdown text={`**Attendus**\n${p.competences}`} />}
          {p.evaluation && <Markdown text={`**Évaluation**\n${p.evaluation}`} />}
          {p.cycleNotes && <Markdown text={`**Organisation**\n${p.cycleNotes}`} />}
        </details>
      )}
      {p.lessons.length === 0 && (
        <p className="muted small">Le document ne découpe pas la séquence en séances : le nombre de séances de l'onglet « Nouveau cycle » sera utilisé.</p>
      )}
      <div className="seq-lessons">
        {p.lessons.map((l, i) => (
          <div key={i} className="seq-lesson">
            <div className="row" style={{ gap: 6, flexWrap: 'nowrap' }}>
              <TextInput value={l.title} onChange={(title) => setLesson(i, { title })} aria-label={`Titre de la séance ${i + 1}`} />
              <IconButton label={`Retirer la séance ${i + 1}`} onClick={() => set({ lessons: p.lessons.filter((_, j) => j !== i) })}>
                <Trash2 size={16} />
              </IconButton>
            </div>
            <TextArea value={l.objective} onChange={(objective) => setLesson(i, { objective })} minRows={1} placeholder="Objectif de la séance (vide si le document n'en donne pas)" />
            {l.blocks.length > 0 && (
              <details className="seq-details">
                <summary>
                  {l.blocks.map((b) => `${BLOCK_KINDS[b.kind].icon} ${b.title || BLOCK_KINDS[b.kind].label}${b.minutes ? ` (${b.minutes} min)` : ''}`).join(' · ')}
                </summary>
                {l.blocks.map((b, k) => (
                  <div key={k} className="seq-block">
                    <strong>
                      {BLOCK_KINDS[b.kind].icon} {b.title || BLOCK_KINDS[b.kind].label}
                      {b.minutes ? ` — ${b.minutes} min` : ''}
                    </strong>
                    {b.text && <Markdown text={b.text} />}
                    {b.materials && <Markdown text={b.materials} />}
                  </div>
                ))}
              </details>
            )}
          </div>
        ))}
      </div>
      <AskCorrection
        busy={!!step}
        onSend={(t) => read(t)}
        placeholder="Ex. « La séance 3 a deux situations, pas une », « l'activité est le handball »…"
      />
      {step && <p className="muted small">{step}</p>}
      {error && <p className="error-text">{error}</p>}
      <div>
        <Button variant="ghost" icon={<RotateCcw size={15} />} onClick={() => setProposal(null)}>
          Relire un autre document
        </Button>
      </div>
    </div>
  );
}

/** Message affiché après la création. */
export const sequenceCreatedToast = (p: SequenceProposal) =>
  toast(`Séquence créée : ${p.lessons.length || 'ses'} séances datées sur vos créneaux${p.lessons.some((l) => l.blocks.length) ? ', avec leur déroulé' : ''}.`, {
    tone: 'success',
    ms: 6000,
  });

import { useState } from 'react';
import { ChevronLeft, ChevronRight, NotebookPen, Pencil, Plus, Trash2 } from 'lucide-react';
import type { ID, Klass } from '../types';
import { useStudents, useVault } from '../store/vault';
import { toastUndo } from '../store/ui';
import type { StudentNote } from '../lib/privateData';
import { formatLong, todayISO } from '../lib/dates';
import { uid } from '../lib/util';
import { Button, EmptyState, IconButton, Modal, TextArea } from './ui';
import { VaultGate } from './VaultGate';

// Éléments à retenir sur un élève (santé, comportement, aménagement, échange avec la famille…). Dans le coffre
// chiffré avec les élèves : jamais dans le carnet en clair, jamais envoyé à Claude.

const notesOf = (all: Record<ID, StudentNote>, studentId: ID) =>
  Object.entries(all)
    .filter(([, x]) => !x.deleted && x.studentId === studentId)
    .sort(([, a], [, b]) => (b.date ?? '').localeCompare(a.date ?? '') || b.t - a.t);

export function StudentNotesButton({ klass }: { klass: Klass }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button icon={<NotebookPen size={16} />} onClick={() => setOpen(true)}>
        Notes sur les élèves
      </Button>
      {open && <StudentNotesModal klass={klass} onClose={() => setOpen(false)} />}
    </>
  );
}

export function StudentNotesModal({ klass, studentId, onClose }: { klass: Klass; studentId?: ID; onClose: () => void }) {
  const [current, setCurrent] = useState<ID | null>(studentId ?? null);
  return (
    <Modal title={`Notes sur les élèves · ${klass.name}`} onClose={onClose}>
      <VaultGate>{current ? <OneStudent klass={klass} studentId={current} onBack={() => setCurrent(null)} /> : <AllStudents klass={klass} onPick={setCurrent} />}</VaultGate>
    </Modal>
  );
}

function AllStudents({ klass, onPick }: { klass: Klass; onPick: (id: ID) => void }) {
  const students = useStudents(klass.id);
  const all = useVault((s) => s.doc.studentNotes);
  if (!students.length)
    return (
      <EmptyState icon="👥" title="Aucun élève dans cette classe">
        Ajoutez d'abord les élèves dans la partie « Élèves » de la classe.
      </EmptyState>
    );
  const sorted = [...students].sort((a, b) => a.name.localeCompare(b.name, 'fr', { sensitivity: 'base' }));
  // Élèves retirés de la liste : leurs notes restent lisibles et peuvent être supprimées.
  const removed = [...new Set(Object.values(all).filter((x) => !x.deleted && x.classId === klass.id && !students.some((s) => s.id === x.studentId)).map((x) => x.studentId))];
  return (
    <div className="stack" style={{ gap: 10 }}>
      <p className="muted small">Touchez un élève pour lire ou ajouter ce qu'il faut retenir sur lui. Ces notes sont chiffrées et ne sont jamais envoyées à Claude.</p>
      <div className="note-students">
        {sorted.map((s) => {
          const notes = notesOf(all, s.id);
          return (
            <button key={s.id} type="button" className="note-student" onClick={() => onPick(s.id)}>
              <span className="grow">
                <strong>{s.name || 'Élève sans nom'}</strong>
                {notes[0] && <span className="note-preview muted small">{notes[0][1].text}</span>}
              </span>
              {notes.length > 0 && <span className="note-count">{notes.length}</span>}
              <ChevronRight size={18} />
            </button>
          );
        })}
      </div>
      {removed.length > 0 && (
        <>
          <p className="muted small" style={{ margin: '8px 0 0' }}>
            Élèves retirés de la liste : leurs notes sont gardées. Supprimez-les quand vous n'en avez plus besoin.
          </p>
          <div className="note-students">
            {removed.map((id, i) => {
              const notes = notesOf(all, id);
              return (
                <button key={id} type="button" className="note-student" onClick={() => onPick(id)}>
                  <span className="grow">
                    <strong>Élève retiré {removed.length > 1 ? `n° ${i + 1}` : ''}</strong>
                    {notes[0] && <span className="note-preview muted small">{notes[0][1].text}</span>}
                  </span>
                  <span className="note-count">{notes.length}</span>
                  <ChevronRight size={18} />
                </button>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}

function OneStudent({ klass, studentId, onBack }: { klass: Klass; studentId: ID; onBack: () => void }) {
  const student = useStudents(klass.id).find((s) => s.id === studentId);
  const all = useVault((s) => s.doc.studentNotes);
  const notes = notesOf(all, studentId);
  const [text, setText] = useState('');
  const [date, setDate] = useState(todayISO());
  const [editing, setEditing] = useState<ID | null>(null);
  const [draft, setDraft] = useState('');
  const save = useVault.getState().saveStudentNote;

  const add = () => {
    if (!text.trim()) return;
    save(uid(), { studentId, classId: klass.id, text: text.trim(), date: date || todayISO() });
    setText('');
  };
  const remove = (id: ID, x: StudentNote) => {
    save(id, { ...x, deleted: true });
    toastUndo('Note supprimée', () => save(id, { studentId: x.studentId, classId: x.classId, text: x.text, date: x.date }));
  };

  return (
    <div className="stack" style={{ gap: 12 }}>
      <button type="button" className="back-link note-back" onClick={onBack}>
        <ChevronLeft size={16} /> Tous les élèves
      </button>
      <h3 style={{ margin: 0 }}>{student?.name || 'Élève retiré de la liste'}</h3>

      <div className="note-add stack" style={{ gap: 8 }}>
        <TextArea value={text} onChange={setText} minRows={2} placeholder="Ex. : asthme, a sa ventoline dans son sac · très investi en badminton · entretien avec la famille…" aria-label="Nouvelle note" />
        <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
          <label className="row small" style={{ gap: 6 }}>
            Date
            <input type="date" className="input" value={date} onChange={(e) => setDate(e.target.value)} style={{ width: 'auto' }} />
          </label>
          <Button variant="primary" size="sm" icon={<Plus size={15} />} onClick={add} disabled={!text.trim()}>
            Ajouter la note
          </Button>
        </div>
      </div>

      {notes.length === 0 ? (
        <p className="muted small">Aucune note pour l'instant.</p>
      ) : (
        <div className="note-list">
          {notes.map(([id, x]) => (
            <div key={id} className="note-item">
              <div className="row" style={{ gap: 6, flexWrap: 'nowrap' }}>
                <span className="muted small grow">{x.date ? formatLong(x.date) : ''}</span>
                <IconButton
                  label="Modifier la note"
                  onClick={() => {
                    setEditing(id);
                    setDraft(x.text);
                  }}
                >
                  <Pencil size={15} />
                </IconButton>
                <IconButton label="Supprimer la note" onClick={() => remove(id, x)}>
                  <Trash2 size={15} />
                </IconButton>
              </div>
              {editing === id ? (
                <div className="stack" style={{ gap: 6 }}>
                  <TextArea value={draft} onChange={setDraft} minRows={2} aria-label="Modifier la note" />
                  <div className="row" style={{ gap: 6 }}>
                    <Button
                      size="sm"
                      variant="primary"
                      disabled={!draft.trim()}
                      onClick={() => {
                        save(id, { studentId: x.studentId, classId: x.classId ?? klass.id, date: x.date, text: draft.trim() });
                        setEditing(null);
                      }}
                    >
                      Enregistrer
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setEditing(null)}>
                      Annuler
                    </Button>
                  </div>
                </div>
              ) : (
                <p className="note-text">{x.text}</p>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

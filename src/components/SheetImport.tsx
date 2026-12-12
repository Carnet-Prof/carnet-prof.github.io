import { useMemo, useState } from 'react';
import { ExternalLink, FileSpreadsheet, Loader } from 'lucide-react';
import type { Lesson } from '../types';
import { useData } from '../store/data';
import { useVault } from '../store/vault';
import { toast, toastUndo } from '../store/ui';
import { Button, Field, Modal, TextInput } from './ui';
import type { Student, StudentMarks } from '../lib/privateData';
import { downloadSheet, loadWorkbook, matchStudents, mergeRow, readSheet, sheetEditUrl, sheetIdOf, SheetReadError, type ImportMode, type SheetRead } from '../lib/sheetImport';

/** Premier lien vers un Google Sheet : celui gardé dans la séance, sinon celui écrit dans un bloc. */
export function sheetLinkOf(lesson: Lesson): string {
  if (lesson.evalSheetUrl) return lesson.evalSheetUrl;
  for (const b of lesson.blocks) {
    const m = /https:\/\/docs\.google\.com\/spreadsheets\/d\/[\w-]+/.exec(b.text ?? '');
    if (m) return m[0];
  }
  return '';
}

/**
 * « Remplir depuis Google Sheets » : on colle le lien, l'application télécharge le Sheet (partagé par lien),
 * le lit sur l'appareil et range les résultats dans le coffre. Rien ne passe par Claude.
 */
export function SheetImportModal({ lesson, students, onClose }: { lesson: Lesson; students: Student[]; onClose: () => void }) {
  const [link, setLink] = useState(() => sheetLinkOf(lesson));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [read, setRead] = useState<SheetRead | null>(null);
  const rows = useVault((s) => s.doc.sheets[lesson.id]);
  const id = sheetIdOf(link);

  const load = async () => {
    if (!id) return;
    setBusy(true);
    setError(null);
    setRead(null);
    try {
      const wb = await loadWorkbook(await downloadSheet(id));
      setRead(readSheet(wb, lesson.evalSheet));
    } catch (e) {
      const msg = e instanceof SheetReadError ? e.message : 'Le fichier reçu n’a pas pu être lu.';
      setError(msg);
    } finally {
      setBusy(false);
    }
  };

  const match = useMemo(() => (read ? matchStudents(read.rows, students) : null), [read, students]);
  const plan = (mode: ImportMode) => {
    if (!read || !match) return [];
    return match.pairs
      .map(({ row, student }) => ({ student, res: mergeRow(rows?.[student.id], row, read, mode) }))
      .filter((x): x is { student: Student; res: NonNullable<ReturnType<typeof mergeRow>> } => !!x.res);
  };
  const empty = read ? plan('empty') : [];
  const all = read ? plan('replace') : [];
  const count = (p: typeof empty) => p.reduce((n, x) => n + x.res.changed, 0);

  const apply = (mode: ImportMode) => {
    if (!read || !id) return;
    const todo = mode === 'empty' ? empty : all;
    // Pour l'annulation : ce que chaque case valait avant, et ce que l'import y a mis.
    const before = new Map<string, StudentMarks | undefined>(todo.map((x) => [x.student.id, rows?.[x.student.id]]));
    const written = new Map(todo.map((x) => [x.student.id, x.res.next]));
    const hadSpec = !!lesson.evalSheet;
    const prevUrl = lesson.evalSheetUrl;
    useData.getState().patch('lessons', lesson.id, { evalSheetUrl: sheetEditUrl(id), ...(hadSpec ? {} : { evalSheet: read.spec }) });
    for (const x of todo) useVault.getState().setMarks(lesson.id, x.student.id, x.res.next);
    const n = count(todo);
    toastUndo(n ? `${n} case${n > 1 ? 's' : ''} remplie${n > 1 ? 's' : ''} depuis le Sheet (${todo.length} élève${todo.length > 1 ? 's' : ''}).` : 'Fiche déjà à jour.', () => {
      const vault = useVault.getState();
      if (vault.status !== 'open') {
        toast('Coffre fermé : rouvre-le pour pouvoir annuler l’import.', { tone: 'error' });
        return;
      }
      // On ne remet que les cases encore telles que l'import les a laissées : une note saisie entre-temps reste.
      for (const [sid, old] of before) {
        const now = vault.doc.sheets[lesson.id]?.[sid];
        const w = written.get(sid)!;
        if (!now) continue;
        const v = { ...now.v };
        const txt = { ...(now.txt ?? {}) };
        for (const key of read.keys) {
          if (w.v[key] !== old?.v[key] && now.v[key] === w.v[key]) {
            if (old?.v[key] === undefined) delete v[key];
            else v[key] = old.v[key];
          }
          if (w.txt?.[key] !== old?.txt?.[key] && now.txt?.[key] === w.txt?.[key]) {
            if (old?.txt?.[key] === undefined) delete txt[key];
            else txt[key] = old.txt[key];
          }
        }
        const absent = !!w.absent !== !!old?.absent && !!now.absent === !!w.absent ? old?.absent : now.absent;
        vault.setMarks(lesson.id, sid, { v, ...(Object.keys(txt).length ? { txt } : {}), ...(absent ? { absent: true } : {}) });
      }
      useData.getState().patch('lessons', lesson.id, { evalSheetUrl: prevUrl, ...(hadSpec ? {} : { evalSheet: null }) });
    });
    onClose();
  };

  return (
    <Modal title="Remplir depuis Google Sheets" onClose={onClose}>
      <div className="stack" style={{ gap: 12 }}>
        <Field label="Lien du Google Sheet" hint="Copie le lien du Sheet (bouton Partager › Copier le lien) et colle-le ici.">
          <TextInput value={link} onChange={(v) => setLink(v)} placeholder="https://docs.google.com/spreadsheets/d/…" inputMode="url" autoComplete="off" />
        </Field>
        <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
          <Button variant="primary" icon={busy ? <Loader size={15} className="spin" /> : <FileSpreadsheet size={15} />} onClick={() => void load()} disabled={!id || busy}>
            Lire le Sheet
          </Button>
          {id && (
            <a className="btn btn-ghost btn-sm" href={sheetEditUrl(id)} target="_blank" rel="noopener noreferrer">
              <ExternalLink size={14} /> Ouvrir le Sheet
            </a>
          )}
        </div>
        {link.trim() && !id && <p className="muted small">Ce lien ne ressemble pas à un lien de Google Sheets.</p>}

        {error === 'PRIVATE' ? (
          <div className="callout">
            <strong>Le Sheet n’est pas lisible par le lien.</strong>
            <p className="small">
              Dans Google Sheets : <strong>Partager</strong> › Accès général › <strong>Tous les utilisateurs disposant du lien</strong> › Lecteur. Puis touche « Lire le Sheet ». Les notes vont
              directement du Sheet à ton coffre, sur cet appareil. <strong>Une fois l’import fait, remets le Sheet en accès limité</strong> : tant qu’il est partagé, toute personne qui a le lien voit les noms et les notes.
            </p>
          </div>
        ) : error === 'NOMAP' ? (
          <div className="callout">
            <strong>Ce Sheet n’est pas préparé pour Carnet prof.</strong>
            <p className="small">Il lui manque l’onglet « Carnet prof » qui dit quelle colonne va dans quel critère. Demande à Claude de l’ajouter à ce Sheet.</p>
          </div>
        ) : error ? (
          <p className="callout small">{error}</p>
        ) : null}

        {read && match && (
          <div className="stack" style={{ gap: 8 }}>
            <p>
              <strong>{match.pairs.length}</strong> élève{match.pairs.length > 1 ? 's' : ''} reconnu{match.pairs.length > 1 ? 's' : ''} sur {read.rows.length} ligne{read.rows.length > 1 ? 's' : ''} du Sheet.
              {!lesson.evalSheet && <> La fiche « {read.spec.title} » sera ajoutée à la séance.</>}
            </p>
            {match.unmatched.length > 0 && <p className="small">Noms du Sheet non reconnus (ignorés) : {match.unmatched.join(', ')}.</p>}
            {match.missing.length > 0 && match.missing.length < students.length && <p className="small muted">Élèves de la classe absents du Sheet : {match.missing.join(', ')}.</p>}
            {read.unknown.length > 0 && <p className="small muted">Colonnes ignorées (pas dans la fiche de la séance) : {read.unknown.join(' · ')}.</p>}
            {read.skipped.length > 0 && <p className="small muted">Colonnes non reprises (calculées par l’application ou liste de choix) : {read.skipped.join(' · ')}.</p>}
            <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
              <Button variant="primary" onClick={() => apply('empty')} disabled={!empty.length && !!lesson.evalSheet}>
                Remplir les cases vides ({count(empty)})
              </Button>
              <Button onClick={() => apply('replace')} disabled={!all.length && !!lesson.evalSheet}>
                Tout reprendre du Sheet ({count(all)})
              </Button>
            </div>
            <p className="muted small">« Tout reprendre » remplace aussi ce qui a déjà été noté ici par ce qui est dans le Sheet. Annulable juste après.</p>
            <p className="muted small">Après l’import, pense à remettre le Sheet en accès limité (Partager › Accès général › Limité).</p>
          </div>
        )}
      </div>
    </Modal>
  );
}

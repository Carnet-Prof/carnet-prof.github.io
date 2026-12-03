// Pièces communes aux demandes à Claude à partir d'un document : envoyer un PDF ou des photos (avec explication dictée),
// afficher les doutes de Claude, demander une correction en parlant. Utilisées par le guide de démarrage et la création
// d'une séquence depuis un document.

import { useRef, useState } from 'react';
import { FileText, Image, Paperclip, Sparkles, Wand2, X } from 'lucide-react';
import type { Attachment } from '../lib/ai';
import { MAX_TOTAL_BYTES, attachmentBytes, fileToAttachment } from '../lib/attachments';
import { Button, IconButton } from './ui';
import { VoiceTextArea, type VoiceTextAreaHandle } from './VoiceTextArea';
import { cls } from '../lib/util';


export function DocInput({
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

export function Notes({ notes }: { notes: string[] }) {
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
export function AskCorrection({
  busy,
  onSend,
  placeholder = 'Ex. « La 4e B a aussi cours le jeudi de 10 h à 12 h, et la 3e A est au stade. »',
}: {
  busy: boolean;
  onSend: (text: string) => Promise<boolean>;
  placeholder?: string;
}) {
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
      <VoiceTextArea ref={ref} value={text} onChange={setText} placeholder={placeholder} />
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


import { useRef, useState } from 'react';
import { Check, Loader, Pencil, Sparkles, Undo2, Wand2 } from 'lucide-react';
import { VoiceTextArea, type VoiceTextAreaHandle } from './VoiceTextArea';
import { toast } from '../store/ui';
import { Button, TextArea } from './ui';
import { Markdown } from './Markdown';

/**
 * Texte en mini-Markdown : s'affiche mis en forme (gras, listes) ; un bouton passe en mode modification
 * pour écrire avec les marques `**gras**` et `- liste`. Un champ vide s'ouvre directement en modification.
 */
/** Texte mis en forme par Claude → texte écrit avant (le temps de la session, même si le bloc est refermé). */
const BEFORE_AI = new Map<string, string>();

export function MarkdownField({
  value,
  onChange,
  minRows = 4,
  placeholder,
  aiFormat,
  aiEdit,
}: {
  value: string;
  /** `why` : « ai » pour le texte mis en forme par Claude, « undo » pour le retour au texte d'avant. */
  onChange: (v: string, why?: 'ai' | 'undo') => void;
  minRows?: number;
  placeholder?: string;
  /** « Mettre en forme avec Claude » : renvoie le texte rédigé (bouton absent sinon). */
  aiFormat?: (text: string) => Promise<string>;
  /** « Modifier avec Claude » : la demande de l'enseignant (dictée) appliquée au texte (bouton absent sinon). */
  aiEdit?: (text: string, instruction: string) => Promise<{ text: string; done?: string }>;
}) {
  const [editing, setEditing] = useState(!value.trim());
  const [busy, setBusy] = useState(false);
  // Texte d'avant la mise en forme par Claude, tant que le texte mis en forme n'a pas été retouché.
  const before = BEFORE_AI.get(value);
  const [asking, setAsking] = useState(false);
  const [instruction, setInstruction] = useState('');
  const voice = useRef<VoiceTextAreaHandle>(null);
  const edit = async () => {
    if (!aiEdit) return;
    const said = ((await voice.current?.finish()) ?? instruction).trim();
    if (!said) return;
    const mine = value;
    setBusy(true);
    try {
      const r = await aiEdit(mine, said);
      BEFORE_AI.set(r.text, mine);
      onChange(r.text, 'ai');
      setEditing(false);
      setAsking(false);
      setInstruction('');
      toast(`${r.done ? `${r.done} ` : 'Modifié par Claude. '}« Revenir à mon texte » est à côté de « Modifier le texte ».`, { tone: 'success', ms: 9000 });
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Claude est indisponible.', { tone: 'error', ms: 8000 });
    } finally {
      setBusy(false);
    }
  };
  const askButton = aiEdit && !asking && (
    <Button size="sm" icon={<Wand2 size={14} />} onClick={() => setAsking(true)} disabled={busy}>
      Modifier avec Claude
    </Button>
  );
  const askPanel = aiEdit && asking && (
    <div className="ai-edit">
      <VoiceTextArea
        ref={voice}
        value={instruction}
        onChange={setInstruction}
        placeholder="Dites ce qu'il faut changer. Ex. « Ajoute une variante plus facile », « Passe à des équipes de 4 », « Le défenseur ne peut pas toucher le ballon »…"
      />
      <div className="row" style={{ gap: 6 }}>
        <Button size="sm" variant="ghost" onClick={() => setAsking(false)} disabled={busy}>
          Annuler
        </Button>
        <Button size="sm" variant="primary" icon={busy ? <Loader size={14} className="spin" /> : <Sparkles size={14} />} onClick={() => void edit()} disabled={busy}>
          {busy ? 'Claude modifie…' : 'Appliquer'}
        </Button>
      </div>
    </div>
  );
  const format = async () => {
    if (!aiFormat) return;
    const mine = value;
    setBusy(true);
    try {
      const text = await aiFormat(mine);
      BEFORE_AI.set(text, mine);
      onChange(text, 'ai');
      setEditing(false);
      toast('Texte mis en forme par Claude. « Revenir à mon texte » est à côté de « Modifier le texte ».', { tone: 'success', ms: 8000 });
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Claude est indisponible.', { tone: 'error', ms: 8000 });
    } finally {
      setBusy(false);
    }
  };
  if (!editing) {
    return (
      <div className="md-field">
        <Markdown text={value} />
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          <Button size="sm" icon={<Pencil size={14} />} onClick={() => setEditing(true)}>
            Modifier le texte
          </Button>
          {before !== undefined && (
            <Button
              size="sm"
              icon={<Undo2 size={14} />}
              onClick={() => {
                BEFORE_AI.delete(value);
                onChange(before, 'undo');
              }}
            >
              Revenir à mon texte
            </Button>
          )}
          {askButton}
        </div>
        {askPanel}
      </div>
    );
  }
  return (
    <div className="md-field">
      <TextArea value={value} onChange={(v) => onChange(v)} minRows={minRows} placeholder={placeholder} />
      {(value.trim() || askButton) && (
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          {value.trim() && (
            <Button size="sm" icon={<Check size={14} />} onClick={() => setEditing(false)} disabled={busy}>
              Terminer (voir la mise en forme)
            </Button>
          )}
          {aiFormat && value.trim() && (
            <Button size="sm" icon={busy && !asking ? <Loader size={14} className="spin" /> : <Sparkles size={14} />} onClick={format} disabled={busy}>
              {busy && !asking ? 'Mise en forme…' : 'Mettre en forme avec Claude'}
            </Button>
          )}
          {askButton}
        </div>
      )}
      {askPanel}
    </div>
  );
}

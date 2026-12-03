// Bibliothèque collaborative : réglage (participer ou non) et aperçu en lecture seule d'une situation d'un collègue.

import { useEffect, useState } from 'react';
import { Users } from 'lucide-react';
import { Button, Card, Chip, Modal, Section } from './ui';
import { ActivityChip } from './cards';
import { Markdown } from './Markdown';
import { AnimationPlayer } from '../animation/Player';
import { useAccount } from '../store/account';
import { useData } from '../store/data';
import { useSharedLibrary, type SharedExercise } from '../store/sharedLibrary';
import { confirmDialog, toast } from '../store/ui';
import { BLOCK_KINDS } from '../lib/defaults';

export const authorLabel = (e: SharedExercise) => e.authorName || 'un collègue';

/** Réglages › Bibliothèque collaborative. */
export function SharedLibrarySettings() {
  const user = useAccount((s) => s.user);
  const { joined, error, refresh, setJoined } = useSharedLibrary();
  const teacher = useData((s) => s.data.settings.teacher.trim());
  const mine = useData((s) => Object.keys(s.data.exercises).length);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (user && joined === null) void refresh();
  }, [user, joined, refresh]);
  if (!user) return null;

  const toggle = async () => {
    if (joined) {
      const ok = await confirmDialog({
        title: 'Quitter la bibliothèque collaborative ?',
        message: 'Vos situations sont retirées de la bibliothèque commune (elles restent dans votre carnet), et vous ne voyez plus celles des collègues. Vous pourrez revenir quand vous voulez.',
        confirmLabel: 'Quitter',
      });
      if (!ok) return;
    }
    setBusy(true);
    const ok = await setJoined(!joined);
    setBusy(false);
    if (ok) toast(joined ? 'Vous ne participez plus à la bibliothèque collaborative.' : 'Vous participez à la bibliothèque collaborative.', { tone: 'success' });
  };

  return (
    <Section title="Bibliothèque collaborative">
      <Card className="stack">
        <p>
          Les enseignants qui participent partagent les situations de leur bibliothèque : chacun voit celles des autres et peut les ajouter à ses séances. Chacun ne peut modifier que les
          siennes. Ce qui est visible : le contenu de vos situations (textes, schémas animés) et votre nom. Aucune donnée d'élève.
        </p>
        {joined === null ? (
          <p className="muted small">{error ? `❌ ${error}` : 'Vérification…'}</p>
        ) : (
          <>
            <p className="small">
              {joined
                ? `✅ Vous participez${mine ? ` : ${mine > 1 ? `vos ${mine} situations sont partagées` : 'votre situation est partagée'}` : ' (votre bibliothèque est vide pour l’instant)'}, avec le nom « ${teacher || 'un collègue'} ».`
                : 'Vous ne participez pas.'}
              {joined && !teacher && ' Pour afficher votre nom, remplissez « Votre nom » dans Réglages › Profil.'}
            </p>
            <div>
              <Button variant={joined ? 'ghost' : 'primary'} icon={<Users size={16} />} onClick={() => void toggle()} disabled={busy}>
                {busy ? '…' : joined ? 'Quitter la bibliothèque collaborative' : 'Participer à la bibliothèque collaborative'}
              </Button>
            </div>
            {error && <p className="error-text small">{error}</p>}
          </>
        )}
      </Card>
    </Section>
  );
}

/** Aperçu d'une situation d'un collègue. */
export function SharedExerciseModal({ exercise: e, onClose, action }: { exercise: SharedExercise; onClose: () => void; action?: React.ReactNode }) {
  return (
    <Modal title={e.title || 'Situation sans titre'} onClose={onClose} wide>
      <div className="stack">
        <div className="row" style={{ gap: 6 }}>
          <ActivityChip activityId={e.activityId} />
          <Chip color={BLOCK_KINDS[e.kind].color}>{BLOCK_KINDS[e.kind].label}</Chip>
          <span className="muted small">{e.minutes} min</span>
          {e.classLevels.map((lv) => (
            <Chip key={lv}>{lv}</Chip>
          ))}
          <span className="muted small">· partagée par {authorLabel(e)}</span>
        </div>
        {e.animation && <AnimationPlayer animation={e.animation} maxHeight="45vh" />}
        {e.text ? <Markdown text={e.text} /> : <p className="muted">Pas de description.</p>}
        {e.materials && (
          <div>
            <strong>Matériel</strong>
            <Markdown text={e.materials} />
          </div>
        )}
        <p className="muted small">Pour l'utiliser, ajoutez-la à une séance (bouton « Depuis la bibliothèque » d'une séance) : vous pourrez alors l'adapter.</p>
        {action}
      </div>
    </Modal>
  );
}

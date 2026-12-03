import { useEffect, useState, type FormEvent } from 'react';
import { KeyRound, LogIn, UserPlus } from 'lucide-react';
import { dataOwner, supabase, useAccount, wipeDevice, type AccountUser } from '../store/account';
import { useData } from '../store/data';
import { useVault } from '../store/vault';
import { useSync } from '../store/sync';
import { plural } from '../lib/util';
import { Button, Card, Field, TextInput } from './ui';
import { MovedBanner } from './MovedBanner';

type Mode = 'signin' | 'signup' | 'forgot' | 'code' | 'adopt' | 'newpw';

/** Lien « mot de passe oublié » : l'adresse de retour porte ?reset=1. */
const RESET_FLAG = 'reset';

/** Ce que contient déjà cet appareil (données d'avant les comptes). */
function localContent() {
  const d = useData.getState().data;
  const classes = Object.keys(d.classes).length;
  const lessons = Object.keys(d.lessons).length;
  const exercises = Object.keys(d.exercises).length;
  const vault = useVault.getState().status;
  const students = vault === 'open' || vault === 'locked';
  return { classes, lessons, exercises, students, any: classes + lessons + exercises + Object.keys(d.years).length > 0 || students };
}

/** Écran affiché tant qu'aucun compte n'est relié à cet appareil. */
export function AuthScreen() {
  const [mode, setMode] = useState<Mode>(() => (new URLSearchParams(location.search).has(RESET_FLAG) ? 'newpw' : 'signin'));
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [library, setLibrary] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, setPending] = useState<AccountUser | null>(null);
  const acc = useAccount.getState();

  // Charge le service de comptes tout de suite : il lit aussi un lien « mot de passe oublié » ouvert depuis l'e-mail.
  useEffect(() => {
    void supabase();
  }, []);

  const go = (m: Mode) => {
    setMode(m);
    setMsg(null);
  };

  /** Compte prêt (membre) : on relie les données de cet appareil, en demandant d'abord s'il en a déjà. */
  const ready = async (user: AccountUser) => {
    const owner = await dataOwner();
    if (owner && owner !== user.id) {
      // Données restées d'un autre compte : jamais dans celui-ci. Effacées de l'appareil (elles sont dans l'autre compte).
      await wipeDevice(true);
      await useAccount.getState().adopt(user);
      location.reload();
      return;
    }
    if (!owner && localContent().any) {
      setPending(user);
      go('adopt');
    } else await finish(user);
  };
  const finish = async (user: AccountUser) => {
    await useAccount.getState().adopt(user);
    void useSync.getState().syncNow();
  };

  const run = async (e: FormEvent, fn: () => Promise<void>) => {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      await fn();
    } finally {
      setBusy(false);
    }
  };

  const signIn = (e: FormEvent) =>
    run(e, async () => {
      const r = await acc.signIn(email, password);
      if (!r.ok) return setMsg({ ok: false, text: r.error });
      if (!r.member) {
        setPending(r.user);
        return go('code');
      }
      await ready(r.user);
    });

  const signUp = (e: FormEvent) =>
    run(e, async () => {
      if (password.length < 8) return setMsg({ ok: false, text: 'Mot de passe trop court : 8 caractères au moins.' });
      const r = await acc.signUp(email, password, code, library);
      if (!r.ok) {
        if (r.info) go('signin');
        return setMsg({ ok: !!r.info, text: r.error });
      }
      if (!r.member) {
        setPending(r.user);
        return go('code');
      }
      await ready(r.user);
    });

  const join = (e: FormEvent) =>
    run(e, async () => {
      if (!pending) return go('signin');
      if (!(await acc.join(code))) return setMsg({ ok: false, text: "Code d'invitation incorrect." });
      // Compte créé avant d'avoir le bon code : la case « bibliothèque collaborative » est appliquée maintenant.
      if (library) await (await supabase()).rpc('carnet_set_library', { p_on: true });
      await ready(pending);
    });

  const forgot = (e: FormEvent) =>
    run(e, async () => {
      const err = await acc.sendReset(email);
      setMsg(err ? { ok: false, text: err } : { ok: true, text: 'E-mail envoyé : ouvrez le lien qu’il contient pour choisir un nouveau mot de passe.' });
    });

  const newPassword = (e: FormEvent) =>
    run(e, async () => {
      if (password.length < 8) return setMsg({ ok: false, text: 'Mot de passe trop court : 8 caractères au moins.' });
      const err = await acc.setPassword(password);
      if (err) return setMsg({ ok: false, text: `${err} Le lien a peut-être expiré : redemandez-en un.` });
      history.replaceState(null, '', location.pathname + location.hash);
      await (await supabase()).auth.signOut({ scope: 'local' });
      setPassword('');
      go('signin');
      setMsg({ ok: true, text: 'Mot de passe changé : connectez-vous.' });
    });

  const cancel = async () => {
    await (await supabase()).auth.signOut({ scope: 'local' }).catch(() => {});
    setPending(null);
    go('signin');
  };

  const local = localContent();

  return (
    <div className="auth-screen">
      <Card className="stack auth-card">
        <MovedBanner />
        <h1 className="auth-title">
          <span aria-hidden>🏐</span> Carnet prof
        </h1>

        {mode === 'adopt' && pending ? (
          <div className="stack">
            <p>
              Cet appareil contient déjà un carnet :{' '}
              <strong>
                {[plural(local.classes, 'classe'), plural(local.lessons, 'séance'), local.exercises ? plural(local.exercises, 'situation') : '']
                  .filter(Boolean)
                  .join(', ')}
                {local.students ? ', et les données des élèves (chiffrées)' : ''}
              </strong>
              .
            </p>
            <p>Elles vont être enregistrées dans le compte <strong>{pending.email}</strong>, et vous les retrouverez sur tous vos appareils.</p>
            <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
              <Button variant="primary" onClick={() => void finish(pending)}>
                Mettre dans mon compte
              </Button>
              <Button variant="ghost" onClick={() => void cancel()}>
                Annuler
              </Button>
            </div>
          </div>
        ) : mode === 'code' ? (
          <form className="stack" onSubmit={join}>
            <p>Ce compte existe, mais n'a pas encore accès à Carnet prof. Tapez le code d'invitation reçu.</p>
            <Field label="Code d'invitation">
              <TextInput value={code} onChange={setCode} autoCapitalize="none" autoCorrect="off" required />
            </Field>
            <div className="row" style={{ gap: 8 }}>
              <Button type="submit" variant="primary" disabled={busy || !code.trim()}>
                Valider
              </Button>
              <Button variant="ghost" onClick={() => void cancel()}>
                Annuler
              </Button>
            </div>
          </form>
        ) : mode === 'newpw' ? (
          <form className="stack" onSubmit={newPassword}>
            <p>Choisissez votre nouveau mot de passe.</p>
            <Field label="Nouveau mot de passe (8 caractères au moins)">
              <TextInput type="password" value={password} onChange={setPassword} autoComplete="new-password" required />
            </Field>
            <Button type="submit" variant="primary" icon={<KeyRound size={16} />} disabled={busy}>
              Enregistrer
            </Button>
          </form>
        ) : mode === 'forgot' ? (
          <form className="stack" onSubmit={forgot}>
            <p>Recevez par e-mail un lien pour choisir un nouveau mot de passe.</p>
            <Field label="E-mail">
              <TextInput type="email" value={email} onChange={setEmail} autoComplete="email" required />
            </Field>
            <Button type="submit" variant="primary" disabled={busy}>
              Envoyer le lien
            </Button>
            <button type="button" className="link-btn" onClick={() => go('signin')}>
              Retour à la connexion
            </button>
          </form>
        ) : (
          <>
            <div className="auth-tabs" role="tablist">
              <button type="button" role="tab" aria-selected={mode === 'signin'} className={mode === 'signin' ? 'is-active' : ''} onClick={() => go('signin')}>
                Se connecter
              </button>
              <button type="button" role="tab" aria-selected={mode === 'signup'} className={mode === 'signup' ? 'is-active' : ''} onClick={() => go('signup')}>
                Créer un compte
              </button>
            </div>
            <form className="stack" onSubmit={mode === 'signin' ? signIn : signUp}>
              <Field label="E-mail">
                <TextInput type="email" value={email} onChange={setEmail} autoComplete="email" autoCapitalize="none" required />
              </Field>
              <Field label={mode === 'signup' ? 'Mot de passe (8 caractères au moins)' : 'Mot de passe'}>
                <TextInput type="password" value={password} onChange={setPassword} autoComplete={mode === 'signup' ? 'new-password' : 'current-password'} required />
              </Field>
              {mode === 'signup' && (
                <Field label="Code d'invitation (donné par la personne qui vous a invité)">
                  <TextInput value={code} onChange={setCode} autoCapitalize="none" autoCorrect="off" required />
                </Field>
              )}
              {mode === 'signup' && (
                <label className="check small" style={{ alignItems: 'flex-start' }}>
                  <input type="checkbox" style={{ marginTop: 3 }} checked={library} onChange={(e) => setLibrary(e.target.checked)} />
                  <span>
                    Participer à la bibliothèque collaborative : mes situations (textes, schémas) et mon nom sont visibles des collègues qui participent, et je vois les leurs. Aucune donnée d'élève. Modifiable à tout moment dans Réglages.
                  </span>
                </label>
              )}
              <Button type="submit" variant="primary" icon={mode === 'signin' ? <LogIn size={16} /> : <UserPlus size={16} />} disabled={busy}>
                {busy ? '…' : mode === 'signin' ? 'Se connecter' : 'Créer mon compte'}
              </Button>
              {mode === 'signin' && (
                <button type="button" className="link-btn" onClick={() => go('forgot')}>
                  Mot de passe oublié ?
                </button>
              )}
            </form>
          </>
        )}

        {msg && <p className={msg.ok ? 'small' : 'error-text small'}>{msg.text}</p>}
        {(mode === 'signin' || mode === 'signup') && !navigator.onLine && local.any && (
          <div className="callout small">
            Pas de réseau : vous pourrez vous connecter plus tard.{' '}
            <button type="button" className="link-btn" onClick={() => useAccount.getState().continueOffline()}>
              Ouvrir mon carnet sans compte pour l'instant
            </button>
          </div>
        )}
        {(mode === 'signin' || mode === 'signup') && (
          <p className="muted small">
            Votre carnet est enregistré dans votre compte et vous suit sur tous vos appareils. Les noms et résultats des élèves restent chiffrés avec un mot de passe à vous : personne d'autre ne peut les lire.
          </p>
        )}
      </Card>
    </div>
  );
}

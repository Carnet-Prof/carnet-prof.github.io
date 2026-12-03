import { useState } from 'react';
import { Loader } from 'lucide-react';
import { Button, Card, Field, Section, TextInput } from './ui';
import { AI_MODELS, aiReady, getAiConfig, setAiConfig, type AiConfig, type AiTask } from '../lib/ai';
import { useAccount } from '../store/account';
import { testAi } from '../lib/aiTasks';
import { EPS_KNOWLEDGE_SECTIONS, EPS_SOURCES } from '../lib/epsKnowledge';
import { ACTIVITY_KNOWLEDGE } from '../lib/epsActivities';

declare const __BUILD_TIME__: string;

const TASKS: Array<{ id: AiTask; label: string }> = [
  { id: 'lesson', label: 'Dictée des séances' },
  { id: 'fiche', label: 'Fiches adaptées' },
  { id: 'animation', label: 'Schémas animés' },
];

/** Réglages de l'assistant : Claude passe par le compte ; une clé personnelle reste possible (sur cet appareil). */
export function AiSection() {
  const signedIn = !!useAccount((s) => s.user);
  const [config, setConfig] = useState<AiConfig>(getAiConfig);
  const [results, setResults] = useState<Partial<Record<AiTask, string | null>>>({});
  const [testing, setTesting] = useState(false);

  const update = (next: AiConfig) => {
    setConfig(next);
    setAiConfig(next);
  };
  const test = async () => {
    setTesting(true);
    setResults({});
    await testAi((task, result) => setResults((cur) => ({ ...cur, [task]: result })));
    setTesting(false);
  };

  return (
    <Section title="Assistant IA (API Claude)">
      <Card>
        <p className="muted small">
          Claude comprend votre dictée et crée des séances, des fiches et des schémas.{' '}
          {signedIn ? <strong>Il fonctionne avec votre compte Carnet prof : rien à régler.</strong> : 'Connectez-vous à votre compte pour l’utiliser.'}
        </p>
        <details open={!!config.apiKey}>
          <summary className="small">Utiliser ma propre clé d'API (facultatif)</summary>
          <p className="muted small">
            Avec votre propre clé, les appels partent directement de cet appareil et se paient sur votre compte API (créez-la sur{' '}
            <a href="https://console.anthropic.com/settings/keys" target="_blank" rel="noreferrer">
              la console Anthropic
            </a>
            ).
          </p>
          <Field label="Clé d'API (sur cet appareil uniquement, jamais synchronisée)">
            <TextInput type="password" autoComplete="off" value={config.apiKey} onChange={(apiKey) => update({ ...config, apiKey: apiKey.trim() })} placeholder="sk-ant-…" />
          </Field>
        </details>
        <div className="grid grid-2" style={{ marginTop: 10 }}>
          {TASKS.map((t) => (
            <Field key={t.id} label={t.label}>
              <select className="input" value={config.models[t.id]} onChange={(e) => update({ ...config, models: { ...config.models, [t.id]: e.target.value } })}>
                {AI_MODELS.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </select>
            </Field>
          ))}
        </div>
        <div className="row" style={{ gap: 8, marginTop: 12, flexWrap: 'wrap' }}>
          <Button size="sm" variant="primary" onClick={test} disabled={!aiReady() || testing} icon={testing ? <Loader size={15} className="spin" /> : undefined}>
            {testing ? 'Essai en cours…' : 'Tester les 3 fonctions'}
          </Button>
          {config.apiKey && (
            <Button size="sm" variant="ghost" onClick={() => update({ ...config, apiKey: '' })}>
              Retirer la clé de cet appareil
            </Button>
          )}
        </div>
        {TASKS.filter((t) => t.id in results).map((t) => (
          <p key={t.id} className={results[t.id] ? 'error-text small' : 'small'}>
            {results[t.id] ? `✗ ${t.label} : ${results[t.id]}` : `✓ ${t.label} : ça fonctionne`}
          </p>
        ))}
        <p className="muted small">L'essai fait de vrais appels : quelques centimes au plus. Vos phrases et le contenu de la séance sont envoyés à Anthropic ; évitez de dicter des noms d'élèves.</p>
        <p className="muted small">Version de l'application : {new Date(__BUILD_TIME__).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })}</p>
      </Card>
      <KnowledgeCard />
    </Section>
  );
}

/** « Ce que sait l'IA » : la base de connaissances EPS jointe aux demandes, et ses sources. */
function KnowledgeCard() {
  // Une fiche par activité, sans les doublons (activités qui partagent une fiche).
  const activities = [...new Set(Object.values(ACTIVITY_KNOWLEDGE))].sort((x, y) => x.title.localeCompare(y.title, 'fr'));
  return (
    <Card className="stack" style={{ marginTop: 12 }}>
      <strong>Ce que sait l'IA de l'application</strong>
      <p className="muted small">
        À chaque demande (dictée, séances générées, plan de cycle, fiches, mise en forme), Claude reçoit les principes généraux, le programme et les repères d'âge du niveau de la classe, les repères du champ d'apprentissage et la fiche de l'activité (enjeu, étapes des élèves, situations, rôles, sécurité). Programmes officiels relus et publications de 2000 ou après, toutes retrouvées en ligne.
      </p>
      {EPS_KNOWLEDGE_SECTIONS.map((s) => (
        <details key={s.title}>
          <summary>{s.title}</summary>
          <p className="small" style={{ whiteSpace: 'pre-wrap' }}>
            {s.text}
          </p>
        </details>
      ))}
      <details>
        <summary>Fiches par activité ({activities.length})</summary>
        {activities.map((a) => (
          <details key={a.title} style={{ marginLeft: 12 }}>
            <summary>{a.title}</summary>
            <p className="small" style={{ whiteSpace: 'pre-wrap' }}>
              {a.text}
            </p>
            <ul className="small">
              {a.sources.map((s) => (
                <li key={s.url}>
                  <a href={s.url} target="_blank" rel="noreferrer">
                    {s.ref}
                  </a>
                </li>
              ))}
            </ul>
          </details>
        ))}
      </details>
      <details>
        <summary>Sources générales ({EPS_SOURCES.length})</summary>
        <ul className="small">
          {EPS_SOURCES.map((s) => (
            <li key={s.url}>
              <a href={s.url} target="_blank" rel="noreferrer">
                {s.ref}
              </a>{' '}
              : {s.gist}
            </li>
          ))}
        </ul>
      </details>
    </Card>
  );
}

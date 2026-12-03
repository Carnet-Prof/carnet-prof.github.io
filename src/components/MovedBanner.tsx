// Ancienne adresse (gab1point0.github.io/carnet-eps) : l'application a déménagé sur carnet-prof.github.io.
// Les données sont dans le compte : il suffit de se connecter à la nouvelle adresse pour les retrouver.

export const NEW_ADDRESS = 'https://carnet-prof.github.io/';

export const isOldAddress = () => typeof location !== 'undefined' && location.hostname === 'gab1point0.github.io';

export function MovedBanner() {
  if (!isOldAddress()) return null;
  return (
    <div className="callout" style={{ margin: '0 0 12px' }}>
      <strong>Carnet prof a une nouvelle adresse : carnet-prof.github.io.</strong> Connectez-vous là-bas avec le même compte : tout votre carnet y est.{' '}
      <a href={NEW_ADDRESS}>Ouvrir la nouvelle adresse</a>
    </div>
  );
}

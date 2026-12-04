import { describe, expect, it, vi } from 'vitest';
import { runSync } from './sync';
import type { RemoteStore } from '../lib/remote';

const store = (content: string | null, sha: string | null) => {
  const put = vi.fn(async () => {});
  const s: RemoteStore = {
    kind: 'github',
    get: async () => ({ content, sha }),
    put,
    isConflict: () => false,
    versions: async () => [],
    versionAt: async () => null,
  };
  return { s, put };
};

describe('synchronisation', () => {
  it("n'écrit jamais par-dessus un fichier en ligne dont le contenu n'a pas pu être lu", async () => {
    const { s, put } = store('', 'abc');
    await expect(runSync(s)).rejects.toThrow(/pas pu être lu/);
    expect(put).not.toHaveBeenCalled();
  });

  it('crée le fichier quand il n’existe pas encore', async () => {
    const { s, put } = store(null, null);
    await runSync(s);
    expect(put).toHaveBeenCalledOnce();
  });
});

describe('synchronisation (fichier qui n’est pas un carnet)', () => {
  it("n'écrit pas par-dessus un JSON qui n'est pas un carnet", async () => {
    const { s, put } = store('{"message":"Not Found"}', 'abc');
    await expect(runSync(s)).rejects.toThrow(/pas pu être lu/);
    expect(put).not.toHaveBeenCalled();
  });
});

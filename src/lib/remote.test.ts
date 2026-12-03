import { describe, expect, it } from 'vitest';
import { AccountSyncError, accountStore, pack, unpack, type AccountDb, type RemoteName } from './remote';

/** Faux compte en mémoire, qui compte ce qu'on lui demande. */
function fakeDb() {
  const files = new Map<RemoteName, { content: string; version: number }>();
  const calls = { version: 0, read: 0, write: 0 };
  const db: AccountDb = {
    async version(name) {
      calls.version++;
      return files.get(name)?.version ?? null;
    },
    async read(name) {
      calls.read++;
      return files.get(name) ?? null;
    },
    async write(name, content, version) {
      calls.write++;
      const cur = files.get(name);
      if ((cur?.version ?? null) !== version) throw new AccountSyncError('Conflit', true);
      const v = (cur?.version ?? 0) + 1;
      files.set(name, { content, version: v });
      return v;
    },
    history: async () => [],
    historyAt: async () => null,
  };
  return { db, files, calls };
}

describe('compte en ligne (accountStore)', () => {
  it('compresse et décompresse sans rien perdre', async () => {
    const text = JSON.stringify({ a: 'é'.repeat(5000), b: [1, 2, 3], c: '🏐' });
    const stored = await pack(text);
    expect(stored.startsWith('gz:')).toBe(true);
    expect(stored.length).toBeLessThan(text.length / 4);
    expect(await unpack(stored)).toBe(text);
    expect(await unpack('{"ancien":true}')).toBe('{"ancien":true}');
  });

  it('écrit, relit, et ne retélécharge pas un fichier inchangé', async () => {
    const { db, calls } = fakeDb();
    const store = accountStore(db);
    expect(await store.get('carnet')).toEqual({ content: null, sha: null });
    await store.put('carnet', '{"x":1}', null);
    const again = await store.get('carnet');
    expect(again).toEqual({ content: '{"x":1}', sha: '1' });
    expect(calls.read).toBe(1); // seulement la première lecture (fichier absent)
    expect(calls.version).toBe(1);
  });

  it('relit le contenu quand un autre appareil a écrit, et signale les conflits', async () => {
    const { db, files } = fakeDb();
    const a = accountStore(db);
    const b = accountStore(db);
    await a.put('coffre', 'A', null);
    const seen = await b.get('coffre');
    expect(seen.content).toBe('A');
    await b.put('coffre', 'B', seen.sha);
    // a a gardé la version 1 : l'écriture est refusée (conflit), puis la relecture donne B.
    await expect(a.put('coffre', 'A2', '1')).rejects.toSatisfy((e: unknown) => a.isConflict(e));
    expect((await a.get('coffre')).content).toBe('B');
    expect(files.get('coffre')?.version).toBe(2);
  });
});

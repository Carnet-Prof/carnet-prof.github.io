import { describe, expect, it } from 'vitest';
import { cleanAnimation, planPublish, sharedFields, toShared } from './sharedLibrary';
import { newExercise } from './model';

const ex = (id: string, updatedAt: number, extra: Partial<ReturnType<typeof newExercise>> = {}) => ({ ...newExercise('Situation'), id, updatedAt, ...extra });

describe('bibliothèque collaborative', () => {
  it("n'envoie que ce qui est plus récent, et ne retire que ce qui a été supprimé", () => {
    const data = {
      exercises: { a: ex('a', 10), b: ex('b', 20), c: ex('c', 5), demo: ex('demo', 1, { tags: ['exemple'], title: 'Passes en triangle' }) },
      deleted: { d: 30, e: 1 },
    };
    const remote = new Map([
      ['a', { updatedAt: 10, name: '' }], // à jour
      ['b', { updatedAt: 15, name: '' }], // plus ancien en ligne → renvoyé
      ['c', { updatedAt: 9, name: '' }], // plus récent en ligne (autre appareil) → pas écrasé
      ['d', { updatedAt: 25, name: '' }], // supprimé après → retiré
      ['e', { updatedAt: 8, name: '' }], // modifié ailleurs après la suppression → gardé
      ['f', { updatedAt: 8, name: '' }], // inconnu ici (appareil pas à jour) → gardé
    ]);
    const { put, remove } = planPublish(data, remote);
    expect(put.map((e) => e.id)).toEqual(['b']);
    expect(remove).toEqual(['d']);
  });

  it('ne publie que les champs prévus', () => {
    const e = { ...ex('a', 1), customSheets: [], secret: 'x' } as ReturnType<typeof newExercise>;
    expect(Object.keys(sharedFields(e)).sort()).toEqual(['activityId', 'animation', 'classLevels', 'kind', 'materials', 'minutes', 'sheets', 'tags', 'text', 'title', 'updatedAt']);
  });

  it("nettoie une situation de collègue mal formée sans planter", () => {
    const s = toShared({ author: 'u', id: 'x', author_name: ' Mme B ', data: { title: 3, kind: 'bizarre', minutes: '20', tags: 'a', text: 'Ok', animation: { tokens: 'non', frames: [{ pos: 5 }] } } });
    expect(s).toMatchObject({ id: 'x', title: '', kind: 'situation', minutes: 20, tags: [], text: 'Ok', authorName: 'Mme B' });
    expect(s?.animation).toEqual({ court: 'blank', tokens: [], frames: [expect.objectContaining({ pos: {}, arrows: [], holdMs: 700 })] });
    expect(toShared({ author: 'u', id: 'y', author_name: '', data: null })).toBeNull();
    expect(cleanAnimation({ court: 'basket', tokens: [{ id: 't', kind: 'player', x: 1 }], frames: [] })).toBeNull();
  });
});

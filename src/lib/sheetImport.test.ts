import { describe, expect, it } from 'vitest';
import ExcelJS from 'exceljs';
import { matchStudents, mergeRow, nameScore, readSheet, sheetIdOf, SheetReadError } from './sheetImport';
import type { EvalSheetSpec } from './evalSheet';

const spec: EvalSheetSpec = {
  title: 'Basket',
  expectations: [],
  blocks: [
    { name: 'Attaque', points: 14, criteria: [{ label: 'Passe', kind: 'levels', observe: ['a', 'b', 'c', 'd'] }, { label: 'Dribble', kind: 'single', observe: ['x'] }] },
    { name: 'Course', points: 6, criteria: [{ label: 'Score', kind: 'number', observe: [] }, { label: 'Remarque', kind: 'text', observe: [] }] },
  ],
  bonus: [{ label: 'Double pas', points: 1 }],
  sources: [],
  notes: '',
};

async function book(withSpec = true) {
  const wb = new ExcelJS.Workbook();
  const ev = wb.addWorksheet('Évaluation');
  ev.addRow(['Élève', 'Passe', '', '', '', 'Dribble', 'Score', 'Remarque', 'Bonus', 'Abs']);
  ev.addRow(['', '1', '2', '3', '4']);
  ev.addRow(['MARTIN DUPONT Léa', true, true, false, false, true, '7,5', 'bien', false, false]);
  // Case 3 cochée seule (cases cumulatives) : niveau 3.
  ev.addRow(['DURAND Jean-Paul', false, false, true, false, false, { formula: 'A1', result: 12 }, '', true, false]);
  ev.addRow(['PETIT Zoé', false, false, false, false, false, null, null, false, true]);
  const m = wb.addWorksheet('Carnet prof');
  m.state = 'hidden';
  m.getCell('A1').value = 'carnet-prof';
  m.getCell('B1').value = 1;
  m.getCell('A2').value = 'onglet';
  m.getCell('B2').value = 'Évaluation';
  m.getCell('A3').value = 'ligne';
  m.getCell('B3').value = 3;
  m.getCell('A4').value = 'nom';
  m.getCell('B4').value = 'A';
  m.getCell('A5').value = 'fiche';
  if (withSpec) m.getCell('B5').value = JSON.stringify(spec);
  m.getRow(7).values = ['colonne', 'bloc', 'critère', 'case'];
  const rows: Array<[string, string, string, number?]> = [
    ['B', 'Attaque', 'Passe', 1],
    ['C', 'Attaque', 'Passe', 2],
    ['D', 'Attaque', 'Passe', 3],
    ['E', 'Attaque', 'Passe', 4],
    ['F', 'Attaque', 'Dribble'],
    ['G', 'Course', 'Score'],
    ['H', 'Course', 'Remarque'],
    ['I', 'Bonus', 'Double pas'],
    ['J', 'Absent', ''],
    ['K', 'Défense', 'Inconnu'],
  ];
  rows.forEach((r, i) => (m.getRow(8 + i).values = r));
  // Aller-retour en .xlsx, comme l'export de Google.
  const buf = await wb.xlsx.writeBuffer();
  const back = new ExcelJS.Workbook();
  await back.xlsx.load(buf as ArrayBuffer);
  return back;
}

describe('import depuis Google Sheets', () => {
  it('trouve l’identifiant dans un lien', () => {
    expect(sheetIdOf('https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz_-12345/edit#gid=0')).toBe('1AbCdEfGhIjKlMnOpQrStUvWxYz_-12345');
    expect(sheetIdOf('bonjour')).toBeNull();
  });

  it('lit la fiche, les cases cumulatives, les nombres et les bonus', async () => {
    const r = readSheet(await book(), null);
    expect(r.spec.blocks.map((b) => b.name)).toEqual(['Attaque', 'Course']);
    expect(r.unknown).toEqual(['Défense › Inconnu']);
    expect(r.hasAbsent).toBe(true);
    const [a, b, c] = r.rows;
    expect(a.v).toEqual({ 'Attaque::Passe': 2, 'Attaque::Dribble': 1, 'Course::Score': 7.5, 'bonus::Double pas': 0 });
    expect(a.txt).toEqual({ 'Course::Remarque': 'bien' });
    expect(b.v['Attaque::Passe']).toBe(3);
    expect(b.v['Course::Score']).toBe(12);
    expect(b.v['bonus::Double pas']).toBe(1);
    expect(c.absent).toBe(true);
  });

  it('refuse un Sheet sans onglet « Carnet prof » ou sans fiche quand la séance n’en a pas', async () => {
    const wb = new ExcelJS.Workbook();
    wb.addWorksheet('Évaluation');
    expect(() => readSheet(wb, null)).toThrow(SheetReadError);
    expect(() => readSheet(wb, null)).toThrow('NOMAP');
    expect(() => readSheet(wb, spec)).toThrow('NOMAP');
    await expect(book(false).then((w) => readSheet(w, null))).rejects.toThrow(/illisible/);
    // La fiche de la séance suffit.
    expect(readSheet(await book(false), spec).rows).toHaveLength(3);
  });

  it('associe les noms (nom complet, prénom + initiale) et laisse de côté les ambigus', () => {
    expect(nameScore('Léa M.', 'MARTIN DUPONT Léa')).toBeGreaterThan(0);
    expect(nameScore('Jean-Paul', 'DURAND Jean-Paul')).toBeGreaterThan(0);
    expect(nameScore('Paul', 'DURAND Jean-Paul')).toBeGreaterThan(0);
    expect(nameScore('Léa X.', 'MARTIN DUPONT Léa')).toBe(0);
    const rows = ['MARTIN DUPONT Léa', 'DURAND Jean-Paul', 'PETIT Zoé', 'INCONNU Max'].map((name) => ({ name, v: {}, txt: {} }));
    const students = [
      { id: '1', name: 'Léa M.' },
      { id: '2', name: 'Jean-Paul DURAND' },
      { id: '3', name: 'Zoé' },
      { id: '4', name: 'Hugo' },
    ];
    const r = matchStudents(rows, students);
    expect(Object.fromEntries(r.pairs.map((p) => [p.row.name, p.student.id]))).toEqual({ 'MARTIN DUPONT Léa': '1', 'DURAND Jean-Paul': '2', 'PETIT Zoé': '3' });
    expect(r.unmatched).toEqual(['INCONNU Max']);
    expect(r.missing).toEqual(['Hugo']);
    // Deux « Léa » possibles : pas d'association au hasard.
    const amb = matchStudents([{ name: 'Léa', v: {}, txt: {} }], [{ id: 'a', name: 'Léa M.' }, { id: 'b', name: 'Léa P.' }]);
    expect(amb.pairs).toHaveLength(0);
  });

  it('ne remplit que les cases vides, ou recopie tout le Sheet', () => {
    const read = { keys: ['Attaque::Passe', 'Attaque::Dribble', 'Course::Score', 'Course::Remarque'], boxKeys: ['Attaque::Passe', 'Attaque::Dribble'], hasAbsent: false };
    const row = { name: 'x', v: { 'Attaque::Passe': 3, 'Attaque::Dribble': 0, 'Course::Score': 9 }, txt: { 'Course::Remarque': 'ok' } };
    const cur = { v: { 'Attaque::Passe': 2, 'Attaque::Dribble': 1 }, t: 1 };
    const empty = mergeRow(cur, row, read, 'empty')!;
    expect(empty.next.v).toEqual({ 'Attaque::Passe': 2, 'Attaque::Dribble': 1, 'Course::Score': 9 });
    expect(empty.next.txt).toEqual({ 'Course::Remarque': 'ok' });
    const all = mergeRow(cur, row, read, 'replace')!;
    expect(all.next.v).toEqual({ 'Attaque::Passe': 3, 'Attaque::Dribble': 0, 'Course::Score': 9 });
    expect(mergeRow({ v: { 'Attaque::Passe': 3, 'Attaque::Dribble': 0, 'Course::Score': 9 }, txt: { 'Course::Remarque': 'ok' }, t: 1 }, row, read, 'replace')).toBeNull();
    expect(mergeRow(undefined, { name: 'x', v: {}, txt: {}, absent: true }, { ...read, hasAbsent: true }, 'empty')!.next.absent).toBe(true);
  });

  it('un 0 saisi pour une valeur est une vraie valeur ; un 0 du Sheet est repris', () => {
    const read = { keys: ['Course::Score'], boxKeys: [], hasAbsent: false };
    expect(mergeRow({ v: { 'Course::Score': 0 }, t: 1 }, { name: 'x', v: { 'Course::Score': 8 }, txt: {} }, read, 'empty')).toBeNull();
    expect(mergeRow(undefined, { name: 'x', v: { 'Course::Score': 0 }, txt: {} }, read, 'empty')!.next.v).toEqual({ 'Course::Score': 0 });
  });

  it('une initiale ne compte pas sur le mot déjà reconnu', () => {
    expect(nameScore('Mia M.', 'DURAND Mia')).toBe(0);
    expect(nameScore('Mia D.', 'DURAND Mia')).toBe(13);
  });

  it('un élève revendiqué à égalité par deux lignes n’est donné à aucune', () => {
    const r = matchStudents(
      [{ name: 'MARTIN Léa', v: {}, txt: {} }, { name: 'MOREAU Léa', v: {}, txt: {} }],
      [{ id: 'a', name: 'Léa' }],
    );
    expect(r.pairs).toHaveLength(0);
    expect(r.unmatched.sort()).toEqual(['MARTIN Léa', 'MOREAU Léa']);
  });

  it('chrono et calcul modifiable : valeur tapée reprise, formule laissée à l’application', async () => {
    const s2: EvalSheetSpec = {
      ...spec,
      blocks: [{ name: 'Course', points: 20, criteria: [
        { label: 'Temps', kind: 'number', format: 'time', observe: [] },
        { label: 'Cible', kind: 'computed', expr: '1', editable: true, observe: [] },
        { label: 'Calcul', kind: 'computed', expr: '2', observe: [] },
      ] }],
      bonus: [],
    };
    const wb = new ExcelJS.Workbook();
    const ev = wb.addWorksheet('Évaluation');
    ev.addRow(['Élève', 'Temps', 'Cible', 'Calcul']);
    ev.addRow(['']);
    ev.addRow(['A Un', '1:23', { formula: 'B3*2', result: 5 }, 3]);
    ev.addRow(['B Deux', 0.5 / 24, 44, 3]);
    const m = wb.addWorksheet('Carnet prof');
    [['carnet-prof', 1], ['onglet', 'Évaluation'], ['ligne', 3], ['nom', 'A'], ['fiche', '']].forEach((r, i) => (m.getRow(i + 1).values = r));
    [['B', 'Course', 'Temps'], ['C', 'Course', 'Cible'], ['D', 'Course', 'Calcul']].forEach((r, i) => (m.getRow(8 + i).values = r));
    const back = new ExcelJS.Workbook();
    await back.xlsx.load((await wb.xlsx.writeBuffer()) as ArrayBuffer);
    const r = readSheet(back, s2);
    expect(r.skipped).toEqual(['Course › Calcul']);
    expect(r.rows[0].v).toEqual({ 'Course::Temps': 83 });
    expect(r.rows[1].v).toEqual({ 'Course::Temps': 1800, 'Course::Cible': 44 });
  });
});

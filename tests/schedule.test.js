// Ricorrenti e piani a rate (docs/studio-ricorrenti-rate.md): date, importi, avanzamento.
const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('../schedule.js');

const plan = (o = {}) => ({ name: 'Auto', amount: 250, type: 'expense', cat: 'auto', sub: 'Finanziamento', freq: 'monthly',
  start: '2026-01-15', count: 36, done: 0, nextDue: '2026-01-15', ...o });

test('date: fine mese senza scivolamento (31 → 28/02 → 31/03), bisestili e annuali', () => {
  const d = i => S.dueDate('2027-01-31', 'monthly', i);
  assert.deepEqual([0, 1, 2, 3].map(d), ['2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30']);
  assert.equal(S.dueDate('2028-01-31', 'monthly', 1), '2028-02-29');
  assert.equal(S.dueDate('2028-02-29', 'yearly', 1), '2029-02-28');
  assert.equal(S.dueDate('2028-02-29', 'yearly', 4), '2032-02-29');
  assert.equal(S.dueDate('2026-11-15', 'monthly', 2), '2027-01-15');
  assert.equal(S.dueDate('2026-03-30', 'monthly', 11, 31), '2027-02-28');
});

test('"Fino al": conta le rate entro la data, ultima rata coerente', () => {
  assert.equal(S.countUntil('2026-08-20', 'monthly', '2027-06-30'), 11);
  assert.equal(S.countUntil('2026-08-20', 'monthly', '2026-08-20'), 1);
  assert.equal(S.countUntil('2027-03-01', 'yearly', '2026-12-31'), 0);
  assert.equal(S.lastDate(plan({ start: '2027-01-15', count: 36 })), '2029-12-15');
  assert.equal(S.countDue('2026-03-05', 'monthly', '2026-12-05', 20), 10);
});

test('D1: totale diviso in centesimi, il resto va sull\'ultima rata', () => {
  assert.deepEqual(S.splitTotal(100000, 3), { rata: 33333, last: 33334 });
  assert.deepEqual(S.splitTotal(60000, 6), { rata: 10000, last: 10000 });
  assert.deepEqual(S.splitTotal(5, 2), { rata: 2, last: 3 });
  assert.equal(S.splitTotal(2, 3), null);
  const p = plan({ amount: 333.33, total: 1000, count: 3 });
  assert.deepEqual([0, 1, 2].map(i => S.rataCents(p, i)), [33333, 33333, 33334]);
  assert.equal(S.totalCents(p), 100000);
});

test('advance: inserisce le rate scadute, aggiorna done e nextDue, nota "Rata i/N"', () => {
  const r = plan({ start: '2026-10-15', nextDue: '2026-10-15', count: 3 });
  const a = S.advance(r, '2026-11-20');
  assert.deepEqual(a.items, [
    { date: '2026-10-15', amount: 250, note: 'Rata 1/3 · Auto' },
    { date: '2026-11-15', amount: 250, note: 'Rata 2/3 · Auto' },
  ]);
  assert.deepEqual(a.patch, { done: 2, nextDue: '2026-12-15' });
  // nessuna novità → nessuna scrittura
  assert.deepEqual(S.advance({ ...r, ...a.patch }, '2026-11-30'), { items: [], patch: null });
  // ultima rata → concluso, nextDue irraggiungibile anche per le versioni vecchie
  const b = S.advance({ ...r, ...a.patch }, '2027-05-01');
  assert.equal(b.items.length, 1);
  assert.equal(b.items[0].note, 'Rata 3/3 · Auto');
  assert.deepEqual(b.patch, { done: 3, nextDue: S.NEVER });
  assert.equal(S.isClosed({ ...r, ...a.patch, ...b.patch }), true);
});

test('advance: ultima rata col resto, piano chiuso in anticipo, limite per avvio', () => {
  const r = plan({ amount: 333.33, total: 1000, count: 3, start: '2026-01-10', nextDue: '2026-01-10' });
  assert.deepEqual(S.advance(r, '2026-12-31').items.map(x => x.amount), [333.33, 333.33, 333.34]);
  const closed = plan({ done: 8, count: 10, closedAt: '2026-11-02', nextDue: '2026-09-15' });
  assert.deepEqual(S.advance(closed, '2030-01-01'), { items: [], patch: { nextDue: S.NEVER } });
  assert.equal(S.remainingCents(closed), 0);
  const long = plan({ start: '1990-01-01', nextDue: '1990-01-01', count: 600 });
  assert.equal(S.advance(long, '2026-12-05').items.length, S.STEP_LIMIT);
});

test('pagato e residuo', () => {
  const r = plan({ done: 7 });
  assert.equal(S.paidCents(r), 175000);
  assert.equal(S.remainingCents(r), 725000);
});

test('senza fine: come prima (stessi movimenti), più il giorno originale salvato', () => {
  const r = { name: 'Palestra', amount: 39, type: 'expense', cat: 'svago', sub: 'Sport', freq: 'monthly', nextDue: '2026-11-20' };
  const a = S.advance(r, '2026-11-25');
  assert.deepEqual(a.items, [{ date: '2026-11-20', amount: 39, note: 'Ricorrente: Palestra' }]);
  assert.deepEqual(a.patch, { nextDue: '2026-12-20', day: 20 });
  assert.deepEqual(S.advance(r, '2026-11-19'), { items: [], patch: null });
  // il 31 non scivola più: 31/01 → 28/02 → 31/03
  const m = { ...r, nextDue: '2027-01-31' };
  const b = S.advance(m, '2027-03-31');
  assert.deepEqual(b.items.map(x => x.date), ['2027-01-31', '2027-02-28', '2027-03-31']);
  assert.deepEqual(b.patch, { nextDue: '2027-04-30', day: 31 });
  // annuale: 29/02 → 28/02 (prima diventava 01/03)
  const y = { ...r, freq: 'yearly', nextDue: '2028-02-29' };
  assert.deepEqual(S.advance(y, '2028-03-01').patch, { nextDue: '2029-02-28', day: 29 });
});

test('D4: giorno originale ricavato dai movimenti di una ricorrente già scivolata', () => {
  const r = { name: 'Mutuo', amount: 600, cat: 'casa', sub: 'Affitto / Mutuo', freq: 'monthly', nextDue: '2026-12-28' };
  const hist = [
    { date: '2026-01-31', note: 'Ricorrente: Mutuo', cat: 'casa' },
    { date: '2026-02-28', note: 'Ricorrente: Mutuo', cat: 'casa' },
    { date: '2026-11-28', note: 'Ricorrente: Mutuo', cat: 'casa' },
    { date: '2026-05-31', note: 'Ricorrente: Altro', cat: 'casa' },
  ];
  assert.equal(S.needsHistory(r), true);
  assert.equal(S.inferDay(r, hist), 31);
  assert.equal(S.inferDay(r, []), 28);
  assert.equal(S.inferDay({ ...r, nextDue: '2026-12-15' }, hist), 15);
  assert.equal(S.needsHistory({ ...r, day: 31 }), false);
  // il giorno ricavato si salva subito, anche se non scade nulla
  assert.deepEqual(S.advance(r, '2026-12-01', { day: 31 }), { items: [], patch: { day: 31 } });
  assert.deepEqual(S.advance(r, '2026-12-30', { day: 31 }).patch, { nextDue: '2027-01-31', day: 31 });
});

test('prossime scadenze', () => {
  assert.deepEqual(S.upcoming(plan({ done: 34 })).map(x => [x.i, x.date]), [[34, '2028-11-15'], [35, '2028-12-15']]);
  assert.deepEqual(S.upcoming({ amount: 9.99, freq: 'monthly', nextDue: '2027-01-31', day: 31 }, 2).map(x => x.date), ['2027-01-31', '2027-02-28']);
});

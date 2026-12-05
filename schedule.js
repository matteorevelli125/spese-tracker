// Ricorrenti e piani a rate: date e importi, come funzioni PURE (testate con `node --test`).
// Studio e decisioni: docs/studio-ricorrenti-rate.md.
//
// Una ricorrente è "senza fine" (come sempre: name, amount, type, cat, sub, freq, nextDue)
// oppure un PIANO A RATE se ha anche `start` (prima rata) e `count` (numero di rate):
//   - `done`: rate già inserite in Movimenti o segnate come già pagate;
//   - `total`: facoltativo, importo totale; `amount` è la rata normale e l'ultima prende il resto (D1);
//   - `day`: giorno del mese originale (D4), così il 31 torna al 31 dopo febbraio;
//   - `closedAt`: piano chiuso in anticipo.
// La rata i (0 = prima) cade a `start` + i periodi, col giorno ridotto a fine mese solo in quel mese.
const Schedule = (() => {
  const M = typeof Money !== 'undefined' ? Money : require('./money.js');

  const MAX_COUNT = 600;        // 50 anni di rate mensili
  const STEP_LIMIT = 240;       // inserimenti massimi per avvio (come prima)
  const NEVER = '9999-12-31';   // nextDue di un piano concluso: nemmeno una versione vecchia lo fa scattare

  const pad = n => String(n).padStart(2, '0');
  const isDateStr = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
  const isDay = d => Number.isInteger(d) && d >= 1 && d <= 31;
  const dayOf = s => +s.slice(8, 10);
  const daysIn = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate(); // m: 1..12
  const months = freq => (freq === 'yearly' ? 12 : 1);

  // `date` + n mesi, con giorno `day` ridotto all'ultimo giorno del mese di arrivo.
  function addMonths(date, n, day) {
    const t = +date.slice(0, 4) * 12 + (+date.slice(5, 7) - 1) + n;
    const y = Math.floor(t / 12), m = (t % 12) + 1;
    return `${y}-${pad(m)}-${pad(Math.min(day, daysIn(y, m)))}`;
  }

  const isPlan = r => !!r && isDateStr(r.start) && Number.isInteger(r.count) && r.count >= 1;
  const anchorDay = r => (isDay(r.day) ? r.day : dayOf(r.start || r.nextDue));
  const doneOf = r => (Number.isInteger(r.done) && r.done > 0 ? Math.min(r.done, r.count) : 0);
  const isClosed = r => isPlan(r) && (doneOf(r) >= r.count || isDateStr(r.closedAt));

  // Data della rata i (0 = prima).
  const dueDate = (start, freq, i, day = dayOf(start)) => addMonths(start, i * months(freq), day);
  const planDate = (r, i) => dueDate(r.start, r.freq, i, anchorDay(r));
  const lastDate = r => planDate(r, r.count - 1);

  // Quante rate cadono tra `start` e `end` compresi (per "Fino al"). 0 se end < start.
  function countUntil(start, freq, end, day = dayOf(start)) {
    let n = 0;
    while (n < MAX_COUNT && dueDate(start, freq, n, day) <= end) n++;
    return n;
  }

  // Quante rate sono scadute (≤ today), al massimo `count`.
  function countDue(start, freq, today, count = MAX_COUNT, day = dayOf(start)) {
    return Math.min(count, countUntil(start, freq, today, day));
  }

  // Divide un totale in `count` rate: tutte uguali, l'ultima prende i centesimi di resto (D1).
  // → { rata, last } in centesimi, oppure null se non c'è almeno 1 centesimo per rata.
  function splitTotal(totalCents, count) {
    if (!Number.isInteger(totalCents) || !Number.isInteger(count) || count < 1) return null;
    const rata = Math.floor(totalCents / count);
    if (rata < 1) return null;
    return { rata, last: totalCents - rata * (count - 1) };
  }

  // Importo della rata i in centesimi.
  function rataCents(r, i) {
    const base = M.toCents(r.amount);
    if (r.total != null && i === r.count - 1) {
      const s = splitTotal(M.toCents(r.total), r.count);
      if (s) return s.last;
    }
    return base;
  }

  const totalCents = r => (r.total != null && splitTotal(M.toCents(r.total), r.count)
    ? M.toCents(r.total) : M.toCents(r.amount) * r.count);
  const paidCents = r => {
    let c = 0;
    for (let i = 0; i < doneOf(r); i++) c += rataCents(r, i);
    return c;
  };
  const remainingCents = r => (isClosed(r) ? 0 : totalCents(r) - paidCents(r));

  // Prossima scadenza di una ricorrente senza fine.
  const nextLegacy = (date, freq, day) => addMonths(date, months(freq), day);

  // Giorno originale di una ricorrente esistente senza `day` (D4). Lo scivolamento porta
  // solo a 28/29/30: se il giorno attuale è < 28 è già quello giusto; altrimenti si guarda
  // il giorno più alto tra le ultime 13 occorrenze inserite ("Ricorrente: <nome>").
  function inferDay(r, expenses = []) {
    if (isDay(r.day)) return r.day;
    const cur = dayOf(r.nextDue);
    if (cur < 28) return cur;
    const note = `Ricorrente: ${r.name}`;
    const days = expenses.filter(e => e && e.note === note && e.cat === r.cat && isDateStr(e.date))
      .sort((a, b) => b.date.localeCompare(a.date)).slice(0, 13).map(e => dayOf(e.date));
    return Math.max(cur, ...days);
  }
  const needsHistory = r => !isPlan(r) && !isDay(r.day) && isDateStr(r.nextDue) && dayOf(r.nextDue) >= 28;

  // Movimenti da inserire oggi per una ricorrente e modifiche da salvare nel record.
  // → { items: [{ date, amount, note }], patch } con patch = null se il record non cambia.
  // `day` = giorno originale già noto (inferDay) per le ricorrenti senza `day`.
  function advance(r, today, { day, limit = STEP_LIMIT } = {}) {
    const items = [];
    if (isPlan(r)) {
      if (isClosed(r)) return { items, patch: r.nextDue === NEVER ? null : { nextDue: NEVER } };
      let i = doneOf(r);
      while (i < r.count && items.length < limit) {
        const date = planDate(r, i);
        if (date > today) break;
        items.push({ date, amount: M.fromCents(rataCents(r, i)), note: `Rata ${i + 1}/${r.count} · ${r.name}` });
        i++;
      }
      const nextDue = i >= r.count ? NEVER : planDate(r, i);
      const patch = {};
      if (r.done !== i) patch.done = i;
      if (nextDue !== r.nextDue) patch.nextDue = nextDue;
      return { items, patch: Object.keys(patch).length ? patch : null };
    }
    // Senza fine: come prima, ma col giorno originale (niente scivolamento a fine mese).
    const d = isDay(r.day) ? r.day : isDay(day) ? day : dayOf(r.nextDue);
    let due = r.nextDue;
    while (due <= today && items.length < limit) {
      items.push({ date: due, amount: r.amount, note: `Ricorrente: ${r.name}` });
      due = nextLegacy(due, r.freq, d);
    }
    const patch = {};
    if (due !== r.nextDue) patch.nextDue = due;
    if (!isDay(r.day) && (due !== r.nextDue || d !== dayOf(r.nextDue))) patch.day = d;
    return { items, patch: Object.keys(patch).length ? patch : null };
  }

  // Prossime date (anche per le senza fine), per il dettaglio.
  function upcoming(r, n = 3) {
    if (isPlan(r)) {
      if (isClosed(r)) return [];
      const out = [];
      for (let i = doneOf(r); i < r.count && out.length < n; i++) out.push({ i, date: planDate(r, i), cents: rataCents(r, i) });
      return out;
    }
    const d = anchorDay(r), out = [];
    let due = r.nextDue;
    for (let k = 0; k < n; k++) { out.push({ i: null, date: due, cents: M.toCents(r.amount) }); due = nextLegacy(due, r.freq, d); }
    return out;
  }

  return { MAX_COUNT, STEP_LIMIT, NEVER, isDateStr, isDay, addMonths, isPlan, isClosed, anchorDay, doneOf,
    dueDate, planDate, lastDate, countUntil, countDue, splitTotal, rataCents, totalCents, paidCents, remainingCents,
    inferDay, needsHistory, advance, upcoming };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = Schedule;

// Altro › Spese ricorrenti: lista, form "Nuova ricorrente" e dettaglio dei piani a rate.
// Date e importi in schedule.js; qui solo interfaccia. Caricato dopo app.js.
// Studio, mockup e decisioni: docs/studio-ricorrenti-rate.md, docs/mockup/ricorrenti-rate.html.
const RecurringUI = (() => {
  const E = UI.esc;
  const F = cents => fmt(cents / 100);
  const signed = (r, cents) => `${isIncome(r) ? '+' : '−'}${F(cents)}`;
  const fmtDate = d => new Date(d + 'T12:00').toLocaleDateString('it-IT');
  const fmtShort = d => new Date(d + 'T12:00').toLocaleDateString('it-IT', { day: '2-digit', month: '2-digit' });
  const fmtLong = d => new Date(d + 'T12:00').toLocaleDateString('it-IT', { day: 'numeric', month: 'long', year: 'numeric' });
  const freqLbl = r => (r.freq === 'yearly' ? 'Annuale' : 'Mensile');
  const catOf = r => (isIncome(r) ? incomeCatById(r.cat) : catById(r.cat));
  const S = Schedule;

  let cache = [];
  let showClosed = false;
  let openId = null;
  let showAll = false;

  // ---------- lista ----------
  async function renderList() {
    cache = await DB.allRecurring();
    const active = cache.filter(r => !S.isClosed(r));
    const closed = cache.filter(S.isClosed);
    const plans = active.filter(S.isPlan);
    const owe = plans.filter(r => !isIncome(r)).reduce((a, r) => a + S.remainingCents(r), 0);
    const cash = plans.filter(isIncome).reduce((a, r) => a + S.remainingCents(r), 0);
    const next = plans.map(r => ({ r, u: S.upcoming(r, 1)[0] })).filter(x => x.u)
      .sort((a, b) => a.u.date.localeCompare(b.u.date))[0];

    let hero = '';
    if (plans.length) {
      const main = owe || !cash ? ['Rate ancora da pagare', owe] : ['Rate ancora da incassare', cash];
      const bits = [`${plans.length} ${plans.length === 1 ? 'piano attivo' : 'piani attivi'}`];
      if (next) bits.push(`prossima rata <b>${fmtShort(next.u.date)} · ${F(next.u.cents)}</b>`);
      if (owe && cash) bits.push(`da incassare <b>${F(cash)}</b>`);
      hero = `<div class="person-hero rec-hero"><div class="lbl">${main[0]}</div><div class="big">${F(main[1])}</div>
        <small>${bits.join(' · ')}</small></div>`;
    }

    $('#recBody').innerHTML = hero +
      (active.length ? `<div class="section-label">ATTIVE</div><div class="rec-list">${active.map(row).join('')}</div>`
        : '<div class="empty">Nessuna spesa ricorrente.<br>Abbonamenti, affitto, stipendio, rate di un finanziamento…</div>') +
      '<button class="btn-primary" data-act="new">＋ Nuova ricorrente</button>' +
      (closed.length ? `<button class="collapse-row" data-act="closed" aria-expanded="${showClosed}"><span>Concluse · ${closed.length}</span><span>${showClosed ? '⌄' : '›'}</span></button>` +
        (showClosed ? `<div class="rec-list rec-closed">${closed.map(row).join('')}</div>` : '') : '');
  }

  function row(r) {
    const c = catOf(r), inc = isIncome(r);
    let sub, right, prog = '', badge = '';
    if (S.isPlan(r)) {
      const done = S.doneOf(r);
      prog = `<span class="rec-prog"><span class="bar"><i style="width:${Math.round((done / r.count) * 100)}%"></i></span><span>${done} / ${r.count}</span></span>`;
      if (S.isClosed(r)) {
        badge = `<span class="tag">${r.closedAt ? 'chiuso prima' : 'concluso'}</span>`;
        sub = r.closedAt ? `${done} di ${r.count} rate · chiuso il ${fmtDate(r.closedAt)}` : `${r.count} rate · ultima il ${fmtDate(S.lastDate(r))}`;
        right = `${F(S.paidCents(r))}<small>${r.closedAt ? (inc ? 'incassato' : 'pagato') : 'totale'}</small>`;
      } else {
        sub = `${freqLbl(r)} · ${r.total != null ? `${F(S.totalCents(r))} in ${r.count} rate` : `fino al ${fmtDate(S.lastDate(r))}`}`;
        right = `${signed(r, S.rataCents(r, S.doneOf(r)))}<small>prossima ${fmtShort(r.nextDue)}</small>`;
      }
    } else {
      sub = `${freqLbl(r)} · ${E(r.sub)} · prossima ${fmtDate(r.nextDue)}`;
      right = signed(r, Money.toCents(r.amount));
    }
    return `<button class="rec-row${inc ? ' income' : ''}${S.isClosed(r) ? ' closed' : ''}" data-id="${r.id}">
      <span class="ico">${c.icon}</span>
      <span class="info"><span class="t">${E(r.name)} ${badge}</span><small>${sub}</small>${prog}</span>
      <span class="r">${right}</span></button>`;
  }

  // ---------- form "Nuova ricorrente" ----------
  let f = null; // stato dei controlli non-input: tipo, durata, modo importo

  function openForm() {
    f = { type: 'expense', dur: 'none', mode: 'rata' };
    showView('recurring-form');
    const today = todayStr();
    $('#recForm').innerHTML = `
      <div class="add-head"><h1 class="page-title">Nuova ricorrente</h1>
        <div class="type-toggle" id="rfType"><button data-t="expense" class="selected">Uscita</button><button data-t="income">Entrata</button></div></div>
      <div class="field-list tight">
        <label class="field-row"><span>Nome</span><input type="text" id="rfName" maxlength="80" placeholder="es. Netflix, Finanziamento" autocomplete="off"></label>
        <label class="field-row"><span>Categoria</span><select id="rfCat" class="row-select"></select></label>
        <label class="field-row" id="rfSubRow"><span>Sottocategoria</span><select id="rfSub" class="row-select"></select></label>
      </div>
      <div class="section-label">QUANDO</div>
      <div class="field-list tight">
        <label class="field-row"><span id="rfStartLbl">Prima scadenza</span><input type="date" id="rfStart" value="${today}"></label>
        <label class="field-row"><span>Ogni</span><select id="rfFreq" class="row-select"><option value="monthly">Mese</option><option value="yearly">Anno</option></select></label>
      </div>
      <div class="section-label">DURATA</div>
      <div class="seg" id="rfDur" role="group" aria-label="Durata">
        <button data-d="none" class="on">Senza fine</button><button data-d="until">Fino al</button><button data-d="count">N rate</button></div>
      <div class="field-list tight" id="rfDurFields">
        <label class="field-row" id="rfUntilRow"><span>Fino al</span><input type="date" id="rfUntil"></label>
        <label class="field-row" id="rfCountRow"><span>Numero di rate</span><input type="number" id="rfCount" inputmode="numeric" min="1" max="${S.MAX_COUNT}" step="1" placeholder="es. 12"></label>
        <div class="field-row"><span id="rfCalcLbl"></span><span class="val" id="rfCalcVal"></span></div>
      </div>
      <div class="section-label">IMPORTO</div>
      <div class="seg" id="rfMode" role="group" aria-label="Importo"><button data-m="rata" class="on">A rata</button><button data-m="total">Totale</button></div>
      <div class="field-list tight">
        <label class="field-row" id="rfAmountRow"><span id="rfAmountLbl">Importo</span><input type="number" id="rfAmount" inputmode="decimal" step="0.01" min="0" placeholder="0,00 €"></label>
        <label class="field-row" id="rfTotalRow"><span>Importo totale</span><input type="number" id="rfTotal" inputmode="decimal" step="0.01" min="0" placeholder="0,00 €"></label>
        <div class="field-row" id="rfRataRow"><span>Ogni rata</span><span class="val" id="rfRataVal"></span></div>
      </div>
      <div id="rfMsg"></div>
      <button class="btn-primary" id="rfSave" disabled>Aggiungi ricorrente</button>`;
    fillCats();
    update();
  }

  function fillCats() {
    const income = f.type === 'income';
    const list = income ? INCOME_CATEGORIES : CATEGORIES;
    $('#rfCat').innerHTML = list.map(c => `<option value="${c.id}">${c.icon} ${E(c.name)}</option>`).join('');
    fillSubs();
  }
  function fillSubs() {
    const income = f.type === 'income';
    $('#rfSubRow').hidden = income;
    $('#rfSub').innerHTML = income ? '' : catById($('#rfCat').value).subs.map(s => `<option>${E(s)}</option>`).join('');
  }

  // Legge il form e calcola il piano. → { ok, err, ...valori in centesimi }
  function calc() {
    const name = $('#rfName').value.trim(), start = $('#rfStart').value, freq = $('#rfFreq').value;
    const plan = f.dur !== 'none';
    const mode = plan ? f.mode : 'rata';
    let count = null, err = '', rataC = null, lastC = null, totalC = null;
    if (f.dur === 'count' && $('#rfCount').value !== '') {
      const n = Number($('#rfCount').value);
      if (!Number.isInteger(n) || n < 1 || n > S.MAX_COUNT) err = `Il numero di rate va da 1 a ${S.MAX_COUNT}.`;
      else count = n;
    }
    if (f.dur === 'until' && $('#rfUntil').value && start) {
      const until = $('#rfUntil').value;
      if (until < start) err = `La data di fine viene prima della ${plan ? 'prima rata' : 'prima scadenza'} (${fmtDate(start)}). Sposta la fine o la prima rata.`;
      else count = S.countUntil(start, freq, until);
    }
    if (mode === 'rata') {
      const a = Money.toCents($('#rfAmount').value);
      if (a > 0) rataC = lastC = a;
    } else {
      const t = Money.toCents($('#rfTotal').value);
      if (t > 0 && count) {
        const s = S.splitTotal(t, count);
        if (!s) err = err || 'Il totale è troppo piccolo: serve almeno 1 centesimo per rata.';
        else { rataC = s.rata; lastC = s.last; totalC = t; }
      }
    }
    if (rataC) totalC = totalC || (count ? rataC * count : null);
    const ok = !err && !!name && !!start && !!rataC && (!plan || !!count);
    return { ok, err, name, start, freq, plan, mode, count, rataC, lastC, totalC };
  }

  function update() {
    const c = calc();
    const plan = c.plan;
    $('#rfType').querySelectorAll('button').forEach(b => b.classList.toggle('selected', b.dataset.t === f.type));
    $('#rfDur').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.d === f.dur));
    $('#rfMode').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.m === f.mode));
    $('#rfStartLbl').textContent = plan ? 'Prima rata' : 'Prima scadenza';
    $('#rfDurFields').hidden = !plan;
    $('#rfUntilRow').hidden = f.dur !== 'until';
    $('#rfCountRow').hidden = f.dur !== 'count';
    const hint = t => ` <span class="hint">${t}</span>`;
    if (f.dur === 'until') {
      $('#rfCalcLbl').textContent = 'Numero di rate';
      $('#rfCalcVal').innerHTML = c.count ? c.count + hint('calcolato') : '—';
    } else if (f.dur === 'count') {
      $('#rfCalcLbl').textContent = 'Ultima rata';
      $('#rfCalcVal').innerHTML = c.count && c.start ? fmtDate(S.dueDate(c.start, c.freq, c.count - 1)) + hint('calcolata') : '—';
    }
    $('#rfCalcVal').classList.toggle('on', !!c.count);
    $('#rfMode').hidden = !plan;
    const total = plan && f.mode === 'total';
    $('#rfAmountRow').hidden = total;
    $('#rfTotalRow').hidden = !total;
    $('#rfRataRow').hidden = !total;
    $('#rfAmountLbl').textContent = plan ? 'Importo della rata' : 'Importo';
    $('#rfRataVal').innerHTML = total && c.rataC ? F(c.rataC) + hint(c.lastC !== c.rataC ? `ultima ${F(c.lastC)}` : 'calcolata') : '—';
    $('#rfRataVal').classList.toggle('on', !!(total && c.rataC));
    $('#rfMsg').innerHTML = c.err ? `<div class="rec-err">${E(c.err)}</div>` : c.ok ? summary(c) : '';
    $('#rfSave').textContent = plan ? 'Salva piano' : 'Aggiungi ricorrente';
    $('#rfSave').disabled = !c.ok;
  }

  function summary(c) {
    const every = c.freq === 'yearly' ? 'Ogni anno' : 'Ogni mese';
    if (!c.plan) return `<div class="rec-sum"><div class="t">${every}, ${F(c.rataC)}</div><div class="s">dal <b>${fmtDate(c.start)}</b> · senza fine</div></div>`;
    const last = S.dueDate(c.start, c.freq, c.count - 1);
    const t = c.lastC === c.rataC ? `${c.count} ${c.count === 1 ? 'rata' : 'rate'} da ${F(c.rataC)}` : `${c.count} rate · totale ${F(c.totalC)}`;
    const split = c.lastC !== c.rataC ? `<br>${c.count - 1} da <b>${F(c.rataC)}</b> e l'ultima da <b>${F(c.lastC)}</b>: prende i centesimi di resto` : '';
    return `<div class="rec-sum"><div class="t">${t}</div>
      <div class="s">${c.count === 1 ? `il <b>${fmtDate(c.start)}</b>` : `dal <b>${fmtDate(c.start)}</b> al <b>${fmtDate(last)}</b>`}${split ? '' : ` · totale <b>${F(c.totalC)}</b>`}${split}</div></div>`;
  }

  // Prima scadenza nel passato: inserire le rate arretrate o partire dalla prossima?
  function askPast({ k, plan, count, start, nextDate, pastCents }) {
    return new Promise(resolve => {
      let choice = null;
      const what = plan ? (k === 1 ? 'rata è già scaduta' : 'rate sono già scadute') : (k === 1 ? 'scadenza è già passata' : 'scadenze sono già passate');
      const s = UI.sheet(`<h3>${k} ${what}</h3>
        <div class="sheet-sub">La ${plan ? 'prima rata' : 'prima scadenza'} è il ${fmtDate(start)}: fino a oggi ${k === 1 ? 'c\'è 1 scadenza' : `ci sono ${k} scadenze`}${plan ? ` su ${count}` : ''}.</div>
        <div class="pick-list" style="margin-top:14px">
          <button class="pick-row" data-c="skip"><span class="info"><b>Le ho già registrate</b>
            <small>${nextDate ? `Parti dalla prossima, il ${fmtDate(nextDate)}.` : 'Il piano risulta già concluso.'} Non crea movimenti.</small></span></button>
          <button class="pick-row" data-c="insert"><span class="info"><b>Inseriscile adesso</b>
            <small>Crea ${k} ${k === 1 ? 'movimento' : 'movimenti'} con la loro data (${F(pastCents)}).</small></span></button>
        </div>
        <button class="sheet-cancel" data-c="">Annulla</button>`, { label: 'Scadenze passate', onClose: () => resolve(choice) });
      s.root.addEventListener('click', e => {
        const b = e.target.closest('[data-c]');
        if (!b) return;
        choice = b.dataset.c || null;
        s.close();
      });
    });
  }

  async function save() {
    const c = calc();
    if (!c.ok) return;
    const income = f.type === 'income';
    const cat = $('#rfCat').value;
    const rec = {
      name: c.name.slice(0, 80), amount: Money.fromCents(c.rataC), type: income ? 'income' : 'expense', cat,
      sub: income ? incomeCatById(cat).name : $('#rfSub').value, freq: c.freq, nextDue: c.start, day: +c.start.slice(8, 10),
    };
    if (c.plan) {
      Object.assign(rec, { start: c.start, count: c.count, done: 0 });
      if (c.mode === 'total') rec.total = Money.fromCents(c.totalC);
    }
    const today = todayStr();
    const k = c.start <= today ? S.countDue(c.start, c.freq, today, c.plan ? c.count : S.MAX_COUNT) : 0;
    if (k) {
      const pastCents = c.plan ? [...Array(k).keys()].reduce((a, i) => a + S.rataCents(rec, i), 0) : k * c.rataC;
      const nextDate = c.plan && k >= c.count ? null : S.dueDate(c.start, c.freq, k);
      const choice = await askPast({ k, plan: c.plan, count: c.count, start: c.start, nextDate, pastCents });
      if (!choice) return;
      if (choice === 'skip') {
        if (c.plan) { rec.done = k; rec.nextDue = nextDate || S.NEVER; } else rec.nextDue = nextDate;
      }
    }
    $('#rfSave').disabled = true;
    await DB.addRecurring(rec);
    const inserted = await applyRecurring();
    showView('recurring');
    toast(`${c.plan ? 'Piano salvato' : 'Ricorrente aggiunta'}${inserted ? ` · ${inserted} movimenti inseriti` : ''}`);
  }

  // ---------- dettaglio ----------
  async function openPlan(id) {
    openId = id;
    showAll = false;
    showView('recurring-plan');
    await renderPlan();
  }

  async function renderPlan() {
    cache = await DB.allRecurring();
    const r = cache.find(x => x.id === openId);
    if (!r) { showView('recurring'); return; }
    const c = catOf(r), inc = isIncome(r), plan = S.isPlan(r), closed = S.isClosed(r);
    const when = r.freq === 'yearly' ? `ogni anno il ${new Date((r.start || r.nextDue) + 'T12:00').toLocaleDateString('it-IT', { day: 'numeric', month: 'long' })}` : `ogni mese il ${S.anchorDay(r)}`;
    const desc = `${inc ? c.name : `${c.name} · ${r.sub}`} · ${when}`;
    let hero, rows;
    if (plan) {
      const done = S.doneOf(r);
      const badge = closed ? ` <span class="tag">${r.closedAt ? 'chiuso prima' : 'concluso'}</span>` : '';
      hero = `<div class="who"><span class="ev-ico sm">${c.icon}</span><span>${E(r.name)}${badge}</span></div>
        <small>${E(desc)}</small>
        <span class="rec-prog big"><span class="bar"><i style="width:${Math.round((done / r.count) * 100)}%"></i></span><span>${done} / ${r.count}</span></span>
        <div class="kpi3">
          <div><span class="lbl">${inc ? 'Incassato' : 'Pagato'}</span><b>${F(S.paidCents(r))}</b></div>
          <div><span class="lbl">Manca</span><b>${F(S.remainingCents(r))}</b></div>
          <div><span class="lbl">${r.closedAt ? 'Chiuso il' : 'Ultima rata'}</span><b>${fmtDate(r.closedAt || S.lastDate(r))}</b></div>
        </div>`;
      const first = showAll ? 0 : Math.max(0, done - 2);
      const lastShown = showAll ? r.count : closed ? done : Math.min(r.count, done + 3);
      const items = [];
      for (let i = first; i < lastShown; i++) items.push(i);
      rows = items.map(i => {
        const date = S.planDate(r, i);
        const st = i < done ? 'paid' : closed ? 'skip' : i === done ? 'next' : '';
        const note = i < done ? (inc ? 'incassata' : 'pagata') : st === 'skip' ? 'non inserita' : st === 'next' ? `prossima${date > todayStr() ? ` · tra ${daysTo(date)}` : ''}` : '';
        return `<div class="rec-rata ${st}"><span class="n">${i + 1}</span><span class="info"><b>${fmtLong(date)}</b>${note ? `<small>${note}</small>` : ''}</span>
          <span class="v">${F(S.rataCents(r, i))}</span></div>`;
      }).join('');
      const hidden = r.count - lastShown + first;
      if (!showAll && hidden > 0) rows += `<button class="collapse-row rec-more" data-act="all"><span>Tutte le ${r.count} rate</span><span>›</span></button>`;
    } else {
      hero = `<div class="who"><span class="ev-ico sm">${c.icon}</span><span>${E(r.name)}</span></div>
        <small>${E(desc)} · senza fine</small>
        <div class="lbl">Importo</div><div class="big">${signed(r, Money.toCents(r.amount))}</div>`;
      rows = S.upcoming(r, 3).map((u, k) => `<div class="rec-rata${k === 0 ? ' next' : ''}"><span class="n">${k === 0 ? '›' : ''}</span>
        <span class="info"><b>${fmtLong(u.date)}</b>${k === 0 ? '<small>prossima</small>' : ''}</span><span class="v">${F(u.cents)}</span></div>`).join('');
    }
    $('#recPlanBody').innerHTML = `
      <div class="person-hero rec-hero">${hero}</div>
      <div class="section-label">${plan ? 'RATE' : 'PROSSIME SCADENZE'}</div>
      <div class="rec-list">${rows}</div>
      <div class="rec-actions">
        ${plan && !closed ? '<button class="btn-secondary" data-act="close">Chiudi in anticipo</button>' : ''}
        <button class="btn-secondary danger" data-act="delete">${plan ? 'Elimina piano' : 'Elimina'}</button>
      </div>
      <div class="chart-note">I movimenti già inseriti restano in Movimenti anche se chiudi o elimini.</div>`;
  }

  const daysTo = date => {
    const n = Math.round((new Date(date + 'T12:00') - new Date(todayStr() + 'T12:00')) / 864e5);
    return n === 1 ? '1 giorno' : `${n} giorni`;
  };

  async function closeEarly() {
    const r = cache.find(x => x.id === openId);
    if (!r) return;
    const done = S.doneOf(r), left = r.count - done;
    const ok = await UI.confirm({ title: 'Chiudere il piano adesso?', ok: 'Chiudi il piano',
      body: `Le ${done} rate già ${isIncome(r) ? 'incassate' : 'pagate'} restano. ${left === 1 ? 'L\'ultima rata' : `Le ${left} rate future`} (<b>${F(S.remainingCents(r))}</b>) non verranno più inserite.` });
    if (!ok) return;
    await DB.putRecurring({ ...r, closedAt: todayStr(), nextDue: S.NEVER });
    toast(`Piano "${r.name}" chiuso`);
    renderPlan();
  }

  async function remove() {
    const r = cache.find(x => x.id === openId);
    if (!r) return;
    const ok = await UI.confirm({ title: `Eliminare "${r.name}"?`, ok: 'Elimina', danger: true,
      body: 'I movimenti già inseriti restano in Movimenti. Non verranno inserite altre scadenze.' });
    if (!ok) return;
    await DB.deleteRecurring(r.id);
    toast('Ricorrente eliminata');
    showView('recurring');
  }

  // ---------- eventi ----------
  $('#recBody').addEventListener('click', e => {
    const b = e.target.closest('[data-act], [data-id]');
    if (!b) return;
    if (b.dataset.act === 'new') openForm();
    else if (b.dataset.act === 'closed') { showClosed = !showClosed; renderList(); }
    else if (b.dataset.id) openPlan(Number(b.dataset.id));
  });
  $('#recPlanBody').addEventListener('click', e => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    if (b.dataset.act === 'all') { showAll = true; renderPlan(); }
    else if (b.dataset.act === 'close') closeEarly();
    else if (b.dataset.act === 'delete') remove();
  });
  $('#recForm').addEventListener('click', e => {
    const t = e.target.closest('[data-t]'), d = e.target.closest('[data-d]'), m = e.target.closest('[data-m]');
    if (t && t.dataset.t !== f.type) { f.type = t.dataset.t; fillCats(); }
    if (d) f.dur = d.dataset.d;
    if (m) f.mode = m.dataset.m;
    if (e.target.closest('#rfSave')) { save(); return; }
    if (t || d || m) update();
  });
  $('#recForm').addEventListener('change', e => { if (e.target.id === 'rfCat') fillSubs(); update(); });
  $('#recForm').addEventListener('input', update);

  // Apertura diretta (?view=recurring): l'avvio di app.js può finire prima che questo file sia caricato.
  if ($('#view-recurring').classList.contains('active')) renderList();

  return { renderList, openForm, openPlan };
})();

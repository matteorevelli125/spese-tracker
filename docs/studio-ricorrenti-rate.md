# Ricorrenti a rate: studio di fattibilità e piano

Stato: **approvato** il 05/12/2026 (decisioni in §8), in sviluppo sul branch `ricorrenti-rate`. Mockup: [docs/mockup/ricorrenti-rate.html](mockup/ricorrenti-rate.html).

## 1. Cosa si vuole

Oggi una ricorrente ha un nome, un importo, una frequenza (mensile o annuale) e una prima scadenza. Poi va avanti **per sempre**.

Si vuole poter dire anche **quando finisce** e **in quante rate** è divisa. Esempi:

| Caso | Come lo si inserisce |
|---|---|
| Finanziamento auto: 36 rate da 250 € dal 15/01/2027 | Prima rata 15/01/2027 · Mensile · **36 rate** · 250 € a rata |
| Corso d'inglese: 600 € in 6 rate mensili | Prima rata · Mensile · **6 rate** · **600 € totali** → 100 € a rata |
| Palestra fino a giugno | Prima rata · Mensile · **fino al 30/06/2027** → l'app conta le rate |
| Netflix | come oggi: **senza fine** |

## 2. Come funziona oggi (codice)

- Store `recurring` (IndexedDB), record `{ id, name, amount, type, cat, sub, freq, nextDue }`.
- `applyRecurring()` in `app.js` gira all'avvio: per ogni ricorrente inserisce un movimento per ogni scadenza `≤ oggi`, poi sposta `nextDue` in avanti. I movimenti creati sono normali, con nota `Ricorrente: <nome>`.
- La pagina **Altro › Spese ricorrenti** ha una lista (solo "Elimina") e un form in fondo. Non si può modificare una ricorrente.
- `Sanitize.recurring()` all'import tiene solo i campi noti: un campo nuovo, oggi, verrebbe perso.
- Le metriche leggono solo i **movimenti** (`expenses`). Lo store `recurring` non entra in nessun numero delle Statistiche: la card "Ricorrente / mese" usa le categorie fisse (`isFixed`), non questo store.

### Difetto trovato per strada

Il giorno del mese "scivola". Una ricorrente al 31 viene messa al 30 aprile o al 28 febbraio; se l'app viene aperta in quel mese, `nextDue` salvato diventa il 28 e da lì in poi resta al 28. Per i nuovi piani a rate il problema sparisce, perché la data di ogni rata si calcola dalla prima (vedi §4). Per le ricorrenti esistenti si lascia il comportamento attuale, per non toccare i dati (vedi domanda D4).

## 3. Verdetto

**Fattibile, rischio basso, una sola PR.**

| Vincolo di AGENTS.md | Esito |
|---|---|
| Numeri identici | ✅ Le metriche non cambiano: i movimenti generati sono normali record con `amount`. Le ricorrenti esistenti non hanno i campi nuovi e si comportano come oggi. |
| DB solo per aggiunta | ✅ **Nessun cambio di `DB_VERSION`**, nessuno store o indice nuovo. Si aggiungono solo campi facoltativi ai record di `recurring`. |
| Import v1/v2 | ✅ I vecchi JSON non hanno i campi nuovi: si importano come prima. `Sanitize.recurring()` impara a tenere i campi nuovi se presenti e validi. |
| `amount` = mia quota | ✅ Le rate sono spese mie (RF-W12: le ricorrenti non hanno split). |
| Ritorno indietro | ⚠️ Una versione vecchia ignora i campi nuovi: un piano a rate tornerebbe "senza fine". Mitigazione in §6. |

Dimensione stimata: ~150 righe di logica pura con test, ~250 righe di interfaccia, ~30 di CSS.

## 4. Modello dei dati

Campi **nuovi e facoltativi** nel record `recurring` (un record senza questi campi resta una ricorrente "senza fine", identica a oggi):

| Campo | Tipo | Significato |
|---|---|---|
| `start` | `AAAA-MM-GG` | Data della **prima rata**. Non cambia mai. Le date delle rate si calcolano da qui: rata *i* = `start` + *i* periodi, col giorno ridotto a fine mese solo per quel mese (niente scivolamento). |
| `count` | intero ≥ 1 | **Numero totale di rate**. Se c'è, il piano è a termine. |
| `done` | intero ≥ 0 | Rate **già inserite** in Movimenti (o segnate come già pagate). Il piano è concluso quando `done = count`. |
| `total` | euro | Facoltativo: **importo totale** da dividere. Se c'è, `amount` è la rata "normale" e l'ultima rata assorbe i centesimi di resto. |

Restano invariati `amount` (importo della rata), `freq`, `nextDue`, `type`, `cat`, `sub`, `name`.

Scelte:

- **"Fino al" non si salva come data**: l'app la converte subito in `count` (quante scadenze cadono entro quella data). Un solo campo che decide la fine = nessuna incoerenza tra data e numero di rate.
- **Divisione del totale in centesimi interi** (`Money`): 1.000 € in 3 rate = 333,33 + 333,33 + **333,34**. Il resto va sull'ultima rata, come nei finanziamenti; così le prime rate sono tutte uguali.
- **Nota del movimento**: `Rata 7/36 · Finanziamento auto` per i piani a termine; `Ricorrente: <nome>` resta per quelli senza fine (stesso testo di oggi).
- I movimenti **non** ricevono un campo nuovo (niente `recurringId`): l'avanzamento sta nel piano (`done`). Così `Sanitize.expense()` e l'import dei movimenti non cambiano.

### Logica pura: nuovo file `schedule.js`

Funzioni senza DOM, testate con `node --test` come `money.js` e `ledger.js`:

```js
Schedule.dueDate(start, freq, i)        // data della rata i (0 = prima), fine mese senza deriva
Schedule.countUntil(start, freq, end)   // quante rate cadono entro "end" (per "Fino al")
Schedule.lastDate(plan)                 // data dell'ultima rata
Schedule.rataCents(plan, i)             // importo della rata i in centesimi (resto sull'ultima)
Schedule.due(plan, today)               // rate da inserire ora: [{ i, date, cents }], max 240
Schedule.remainingCents(plan)           // quanto manca da pagare
```

`schedule.js` va aggiunto ai `<script>` di `index.html` (dopo `money.js`) e ad `ASSETS` in `sw.js`.

## 5. Interfaccia (vedi mockup)

1. **Lista** (`Altro › Spese ricorrenti`): sezione *Attive* con, per i piani a rate, la barra di avanzamento "7 di 36" e la data dell'ultima rata. Sopra, un riepilogo "Rate ancora da pagare". Le ricorrenti senza fine si vedono come oggi. I piani conclusi finiscono in una sezione *Concluse* chiusa.
2. **Nuova ricorrente**: il form passa da una card in fondo alla lista a una **pagina propria** (pulsante "+ Nuova ricorrente"), con le righe in stile wizard. Due blocchi nuovi:
   - **Durata**: `Senza fine` · `Fino al` · `N rate`. Con "Fino al" l'app mostra quante rate saranno; con "N rate" mostra la data dell'ultima.
   - **Importo**: `A rata` · `Totale` (solo se la durata non è "Senza fine"). Con il totale mostra l'importo di ogni rata e l'eventuale resto sull'ultima.
   - Un **riepilogo** in fondo ("36 rate da 250,00 € · dal 15/01/2027 al 15/12/2029 · totale 9.000,00 €") prima di salvare.
3. **Prima rata nel passato**: oggi l'app inserisce subito tutte le scadenze arretrate. Per un finanziamento già iniziato questo creerebbe doppioni se le rate sono già registrate a mano. Si chiede: *Inserisci le 9 rate passate* oppure *Le ho già registrate, parti dalla prossima* (che imposta `done = 9`).
4. **Dettaglio del piano** (tap su una voce): avanzamento, pagato e residuo, prossime rate, azioni **Chiudi in anticipo** (porta `count` a `done`: niente più rate) ed **Elimina**. I movimenti già inseriti restano in ogni caso, come oggi.
5. **Movimenti**: la nota della rata è `Rata 7/36 · Finanziamento auto`.

Fuori da questa fase (possibili seguiti): modifica dell'importo di un piano in corso, frequenze bimestrale/trimestrale/semestrale (domanda D2), card "impegni futuri" nelle Statistiche, notifica il giorno prima della rata.

## 6. Rischi e mitigazioni

| Rischio | Mitigazione |
|---|---|
| **Ritorno a una versione vecchia** (es. `rollback-v3`): ignora `count` e continua a inserire rate dopo la fine. | Quando un piano si conclude, `nextDue` diventa `9999-12-31`: anche una versione vecchia non lo farà mai scattare. Per i piani **in corso** il rischio resta, ma riguarda solo il periodo del ritorno indietro; va scritto nel piano di rilascio. |
| Un JSON nuovo importato da una versione vecchia perde `count`/`total`. | Accettabile: la versione vecchia non sa gestire i piani a rate comunque. Documentarlo. |
| Rate arretrate che duplicano movimenti già registrati. | Domanda esplicita al salvataggio (punto 3 di §5). |
| Resto dei centesimi. | Calcolo in centesimi interi in `schedule.js`, con test sui casi 1.000/3, 0,05/2, 1 rata sola. |
| Fine mese (31 → febbraio). | `dueDate` calcola sempre dalla prima rata; test su 31/01 → 28/02 → 31/03 e sugli anni bisestili. |
| Ciclo infinito o enorme all'avvio. | Limite di 240 inserimenti per avvio, come oggi; `count` massimo 600 (50 anni mensili). |

## 7. Piano di lavoro (una PR, branch `ricorrenti-rate`)

| # | Passo | Verifica |
|---|---|---|
| 1 | `schedule.js` con le funzioni di §4 + `tests/schedule.test.js` (fine mese, bisestili, resto centesimi, "Fino al", limite 240). | `node --test` |
| 2 | `Sanitize.recurring()` tiene `start`, `count`, `done`, `total` se validi (`done ≤ count`, `total ≥ amount`); test di andata e ritorno; un record v1 resta identico. | `node --test` (`sanitize.test.js`) |
| 3 | `applyRecurring()`: se il piano ha `count` usa `Schedule.due()`, aggiorna `done` e alla fine `nextDue = 9999-12-31`; altrimenti codice attuale invariato. | Golden test: **0 differenze** (il fixture non ha piani a rate) |
| 4 | Pagina "Nuova ricorrente" con Durata, Importo, riepilogo e domanda sulle rate arretrate. | Browser a 375 px, chiaro e scuro, console pulita |
| 5 | Lista con avanzamento, sezione Concluse, dettaglio con "Chiudi in anticipo" ed "Elimina". | Come sopra + prova a mano: piano da 3 rate con "oggi" spostato in avanti |
| 6 | `index.html` e `sw.js` (nuovo file), testo del menu ("anche a rate, con inizio e fine"), `docs/architettura.md` (campi nuovi di `recurring`). | Offline: l'app si apre senza rete |
| 7 | PR verso `main`, poi rilascio con `./deploy.sh ricorrenti-rate` **solo col tuo via**. | Sito HTTP 200, "Nuova versione pronta" sul telefono |

Non serve lo scenario E2E delle condivise (le ricorrenti non hanno split), né il benchmark (lo store `recurring` ha pochi record).

## 8. Decisioni (05/12/2026)

- **D1 · Resto dei centesimi**: sull'**ultima** rata.
- **D2 · Frequenze**: per ora solo **mensile e annuale**.
- **D3 · Modello**: "prima rata + frequenza + fine (data o N rate)", come il calendario. La frequenza non si ricava da inizio e fine.
- **D4 · Giorno originale**: si salva anche per le ricorrenti esistenti (campo `day`). Per quelle già scivolate (giorno attuale ≥ 28) l'app ricava il giorno originale dai movimenti `Ricorrente: <nome>` già inseriti, prendendo il giorno più alto delle ultime 13 occorrenze; lo fa una volta sola e lo salva.
- **D5 · Entrate a rate**: stesso meccanismo; nel riepilogo della lista le rate da incassare stanno separate da quelle da pagare.

Campi aggiunti in fase di sviluppo, oltre a §4: `day` (giorno del mese originale, 1–31) e `closedAt` (data di chiusura anticipata; il piano resta tra le Concluse con "8 di 10").

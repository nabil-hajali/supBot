# supBot: 50 € sulle memecoin, dall'inizio alla fine

**App per iPhone: https://nabil-hajali.github.io/supBot/** (parte in simulazione, con soldi finti)

Il bot cerca su Solana monete uscite da 1 a 12 ore, scarta quelle sospette e ti dice quando comprare e quando vendere.
**Non ha accesso al tuo wallet**: compri e vendi tu, quindi un errore del bot non può svuotarti il conto.

## Prima di tutto

- Considera i 50 € già spesi. La maggior parte di queste monete finisce vicino a zero, a volte in pochi minuti.
- Nessun filtro riconosce tutte le truffe. Una moneta "pulita" può crollare del 99% prima che tu riesca a vendere.
- I costi pesano: comprare e rivendere allo stesso prezzo ti lascia circa 4,60 € su 5. Devi fare circa +9% solo per andare in pari.
- Le regole sono ragionate, ma nessuno ha dimostrato che guadagnino. La simulazione serve a scoprirlo gratis.

## Dall'iPhone

Ci sono due modi, con le stesse regole:

| | Sito (cartella `docs`) | Bot su server + Telegram |
|---|---|---|
| Come si usa | apri un link | ricevi messaggi su Telegram |
| Quando lavora | solo a pagina aperta e schermo acceso | sempre |
| Costo | gratis | gratis per 90 giorni con la prova di Google Cloud, poi a pagamento |

Il sito ha quattro schede: **In diretta** (posizioni, domande pronte, attività del bot), **Mercati** (memecoin e forex), **Registro**
(operazioni concluse, limiti, requisiti per i soldi veri) e **Cosa impara**. Toccando una moneta o un cambio si aprono le candele con
ingresso, stop loss e take profit. I grafici usano TradingView Lightweight Charts (Apache 2.0, licenza in `docs/`).

**Forex**: solo nel sito e solo in simulazione. Sette coppie di valute con prezzi di Kraken, quattro strategie, operazioni di 15 minuti al massimo.

**Apprendimento**: dopo ogni operazione simulata il sito rigioca lo stesso caso con uscite diverse e da lì in poi usa quella che ha reso di più.
Le situazioni che perdono si evitano quasi sempre. Con i soldi veri un'uscita cambia solo dopo 60 casi e se è in guadagno. Non è una garanzia:
nel primo studio, 12 ore di forex e un'ora di memecoin, nessuna strategia guadagnava.

**Robot**: `node robot.js MINUTI CARTELLA docs/operazioni.json` apre il sito in un browser senza schermo (serve Playwright) e lo lascia operare.
L'app sul telefono legge quel file e mostra operazioni e lezioni.

Per riavviarlo da una sessione nuova: copia `docs/operazioni.json` fuori dalla repo, avvia `node robot.js 118 CARTELLA_DATI COPIA` e, insieme,
`./pubblica.sh COPIA ALTRO_CLONE`. Il robot riparte dal conto e dalle lezioni pubblicate. Prima di fermarsi conclude le operazioni aperte.
Dopo ogni modifica all'app: `pytest`, `node prova_app.js`, poi aumenta `versione` e i `?v=` in `docs/index.html`.

**Robot sempre acceso su un Mac**: apri il Terminale e incolla

    git clone https://github.com/nabil-hajali/supBot.git ~/supBot-robot && bash ~/supBot-robot/robot_mac.sh avvia

Riparte da solo se si ferma e pubblica i risultati ogni 15 minuti. Tieni il Mac in carica, online e col coperchio aperto.
Per controllarlo o spegnerlo: `bash ~/supBot-robot/robot_mac.sh stato` oppure `ferma`.
Da lontano: scrivi `spento` o `acceso` in `comando_robot.txt` su GitHub. Da spento non apre nulla, conclude le operazioni in corso e aspetta.

Usa un robot alla volta: due insieme si sovrascrivono le operazioni.

**Sito**: pubblica la cartella `docs` su un servizio come GitHub Pages, apri il link in Safari, poi Condividi, "Aggiungi alla schermata Home".
Sito e bot tengono conti separati.

**Server**: crea il testo da incollare con `python crea_installatore.py`, metti token e un codice di 6 cifre nelle prime righe di
`installa_server.sh` e usalo come script di avvio di una macchina Debian 12. Poi scrivi il codice al tuo bot su Telegram.
Da lì comandi tutto: `stato`, `report`, `pausa`, `riprendi`, `reale 47.50`, `simulazione`.

Le fasi qui sotto valgono per il bot su computer.

## Fase 1: installazione (10 minuti)

1. Installa Python 3.11 o più recente da python.org. Su Windows spunta "Add Python to PATH".
2. Estrai la cartella, apri il terminale lì dentro e prova:

       python bot.py cerca

   Vedrai le monete del momento e il motivo per cui ognuna è scartata. Su Mac e Linux scrivi `python3`.

## Fase 2: avvisi sul telefono (5 minuti)

    python bot.py telegram

Segui le istruzioni a schermo. Il token resta nel file `segreti.toml` sul tuo computer: non darlo a nessuno.

## Fase 3: simulazione, soldi finti (almeno 7 giorni)

    python bot.py avvia

Lascia il computer acceso e senza sospensione. Il bot usa prezzi veri e 50 € finti, conta i costi e compra o vende
con 45 secondi di ritardo, come faresti tu a mano. Si ferma con Ctrl+C; al riavvio riprende da dove era.
Per vedere come va:

    python bot.py report

## Fase 4: l'esame

`report` controlla cinque condizioni: 40 operazioni chiuse, 7 giorni, guadagno positivo, guadagno positivo anche
togliendo l'operazione migliore, fiducia statistica dell'80%. Se non passa, non mettere soldi veri.
Puoi cambiare le regole in `config.toml`, ma poi cancella `memebot.db` e ricomincia: altrimenti l'esame mescola regole diverse.
Anche un esame superato non garantisce nulla sul futuro.

## Fase 5: i 50 € veri

1. Crea un wallet **nuovo**, solo per questo (per esempio Phantom). Scrivi la frase di recupero su carta. Chi te la chiede è un truffatore.
2. Compra 50 € di SOL su un exchange autorizzato in Europa e mandali al wallet. Tieni sempre un paio di euro in SOL per i costi di rete.
3. In `config.toml` metti in `iniziale_eur` quanto è arrivato davvero.
4. Avvia:

       python bot.py avvia --reale

   Il bot ricorda il modo: per tornare ai soldi finti usa `python bot.py avvia --sim`.
5. All'avviso 🟢 incolla nel wallet l'**indirizzo** (mai il nome: esistono copie), compra 5 € e premi "Comprato".
   Se il prezzo ha superato il limite indicato, premi "Salto".
6. All'avviso 🔴 vendi subito, poi premi "Venduto". Per l'importo esatto scrivi `venduto NUMERO EURO`.

Senza Telegram, conferma da un secondo terminale: `python bot.py comprato 12 5` e `python bot.py venduto 12 6.40`.

## Fase 6: quando finisce

- A 25 € il bot smette di comprare: esperimento chiuso. Non aggiungere altri soldi.
- Dopo 30 giorni guarda `python bot.py report --reale` e decidi. Se hai raddoppiato, ritira i 50 € iniziali.
- Tasse in Italia: dal 2026 sulle plusvalenze cripto si paga in genere il 33%, senza soglia minima, e il wallet va indicato
  nella dichiarazione anche se contiene poco. Le operazioni sono nel file `memebot.db`; per i dettagli chiedi a un CAF.

## Le regole in breve

| | |
|---|---|
| Puntata | 5 €, massimo 3 monete insieme e 8 operazioni al giorno |
| Entrata | filtri superati in due controlli di fila, punteggio almeno 55 |
| Guadagno | metà venduta a +45%, il resto quando scende del 25% dal massimo |
| Perdita | vende a -25%, o se la liquidità cala del 40% |
| Tempo | esce comunque dopo 15 minuti |
| Simulazione | conto finto da 1000 €, fino a 40 operazioni insieme e filtri di mercato più larghi, per fare più operazioni. Puntata e controlli antitruffa restano uguali |
| Freni | stop per oggi a -10 €, stop definitivo a 25 € |

I freni bloccano i nuovi acquisti, non le perdite sulle monete già aperte.

## File

`config.toml` regole · `bot.py` comandi · `motore.py` ciclo · `regole.py` filtri e uscite · `fonti.py` dati di mercato ·
`allena.py` registra il mercato e prova le regole · `robot.js` fa lavorare il sito senza telefono · `robot_mac.sh` lo tiene acceso su un Mac · `pubblica.sh` ne invia le operazioni · `prova_app.js` prova l'app · `archivio.py` storico · `avvisi.py` Telegram · `docs/` sito · `crea_installatore.py` server · `test_*.py` test (facoltativi)

Se cambi `config.toml`, riporta gli stessi numeri nella riga `CFG` di `docs/index.html`: `test_web.py` controlla che coincidano.

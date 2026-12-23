"use strict";
/* Testi dell'app: domande pronte, regole e lezioni. Riceve i dati già calcolati e restituisce HTML. `u` = funzioni di formato di app.js. */
const Voce = (() => {
  const DOMANDE = { perche: "Perché entra o aspetta?", esce: "Quando esce?", impara: "Cosa impara?", rischi: "Rischi", velocita: "Velocità" };
  const num = x => String(Math.round(x * 100) / 100).replace(".", ",").replace("-", "−"), li = v => `<ul>${v.map(x => `<li>${x}</li>`).join("")}</ul>`;
  const tra = (a, b) => `accetto da ${num(a)}% a +${num(b)}%`, mosso = x => `${x < 0 ? "è scesa" : "è salita"} del ${num(Math.abs(Math.round(x)))}%`;
  const intero = x => Math.round(x || 0).toLocaleString("it-IT");
  /* Motivo del rifiuto spiegato con il dato vero. */
  function motivo(no, c, f, u) {
    const ore = c.creata ? (Date.now() / 1000 - c.creata) / 3600 : 0;
    switch (no) {
      case "movimento 5m fuori range": return `${mosso(c.var_5m)} in 5 minuti, ${tra(f.variazione_5m_min, f.variazione_5m_max)}`;
      case "movimento 1h fuori range": return `${mosso(c.var_1h)} in un'ora, ${tra(f.variazione_1h_min, f.variazione_1h_max)}`;
      case "troppo giovane": return `ha ${Math.round(ore * 60)} minuti di vita, ne aspetto almeno ${num(f.eta_min_ore * 60)}`;
      case "troppo vecchia": return `ha ${ore < 48 ? Math.round(ore) + " ore" : Math.round(ore / 24) + " giorni"} di vita, il massimo è ${num(f.eta_max_ore)} ore`;
      case "poca liquidità": return `ha ${intero(c.liquidita)} $ di liquidità, ne servono ${intero(f.liquidita_min_usd)}`;
      case "volumi gonfiati": return "gli scambi sono troppi rispetto alla liquidità: forse sono finti";
      case "capitalizzazione fuori range": return `vale ${u.grande(c.cap)}, accetto da ${u.grande(f.capitalizzazione_min_usd)} a ${u.grande(f.capitalizzazione_max_usd)}`;
      case "liquidità bassa rispetto alla cap": return "la liquidità è poca rispetto al suo valore: uscire costerebbe caro";
      case "pochi scambi": return `ha solo ${c.acquisti_1h + c.vendite_1h} scambi nell'ultima ora`;
      case "quasi solo acquisti": return "quasi nessuno riesce a vendere: può essere una trappola";
      default: return u.esc(no);
    }
  }
  function perche({ monete, regole, cambi, blocco, u }) {
    if (blocco) return `<p>Adesso non apro nulla: ${u.esc(blocco)}.</p>`;
    const buone = monete.filter(e => !e.no.length), no = monete.filter(e => e.no.length).slice(0, 2), attivi = cambi.filter(v => v.segnale && Date.now() / 1000 - v.segnale[2] < 300);
    const righe = buone.slice(0, 1).map(e => `<b>${u.esc(e.c.simbolo)}</b> supera tutti i controlli. Entro se li supera due volte di fila.`)
      .concat(no.map(e => `<b>${u.esc(e.c.simbolo)}</b>: aspetto, ${motivo(e.no[0], e.c, regole.filtri, u)}.`))
      .concat(attivi.slice(0, 1).map(v => `<b>${v.simbolo}</b>: segnale ${v.segnale[1] > 0 ? "al rialzo" : "al ribasso"}, ${Forex.STRATEGIE[v.segnale[0]]}.`));
    if (!attivi.length) righe.push(cambi.some(v => v.prezzo) ? "<b>Forex</b>: nessun segnale negli ultimi 5 minuti." : "<b>Forex</b>: aspetto i prezzi dei cambi.");
    return li(righe);
  }
  function esce({ aperte, u }) {
    if (!aperte.length) return "<p>Non ho posizioni aperte. Ogni operazione nasce già con stop loss, take profit e un massimo di 15 minuti.</p>";
    return li(aperte.slice(0, 4).map(o => { const l = u.livelli(o); return `<b>${u.esc(o.simbolo)}</b>: esco in perdita a ${u.numero(o, l.stop)}${l.obiettivo ? `, in guadagno a ${u.numero(o, l.obiettivo)}` : ""}. Altrimenti chiudo tra ${u.mancano(u.fine(o))}.`; })
      .concat(aperte.length > 4 ? [`E altre ${aperte.length - 4}: toccale nell'elenco per vedere i livelli.`] : []));
  }
  /* Dove doveva fermarsi, dove si è accorto del calo e dove ha venduto davvero. */
  function stop(o, u) {
    const v = p => u.pct(100 * (p / o.prezzo_entrata - 1)), x = R.scomponiStop(o, o.sl, CFG);
    return `Stop a ${v(o.sl)}${o.innesco_prezzo ? `, scattato a ${v(o.innesco_prezzo)}` : ""}, venduta a ${v(o.ultimo_prezzo)}.${x ? ` Previsto ${u.segno(x[0])}, crollo ${u.segno(x[1])}, attesa della vendita ${u.segno(x[2])}.` : ""}`;
  }
  const NOMI = { spinta: "Memecoin in salita", respiro: "Memecoin in pausa dopo una salita", rimbalzo: "Memecoin in ripresa dopo un calo", discesa: "Memecoin in discesa", tendenza: "Forex: segue la tendenza", ritorno: "Forex: rientro dopo un eccesso", rottura: "Forex: rottura di un livello", falsa: "Forex: contro la rottura" };
  const uscitaMeme = n => { const k = { ...CFG.uscita, ...CFG.apprendimento.meme[n] }; return `stop −${num(k.stop_loss_pct)}%, obiettivo +${num(k.obiettivo_pct)}%`; };
  const uscitaFx = n => { const k = CFG.apprendimento.forex[n]; return `stop ${num(k.stop)}×, obiettivo ${num(k.obiettivo)}× il movimento tipico`; };
  const STATI = { prova: ["nulla", "in prova"], incerta: ["oro", "incerta"], evitata: ["giu", "evitata"], buona: ["", "in guadagno"] };
  function impara({ gruppi, u }) {
    const visti = gruppi.filter(g => g.casi), casi = visti.reduce((a, g) => a + g.casi, 0);
    if (!casi) return "<p>Sono all'inizio. Dopo ogni operazione rigioco lo stesso caso con uscite diverse e tengo quella che rende di più.</p>";
    const buone = visti.filter(g => g.stato === "buona"), male = visti.filter(g => g.stato === "evitata"), meglio = visti.toSorted((a, b) => b.media - a.media)[0];
    return `<p>Ho studiato ${casi} ${casi === 1 ? "caso" : "casi"}. ${buone.length ? `Finora guadagna: ${buone.map(g => NOMI[g.nome].toLowerCase()).join(", ")}.` : "Nessuna situazione guadagna ancora in modo affidabile."} ${male.length ? `Evito quasi sempre: ${male.map(g => NOMI[g.nome].toLowerCase()).join(", ")}.` : ""}</p>
      <p>La meno costosa o più redditizia è "${NOMI[meglio.nome].toLowerCase()}": ${u.segno(meglio.media)} di media per operazione.</p>`;
  }
  function rischi({ s, k, veri, u }) {
    return li([`Oggi ho ${s.oggiPnl < 0 ? "perso " + u.euro(-s.oggiPnl) : "chiuso a " + u.segno(s.oggiPnl)}. Mi fermo a −${u.euro(k.perdita_max_giorno_eur)}.`,
      `Ogni operazione impegna ${u.euro(k.puntata_eur)}: è il massimo che può perdere.`,
      "Una memecoin può crollare del 99% in pochi secondi, più in fretta dello stop loss.",
      veri ? "Stai usando soldi veri: compri e vendi tu, io ti avviso solo ad app aperta." : "Nel forex uso la leva: piccoli movimenti contano molto. Per questo resta in simulazione."]);
  }
  const velocita = ({ conteggi }) => li([`Chiedo i prezzi ogni ${CFG.tempi.controllo_posizioni_sec} secondi. Quelli dei cambi sono immediati, quelli delle memecoin possono avere fino a 30 secondi.`,
    `Cerco monete nuove ogni ${CFG.tempi.ricerca_sec} secondi.`,
    `Con le memecoin simulo ${CFG.tempi.ritardo_umano_sec} secondi di ritardo: il tempo che ti serve per confermare nel wallet.`,
    `Oggi: ${conteggi.scansioni} ricerche e ${conteggi.quotazioni.toLocaleString("it-IT")} prezzi letti.`]);
  const risposta = (tema, d) => ({ perche, esce, impara, rischi, velocita })[tema](d);

  function regole(d) {
    const k = d.k, c = CFG.costi, f = d.regole.filtri, fx = CFG.forex;
    return `<h4>Soldi</h4><p>${d.u.euro(k.puntata_eur)} per operazione, fino a ${k.max_posizioni} aperte insieme e ${k.max_operazioni_giorno} al giorno. Mi fermo se in un giorno perdo ${d.u.euro(k.perdita_max_giorno_eur)}.</p>
      <h4>Quando compro una memecoin</h4><p>Deve avere almeno ${num(f.eta_min_ore)} ora di vita, ${d.u.grande(f.liquidita_min_usd)} di liquidità e scambi veri. Poi controllo le truffe: liquidità bloccata, pochi grandi proprietari, nessuna trappola nel contratto. Deve superare tutto due volte di fila.</p>
      <h4>Quando la vendo</h4><p>Allo stop loss, al take profit, se la liquidità scappa o dopo 15 minuti. Lo stop è un avviso, non una garanzia: se il prezzo crolla in pochi secondi si vende molto più in basso, anche a zero. All'inizio lo stop è a −${num(CFG.uscita.stop_loss_pct)}% e a +${num(CFG.uscita.obiettivo_pct)}% vendo metà. In simulazione i livelli cambiano con quello che imparo.</p>
      <h4>Forex</h4><p>${Object.keys(fx.spread_pip).length} coppie di valute, solo in simulazione. Entro al rialzo o al ribasso quando una delle quattro strategie dà un segnale. Impegno ${d.u.euro(fx.margine_eur)} con leva ${fx.leva_principali} a 1, oppure ${fx.leva_altre} a 1 sulle coppie minori: sono i massimi europei per i privati. Il mercato è chiuso nel fine settimana.</p>
      <h4>Costi già contati</h4><p>Memecoin: circa ${num(c.commissione_pct + c.slittamento_pct)}% a ogni passaggio più ${d.u.euro(c.fisso_eur)}. Una moneta deve salire di circa il 9% solo per andare in pari. Forex: la differenza tra prezzo di acquisto e di vendita.</p>
      <h4>Soldi veri</h4><p>Solo memecoin, con filtri più severi. Compri e vendi tu dal wallet: io non lo tocco mai.</p>`;
  }
  function scuola({ gruppi, lezioni, storico, u }) {
    const riga = g => `<li class="moneta regola"><span><b>${NOMI[g.nome]}</b><small>${g.casi ? `${g.casi} ${g.casi === 1 ? "caso" : "casi"}, ${g.fx ? uscitaFx(g.uscita) : uscitaMeme(g.uscita)}` : "ancora nessun caso"}</small></span><span>${g.casi ? `<b class="${g.media < 0 ? "giu" : "su"}">${u.segno(g.media)}</b>` : ""}<span class="pill ${STATI[g.stato][0]}">${STATI[g.stato][1]}</span></span></li>`;
    const box = (t, nota, x) => `<section class="box"><div class="titolo"><h2>${t}</h2><small>${nota}</small></div>${x}</section>`;
    return box("Cosa ha capito finora", "media per operazione", `<p class="muto">Dopo ogni operazione rigioco lo stesso caso con tutte le uscite. Poi uso quella che avrebbe reso di più ed evito le situazioni che perdono.</p><ul>${gruppi.map(riga).join("")}</ul>`)
      + (storico ? box("Prova sul passato", "forex", `<p>${u.esc(storico)}</p>`) : "")
      + box("Ultime lezioni", "", lezioni.length ? `<ul class="diario">${lezioni.slice(0, 20).map(([ts, t]) => `<li><div><svg viewBox="0 0 24 24" aria-hidden="true"><use href="#i-scuola"/></svg><span>${u.esc(t)}</span><time>${u.orario(ts)}</time></div></li>`).join("")}</ul>` : `<div class="vuota">La prima lezione arriva circa 16 minuti dopo la prima operazione.</div>`)
      + `<p class="muto">Imparare dagli errori riduce quelli ripetuti, ma non garantisce guadagni. Con i soldi veri un'uscita cambia solo dopo ${CFG.apprendimento.casi_soldi_veri} casi e se è in guadagno.</p>`;
  }
  return { DOMANDE, NOMI, motivo, stop, risposta, regole, scuola };
})();
if (typeof module !== "undefined") module.exports = { Voce };

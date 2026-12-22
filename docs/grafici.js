"use strict";
/* Grafici: andamento del conto e foglio con le candele. Libreria: TradingView Lightweight Charts (Apache 2.0). */
const Grafici = (() => {
  const L = LightweightCharts, SU = "#3ecf95", GIU = "#ff6b81", FUSO = -new Date().getTimezoneOffset() * 60;
  const TEMPI = [[60, "1 min"], [300, "5 min"], [900, "15 min"], [1800, "30 min"], [3600, "1 ora"]];
  const stile = {
    autoSize: true,
    layout: { background: { color: "transparent" }, attributionLogo: false, textColor: "#9ba8ba", fontSize: 11, fontFamily: "-apple-system, system-ui, sans-serif", panes: { separatorColor: "#242d3a", enableResize: false } },
    grid: { vertLines: { visible: false }, horzLines: { color: "#161d27" } },
    rightPriceScale: { borderVisible: false }, timeScale: { borderVisible: false, timeVisible: true, secondsVisible: false, rightOffset: 3 },
    crosshair: { mode: L.CrosshairMode.Magnet, vertLine: { color: "#5a6b80", labelBackgroundColor: "#243140" }, horzLine: { color: "#5a6b80", labelBackgroundColor: "#243140" } }, localization: { locale: "it-IT" },
    handleScroll: { vertTouchDrag: false },
  };
  let u, conto, linea, base, ultimoConto = "";
  let grafico, serie, volumi, segni, livelli = [], chiave = "", coppia = null, tf = 300, barre = [], carico = 0, scaricate = 0;

  /* ---------- conto ---------- */
  function disegnaConto(storia, adesso, capitale, periodo) {
    const firma = storia.length + "|" + storia[0]?.[0] + "|" + storia.at(-1)?.[0] + "|" + adesso.toFixed(2) + "|" + capitale + "|" + periodo;
    if (firma === ultimoConto) return;
    ultimoConto = firma;
    u.$("vuoto").hidden = storia.length > 1;
    if (!conto) {
      conto = L.createChart(u.$("grande"), { ...stile, handleScroll: false, handleScale: false, grid: { vertLines: { visible: false }, horzLines: { visible: false } }, rightPriceScale: { visible: false }, timeScale: { visible: false, rightOffset: 0 } });
      conto.subscribeCrosshairMove(m => { const v = m.seriesData?.get(linea), e = u.$("punto"); e.hidden = !v; if (v) e.textContent = `${u.tempo(m.time - FUSO)}: ${u.euro(v.value)}`; });
      linea = conto.addSeries(L.BaselineSeries, { topLineColor: SU, topFillColor1: "#3ecf9540", topFillColor2: "#3ecf9508", bottomLineColor: GIU, bottomFillColor1: "#ff6b8108", bottomFillColor2: "#ff6b8140", lineWidth: 2, priceLineVisible: false, lastValueVisible: false,
        priceFormat: { type: "custom", minMove: .01, formatter: u.euro },
        autoscaleInfoProvider: f => { const r = f(); if (r?.priceRange) { r.priceRange.minValue = Math.min(r.priceRange.minValue, r.priceRange.maxValue - 1); r.priceRange.maxValue = Math.max(r.priceRange.maxValue, r.priceRange.minValue + 1.5); } return r; } });
    }
    linea.applyOptions({ baseValue: { type: "price", price: capitale } });
    if (base) linea.removePriceLine(base);
    base = linea.createPriceLine({ price: capitale, color: "#9ba8ba", lineWidth: 1, lineStyle: L.LineStyle.Dashed, axisLabelVisible: false, title: "" });
    const punti = new Map(storia.map(([t, v]) => [Math.round(t) + FUSO, v]));
    if (storia.length > 1) punti.set(Math.round(storia.at(-1)[0]) + FUSO, adesso);
    linea.setData(storia.length > 1 ? [...punti].sort((a, b) => a[0] - b[0]).map(([time, value]) => ({ time, value })) : []);
    conto.timeScale().fitContent();
  }

  /* ---------- candele ---------- */
  function crea() {
    grafico = L.createChart(u.$("candele"), stile);
    serie = grafico.addSeries(L.CandlestickSeries, { upColor: SU, downColor: GIU, borderVisible: false, wickUpColor: SU, wickDownColor: GIU,
      autoscaleInfoProvider: f => { const r = f(), v = livelli.map(l => l.options().price); if (r?.priceRange && v.length) { r.priceRange.minValue = Math.min(r.priceRange.minValue, ...v); r.priceRange.maxValue = Math.max(r.priceRange.maxValue, ...v); } return r; } });
    volumi = grafico.addSeries(L.HistogramSeries, { priceFormat: { type: "custom", minMove: 1, formatter: x => u.grande(x).replace(" $", "") }, priceLineVisible: false, lastValueVisible: false }, 1);
    grafico.panes()[0].setStretchFactor(4); grafico.panes()[1].setStretchFactor(1);
    volumi.priceScale().applyOptions({ scaleMargins: { top: .25, bottom: 0 } });
    segni = L.createSeriesMarkers(serie, []);
    grafico.subscribeCrosshairMove(m => leggi(m.seriesData?.get(serie), m.seriesData?.get(volumi), m.time));
  }
  function leggi(b, v, t) {
    b ??= barre.at(-1); if (!b) { u.$("lettura").textContent = ""; return; }
    const vol = v?.value ?? b.volume, voci = [["Apertura", b.open], ["Massimo", b.high], ["Minimo", b.low], ["Chiusura", b.close]];
    u.$("lettura").innerHTML = voci.map(([t, x]) => `<span><small>${t}</small>${num(x)}</span>`).join("") + `<small class="muto" style="grid-column:1/-1">${u.tempo((t ?? b.time) - FUSO)}${vol ? `, volume ${u.grande(vol)}` : ""}</small>`;
  }
  const num = x => u.numero(coppia ? u.dettagli(coppia).c : {}, x);
  const stato = t => { u.$("cstato").textContent = t; u.$("cstato").hidden = !t; };
  async function carica(silenzioso) {
    const giro = ++carico, c = u.dettagli(coppia).c, nuova = coppia + "|" + tf;
    if (!silenzioso) { barre = []; serie.setData([]); volumi.setData([]); segni.setMarkers([]); leggi(); stato("Carico le candele…"); }
    for (let i = 0; i < 6; i++) {
      const righe = await u.candele(c, tf);
      if (giro !== carico || !coppia) return;
      if (righe) {
        scaricate = Date.now();
        const m = new Map(righe.map(([t, o, h, l, k, v]) => [t + FUSO, { time: t + FUSO, open: o, high: h, low: l, close: k, volume: v }]));
        barre = [...m.values()].sort((a, b) => a.time - b.time);
        if (!barre.length) return stato("Per questa moneta non ci sono ancora candele.");
        const passo = 10 ** (Math.floor(Math.log10(barre.at(-1).close || 1e-9)) - 4);
        serie.applyOptions({ priceFormat: { type: "custom", minMove: passo, formatter: x => x > passo / 2 ? num(x) : "0" } });
        serie.setData(barre);
        volumi.setData(barre.map(b => ({ time: b.time, value: b.volume, color: (b.close < b.open ? GIU : SU) + "80" })));
        stato("");
        if (chiave !== nuova) { chiave = nuova; grafico.timeScale().setVisibleLogicalRange({ from: Math.max(-2, barre.length - 60), to: barre.length + 3 }); }
        aggiorna(); posizione(); leggi();
        return;
      }
      if (silenzioso) { scaricate = Date.now(); return; }
      stato("La fonte delle candele è occupata, riprovo…");
      await new Promise(r => setTimeout(r, 6000));
      if (giro !== carico || !coppia) return;
    }
    stato("Candele non disponibili adesso. Riprova tra un minuto o apri DexScreener.");
  }
  /* Ingresso, limiti e vendite della tua operazione disegnati sul grafico. */
  function posizione() {
    const { op } = u.dettagli(coppia), k = CFG.uscita;
    livelli.forEach(l => serie.removePriceLine(l)); livelli = [];
    const riga = (price, title, color, lineStyle = L.LineStyle.Dashed) => livelli.push(serie.createPriceLine({ price, title, color, lineStyle, lineWidth: 1, axisLabelVisible: true }));
    if (op?.stato === "segnale") riga(op.segnale_prezzo * (1 + k.rincorsa_max_pct / 100), "Non oltre", "#f1f5fb");
    if (op?.stato === "aperta") {
      riga(op.prezzo_entrata, "Ingresso", "#f1f5fb", L.LineStyle.Solid);
      const l = u.livelli(op);
      riga(l.stop, l.mobile ? "Stop mobile" : "Stop loss", GIU);
      if (l.obiettivo) riga(l.obiettivo, "Take profit", SU);
    }
    const barra = t => barre.findLast(b => b.time <= t + FUSO)?.time, m = [];
    if (op?.aperta_ts && barra(op.aperta_ts)) m.push({ time: barra(op.aperta_ts), position: "belowBar", shape: "arrowUp", color: "#f1f5fb", text: op.direzione < 0 ? "Vendi" : "Compra" });
    for (const [t] of op?.vendite || []) if (barra(t)) m.push({ time: barra(t), position: "aboveBar", shape: "arrowDown", color: "#ff8a9b", text: "Chiudi" });
    segni.setMarkers(m);
  }
  function aggiorna() {
    if (!coppia) return;
    const { c, op, controlli } = u.dettagli(coppia);
    if (!c) return;
    const viva = op?.stato === "aperta", utile = viva ? u.valore(op) + op.incassato - op.spesa : op?.stato === "chiusa" ? op.incassato - op.spesa : null;
    u.$("fnome").textContent = c.simbolo;
    u.$("flogo").innerHTML = u.logo(c.simbolo, c.logo);
    const fx = u.forex(c);
    u.$("fsotto").textContent = fx ? "Forex, solo simulazione" : c.creata ? `Solana, da ${u.eta(c)}` : "Solana";
    u.$("fstato").innerHTML = utile === null ? "" : `<b class="${u.verso(utile)}">${u.segno(utile)}</b><span class="muto">${viva ? "in corso" : "chiusa"}</span>`;
    u.$("fop").innerHTML = op && op.stato !== "chiusa" ? `<p class="muto" style="margin-top:12px">${u.descrivi(op)}</p>` + u.soglie(op) : "";
    u.$("fprezzo").textContent = c.prezzo ? num(c.prezzo) + (fx ? "" : " $") : "–";
    u.$("fvar").innerHTML = u.INTERVALLI.map(([sec, t]) => [t, u.variazione(c, sec)]).map(([t, x]) => `<span class="${x == null || Math.abs(x) < .005 ? "" : u.verso(x)}"><small>${t}</small>${x == null ? "–" : (fx ? u.pctCambio : u.pct)(x)}</span>`).join("");
    const tot = c.acquisti_1h + c.vendite_1h, passati = controlli.filter(x => x[2]).length;
    u.$("finfo").innerHTML = fx ? `<h2>Informazioni</h2><ul class="lista"><li><span>Differenza tra acquisto e vendita</span><b>${num(c.spread)}</b></li><li><span>Movimento tipico in 15 minuti</span><b>${c.movimento ? num(c.movimento * c.prezzo) : "–"}</b></li><li><span>Valore mosso con la leva</span><b>${u.euro(c.esposizione)}</b></li></ul>` : (tot ? `<h2>Acquisti e vendite <small>ultima ora</small></h2><div class="forza" aria-hidden="true"><i style="flex:${c.acquisti_1h}"></i><i style="flex:${c.vendite_1h}"></i></div><div class="riga"><span class="su">${c.acquisti_1h} acquisti</span><span class="giu">${c.vendite_1h} vendite</span></div>` : "")
      + (controlli.length ? `<h2>Controlli del bot <small>${passati} su ${controlli.length} superati</small></h2><ul class="lista">${controlli.map(([t, x, ok]) => `<li><span class="riga">${u.icona(ok === null ? "attesa" : ok ? "si" : "no")}<span>${t}</span></span><span style="text-align:end" class="${ok === false ? "giu" : ""}">${u.esc(x)}</span></li>`).join("")}</ul>` : "")
      + `<h2>Indirizzo del token</h2><code>${u.esc(c.mint)}</code><div class="tasti"><button class="chiaro" data-copia="${u.esc(c.mint)}">Copia indirizzo</button><a class="b chiaro" target="_blank" rel="noopener noreferrer" href="${u.jupiter(c.mint)}">Apri Jupiter</a><a class="b chiaro" target="_blank" rel="noopener" href="https://dexscreener.com/solana/${encodeURIComponent(coppia)}">Apri DexScreener</a></div>`;
    if (barre.length && c.prezzo) {
      const t = Math.floor(Date.now() / 1000 / tf) * tf + FUSO, b = barre.at(-1);
      if (t > b.time) barre.push({ time: t, open: b.close, high: Math.max(b.close, c.prezzo), low: Math.min(b.close, c.prezzo), close: c.prezzo, volume: 0 });
      else Object.assign(b, { close: c.prezzo, high: Math.max(b.high, c.prezzo), low: Math.min(b.low, c.prezzo) });
      serie.update({ ...barre.at(-1) });
      posizione();
      if (Date.now() - scaricate > 60000) carica(true);
    }
  }
  function apri(p) {
    coppia = p; chiave = "";
    u.$("foglio").showModal(); u.$("foglio").scrollTop = 0;
    if (!grafico) crea();
    livelli.forEach(l => serie.removePriceLine(l)); livelli = []; barre = [];
    const fx = u.forex(u.dettagli(p).c);  // i cambi non hanno volumi
    volumi.applyOptions({ visible: !fx }); grafico.panes()[1]?.setStretchFactor(fx ? .001 : 1);
    aggiorna(); carica();
    u.prezzoAttuale();
  }
  function prepara(utili) {
    u = utili;
    const barraTempi = () => { u.$("tempi").innerHTML = TEMPI.map(([s, t]) => `<button data-tf="${s}" aria-pressed="${s === tf}">${t}</button>`).join(""); };
    barraTempi();
    u.$("tempi").onclick = e => { const b = e.target.closest("[data-tf]"); if (!b || +b.dataset.tf === tf) return; tf = +b.dataset.tf; barraTempi(); carica(); };
    u.$("chiudi").onclick = () => u.$("foglio").close();
    u.$("foglio").addEventListener("close", () => { coppia = null; carico++; });
    u.$("finfo").onclick = async e => { const b = e.target.closest("[data-copia]"); if (b) b.textContent = await u.copia(b.dataset.copia) ? "Copiato" : "Tieni premuto l'indirizzo"; };
  }
  return { prepara, conto: disegnaConto, aggiorna, apri, aperta: () => coppia };
})();

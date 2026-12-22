"use strict";
/* Grafici: andamento del conto e foglio con le candele. Libreria: TradingView Lightweight Charts (Apache 2.0). */
const Grafici = (() => {
  const L = LightweightCharts, SU = "#22a879", GIU = "#f0604a", FUSO = -new Date().getTimezoneOffset() * 60;
  const TEMPI = [[60, "1 min"], [300, "5 min"], [900, "15 min"], [3600, "1 ora"]];
  const stile = {
    autoSize: true,
    layout: { background: { color: "transparent" }, textColor: "#9db5ad", fontSize: 12, fontFamily: "-apple-system, system-ui, sans-serif", panes: { separatorColor: "#1f3b35", enableResize: false } },
    grid: { vertLines: { visible: false }, horzLines: { color: "#18332d" } },
    rightPriceScale: { borderVisible: false }, timeScale: { borderVisible: false, timeVisible: true, secondsVisible: false, rightOffset: 3 },
    crosshair: { mode: L.CrosshairMode.Magnet }, localization: { locale: "it-IT" },
    handleScroll: { vertTouchDrag: false },
  };
  let u, conto, linea, base, ultimoConto = "";
  let grafico, serie, volumi, segni, livelli = [], chiave = "", coppia = null, tf = 300, barre = [], carico = 0, scaricate = 0;

  /* ---------- conto ---------- */
  function disegnaConto(storia, adesso, capitale) {
    const firma = storia.length + "|" + storia[0]?.[0] + "|" + adesso.toFixed(2) + "|" + capitale;
    if (firma === ultimoConto) return;
    ultimoConto = firma;
    u.$("vuoto").hidden = storia.length > 1;
    if (!conto) {
      conto = L.createChart(u.$("grande"), { ...stile, handleScroll: false, handleScale: false, timeScale: { ...stile.timeScale, rightOffset: 0 } });
      linea = conto.addSeries(L.BaselineSeries, { topLineColor: SU, topFillColor1: "#22a87955", topFillColor2: "#22a87908", bottomLineColor: GIU, bottomFillColor1: "#f0604a08", bottomFillColor2: "#f0604a55", lineWidth: 2, priceLineVisible: false,
        priceFormat: { type: "custom", minMove: .01, formatter: u.euro },
        autoscaleInfoProvider: f => { const r = f(); if (r?.priceRange) { r.priceRange.minValue = Math.min(r.priceRange.minValue, r.priceRange.maxValue - 1); r.priceRange.maxValue = Math.max(r.priceRange.maxValue, r.priceRange.minValue + 1.5); } return r; } });
    }
    linea.applyOptions({ baseValue: { type: "price", price: capitale } });
    if (base) linea.removePriceLine(base);
    base = linea.createPriceLine({ price: capitale, color: "#9db5ad", lineWidth: 1, lineStyle: L.LineStyle.Dashed, axisLabelVisible: false, title: "Partenza" });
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
    const vol = v?.value ?? b.volume, quando = u.tempo((t ?? b.time) - FUSO);
    u.$("lettura").textContent = `${quando}: apertura ${u.cifra(b.open)}, massimo ${u.cifra(b.high)}, minimo ${u.cifra(b.low)}, chiusura ${u.cifra(b.close)}${vol ? `, volume ${u.grande(vol)}` : ""}`;
  }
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
        serie.applyOptions({ priceFormat: { type: "custom", minMove: passo, formatter: x => x > passo / 2 ? u.cifra(x) : "0" } });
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
    if (op?.stato === "segnale") riga(op.segnale_prezzo * (1 + k.rincorsa_max_pct / 100), "Non oltre", "#e6f5c8");
    if (op?.stato === "aperta") {
      riga(op.prezzo_entrata, "Ingresso", "#eaf5e4", L.LineStyle.Solid);
      const mobile = op.massimo >= op.prezzo_entrata * (1 + k.trailing_da_pct / 100) ? op.massimo * (1 - k.trailing_pct / 100) : 0, fisso = op.prezzo_entrata * (1 - k.stop_loss_pct / 100);
      riga(Math.max(mobile, fisso), mobile > fisso ? "Stop mobile" : "Stop", GIU);
      if (!op.obiettivo_fatto) riga(op.prezzo_entrata * (1 + k.obiettivo_pct / 100), "Obiettivo", SU);
    }
    const barra = t => barre.findLast(b => b.time <= t + FUSO)?.time, m = [];
    if (op?.aperta_ts && barra(op.aperta_ts)) m.push({ time: barra(op.aperta_ts), position: "belowBar", shape: "arrowUp", color: "#e6f5c8", text: "Compra" });
    for (const [t] of op?.vendite || []) if (barra(t)) m.push({ time: barra(t), position: "aboveBar", shape: "arrowDown", color: "#ff6f59", text: "Vendi" });
    segni.setMarkers(m);
  }
  function aggiorna() {
    if (!coppia) return;
    const { c, op, no, punti } = u.dettagli(coppia);
    if (!c) return;
    u.$("fnome").textContent = c.simbolo;
    u.$("fprezzo").textContent = c.prezzo ? u.prezzo(c.prezzo) : "–";
    u.$("fvar").innerHTML = c.var_1h === undefined ? "" : `<span class="${c.var_1h < 0 ? "giu" : "su"}">${u.pct(c.var_1h)}</span> <span class="muto">nell'ultima ora</span>`;
    const n = [];
    if (op?.stato === "aperta") n.push(["Speso", u.euro(op.spesa)], ["Vale ora circa", u.euro(u.valore(op))]);
    if (op?.stato === "chiusa") n.push(["Speso", u.euro(op.spesa)], ["Risultato", u.segno(op.incassato - op.spesa)]);
    if (c.creata) n.push(["Liquidità", u.grande(c.liquidita)], ["Capitalizzazione", u.grande(c.cap)], ["Volume 1 ora", u.grande(c.vol_1h)], ["Acquisti e vendite 1 ora", `${c.acquisti_1h} / ${c.vendite_1h}`], ["Età", ((Date.now() / 1000 - c.creata) / 3600).toFixed(1).replace(".", ",") + " ore"]);
    const testo = op?.stato === "aperta" ? "Hai questa moneta." : op?.stato === "segnale" ? "Segnale di acquisto attivo: torna su Conto." : op?.stato === "chiusa" ? `Operazione chiusa: ${op.motivo}.`
      : no?.length ? "Il bot la scarta: " + no.join(", ") + "." : no ? `Candidata, punteggio ${punti}.` : "";
    u.$("finfo").innerHTML = `<p>${u.esc(testo)}</p><div class="numeri">${n.map(([a, b]) => `<div><small>${a}</small><b>${u.esc(b)}</b></div>`).join("")}</div><p class="muto">Indirizzo</p><code>${u.esc(c.mint)}</code>
      <div class="tasti"><button class="chiaro" data-copia="${u.esc(c.mint)}">Copia indirizzo</button><a class="b chiaro" target="_blank" rel="noopener" href="https://dexscreener.com/solana/${encodeURIComponent(coppia)}">Apri DexScreener</a></div>`;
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

"use strict";
{
const GT = "https://api.geckoterminal.com/api/v2/networks/solana", DS = "https://api.dexscreener.com", RC = "https://api.rugcheck.xyz/v1";
const QUOTE_OK = new Set(["So11111111111111111111111111111111111111112", "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB"]);
const T = CFG.tempi, PUNTATA = CFG.capitale.puntata_eur, CHIAVE = "memebot1", SPARITA = 600;
const $ = id => document.getElementById(id), ora = () => Date.now() / 1000, dormi = ms => new Promise(r => setTimeout(r, ms));
const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const euro = x => x.toFixed(2).replace(".", ",").replace(/\B(?=(\d{3})+,)/g, ".") + " €", segno = x => (x < 0 ? "−" : "+") + euro(Math.abs(x));
const pct = x => (x < 0 ? "−" : "+") + Math.abs(x).toFixed(0) + "%";
const pctFine = x => Math.abs(x) >= 9.95 ? pct(x) : (x < -.05 ? "−" : x > .05 ? "+" : "") + Math.abs(x).toFixed(1).replace(".", ",") + "%";
const cifra = x => (x >= 1 ? x.toFixed(4) : x.toFixed(Math.min(20, 3 - Math.floor(Math.log10(x > 0 ? x : 1e-9))))).replace(".", ","), prezzo = x => cifra(x) + " $";
const grande = x => (x >= 1e6 ? (x / 1e6).toFixed(2).replace(".", ",") + " mln" : x >= 1e3 ? Math.round(x / 1e3) + " mila" : Math.round(x || 0)) + " $";
const tempo = ts => new Date(ts * 1000).toLocaleString("it-IT", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/* ---------- stato salvato sul telefono ---------- */
const NUOVO = { modo: "sim", capitale: CFG.capitale.iniziale_eur, pausa: false, n: 0, ops: [], osservate: {}, storia: { sim: [], reale: [] } };
let S = structuredClone(NUOVO), salvabile = true;
try { S = { ...S, ...JSON.parse(localStorage.getItem(CHIAVE) || "{}") }; } catch { salvabile = false; }
/* In simulazione valgono anche i valori di "simulazione": conto più grande e filtri di mercato larghi. Con i soldi veri mai. */
const LARGHE = { ...CFG, ...Object.fromEntries(Object.entries(CFG.simulazione).map(([k, v]) => [k, { ...CFG[k], ...v }])) };
const regole = () => S.modo === "sim" ? LARGHE : CFG;
if (S.capSim !== LARGHE.capitale.iniziale_eur) { S.capSim = LARGHE.capitale.iniziale_eur; S.storia.sim = []; }
const salva = () => { try { localStorage.setItem(CHIAVE, JSON.stringify(S)); salvabile = true; } catch { salvabile = false; } };

/* ---------- rete: pausa minima per sito, attese crescenti se rifiuta ---------- */
const PAUSA = { [GT]: 6000, [DS]: 250, [RC]: 1000 }, ultima = {}, fermo = {}, rifiuti = {};
async function prendi(base, coda, pausa = PAUSA[base]) {
  if (Date.now() < (fermo[base] || 0)) return null;
  const quando = Math.max(Date.now(), (ultima[base] || 0) + pausa);
  ultima[base] = quando;
  await dormi(quando - Date.now());
  try {
    const r = await fetch(base + coda, { signal: AbortSignal.timeout(10000) });
    if (!r.ok) throw new Error(r.status);
    const d = await r.json();
    rifiuti[base] = 0;
    return d;
  } catch {
    rifiuti[base] = (rifiuti[base] || 0) + 1;
    if (base === GT || rifiuti[base] > 2) fermo[base] = Date.now() + Math.min(80, 5 * 2 ** rifiuti[base]) * 1000;
    return null;
  }
}

const unici = new Map();
const ricordaUnici = pools => pools.forEach(p => {
  const h = p.attributes.transactions?.h1, m30 = parseFloat(p.attributes.price_change_percentage?.m30);
  if (Number.isFinite(m30)) mezzore.set(p.attributes.address, [ora(), m30]);
  if (h?.unique_traders != null) unici.set(p.attributes.address, [Date.now(), [h.buyers || 0, h.sellers || 0, h.unique_traders]]);
});
let giro = 0;
async function scopri() {
  const m = new Map();
  giro++;
  for (const coda of [`/trending_pools?duration=${giro % 2 ? "1h" : "5m"}&page=1`, `/new_pools?page=${giro % 2 ? 1 : 2}`]) {
    const pools = (await prendi(GT, coda))?.data || [];
    ricordaUnici(pools);
    for (const p of pools) {
      if (coda.startsWith("/new") && p.relationships.dex.data.id === "pump-fun") continue;
      m.set(p.relationships.base_token.data.id.replace("solana_", ""), Date.parse(p.attributes.pool_created_at) / 1000 || 0);
    }
  }
  for (const coda of ["/token-profiles/latest/v1", "/token-boosts/latest/v1"])
    for (const t of (await prendi(DS, coda)) || []) if (t.chainId === "solana" && !m.has(t.tokenAddress)) m.set(t.tokenAddress, 0);
  return m;
}
async function coppiePerMint(mint) {
  const migliori = new Map();
  for (let i = 0; i < mint.length; i += 30)
    for (const p of (await prendi(DS, `/tokens/v1/solana/${mint.slice(i, i + 30).join(",")}`)) || []) {
      const c = R.leggiCoppia(p), v = migliori.get(c.mint);
      if (QUOTE_OK.has(c.quote) && (!v || (c.liquidita || 0) > (v.liquidita || 0))) migliori.set(c.mint, c);
    }
  return migliori;
}
async function traderUnici(coppie) {
  for (const [k, v] of unici) if (v[0] < Date.now() - 300000) unici.delete(k);
  for (let i = 0; i < 2; i++) {
    const mancano = coppie.filter(c => !unici.has(c)).slice(0, 30);
    if (!mancano.length) break;
    if (i) await dormi(11000);
    ricordaUnici((await prendi(GT, `/pools/multi/${mancano.join(",")}`))?.data || []);
  }
}
async function prezzi(coppie) {
  const e = new Map();
  for (let i = 0; i < coppie.length; i += 30) {
    const d = await prendi(DS, `/latest/dex/pairs/solana/${coppie.slice(i, i + 30).join(",")}`);
    if (!d) return null;
    for (const p of d.pairs || []) { const c = R.leggiCoppia(p); e.set(c.coppia, c); campiona(c); }
  }
  return e;
}

/* Ultimi dati e prezzi visti di ogni moneta, per la lista e i grafici. */
const viste = new Map(), tracce = new Map(), mezzore = new Map();
/* Tiene i prezzi degli ultimi 32 minuti: servono per le variazioni a 1 e 30 minuti, che DexScreener non dà. */
function campiona(c) {
  viste.set(c.coppia, c);
  if (!c.prezzo) return;
  const v = tracce.get(c.coppia) || [];
  if (v.length && ora() - v.at(-1)[0] < 4) return;
  v.push([ora(), c.prezzo]);
  while (v[0][0] < ora() - 1920) v.shift();
  tracce.set(c.coppia, v);
}
const INTERVALLI = [[60, "1 min"], [300, "5 min"], [1800, "30 min"], [3600, "1 ora"], [21600, "6 ore"], [86400, "24 ore"]];
function variazione(c, sec) {
  if (sec === 300) return c.var_5m;
  if (sec > 1800) return c[{ 3600: "var_1h", 21600: "var_6h", 86400: "var_24h" }[sec]];
  const prima = tracce.get(c.coppia)?.findLast(x => x[0] <= ora() - sec + 5);
  if (prima && c.prezzo && ora() - prima[0] < sec * 1.2 + 60) return 100 * (c.prezzo / prima[1] - 1);
  const m = mezzore.get(c.coppia);
  return sec === 1800 && m && ora() - m[0] < 300 ? m[1] : null;
}
async function candele(c, tf) {
  if (tf === 1800) {  // la fonte non ha le candele da 30 minuti: unisco quelle da 15
    const v = (await candele(c, 900))?.sort((a, b) => a[0] - b[0]), m = new Map();
    for (const [t, o, h, l, k, q] of v || []) {
      const x = t - t % 1800, b = m.get(x);
      m.set(x, b ? [x, b[1], Math.max(b[2], h), Math.min(b[3], l), k, b[5] + q] : [x, o, h, l, k, q]);
    }
    return v && [...m.values()];
  }
  const [unita, n] = { 60: ["minute", 1], 300: ["minute", 5], 900: ["minute", 15], 3600: ["hour", 1] }[tf];
  const d = await prendi(GT, `/pools/${c.coppia}/ohlcv/${unita}?aggregate=${n}&limit=300&currency=usd&token=${c.mint}`, 1500);
  return d?.data?.attributes?.ohlcv_list || null;
}

/* ---------- conti ---------- */
const valore = o => R.vendi(o.quantita, o.ultimo_prezzo, o.ultima_liquidita, CFG), guadagno = o => o.incassato - o.spesa;
const oggi = ts => new Date(ts * 1000).toDateString() === new Date().toDateString();
const capitale = () => S.modo === "reale" ? S.capitale : LARGHE.capitale.iniziale_eur;
function situazione() {
  const usate = S.ops.filter(o => o.modo === S.modo && ["aperta", "chiusa"].includes(o.stato));
  const aperte = usate.filter(o => o.stato === "aperta"), chiuse = usate.filter(o => o.stato === "chiusa").sort((x, y) => x.chiusa_ts - y.chiusa_ts);
  const cassa = capitale() + usate.reduce((a, o) => a + guadagno(o), 0);
  return { cassa, aperte, chiuse, patrimonio: cassa + aperte.reduce((a, o) => a + valore(o), 0),
    oggiN: usate.filter(o => oggi(o.aperta_ts)).length, oggiPnl: chiuse.filter(o => oggi(o.chiusa_ts)).reduce((a, o) => a + guadagno(o), 0) };
}
function blocco() {
  if (S.pausa) return "in pausa";
  const s = situazione(), n = S.ops.filter(o => o.modo === S.modo && o.stato === "segnale").length;
  return R.blocco(s.cassa - n * PUNTATA, s.patrimonio, s.aperte.length + n, s.oggiN + n, s.oggiPnl, regole());
}
function esame() {
  const c = S.ops.filter(o => o.modo === "sim" && o.stato === "chiusa" && o.valida !== false);
  const giorni = c.length ? (Math.max(...c.map(o => o.chiusa_ts)) - Math.min(...c.map(o => o.aperta_ts))) / 86400 : 0;
  return R.esame(c.map(guadagno), giorni, CFG);
}

/* Un punto al minuto; oltre 1500 punti dirada i più vecchi. */
const fini = { sim: [], reale: [] };  // un punto ogni 5 secondi per l'ultima mezz'ora
function registraConto() {
  const h = S.storia[S.modo], f = fini[S.modo];
  f.push([Math.round(ora()), Math.round(situazione().patrimonio * 100) / 100]);
  while (f[0][0] < ora() - 1860) f.shift();
  if (!h.length) {
    let v = capitale();
    const chiuse = S.ops.filter(o => o.modo === S.modo && o.stato === "chiusa").sort((a, b) => a.chiusa_ts - b.chiusa_ts);
    if (chiuse.length) h.push([Math.min(...chiuse.map(o => o.aperta_ts)), v]);
    for (const o of chiuse) h.push([o.chiusa_ts, v += guadagno(o)]);
  }
  if (h.length && ora() - h.at(-1)[0] < 60) return;
  h.push([Math.round(ora()), Math.round(situazione().patrimonio * 100) / 100]);
  if (h.length > 1500) S.storia[S.modo] = h.filter((_, i) => i > 750 || i % 2 === 0);
}

/* ---------- ricerca ---------- */
const rischi = new Map();
/* Report antitruffa: in simulazione vale 10 minuti, con i soldi veri si rilegge sempre. */
async function rischioDi(mint) {
  const v = rischi.get(mint);
  if (v && S.modo === "sim" && ora() - v[0] < 600) return v[1];
  const rep = await prendi(RC, `/tokens/${mint}/report`);
  if (!rep?.mint) return null;
  rischi.set(mint, [ora(), R.leggiRischio(rep)]);
  return rischi.get(mint)[1];
}
let monete = [], inConferma = new Map(), testoRicerca = "Prima ricerca in corso…", ricercaIn = 0, cercando = false;
async function cerca() {
  const no = blocco();
  if (no) { testoRicerca = `Niente nuovi acquisti: ${no}.`; inConferma.clear(); return; }
  const f = regole().filtri, trovate = await scopri(), t = ora();
  for (const [m, creata] of trovate) if (creata && !S.osservate[m]) S.osservate[m] = creata;
  for (const [m, creata] of Object.entries(S.osservate)) if (creata < t - f.eta_max_ore * 3600) delete S.osservate[m];
  const mature = Object.entries(S.osservate).filter(e => e[1] <= t - f.eta_min_ore * 3600).sort((a, b) => b[1] - a[1]).slice(0, 600).map(e => e[0]);
  const coppie = await coppiePerMint([...new Set([...trovate.keys(), ...mature])]);
  for (const [m, c] of coppie) {
    campiona(c);
    if (t - c.creata > f.eta_min_ore * 3600 && (c.liquidita || 0) < f.liquidita_min_usd / 3) delete S.osservate[m];
    else if (c.creata && !S.osservate[m] && t - c.creata < f.eta_max_ore * 3600) S.osservate[m] = c.creata;
  }
  const esito = [...coppie.values()].map(c => ({ c, no: R.filtriMercato(c, regole(), ora()), punti: null })), buone = esito.filter(e => !e.no.length);
  if (buone.length) await traderUnici(buone.map(e => e.c.coppia));
  for (const e of buone) {
    const rischio = await rischioDi(e.c.mint), trader = unici.get(e.c.coppia)?.[1];
    e.no = R.filtriRischio(rischio, trader, regole());
    if (!e.no.length) { e.punti = R.punteggio(e.c, rischio, trader); if (e.punti < f.punteggio_min) e.no = [`punteggio ${e.punti}`];
      e.valida = !R.filtriMercato(e.c, CFG, ora()).length && e.punti >= CFG.filtri.punteggio_min; }
  }
  const peso = e => e.no.length + e.no.includes("troppo vecchia");
  monete = esito.sort((a, b) => peso(a) - peso(b) || (b.c.liquidita || 0) - (a.c.liquidita || 0));
  const candidate = esito.filter(e => !e.no.length).sort((a, b) => b.punti - a.punti), prima = inConferma;
  inConferma = new Map();
  testoRicerca = esito.length ? `${esito.length} ${esito.length === 1 ? "moneta esaminata" : "monete esaminate"}, ${candidate.length} ${candidate.length === 1 ? "candidata" : "candidate"} alle ${new Date().toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" })}`
    : "Le fonti dei dati non rispondono, riprovo tra poco.";
  const attesa = regole().capitale.riacquisto_ore * 3600;
  for (const { c, punti, valida } of candidate) {
    const gia = S.ops.filter(o => o.modo === S.modo && o.mint === c.mint);
    if (gia.some(o => ["segnale", "aperta"].includes(o.stato) || Math.max(o.chiusa_ts, o.segnale_ts || 0) >= ora() - attesa)) continue;
    if (!prima.has(c.mint)) inConferma.set(c.mint, c.prezzo);
    else if (c.prezzo >= prima.get(c.mint) * .95 && !blocco()) {
      S.ops.push({ id: ++S.n, modo: S.modo, mint: c.mint, coppia: c.coppia, simbolo: c.simbolo, segnale_ts: ora(), segnale_prezzo: c.prezzo, punteggio: punti, valida: valida && !gia.length,
        stato: "segnale", aperta_ts: 0, prezzo_entrata: 0, liquidita_entrata: 0, spesa: 0, quantita: 0, incassato: 0, massimo: 0, obiettivo_fatto: 0,
        ultimo_prezzo: c.prezzo, ultima_liquidita: c.liquidita, visto_ts: ora(), vendita_quota: 0, vendita_motivo: "", vendita_ts: 0, chiusa_ts: 0, motivo: "", vendite: [] });
      suona();
    }
  }
}

/* ---------- posizioni ---------- */
let ultimoOk = ora(), cieco = false;
async function controlla() {
  const vive = S.ops.filter(o => ["segnale", "aperta"].includes(o.stato));
  const nomi = new Set(vive.map(o => o.coppia)), aperto = Grafici.aperta();
  if (aperto) nomi.add(aperto);
  if (sezione === "mercato") for (const e of monete.slice(0, 40)) nomi.add(e.c.coppia);
  if (!vive.length) { ultimoOk = ora(); cieco = false; if (!nomi.size) return; }
  const p = await prezzi([...nomi]);
  if (!p) { cieco = ora() - ultimoOk > 60 && vive.some(o => o.stato === "aperta"); return; }
  ultimoOk = ora(); cieco = false;
  for (const e of monete) e.c = p.get(e.c.coppia) || e.c;
  for (const o of vive) (o.stato === "segnale" ? passoSegnale : o.stato === "aperta" ? passoAperta : () => {})(o, p.get(o.coppia));
}
function passoSegnale(o, c) {
  const attesa = ora() - o.segnale_ts;
  if (attesa > T.scadenza_segnale_sec) { o.stato = "annullata"; o.motivo = "segnale scaduto"; return; }
  if (c?.prezzo) o.ultimo_prezzo = c.prezzo;
  if (o.modo === "reale" || attesa < T.ritardo_umano_sec || !c?.prezzo) return;
  const v = 100 * (c.prezzo / o.segnale_prezzo - 1);
  if (v < -10 || v > CFG.uscita.rincorsa_max_pct) { o.stato = "annullata"; o.motivo = "prezzo già mosso"; return; }
  apri(o, PUNTATA, c);
}
function apri(o, spesa, c) {
  Object.assign(o, { stato: "aperta", motivo: "", aperta_ts: ora(), visto_ts: ora(), spesa, quantita: R.compra(spesa, c.prezzo, c.liquidita, CFG),
    prezzo_entrata: c.prezzo, massimo: c.prezzo, ultimo_prezzo: c.prezzo, liquidita_entrata: c.liquidita || 0, ultima_liquidita: c.liquidita || 0,
    sl: c.prezzo * (1 - CFG.uscita.stop_loss_pct / 100), tp: c.prezzo * (1 + CFG.uscita.obiettivo_pct / 100) });
}
function passoAperta(o, c) {
  let scelta = null;
  if (c?.prezzo) {
    Object.assign(o, { ultimo_prezzo: c.prezzo, ultima_liquidita: c.liquidita || 0, visto_ts: ora(), massimo: Math.max(o.massimo, c.prezzo) });
    scelta = R.decidiUscita(o, c.prezzo, c.liquidita, ora(), CFG);
  } else if (ora() - Math.max(o.visto_ts, avvio) > SPARITA) { o.ultima_liquidita = 0; scelta = [1, "moneta sparita"]; }
  else return;
  if (scelta && scelta[0] > o.vendita_quota) {
    if (!o.vendita_quota) o.vendita_ts = ora();
    [o.vendita_quota, o.vendita_motivo] = scelta;
    delete bozze["v" + o.id];
    suona();
  }
  if (o.modo === "sim" && o.vendita_quota && ora() - o.vendita_ts >= T.ritardo_umano_sec) registraVendita(o, stima(o));
}
const stima = o => R.vendi(o.quantita * (o.vendita_quota || 1), o.ultimo_prezzo, o.ultima_liquidita, CFG);
function registraVendita(o, incasso) {
  const quota = o.vendita_quota || 1, motivo = o.vendita_motivo || "vendita manuale";
  (o.vendite ??= []).push([ora(), quota]);
  o.incassato += incasso; o.quantita *= 1 - quota;
  Object.assign(o, { vendita_quota: 0, vendita_motivo: "", vendita_ts: 0 });
  if (quota < 1) o.obiettivo_fatto = 1;
  else Object.assign(o, { stato: "chiusa", chiusa_ts: ora(), motivo, quantita: 0 });
}

/* ---------- operazioni finte che il bot fa quando l'app è chiusa ---------- */
let lettoAlle = 0;
async function leggiBot() {
  if (Date.now() - lettoAlle < 45000) return;
  lettoAlle = Date.now();
  let d;
  try { d = await (await fetch(`./operazioni.json?t=${lettoAlle}`, { cache: "no-store", signal: AbortSignal.timeout(8000) })).json(); } catch { return; }
  let passate = false;
  for (const f of d.operazioni || []) {
    if (f.aperta_ts < (S.botDa || 0)) continue;  // precedenti all'ultimo "Ricomincia la simulazione"
    const o = S.ops.find(x => x.id === f.id);
    if (o?.definitiva) continue;
    // stessa moneta comprata negli stessi minuti anche dall'app: vale quella dell'app
    if (!o && S.ops.some(x => !x.bot && x.modo === "sim" && x.mint === f.mint && x.aperta_ts && Math.abs(x.aperta_ts - f.aperta_ts) < CFG.uscita.durata_max_ore * 3600)) continue;
    if (f.stato === "chiusa") f.definitiva = true;
    if (!o) S.ops.push(f);
    else if (f.definitiva || (f.obiettivo_fatto && !o.obiettivo_fatto && o.stato === "aperta")) Object.assign(o, f);
    else continue;
    passate = passate || f.definitiva;
  }
  if (passate) { S.storia.sim = []; fini.sim = []; }  // il grafico si ricostruisce con le operazioni appena arrivate
}

/* ---------- suono e schermo ---------- */
let audio = null, blocca = null;
function suona() {
  if (!audio) return;
  [0, .25, .5].forEach(d => { const o = audio.createOscillator(), g = audio.createGain(), t = audio.currentTime + d; o.frequency.value = 880; g.gain.setValueAtTime(.3, t); g.gain.exponentialRampToValueAtTime(.001, t + .2); o.connect(g).connect(audio.destination); o.start(t); o.stop(t + .2); });
}
async function schermo() { try { blocca = await navigator.wakeLock.request("screen"); } catch { blocca = null; } }
$("attiva").onclick = async () => {
  audio ??= new (window.AudioContext || window.webkitAudioContext)();
  audio.resume(); suona(); await schermo();
  $("attiva").lastChild.textContent = blocca ? "Avvisi attivi" : "Suono attivo";
  if (!blocca) chiedi("Schermo", "<p>Questo telefono non mi lascia tenere acceso lo schermo. Mettilo su Mai in Impostazioni, Schermo e luminosità, Blocco automatico.</p>");
};

/* ---------- schermata ---------- */
const bozze = {}, icona = n => `<svg viewBox="0 0 24 24" aria-hidden="true"><use href="#i-${n}"/></svg>`, verso = x => x < 0 ? "giu" : "su";
/* Stop loss, take profit e tempo rimasto di un'operazione, anche solo prevista. */
function soglie(o) {
  const attesa = o.stato === "segnale", k = CFG.uscita, base = attesa ? { ...o, prezzo_entrata: o.ultimo_prezzo, massimo: o.ultimo_prezzo } : o, l = livelli(base), var_ = p => pct(100 * (p / base.prezzo_entrata - 1));
  const q = attesa ? R.compra(PUNTATA, base.prezzo_entrata, o.ultima_liquidita, CFG) : o.quantita, esito = p => R.vendi(q, p, o.ultima_liquidita, CFG) + o.incassato - (attesa ? PUNTATA : o.spesa);
  const parte = k.quota_obiettivo < 1 ? `, vende il ${100 * k.quota_obiettivo}%` : `, circa ${segno(esito(l.obiettivo))}`;
  return `<div class="soglie"><div><small>${l.mobile ? "Stop loss mobile" : "Stop loss"}</small><b>${cifra(l.stop)}</b><small>${var_(l.stop)}, circa ${segno(esito(l.stop))}</small></div>
    <div><small>Take profit</small><b>${l.obiettivo ? cifra(l.obiettivo) : "Raggiunto"}</b><small>${l.obiettivo ? var_(l.obiettivo) + parte : "il resto segue lo stop"}</small></div></div>`
    + (o.stato === "aperta" ? `<div class="conto-rovescia"><span>Chiude al massimo tra</span><b data-fine="${o.aperta_ts + k.durata_max_ore * 3600}">${mancano(o.aperta_ts + k.durata_max_ore * 3600)}</b></div>` : "");
}
const mancano = fine => { const s = Math.max(0, Math.round(fine - ora())); return s ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}` : "in chiusura"; };
setInterval(() => { for (const e of document.querySelectorAll("[data-fine]")) e.textContent = mancano(+e.dataset.fine); }, 1000);
let copiato = 0, urgenti = 0, periodo = 0, ordine = "vicine";
const PERIODI = [[60, "1 min"], [300, "5 min"], [1800, "30 min"], [3600, "1 ora"], [86400, "24 ore"], [604800, "7 gg"], [0, "Tutto"]];
let intervallo = 3600;
const ORDINI = { vicine: ["Più vicine", null], candidate: ["Candidate", null], variazione: ["Variazione", c => variazione(c, intervallo) ?? -1e9], volume: ["Volume", c => c.vol_1h], liquidita: ["Liquidità", c => c.liquidita], eta: ["Più recenti", c => c.creata] };
const BREVI = { "movimento 5m fuori range": "movimento 5 min", "movimento 1h fuori range": "movimento 1 ora", "capitalizzazione fuori range": "capitalizzazione", "liquidità bassa rispetto alla cap": "liquidità bassa", "concentrata in poche mani": "poche mani" };
const breve = t => BREVI[t] || t.replace(/(\d)\.(\d)/, "$1,$2"), voto = x => String(x).replace(".", ",");
const durata = s => s < 3600 ? `${Math.max(1, Math.round(s / 60))} min` : s < 172800 ? `${(s / 3600).toFixed(1).replace(".", ",")} ore` : `${Math.round(s / 86400)} giorni`;
const eta = c => c?.creata ? durata(ora() - c.creata) : "–";
/* Il logo viene dal web: accetto solo quelli di DexScreener. Se manca restano le iniziali. */
const logo = (nome, url) => `<span class="logo">${esc(nome.replace(/[^\p{L}\p{N}]/gu, "").slice(0, 2).toUpperCase() || "?")}${/^https:\/\/cdn\.dexscreener\.com\//.test(url || "") ? `<img src="${esc(url)}" alt="" loading="lazy">` : ""}</span>`;
document.addEventListener("error", e => { if (e.target.matches?.(".logo img")) e.target.remove(); }, true);
/* Stop e obiettivo attuali di una posizione. */
function livelli(o) {
  const k = CFG.uscita, fisso = o.prezzo_entrata * (1 - k.stop_loss_pct / 100), mobile = o.massimo >= o.prezzo_entrata * (1 + k.trailing_da_pct / 100) ? o.massimo * (1 - k.trailing_pct / 100) : 0;
  return { stop: Math.max(fisso, mobile), mobile: mobile > fisso, obiettivo: o.obiettivo_fatto ? 0 : o.prezzo_entrata * (1 + k.obiettivo_pct / 100) };
}
function carta(o) {
  const nome = esc(o.simbolo), veri = o.modo === "reale", logoOp = logo(o.simbolo, viste.get(o.coppia)?.logo), q = o.vendita_quota, manuale = "m" + o.id in bozze;
  const altri = `<button class="chiaro" data-a="grafico" data-id="${o.id}">Grafico</button>` + (veri ? `<button class="chiaro" data-a="copia" data-id="${o.id}">${copiato === o.id ? "Copiato" : "Copia indirizzo"}</button>` : "");
  const campo = (k, v, testo) => `<label for="${k}${o.id}">${testo}</label><input id="${k}${o.id}" inputmode="decimal" autocomplete="off" value="${esc(bozze[k + o.id] ?? v.toFixed(2).replace(".", ","))}">`;
  const dati = v => `<div class="dati">${v.map(([a, b]) => `<span><em>${a}</em>${b}</span>`).join("")}</div>`;
  if (o.stato === "segnale") {
    const resta = Math.max(0, Math.ceil((T.scadenza_segnale_sec - ora() + o.segnale_ts) / 60));
    return `<article class="carta compra"><div class="ordine"><span>Compra ${nome}</span><span>${veri ? `scade tra ${resta} min` : "acquisto simulato in corso"}</span></div>
      <div class="testa">${logoOp}<div><b>${nome}</b><span class="muto">Punteggio ${voto(o.punteggio)} su 100</span></div><div><b>${euro(PUNTATA)}</b><span class="muto">da investire</span></div></div>
      ${dati([["Prezzo", cifra(o.ultimo_prezzo)], ["Limite", cifra(o.segnale_prezzo * (1 + CFG.uscita.rincorsa_max_pct / 100))]])}
      ${soglie(o)}
      ${veri ? `<p class="muto" style="margin-top:12px">Nel wallet incolla questo indirizzo, mai il nome:</p><code>${esc(o.mint)}</code>${campo("c", PUNTATA, "Euro spesi davvero")}` : ""}
      <div class="tasti">${veri ? `<button data-a="comprato" data-id="${o.id}">Ho comprato</button><button class="chiaro" data-a="salto" data-id="${o.id}">Salta</button>` : ""}${altri}</div></article>`;
  }
  const l = livelli(o), utile = valore(o) + guadagno(o), fine = l.obiettivo || Math.max(o.massimo, o.ultimo_prezzo) * 1.02, x = p => (100 * Math.max(0, Math.min(1, (p - l.stop) / (fine - l.stop)))).toFixed(1) + "%";
  return `<article class="carta ${q ? "allarme" : ""}">${q ? `<div class="ordine"><span>Vendi ${q >= 1 ? "tutto" : "il " + 100 * q + "%"}</span><span>${esc(o.vendita_motivo)}</span></div>` : ""}
    <div class="testa">${logoOp}<div><b>${nome}</b><span class="muto">${veri ? "Soldi veri" : o.bot ? "Simulata dal bot" : "Simulata dall'app"}, da ${durata(ora() - o.aperta_ts)}</span></div><div><b class="${verso(utile)}">${segno(utile)}</b><span class="${verso(utile)}">${pct(100 * utile / o.spesa)}</span></div></div>
    <div class="pista" style="--e:${x(o.prezzo_entrata)};--x:${x(o.ultimo_prezzo)}"><u></u><i></i></div>
    <div class="estremi"><span>Stop loss</span><span>${l.obiettivo ? "Take profit" : "Massimo " + cifra(o.massimo)}</span></div>
    ${soglie(o)}
    ${dati([["Ingresso", cifra(o.prezzo_entrata)], ["Ora", cifra(o.ultimo_prezzo)], ["Speso", euro(o.spesa)], ["Valore", euro(valore(o))], ...(o.incassato ? [["Incassato", euro(o.incassato)]] : [])])}
    ${q && !veri ? `<p class="muto" style="margin-top:10px">Vendita simulata in corso.</p>` : ""}${veri && (q || manuale) ? campo("v", stima(o), "Euro incassati davvero") : ""}
    <div class="tasti">${veri ? q || manuale ? `<button data-a="venduto" data-id="${o.id}">Ho venduto</button>` : `<button class="chiaro" data-a="manuale" data-id="${o.id}">Ho già venduto</button>` : ""}${altri}</div></article>`;
}
/* Prezzo da quando l'app è aperta. */
function linea(t) {
  if (!t || t.length < 2) return "<span></span>";
  const passo = Math.max(1, Math.ceil(t.length / 40)), v = t.filter((_, i) => i % passo === 0 || i === t.length - 1).map(x => x[1]);
  const min = Math.min(...v), max = Math.max(...v), y = x => max > min ? 23 - 20 * (x - min) / (max - min) : 13;
  return `<svg viewBox="0 0 56 26" aria-hidden="true"><polyline points="${v.map((x, i) => `${(1 + 54 * i / (v.length - 1)).toFixed(1)},${y(x).toFixed(1)}`).join(" ")}" fill="none" stroke="${v.at(-1) < v[0] ? "#f0604a" : "#22a879"}" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round"/></svg>`;
}
const pillola = x => x == null ? `<span class="pill nulla">–</span>` : `<span class="pill ${verso(x)}">${pctFine(x)}</span>`;
function elencoMonete() {
  const f = ORDINI[ordine][1], v = ordine === "candidate" ? monete.filter(e => !e.no.length) : f ? [...monete].sort((a, b) => (f(b.c) || 0) - (f(a.c) || 0)) : monete;
  return v.slice(0, 40).map(({ c, no, punti }) => `<li><button class="moneta" data-coppia="${esc(c.coppia)}">${logo(c.simbolo, c.logo)}<span><b>${esc(c.simbolo)}</b><small>${no.length ? esc(breve(no[0])) + (no.length > 1 ? `, +${no.length - 1}` : "") : `candidata, punteggio ${voto(punti)}`}</small></span>${linea(tracce.get(c.coppia))}
    <span>${c.prezzo ? cifra(c.prezzo) : "–"}<br>${pillola(variazione(c, intervallo))}</span></button></li>`).join("") || `<li class="vuota">${monete.length ? "Nessuna candidata adesso. È normale: i filtri sono severi." : "Sto cercando le prime monete."}</li>`;
}
function statistiche(chiuse) {
  const g = chiuse.map(guadagno), n = g.length, somma = v => v.reduce((a, x) => a + x, 0), vinte = g.filter(x => x > 0), perse = somma(g.filter(x => x < 0));
  let saldo = 0, picco = 0, calo = 0;
  for (const x of g) { saldo += x; picco = Math.max(picco, saldo); calo = Math.max(calo, picco - saldo); }
  return { g, voci: [["Risultato", n ? segno(somma(g)) : "–", somma(g)], ["Operazioni", n], ["In guadagno", n ? `${(100 * vinte.length / n).toFixed(0)}%` : "–"], ["Media", n ? segno(somma(g) / n) : "–", somma(g)],
    ["Fattore di profitto", vinte.length && perse ? (somma(vinte) / -perse).toFixed(2).replace(".", ",") : "–"], ["Calo massimo", n ? euro(calo) : "–"]] };
}
const griglia = v => v.map(([t, x, s]) => `<div><small>${t}</small><b class="${s ? verso(s) : ""}">${x}</b></div>`).join("");
const metro = (t, testo, quota, allerta) => `<li class="metro" style="--v:${Math.max(0, Math.min(100, 100 * quota)).toFixed(0)}%${allerta ? ";--c:var(--giuf)" : ""}"><span>${t}</span><b>${testo}</b></li>`;
function disegna() {
  const s = situazione(), cap = capitale(), diff = s.patrimonio - cap, k = regole().capitale, investito = s.aperte.reduce((a, o) => a + valore(o), 0);
  $("soldi").textContent = euro(s.patrimonio);
  $("sotto").innerHTML = `<span class="${diff ? verso(diff) : "muto"}">${segno(diff)} (${(diff < 0 ? "−" : "+") + Math.abs(100 * diff / cap).toFixed(1).replace(".", ",")}%)</span> <span class="muto">da ${euro(cap)}${S.modo === "sim" ? ", soldi finti" : ", soldi veri"}</span>`;
  $("cerca").textContent = testoRicerca;
  $("cerca").dataset.stato = S.pausa || blocco() ? "fermo" : /rispondono|Errore/.test(testoRicerca) || cieco ? "guasto" : "ok";
  $("msim").setAttribute("aria-pressed", S.modo === "sim"); $("mreale").setAttribute("aria-pressed", S.modo === "reale");
  $("pausa").innerHTML = S.pausa ? icona("avvia") + "Riprendi" : icona("pausa") + "Pausa";
  $("periodi").innerHTML = PERIODI.map(([v, t]) => `<button data-p="${v}" aria-pressed="${v === periodo}">${t}</button>`).join("");
  const h = S.storia[S.modo];
  const punti = periodo && periodo <= 1800 ? [...h.filter(x => x[0] < (fini[S.modo][0]?.[0] ?? 1e12)), ...fini[S.modo]] : h;
  Grafici.conto(periodo ? punti.filter(x => x[0] >= ora() - periodo) : punti, s.patrimonio, cap, periodo);
  Grafici.aggiorna();
  $("riassunto").innerHTML = griglia([["Disponibile", euro(s.cassa)], ["Investito", euro(investito)], ["Risultato di oggi", segno(s.oggiPnl), s.oggiPnl], ["Operazioni di oggi", s.oggiN]]);
  const guai = !navigator.onLine ? "Sei senza connessione: controlla a mano le posizioni aperte." : cieco ? "Non ricevo prezzi: controlla a mano le posizioni aperte."
    : !salvabile ? "Non riesco a salvare i dati: esci dalla navigazione privata." : "";
  $("avviso").hidden = !guai; $("avviso").textContent = guai;
  const vive = S.ops.filter(o => ["segnale", "aperta"].includes(o.stato)).sort((a, b) => b.vendita_quota - a.vendita_quota || b.segnale_ts - a.segnale_ts);
  if (!$("attive").contains(document.activeElement) || document.activeElement.tagName !== "INPUT")
    $("attive").innerHTML = vive.map(carta).join("") || `<div class="vuota">Nessuna operazione aperta. L'app compra da sola in simulazione quando una moneta supera tutti i filtri per due controlli di fila.</div>`;
  $("nposizioni").textContent = vive.length ? `${vive.length} adesso` : "";
  $("nincorso").textContent = vive.length ? `${vive.length} su ${k.max_posizioni}` : "";
  $("incorso").innerHTML = vive.slice(0, 5).map(o => { const x = valore(o) + guadagno(o); return `<li><button class="moneta" data-vai="operazioni">${logo(o.simbolo, viste.get(o.coppia)?.logo)}<span><b>${esc(o.simbolo)}</b><small>${o.vendita_quota ? "in vendita: " + esc(o.vendita_motivo) : o.stato === "segnale" ? "acquisto in arrivo" : `chiude tra <span data-fine="${o.aperta_ts + CFG.uscita.durata_max_ore * 3600}">${mancano(o.aperta_ts + CFG.uscita.durata_max_ore * 3600)}</span>`}</small></span><span></span>
    <span>${o.stato === "aperta" ? `<b class="${verso(x)}">${segno(x)}</b><span class="${verso(x)}">${pct(100 * x / o.spesa)}</span>` : euro(PUNTATA)}</span></button></li>`; }).join("") || `<li class="vuota">Nessuna operazione aperta adesso.</li>`;
  const q = vive.filter(o => o.modo === "reale" && (o.vendita_quota || o.stato === "segnale")).length, persi = Math.max(0, -s.oggiPnl);
  if (q > urgenti) mostra("operazioni");
  urgenti = q;
  $("quanti").hidden = !q; $("quanti").textContent = q;
  $("limiti").innerHTML = metro("Posizioni aperte", `${s.aperte.length} su ${k.max_posizioni}`, s.aperte.length / k.max_posizioni) + metro("Operazioni di oggi", `${s.oggiN} su ${k.max_operazioni_giorno}`, s.oggiN / k.max_operazioni_giorno)
    + metro("Perdita di oggi", `${euro(persi)} su ${euro(k.perdita_max_giorno_eur)}`, persi / k.perdita_max_giorno_eur, true) + `<li><span>Stop definitivo agli acquisti</span><b>sotto ${euro(k.capitale_minimo_eur)}</b></li>`;
  $("nmonete").textContent = monete.length ? `${monete.length} esaminate` : "";
  $("intervalli").innerHTML = INTERVALLI.map(([v, t]) => `<button data-i="${v}" aria-pressed="${v === intervallo}">${t}</button>`).join("");
  $("ordini").innerHTML = Object.entries(ORDINI).map(([v, [t]]) => `<button data-o="${v}" aria-pressed="${v === ordine}">${t}</button>`).join("");
  $("monete").innerHTML = elencoMonete();
  const st = statistiche(s.chiuse), alto = Math.max(...st.g.map(Math.abs), .01), ult = st.g.slice(-40);
  $("numeri").innerHTML = griglia(st.voci);
  $("perop").innerHTML = ult.length > 1 ? `<h2>Risultato per operazione <small>${ult.length > 39 ? "ultime 40" : "dalla prima all'ultima"}</small></h2><div class="barre" role="img" aria-label="Guadagno o perdita di ogni operazione, valori nello storico">${ult.map(x => `<i class="${verso(x)}" style="--h:${(48 * Math.abs(x) / alto).toFixed(1)}%"></i>`).join("")}</div>` : "";
  const es = esame();
  $("nesame").textContent = `${es.filter(x => x[1]).length} su ${es.length}`;
  $("esame").innerHTML = es.map(([t, ok, v]) => `<li><span class="riga">${icona(ok ? "si" : "attesa")}<span>${t[0].toUpperCase() + t.slice(1)}</span></span><b>${v}</b></li>`).join("");
  $("nconcluse").textContent = st.g.length ? `${st.g.length}, totale ${st.voci[0][1]}` : "";
  $("storico").innerHTML = s.chiuse.slice().reverse().slice(0, 100).map(o => `<li><button class="moneta" data-coppia="${esc(o.coppia)}">${logo(o.simbolo, viste.get(o.coppia)?.logo)}<span><b>${esc(o.simbolo)}</b><small>${esc(o.motivo)}, ${tempo(o.chiusa_ts)}</small></span><span></span><span class="${verso(guadagno(o))}"><b>${segno(guadagno(o))}</b>${pct(100 * guadagno(o) / o.spesa)}</span>
    <em><span>Ingresso ${cifra(o.prezzo_entrata)}</span><span>Uscita ${cifra(o.ultimo_prezzo)}</span>${o.sl ? `<span>Stop loss ${cifra(o.sl)}</span><span>Take profit ${cifra(o.tp)}</span>` : ""}<span>Durata ${durata(o.chiusa_ts - o.aperta_ts)}</span>${o.bot ? "<span>Fatta dal bot</span>" : ""}</em></button></li>`).join("") || `<li class="vuota">Le operazioni concluse compaiono qui.</li>`;
}
/* Tutto ciò che la scheda di una moneta deve mostrare adesso. */
const CONTROLLI = [["Età", eta, ["troppo giovane", "troppo vecchia"]], ["Liquidità", c => grande(c.liquidita), ["poca liquidità", "liquidità bassa rispetto alla cap"]], ["Capitalizzazione", c => grande(c.cap), ["capitalizzazione fuori range"]],
  ["Volume 1 ora", c => grande(c.vol_1h), ["pochi scambi", "volumi gonfiati"]], ["Equilibrio degli scambi", c => `${c.acquisti_1h + c.vendite_1h ? Math.round(100 * c.acquisti_1h / (c.acquisti_1h + c.vendite_1h)) : 0}% acquisti`, ["quasi solo acquisti"]],
  ["Movimento 5 minuti", c => pct(c.var_5m), ["movimento 5m fuori range"]], ["Movimento 1 ora", c => pct(c.var_1h), ["movimento 1h fuori range"]]];
function dettagli(coppia) {
  const o = S.ops.findLast(x => x.coppia === coppia && x.modo === S.modo && x.stato !== "annullata") || null, e = monete.find(x => x.c.coppia === coppia), c = viste.get(coppia) || (o && { coppia, mint: o.mint, simbolo: o.simbolo, prezzo: o.ultimo_prezzo });
  if (!c || c.acquisti_1h === undefined) return { c, op: o, controlli: [] };
  const no = R.filtriMercato(c, regole(), ora()), controlli = CONTROLLI.map(([t, f, v]) => [t, f(c), !v.some(x => no.includes(x))]);
  const note = new Set(CONTROLLI.flatMap(x => x[2])), rischi = e?.no.filter(x => !note.has(x)) || [];
  controlli.push(["Controllo antitruffa", rischi.length ? rischi.map(breve).join(", ") : e && !e.no.length ? `superato, punteggio ${voto(e.punti)}` : "dopo gli altri filtri", rischi.length ? false : e && !e.no.length ? true : null]);
  return { c, op: o, controlli };
}
const apriGrafico = coppia => { if (dettagli(coppia).c) Grafici.apri(coppia); };
$("periodi").onclick = e => { const b = e.target.closest("[data-p]"); if (b) { periodo = +b.dataset.p; disegna(); } };
$("intervalli").onclick = e => { const b = e.target.closest("[data-i]"); if (b) { intervallo = +b.dataset.i; disegna(); } };
$("ordini").onclick = e => { const b = e.target.closest("[data-o]"); if (b) { ordine = b.dataset.o; disegna(); } };

/* ---------- comandi ---------- */
let sezione = "conto";
function mostra(s) {
  sezione = s;
  for (const x of ["conto", "operazioni", "mercato", "risultati"]) $("s-" + x).hidden = x !== s;
  for (const b of document.querySelectorAll("nav [data-s]")) b.dataset.s === s ? b.setAttribute("aria-current", "page") : b.removeAttribute("aria-current");
  scrollTo(0, 0);
}
document.querySelector("nav").onclick = e => { const b = e.target.closest("[data-s]"); if (b) mostra(b.dataset.s); };
document.querySelector("main").addEventListener("click", e => { const b = e.target.closest("[data-coppia],[data-vai]"); if (b) b.dataset.vai ? mostra(b.dataset.vai) : apriGrafico(b.dataset.coppia); });
let conferma = null;
function chiedi(titolo, corpo, si) {
  $("dt").textContent = titolo; $("dc").innerHTML = corpo; conferma = si || null; $("dno").hidden = !si; $("dsi").textContent = si ? "Conferma" : "Ho capito"; $("dlg").showModal();
}
$("dno").onclick = () => $("dlg").close();
$("dsi").onclick = () => { if (!conferma || conferma() !== false) $("dlg").close(); salva(); disegna(); };
const leggiEuro = t => { const v = Number(String(t).trim().replace(",", ".")); return String(t).trim() && Number.isFinite(v) && v >= 0 && v < 1e6 ? v : null; };
const cambia = modo => { S.modo = modo; inConferma.clear(); ricercaIn = 0; };
$("msim").onclick = () => { cambia("sim"); salva(); disegna(); };
$("mreale").onclick = () => {
  if (S.modo === "reale") return;
  const ok = esame().every(r => r[1]);
  chiedi("Passi ai soldi veri?", `<p>${ok ? "La simulazione ha superato l'esame. Non garantisce nulla sul futuro." : "La simulazione non ha superato l'esame: non c'è ancora prova che queste regole guadagnino. Ti consiglio di aspettare."}</p>
    <p>Compri e vendi tu dal wallet. Io seguo le posizioni solo mentre questa pagina è aperta.</p><label for="cap">Euro arrivati nel wallet</label><input id="cap" inputmode="decimal" autocomplete="off" value="${String(S.capitale).replace(".", ",")}">`,
  () => { const v = leggiEuro($("cap").value); if (v === null || v < PUNTATA) { $("cap").focus(); return false; } if (v !== S.capitale) S.storia.reale = []; S.capitale = v; cambia("reale"); });
};
$("pausa").onclick = () => { S.pausa = !S.pausa; ricercaIn = 0; testoRicerca = S.pausa ? "In pausa." : "Ricerca in corso…"; salva(); disegna(); };
$("azzera").onclick = () => chiedi("Ricominci la simulazione?", "<p>Cancello le operazioni finte. Quelle vere restano.</p>", () => { S.ops = S.ops.filter(o => o.modo !== "sim"); S.storia.sim = []; fini.sim = []; S.botDa = ora(); });
$("attive").addEventListener("input", e => { bozze[e.target.id] = e.target.value; });
$("attive").addEventListener("click", async e => {
  const b = e.target.closest("[data-a]"), o = b && S.ops.find(x => x.id === +b.dataset.id);
  if (!o) return;
  const a = b.dataset.a;
  if (a === "grafico") return apriGrafico(o.coppia);
  if (a === "copia") { try { await navigator.clipboard.writeText(o.mint); copiato = o.id; } catch { chiedi("Indirizzo", `<p>Tieni premuto per copiarlo:</p><code>${esc(o.mint)}</code>`); } }
  if (a === "salto" && o.stato === "segnale") { o.stato = "annullata"; o.motivo = "saltata da te"; }
  if (a === "manuale") bozze["m" + o.id] = 1;
  if (a === "comprato" || a === "venduto") {
    const v = leggiEuro($((a === "comprato" ? "c" : "v") + o.id).value);
    if (v === null || (a === "comprato" && !v)) return chiedi("Importo", "<p>Scrivi quanti euro, per esempio 4,85.</p>");
    if (a === "venduto" && o.stato === "aperta") { registraVendita(o, v); delete bozze["v" + o.id]; delete bozze["m" + o.id]; }
    if (a === "comprato") {
      b.disabled = true;
      const c = (await prezzi([o.coppia]))?.get(o.coppia);
      if (!c?.prezzo || !c.liquidita) { b.disabled = false; return chiedi("Prezzo", "<p>Non riesco a leggere il prezzo adesso. Riprova tra qualche secondo.</p>"); }
      if (["segnale", "annullata"].includes(o.stato)) apri(o, v, c);
    }
  }
  salva(); disegna();
});

/* ---------- aggiornamenti: Safari può tenere in memoria la versione vecchia ---------- */
const VERSIONE = +document.querySelector("meta[name=versione]").content;
let pubblicata = VERSIONE, vistaAlle = 0;
$("versione").textContent = `Versione ${VERSIONE}.`;
async function cercaVersione() {
  if (Date.now() - vistaAlle < 600000) return;
  vistaAlle = Date.now();
  try {
    const t = await (await fetch(`./?v=${Date.now()}`, { cache: "no-store" })).text();
    pubblicata = +(t.match(/name="versione" content="(\d+)"/)?.[1] || VERSIONE);
    $("nuova").hidden = pubblicata <= VERSIONE;
  } catch { /* senza rete riprova al prossimo giro */ }
}
$("aggiorna").onclick = () => { salva(); location.replace(`./?v=${pubblicata}`); };

/* ---------- ciclo: posizioni ogni 5 secondi, ricerca ogni 60, solo a pagina visibile ---------- */
let avvio = ora(), occupato = false;
async function battito() {
  if (document.hidden || occupato) return;
  occupato = true;
  cercaVersione();
  await leggiBot();
  try { await controlla(); } catch (e) { console.error(e); }
  occupato = false;
  registraConto(); salva(); disegna();
  if (!cercando && Date.now() >= ricercaIn) {
    cercando = true; ricercaIn = Date.now() + T.ricerca_sec * 1000;
    cerca().catch(e => { console.error(e); testoRicerca = "Errore nella ricerca, riprovo tra poco."; }).finally(() => { cercando = false; salva(); disegna(); });
  }
}
document.addEventListener("visibilitychange", () => { if (!document.hidden) { avvio = ora(); audio?.resume(); if (audio) schermo(); battito(); } });
addEventListener("online", battito); addEventListener("offline", disegna);
const parti = () => {
  Grafici.prepara({ $, esc, euro, segno, pct: pctFine, cifra, prezzo, grande, tempo, candele, dettagli, livelli, soglie, variazione, INTERVALLI, logo, icona, eta, verso, valore, prezzoAttuale: battito, copia: async t => { try { await navigator.clipboard.writeText(t); return true; } catch { return false; } } });
  mostra("conto"); disegna(); battito(); setInterval(battito, T.controllo_posizioni_sec * 1000); };
if (navigator.locks) navigator.locks.request("memebot", { ifAvailable: true }, l => {
  if (!l) { document.querySelector("main").innerHTML = "<h2>Memebot è già aperto in un'altra scheda</h2><p>Chiudi questa oppure l'altra, poi ricarica.</p>"; return; }
  parti(); return new Promise(() => {});
}); else parti();
}

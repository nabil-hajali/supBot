"use strict";
{
const GT = "https://api.geckoterminal.com/api/v2/networks/solana", DS = "https://api.dexscreener.com", RC = "https://api.rugcheck.xyz/v1", KR = "https://api.kraken.com/0/public";
const ROBOT = new URLSearchParams(location.search).has("robot");  // la copia che opera ad app chiusa
const QUOTE_OK = new Set(["So11111111111111111111111111111111111111112", "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB"]);
const T = CFG.tempi, PUNTATA = CFG.capitale.puntata_eur, CHIAVE = "memebot1", SPARITA = 600;
const $ = id => document.getElementById(id), ora = () => Date.now() / 1000, dormi = ms => new Promise(r => setTimeout(r, ms));
const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const euro = x => x.toFixed(2).replace(".", ",").replace(/\B(?=(\d{3})+,)/g, ".") + " €", segno = x => (x < 0 ? "−" : "+") + euro(Math.abs(x));
const pct = x => (x < 0 ? "−" : "+") + Math.abs(x).toFixed(0) + "%";
const pctFine = x => Math.abs(x) >= 9.95 ? pct(x) : (x < -.05 ? "−" : x > .05 ? "+" : "") + Math.abs(x).toFixed(1).replace(".", ",") + "%";
const cifra = x => (x >= 1 ? x.toFixed(4) : x.toFixed(Math.min(20, 3 - Math.floor(Math.log10(x > 0 ? x : 1e-9))))).replace(".", ","), prezzo = x => cifra(x) + " $";
const grande = x => (x >= 1e6 ? (x / 1e6).toFixed(2).replace(".", ",") + " mln" : x >= 1e3 ? Math.round(x / 1e3) + " mila" : Math.round(x || 0)) + " $";
const orario = ts => new Date(ts * 1000).toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" });
const tempo = ts => new Date(ts * 1000).toLocaleString("it-IT", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/* ---------- stato salvato sul telefono ---------- */
const NUOVO = { modo: "sim", capitale: CFG.capitale.iniziale_eur, pausa: false, n: 0, ops: [], osservate: {}, storia: { sim: [], reale: [] },
  scuola: {}, lezioni: [], ripassi: [], diario: [], conteggi: { giorno: "", scansioni: 0, quotazioni: 0 }, tg: null };
let S = structuredClone(NUOVO), salvabile = true;
try { S = { ...S, ...JSON.parse(localStorage.getItem(CHIAVE) || "{}") }; } catch { salvabile = false; }
/* In simulazione valgono anche i valori di "simulazione": conto più grande e filtri di mercato larghi. Con i soldi veri mai. */
const LARGHE = { ...CFG, ...Object.fromEntries(Object.entries(CFG.simulazione).map(([k, v]) => [k, { ...CFG[k], ...v }])) };
const regole = () => S.modo === "sim" ? LARGHE : CFG;
if (S.capSim !== LARGHE.capitale.iniziale_eur) { S.capSim = LARGHE.capitale.iniziale_eur; S.storia.sim = []; }
const salva = () => { try { localStorage.setItem(CHIAVE, JSON.stringify(S)); salvabile = true; } catch { salvabile = false; } };

/* ---------- diario e conteggi ---------- */
let robot = { diario: [], lezioni: [], scuola: {}, storico: "" };  // quello che ha fatto e imparato la copia sempre accesa
function annota(tipo, testo, coppia = "") {
  S.diario.unshift([Math.round(ora()), tipo, testo, coppia]);
  S.diario.length = Math.min(S.diario.length, 150);
}
function conta(cosa, n = 1) {
  const g = new Date().toDateString();
  if (S.conteggi.giorno !== g) S.conteggi = { giorno: g, scansioni: 0, quotazioni: 0 };
  S.conteggi[cosa] += n;
}

/* ---------- rete: pausa minima per sito, attese crescenti se rifiuta ---------- */
const PAUSA = { [GT]: 6000, [DS]: 250, [RC]: 1000, [KR]: 1100 }, ultima = {}, fermo = {}, rifiuti = {};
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
  conta("quotazioni", e.size);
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
  v.push([ora(), c.prezzo, c.liquidita || 0]);
  while (v[0][0] < ora() - 1920) v.shift();
  tracce.set(c.coppia, v);
}
const INTERVALLI = [[60, "1 min"], [300, "5 min"], [1800, "30 min"], [3600, "1 ora"], [21600, "6 ore"], [86400, "24 ore"]];
function variazione(c, sec) {
  if (c.mercato === "forex") {
    const b = cambi.get(c.coppia).b, prima = b.findLast(x => x[0] <= ora() - sec);
    return prima && ora() - prima[0] < sec * 1.5 + 120 ? 100 * (c.prezzo / prima[4] - 1) : null;
  }
  if (sec === 300) return c.var_5m;
  if (sec > 1800) return c[{ 3600: "var_1h", 21600: "var_6h", 86400: "var_24h" }[sec]];
  const prima = tracce.get(c.coppia)?.findLast(x => x[0] <= ora() - sec + 5);
  if (prima && c.prezzo && ora() - prima[0] < sec * 1.2 + 60) return 100 * (c.prezzo / prima[1] - 1);
  const m = mezzore.get(c.coppia);
  return sec === 1800 && m && ora() - m[0] < 300 ? m[1] : null;
}
async function candele(c, tf) {
  if (c.mercato === "forex") return (await storiaCambio(c.codice, tf / 60))?.map(b => [...b, 0]) || null;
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
const forex = o => o.mercato === "forex";
const conUscita = o => forex(o) || !o.uscita ? CFG : Scuola.conUscita(o.uscita);
const valore = o => forex(o) ? (o.stato === "aperta" ? o.spesa + Forex.guadagno(o, o.ultimo_prezzo) : 0) : R.vendi(o.quantita, o.ultimo_prezzo, o.ultima_liquidita, CFG), guadagno = o => o.incassato - o.spesa;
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
  conta("scansioni");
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
  testoRicerca = esito.length ? `${esito.length} ${esito.length === 1 ? "moneta" : "monete"}, ${candidate.length} ${candidate.length === 1 ? "candidata" : "candidate"}, ore ${new Date().toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" })}`
    : "Le fonti dei dati non rispondono, riprovo tra poco.";
  const attesa = regole().capitale.riacquisto_ore * 3600;
  for (const { c, punti, valida } of candidate) {
    const gia = S.ops.filter(o => o.modo === S.modo && o.mint === c.mint);
    if (gia.some(o => ["segnale", "aperta"].includes(o.stato) || Math.max(o.chiusa_ts, o.segnale_ts || 0) >= ora() - attesa)) continue;
    if (!prima.has(c.mint)) { inConferma.set(c.mint, c.prezzo); continue; }
    if (c.prezzo < prima.get(c.mint) * .95 || blocco()) continue;
    const tipo = Scuola.tipo(c), g = gruppo("meme", tipo);
    if (S.modo === "sim" && salta(g)) {
      if (!S.ripassi.some(x => x.coppia === c.coppia)) { S.ripassi.push({ m: "meme", coppia: c.coppia, simbolo: c.simbolo, tipo, da: ora() + T.ritardo_umano_sec }); annota("evita", `Non compro ${c.simbolo}: le monete ${Scuola.TIPI[tipo]} finora hanno perso. La studio soltanto.`, c.coppia); }
      continue;
    }
    S.ops.push({ id: ++S.n, modo: S.modo, mercato: "meme", mint: c.mint, coppia: c.coppia, simbolo: c.simbolo, tipo, uscita: S.modo === "sim" ? g.uscita : uscitaVera(), segnale_ts: ora(), segnale_prezzo: c.prezzo, punteggio: punti, valida: valida && !gia.length,
      stato: "segnale", aperta_ts: 0, prezzo_entrata: 0, liquidita_entrata: 0, spesa: 0, quantita: 0, incassato: 0, massimo: 0, obiettivo_fatto: 0,
      ultimo_prezzo: c.prezzo, ultima_liquidita: c.liquidita, visto_ts: ora(), vendita_quota: 0, vendita_motivo: "", vendita_ts: 0, chiusa_ts: 0, motivo: "", vendite: [] });
    annota("segnale", `Segnale su ${c.simbolo}: ha superato tutti i controlli due volte di fila.`, c.coppia);
    if (S.modo === "reale") telegram(`Compra ${c.simbolo} con ${euro(PUNTATA)}. Indirizzo: ${c.mint}`);
    suona();
  }
}

/* ---------- posizioni ---------- */
let ultimoOk = ora(), cieco = false;
async function controlla() {
  const vive = S.ops.filter(o => !forex(o) && ["segnale", "aperta"].includes(o.stato));
  const nomi = new Set([...vive, ...S.ripassi.filter(x => x.m === "meme")].map(o => o.coppia)), aperto = Grafici.aperta();
  if (aperto && !cambi.has(aperto)) nomi.add(aperto);
  if (["diretta", "mercati"].includes(sezione)) for (const e of monete.slice(0, 40)) nomi.add(e.c.coppia);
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
const dopo = o => o.modo === "sim" ? "" : " (soldi veri)";
function apri(o, spesa, c) {
  Object.assign(o, { stato: "aperta", motivo: "", aperta_ts: ora(), visto_ts: ora(), spesa, quantita: R.compra(spesa, c.prezzo, c.liquidita, CFG),
    prezzo_entrata: c.prezzo, massimo: c.prezzo, ultimo_prezzo: c.prezzo, liquidita_entrata: c.liquidita || 0, ultima_liquidita: c.liquidita || 0 });
  const k = conUscita(o).uscita;
  o.sl = c.prezzo * (1 - k.stop_loss_pct / 100); o.tp = c.prezzo * (1 + k.obiettivo_pct / 100);
  if (!o.bot) S.ripassi.push({ m: "meme", op: o.id, coppia: o.coppia, simbolo: o.simbolo, tipo: o.tipo || "spinta", da: o.aperta_ts, p: c.prezzo, l: c.liquidita || 0 });
  annota("compra", `Comprata ${o.simbolo} con ${euro(spesa)}${dopo(o)}. Stop loss ${pct(-k.stop_loss_pct)}, take profit ${pct(k.obiettivo_pct)}.`, o.coppia);
  if (o.modo === "sim") telegram(`Simulazione: comprata ${o.simbolo} con ${euro(spesa)}`, true);
}
function passoAperta(o, c) {
  let scelta = null;
  if (c?.prezzo) {
    Object.assign(o, { ultimo_prezzo: c.prezzo, ultima_liquidita: c.liquidita || 0, visto_ts: ora(), massimo: Math.max(o.massimo, c.prezzo) });
    scelta = R.decidiUscita(o, c.prezzo, c.liquidita, ora(), conUscita(o));
  } else if (ora() - Math.max(o.visto_ts, avvio) > SPARITA) { o.ultima_liquidita = 0; scelta = [1, "moneta sparita"]; }
  else return;
  if (scelta && scelta[0] > o.vendita_quota) {
    if (!o.vendita_quota) o.vendita_ts = ora();
    [o.vendita_quota, o.vendita_motivo] = scelta;
    Object.assign(o, { innesco_ts: ora(), innesco_prezzo: o.ultimo_prezzo, innesco_liquidita: o.ultima_liquidita });
    delete bozze["v" + o.id];
    if (o.modo === "reale") { annota("vendi", `Vendi ${o.simbolo}: ${scelta[1]}.`, o.coppia); telegram(`Vendi ${scelta[0] >= 1 ? "tutto" : "il " + 100 * scelta[0] + "%"} di ${o.simbolo}: ${scelta[1]}`); }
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
  else { Object.assign(o, { stato: "chiusa", chiusa_ts: ora(), motivo, quantita: 0 }); chiusa(o); }
}
function chiusa(o) {
  if (o.bot) return;  // la racconta già il diario del robot
  const x = guadagno(o);
  annota(x < 0 ? "perdita" : "guadagno", `Chiusa ${o.simbolo}: ${o.motivo}, ${segno(x)}${dopo(o)}.${o.motivo === "stop loss" && o.sl && !forex(o) ? " " + Voce.stop(o, utili) : ""}`, o.coppia);
  if (o.modo === "sim") telegram(`Simulazione: chiusa ${o.simbolo}, ${o.motivo}, ${segno(x)}`, true);
}

/* ---------- forex: prezzi, segnali e posizioni ---------- */
const cambi = new Map(Forex.valute.map(v => [v.coppia, { ...v, b: [], prezzo: 0, movimento: 0, segnale: null }]));
const daKraken = (r, k) => r[k] || r[`Z${k.slice(0, 3)}Z${k.slice(3)}`];
async function storiaCambio(codice, minuti = 1) {
  const d = await prendi(KR, `/OHLC?pair=${codice}&interval=${minuti}`), v = d?.result && daKraken(d.result, codice);
  return v ? v.map(x => [x[0], +x[1], +x[2], +x[3], +x[4]]) : null;
}
let caricando = false, cambiOk = 0;
async function caricaCambi() {
  if (caricando) return;
  caricando = true;
  for (const v of cambi.values()) {
    if (v.b.length && ora() - v.b.at(-1)[0] < 180) continue;
    const b = await storiaCambio(v.codice);
    if (!b?.length) continue;
    v.b = b;
    for (const o of S.ops) if (o.coppia === v.coppia && o.stato === "aperta" && ora() - o.visto_ts > 60) recupera(o, b);
  }
  caricando = false;
}
/* L'app è rimasta chiusa: ripasso i minuti persi, contando prima il lato sfavorevole di ogni candela. */
function recupera(o, b) {
  for (const [ts, a, h, l, c] of b) {
    if (ts < o.visto_ts) continue;
    for (const p of o.direzione > 0 ? [a, l, h, c] : [a, h, l, c]) if (o.stato === "aperta") passoCambio(o, p, ts + 30);
  }
}
async function seguiCambi() {
  if (!Forex.aperto(ora()) && !S.ops.some(o => forex(o) && o.stato === "aperta")) return;
  const d = await prendi(KR, `/Ticker?pair=${Forex.valute.map(v => v.codice).join(",")}`);
  if (!d?.result) return;
  cambiOk = ora(); conta("quotazioni", cambi.size);
  const minuto = Math.floor(ora() / 60) * 60;
  for (const v of cambi.values()) {
    const r = daKraken(d.result, v.codice), p = r && (+r.a[0] + +r.b[0]) / 2;
    if (!p) continue;
    v.prezzo = p; campiona(v);
    for (const o of S.ops) if (o.coppia === v.coppia && o.stato === "aperta") passoCambio(o, p, ora());
    const u = v.b.at(-1);
    if (!u || ora() - u[0] > 180) continue;  // manca la storia recente: prima la ricarico
    if (minuto > u[0]) { v.b.push([minuto, p, p, p, p]); if (v.b.length > 800) v.b.shift(); valutaCambio(v); }
    else { u[2] = Math.max(u[2], p); u[3] = Math.min(u[3], p); u[4] = p; }
  }
  caricaCambi();
}
function passoCambio(o, p, ts) {
  Object.assign(o, { ultimo_prezzo: p, visto_ts: ts, massimo: o.direzione > 0 ? Math.max(o.massimo, p) : Math.min(o.massimo, p) });
  const e = Forex.uscita(o, p, ts);
  if (!e) return;
  o.incassato = o.spesa + Forex.guadagno(o, e[0]);
  Object.assign(o, { stato: "chiusa", chiusa_ts: ts, ultimo_prezzo: e[0], motivo: e[1], vendite: [[ts, 1]] });
  chiusa(o);
}
/* A ogni minuto concluso. I segnali si studiano sempre; se ne apre al massimo uno per coppia di valute. */
function valutaCambio(v) {
  const fatte = v.b.slice(-140, -1);
  v.movimento = Forex.movimento(fatte.map(x => x[4]));
  if (!Forex.aperto(ora()) || S.modo !== "sim" || S.pausa) return;
  const nuovi = Forex.segnali(fatte).filter(([s]) => !S.ripassi.some(x => x.coppia === v.coppia && x.s === s));
  if (!nuovi.length) return;
  const peso = s => { const g = gruppo("fx", s); return g.casi ? g.voto : 0; };
  nuovi.sort((a, b) => peso(b[0]) - peso(a[0]));
  v.segnale = [...nuovi[0], ora()];
  const libera = !blocco() && !S.ops.some(o => o.coppia === v.coppia && o.stato === "aperta" && o.modo === "sim");
  nuovi.forEach(([s, d], i) => {
    const x = { m: "fx", coppia: v.coppia, simbolo: v.simbolo, s, d, mov: v.movimento, da: ora(), p: v.prezzo }, g = gruppo("fx", s);
    S.ripassi.push(x);
    if (i || !libera) return;
    if (salta(g)) return annota("evita", `Non apro ${v.simbolo}: "${Forex.STRATEGIE[s]}" finora ha perso. La studio soltanto.`, v.coppia);
    x.op = ++S.n;
    S.ops.push({ id: x.op, modo: "sim", mercato: "forex", mint: "", coppia: v.coppia, simbolo: v.simbolo, strategia: s, uscita: g.uscita, ...Forex.apri(v, v.prezzo, d, v.movimento, g.uscita), stato: "aperta", segnale_ts: ora(), aperta_ts: ora(), visto_ts: ora(),
      spesa: CFG.forex.margine_eur, incassato: 0, quantita: 1, massimo: v.prezzo, ultimo_prezzo: v.prezzo, obiettivo_fatto: 0, vendita_quota: 0, vendita_motivo: "", chiusa_ts: 0, motivo: "", valida: false, vendite: [] });
    annota("compra", `Aperta ${v.simbolo} ${d > 0 ? "al rialzo" : "al ribasso"}: ${Forex.STRATEGIE[s]}.`, v.coppia);
    telegram(`Simulazione: aperta ${v.simbolo} ${d > 0 ? "al rialzo" : "al ribasso"}`, true);
  });
}

/* ---------- apprendimento: rigioca ogni operazione con tutte le uscite ---------- */
const AP = CFG.apprendimento, USCITE = { meme: Object.keys(AP.meme), fx: Object.keys(AP.forex) };
const impara = k => Scuola.unisci(S.scuola[k], robot.scuola[k]);
function gruppo(m, nome) {
  const leggi = u => impara(`${m}|${nome}|${u}`), base = m === "fx" ? "pari" : Scuola.scegli(u => impara(`meme|*|${u}`), USCITE.meme, "classica");
  const uscita = Scuola.scegli(leggi, USCITE[m], base), a = leggi(uscita), casi = a?.c || 0;
  const stato = !a || a.w < AP.casi_minimi ? "prova" : a.w >= 30 && Scuola.tetto(a) < 0 ? "evitata" : Scuola.voto(a) > 0 ? "buona" : "incerta";
  return { nome, fx: m === "fx", uscita, casi, media: a?.m || 0, voto: Scuola.voto(a), stato };
}
const gruppi = () => [...Object.keys(Scuola.TIPI).map(t => gruppo("meme", t)), ...Object.keys(Forex.STRATEGIE).map(s => gruppo("fx", s))];
/* Una situazione che perde si prova ancora una volta su quattro: il mercato può cambiare. */
const salta = g => g.stato === "evitata" && Math.random() > .25;
function uscitaVera() {
  const leggi = u => impara(`meme|*|${u}`), n = Scuola.scegli(leggi, USCITE.meme, "classica", AP.casi_soldi_veri);
  return Scuola.voto(leggi(n)) > 0 ? n : "classica";
}
function ripassa() {
  S.ripassi = S.ripassi.filter(x => {
    const fino = x.da + CFG.forex.durata_max_min * 60 + (x.m === "fx" ? 20 : T.ritardo_umano_sec + 20);
    if (ora() < fino) return true;
    const t = (tracce.get(x.coppia) || []).filter(y => y[0] >= x.da - 1);
    if (!t.length || t.some((y, i) => y[0] - (i ? t[i - 1][0] : x.da) > 60) || ora() - fino > 300) return false;  // prezzi mancanti: il caso non vale
    const esiti = {};
    if (x.m === "fx") for (const u of USCITE.fx) esiti[u] = Forex.rigioca(t, { ...Forex.apri(Forex.di(x.coppia), x.p, x.d, x.mov, u), aperta_ts: x.da });
    else {
      const [ts, p, l] = x.p ? [x.da, x.p, x.l] : t[0], o = { prezzo_entrata: p, liquidita_entrata: l, aperta_ts: ts, spesa: PUNTATA };
      for (const u of USCITE.meme) esiti[u] = Scuola.rigiocaMeme(t.filter(y => y[0] > ts), o, u);
    }
    if (Object.values(esiti).some(g => g === null)) return !x.p && ora() < fino + 60;
    const nome = x.m === "fx" ? x.s : x.tipo, prima = gruppo(x.m, nome);
    for (const [u, g] of Object.entries(esiti)) { Scuola.nota(S.scuola, `${x.m}|${nome}|${u}`, g); if (x.m === "meme") Scuola.nota(S.scuola, `meme|*|${u}`, g); }
    lezione(x, esiti, prima, gruppo(x.m, nome));
    return false;
  });
}
function lezione(x, esiti, prima, dopo) {
  const migliore = Object.keys(esiti).reduce((a, u) => esiti[u] > esiti[a] ? u : a), o = x.op && S.ops.find(y => y.id === x.op), scrivi = t => { S.lezioni.unshift([Math.round(ora()), t]); S.lezioni.length = Math.min(S.lezioni.length, 60); };
  if (o) scrivi(esiti[migliore] - esiti[o.uscita || "classica"] > .05 ? `${x.simbolo}: con l'uscita "${o.uscita || "classica"}" ${segno(esiti[o.uscita || "classica"])}, con "${migliore}" sarebbe stato ${segno(esiti[migliore])}.` : `${x.simbolo}: l'uscita usata era già la migliore, ${segno(esiti[migliore])}.`);
  const nome = Voce.NOMI[dopo.nome];
  if (prima.uscita !== dopo.uscita) { const t = `${nome}: d'ora in poi uso l'uscita "${dopo.uscita}" invece di "${prima.uscita}".`; scrivi(t); annota("lezione", t); }
  if (prima.stato !== dopo.stato && ["evitata", "buona"].includes(dopo.stato)) { const t = dopo.stato === "buona" ? `${nome}: ora risulta in guadagno.` : `${nome}: perde troppo spesso, da ora la evito quasi sempre.`; scrivi(t); annota("lezione", t); }
}

/* ---------- Telegram: il codice resta su questo telefono ---------- */
const TG = "https://api.telegram.org";
async function tg(codice, metodo, dati = {}) {
  const r = await fetch(`${TG}/bot${codice}/${metodo}`, { method: "POST", body: new URLSearchParams(dati), signal: AbortSignal.timeout(10000) }), d = await r.json();
  if (!d.ok) throw new Error(d.description || r.status);
  return d.result;
}
function telegram(testo, finta = false) { if (S.tg && (!finta || S.tg.finte)) tg(S.tg.codice, "sendMessage", { chat_id: S.tg.chat, text: testo }).catch(() => {}); }

/* ---------- operazioni finte che il bot fa quando l'app è chiusa ---------- */
let lettoAlle = 0;
async function leggiBot() {
  if (ROBOT || Date.now() - lettoAlle < 45000) return;
  lettoAlle = Date.now();
  let d;
  try { d = await (await fetch(`./operazioni.json?t=${Math.floor(lettoAlle / 120000)}`, { cache: "no-cache", signal: AbortSignal.timeout(8000) })).json(); } catch { return; }
  robot = { ...robot, ...Object.fromEntries(["diario", "lezioni", "scuola", "storico"].filter(k => d[k]).map(k => [k, d[k]])) };
  let passate = false;
  for (const f of d.operazioni || []) {
    if (f.aperta_ts < (S.botDa || 0)) continue;  // precedenti all'ultimo "Ricomincia la simulazione"
    f.bot = true;
    const o = S.ops.find(x => x.id === f.id);
    if (o?.definitiva) continue;
    // stessa moneta comprata negli stessi minuti anche dall'app: vale quella dell'app
    if (!o && S.ops.some(x => !x.bot && x.modo === "sim" && x.coppia === f.coppia && x.aperta_ts && Math.abs(x.aperta_ts - f.aperta_ts) < CFG.uscita.durata_max_ore * 3600)) continue;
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
  $("attiva").setAttribute("aria-pressed", "true");
  if (!blocca) chiedi("Schermo", "<p>Questo telefono non mi lascia tenere acceso lo schermo. Mettilo su Mai in Impostazioni, Schermo e luminosità, Blocco automatico.</p>");
};

/* ---------- schermata ---------- */
const bozze = {}, icona = n => `<svg viewBox="0 0 24 24" aria-hidden="true"><use href="#i-${n}"/></svg>`, verso = x => x < 0 ? "giu" : "su";
/* Prezzo con i decimali giusti: i cambi ne hanno 3 o 5, le memecoin dipende. */
const numero = (c, x) => forex(c) ? x.toFixed(Forex.di(c.coppia).decimali).replace(".", ",") : cifra(x);
const fine = o => o.aperta_ts + (forex(o) ? CFG.forex.durata_max_min * 60 : CFG.uscita.durata_max_ore * 3600);
const mancano = t => { const s = Math.max(0, Math.round(t - ora())); return s ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}` : "in chiusura"; };
setInterval(() => { for (const e of document.querySelectorAll("[data-fine]")) e.textContent = mancano(+e.dataset.fine); }, 1000);
/* Stop loss e take profit attuali di una posizione. */
function livelli(o) {
  if (forex(o)) return { stop: o.sl, mobile: false, obiettivo: o.tp };
  const k = conUscita(o).uscita, fisso = o.prezzo_entrata * (1 - k.stop_loss_pct / 100), mobile = o.massimo >= o.prezzo_entrata * (1 + k.trailing_da_pct / 100) ? o.massimo * (1 - k.trailing_pct / 100) : 0;
  return { stop: Math.max(fisso, mobile), mobile: mobile > fisso, obiettivo: o.obiettivo_fatto ? 0 : o.prezzo_entrata * (1 + k.obiettivo_pct / 100) };
}
/* Livelli e risultato in euro se il prezzo ci arriva; vale anche per un segnale non ancora comprato. */
function previsione(o) {
  const attesa = o.stato === "segnale", base = attesa ? { ...o, prezzo_entrata: o.ultimo_prezzo, massimo: o.ultimo_prezzo } : o, l = livelli(base);
  const q = attesa ? R.compra(PUNTATA, base.prezzo_entrata, o.ultima_liquidita, CFG) : o.quantita;
  return { ...l, base, esito: p => forex(o) ? Forex.guadagno(o, p) : R.vendi(q, p, o.ultima_liquidita, CFG) + o.incassato - (attesa ? PUNTATA : o.spesa) };
}
function soglie(o) {
  const l = previsione(o), k = conUscita(o).uscita, var_ = p => forex(o) ? "" : pct(100 * (p / l.base.prezzo_entrata - 1)) + ", ";
  const parte = !forex(o) && k.quota_obiettivo < 1 ? `vende il ${100 * k.quota_obiettivo}%` : l.obiettivo ? segno(l.esito(l.obiettivo)) : "";
  return `<div class="soglie"><div><small>${l.mobile ? "Stop loss mobile" : "Stop loss"}</small><b>${numero(o, l.stop)}</b><small>${var_(l.stop)}${segno(l.esito(l.stop))}</small>${forex(o) ? "" : "<small>non garantito</small>"}</div>
    <div><small>Take profit</small><b>${l.obiettivo ? numero(o, l.obiettivo) : "Raggiunto"}</b><small>${l.obiettivo ? var_(l.obiettivo) + parte : "il resto segue lo stop"}</small></div></div>`
    + (o.stato === "aperta" ? `<div class="conto-rovescia"><span>Chiude al massimo tra</span><b data-fine="${fine(o)}">${mancano(fine(o))}</b></div>` : "");
}
let copiato = 0, urgenti = 0, periodo = 0, ordine = "vicine", intervallo = 300, quale = "meme", filtro = "tutte", domanda = "perche";
const PERIODI = [[60, "1 min"], [300, "5 min"], [1800, "30 min"], [3600, "1 ora"], [86400, "24 ore"], [604800, "7 gg"], [0, "Tutto"]];
const ORDINI = { vicine: ["Più vicine", null], candidate: ["Candidate", null], variazione: ["Variazione", c => variazione(c, intervallo) ?? -1e9], volume: ["Volume", c => c.vol_1h], liquidita: ["Liquidità", c => c.liquidita], eta: ["Più recenti", c => c.creata] };
const BREVI = { "movimento 5m fuori range": "movimento 5 min", "movimento 1h fuori range": "movimento 1 ora", "capitalizzazione fuori range": "capitalizzazione", "liquidità bassa rispetto alla cap": "liquidità bassa", "concentrata in poche mani": "poche mani" };
const breve = t => BREVI[t] || t.replace(/(\d)\.(\d)/, "$1,$2"), voto = x => String(x).replace(".", ",");
const durata = s => s < 3600 ? `${Math.max(1, Math.round(s / 60))} min` : s < 172800 ? `${(s / 3600).toFixed(1).replace(".", ",")} ore` : `${Math.round(s / 86400)} giorni`;
const eta = c => c?.creata ? durata(ora() - c.creata) : "–";
/* Il logo viene dal web: accetto solo quelli di DexScreener. Se manca restano le iniziali. */
const BANDIERE = {
  EUR: `<path fill="#1f4bb8" d="M0 0h24v24H0z"/>${[...Array(12)].map((_, i) => `<circle cx="${(12 + 7 * Math.sin(i * Math.PI / 6)).toFixed(1)}" cy="${(12 - 7 * Math.cos(i * Math.PI / 6)).toFixed(1)}" r="1.1" fill="#ffd54a"/>`).join("")}`,
  USD: `<path fill="#f4f6f9" d="M0 0h24v24H0z"/><path stroke="#d5394b" stroke-width="2.6" d="M0 1.500h24M0 6.700h24M0 11.900h24M0 17.100h24M0 22.300h24"/><path fill="#2a4a94" d="M0 0h12v13H0z"/>`,
  GBP: `<path fill="#23408e" d="M0 0h24v24H0z"/><path stroke="#fff" stroke-width="4.500" d="M0 0l24 24M24 0L0 24"/><path stroke="#fff" stroke-width="8" d="M12 0v24M0 12h24"/><path stroke="#d5394b" stroke-width="4.500" d="M12 0v24M0 12h24"/>`,
  CHF: `<path fill="#d5394b" d="M0 0h24v24H0z"/><path stroke="#fff" stroke-width="4" d="M12 5.500v13M5.500 12h13"/>`,
  CAD: `<path fill="#fff" d="M0 0h24v24H0z"/><path fill="#d5394b" d="M0 0h6v24H0zM18 0h6v24h-6zM12 5l1.500 3 2-.700-.600 4 2-1.300.300 1.500-3.700 3.500h-3l-3.700-3.500.300-1.500 2 1.300-.600-4 2 .700z"/>`,
  AUD: `<path fill="#23408e" d="M0 0h24v24H0z"/><path stroke="#fff" stroke-width="3" d="M0 6h12M6 0v12"/><path stroke="#d5394b" stroke-width="1.600" d="M0 6h12M6 0v12"/><g fill="#fff"><circle cx="6.500" cy="17.500" r="2"/><circle cx="17" cy="5.500" r="1.300"/><circle cx="20" cy="11" r="1.200"/><circle cx="17" cy="19" r="1.400"/></g>`,
};
const bandiera = v => `<svg viewBox="0 0 24 24" aria-hidden="true">${BANDIERE[v] || ""}</svg>`;
const logo = (nome, url) => /^[A-Z]{3}\/[A-Z]{3}$/.test(nome) ? `<span class="coppia">${bandiera(nome.slice(0, 3))}${bandiera(nome.slice(4))}</span>`
  : `<span class="logo">${esc(nome.replace(/[^\p{L}\p{N}]/gu, "").slice(0, 2).toUpperCase() || "?")}${/^https:\/\/cdn\.dexscreener\.com\//.test(url || "") ? `<img src="${esc(url)}" alt="" loading="lazy">` : ""}</span>`;
document.addEventListener("error", e => { if (e.target.matches?.(".logo img")) e.target.remove(); }, true);
const jupiter = mint => `https://jup.ag/tokens/${encodeURIComponent(mint)}`;
const descrivi = o => forex(o) ? `${o.direzione > 0 ? "Al rialzo" : "Al ribasso"}, ${Forex.STRATEGIE[o.strategia]}` : o.tipo ? `Memecoin ${Scuola.TIPI[o.tipo]}` : "Memecoin";

/* Posizione simulata: una scheda compatta con prezzo tra stop loss e take profit. */
function posizione(o) {
  if (o.stato === "segnale") return `<button class="pos" data-coppia="${esc(o.coppia)}"><span class="testa">${logo(o.simbolo, viste.get(o.coppia)?.logo)}<span><b>${esc(o.simbolo)}</b><span class="muto">Acquisto simulato in arrivo</span></span><span><b>${euro(PUNTATA)}</b></span></span></button>`;
  const l = previsione(o), utile = valore(o) + guadagno(o), arrivo = l.obiettivo || Math.max(o.massimo, o.ultimo_prezzo) * 1.02, x = p => (100 * Math.max(0, Math.min(1, (p - l.stop) / (arrivo - l.stop)))).toFixed(1) + "%";
  const sotto = o.vendita_quota ? "In vendita: " + esc(o.vendita_motivo) : `${forex(o) ? (o.direzione > 0 ? "Al rialzo" : "Al ribasso") : "Memecoin"}, chiude tra <span data-fine="${fine(o)}">${mancano(fine(o))}</span>`;
  return `<button class="pos" data-coppia="${esc(o.coppia)}"><span class="testa">${logo(o.simbolo, viste.get(o.coppia)?.logo)}<span><b>${esc(o.simbolo)}</b><span class="muto">${sotto}</span></span><span><b class="${verso(utile)}">${segno(utile)}</b><span class="muto">${pctFine(100 * utile / o.spesa)}</span></span></span>
    <span class="binario"><span>${l.mobile ? "Stop mobile" : "Stop loss"}<br><b>${numero(o, l.stop)}</b></span><span class="pista" style="--e:${x(o.prezzo_entrata)};--x:${x(o.ultimo_prezzo)}"><u></u><i></i></span><span style="text-align:end">Take profit<br><b>${l.obiettivo ? numero(o, l.obiettivo) : "Raggiunto"}</b></span></span></button>`;
}
/* Operazione con soldi veri: qui servono i comandi. */
function carta(o) {
  const nome = esc(o.simbolo), logoOp = logo(o.simbolo, viste.get(o.coppia)?.logo), q = o.vendita_quota, manuale = "m" + o.id in bozze;
  const altri = `<a class="b chiaro" target="_blank" rel="noopener noreferrer" href="${jupiter(o.mint)}">Apri Jupiter</a><button class="chiaro" data-a="copia" data-id="${o.id}">${copiato === o.id ? "Copiato" : "Copia indirizzo"}</button><button class="chiaro" data-a="grafico" data-id="${o.id}">Grafico</button>`;
  const campo = (k, v, testo) => `<label for="${k}${o.id}">${testo}</label><input id="${k}${o.id}" inputmode="decimal" autocomplete="off" value="${esc(bozze[k + o.id] ?? v.toFixed(2).replace(".", ","))}">`;
  const dati = v => `<div class="dati">${v.map(([a, b]) => `<span><em>${a}</em>${b}</span>`).join("")}</div>`;
  if (o.stato === "segnale") {
    const resta = Math.max(0, Math.ceil((T.scadenza_segnale_sec - ora() + o.segnale_ts) / 60));
    return `<article class="carta compra"><div class="ordine"><span>Compra ${nome}</span><span>scade tra ${resta} min</span></div>
      <div class="testa">${logoOp}<div><b>${nome}</b><span class="muto">Punteggio ${voto(o.punteggio)} su 100</span></div><div><b>${euro(PUNTATA)}</b><span class="muto">da investire</span></div></div>
      ${dati([["Prezzo", cifra(o.ultimo_prezzo)], ["Limite", cifra(o.segnale_prezzo * (1 + CFG.uscita.rincorsa_max_pct / 100))]])}
      ${soglie(o)}
      <p class="muto" style="margin-top:12px">Prima di confermare controlla che l'indirizzo sia questo:</p><code>${esc(o.mint)}</code>${campo("c", PUNTATA, "Euro spesi davvero")}
      <div class="tasti"><button data-a="comprato" data-id="${o.id}">Ho comprato</button><button class="chiaro" data-a="salto" data-id="${o.id}">Salta</button>${altri}</div></article>`;
  }
  const utile = valore(o) + guadagno(o);
  return `<article class="carta ${q ? "allarme" : ""}">${q ? `<div class="ordine"><span>Vendi ${q >= 1 ? "tutto" : "il " + 100 * q + "%"}</span><span>${esc(o.vendita_motivo)}</span></div>` : ""}
    <div class="testa">${logoOp}<div><b>${nome}</b><span class="muto">Soldi veri, da ${durata(ora() - o.aperta_ts)}</span></div><div><b class="${verso(utile)}">${segno(utile)}</b><span class="${verso(utile)}">${pct(100 * utile / o.spesa)}</span></div></div>
    ${soglie(o)}
    ${dati([["Ingresso", cifra(o.prezzo_entrata)], ["Ora", cifra(o.ultimo_prezzo)], ["Speso", euro(o.spesa)], ["Valore", euro(valore(o))], ...(o.incassato ? [["Incassato", euro(o.incassato)]] : [])])}
    ${q || manuale ? campo("v", stima(o), "Euro incassati davvero") : ""}
    <div class="tasti">${q || manuale ? `<button data-a="venduto" data-id="${o.id}">Ho venduto</button>` : `<button class="chiaro" data-a="manuale" data-id="${o.id}">Ho già venduto</button>`}${altri}</div></article>`;
}
function linea(t, larga = 56, alta = 26, min, max) {
  if (!t || t.length < 2) return "<span></span>";
  const passo = Math.max(1, Math.ceil(t.length / 60)), v = t.filter((_, i) => i % passo === 0 || i === t.length - 1).map(x => x[1]);
  min ??= Math.min(...v); max ??= Math.max(...v);
  const y = x => max > min ? alta - 3 - (alta - 6) * (x - min) / (max - min) : alta / 2;
  return `<svg viewBox="0 0 ${larga} ${alta}" preserveAspectRatio="none" aria-hidden="true"><polyline points="${v.map((x, i) => `${(1 + (larga - 2) * i / (v.length - 1)).toFixed(1)},${y(x).toFixed(1)}`).join(" ")}" fill="none" stroke="${v.at(-1) < v[0] ? "#ff6b81" : "#3ecf95"}" stroke-width="1.6" vector-effect="non-scaling-stroke" stroke-linejoin="round" stroke-linecap="round"/></svg>`;
}
const pillola = (x, f = pctFine) => { const t = x == null ? "–" : f(x); return `<span class="pill ${/[1-9]/.test(t) ? verso(x) : "nulla"}">${t}</span>`; };
/* I cambi si muovono poco: servono due decimali. */
const pctCambio = x => (x < -.005 ? "−" : x >= .005 ? "+" : "") + Math.abs(x).toFixed(2).replace(".", ",") + "%";
function elencoMonete() {
  if (quale === "forex") return [...cambi.values()].map(v => { const x = variazione(v, intervallo), s = v.segnale && ora() - v.segnale[2] < 900 ? v.segnale : null;
    return `<li><button class="moneta" data-coppia="${v.coppia}">${logo(v.simbolo)}<span><b>${v.simbolo}</b><small>${s ? `segnale ${s[1] > 0 ? "al rialzo" : "al ribasso"} alle ${orario(s[2])}` : v.prezzo ? "nessun segnale" : "aspetto il prezzo"}</small></span>${linea(tracce.get(v.coppia))}<span>${v.prezzo ? numero({ ...v }, v.prezzo) : "–"}<br>${pillola(x, pctCambio)}</span></button></li>`; }).join("");
  const f = ORDINI[ordine][1], v = ordine === "candidate" ? monete.filter(e => !e.no.length) : f ? [...monete].sort((a, b) => (f(b.c) || 0) - (f(a.c) || 0)) : monete;
  return v.slice(0, 40).map(({ c, no, punti }) => `<li><button class="moneta" data-coppia="${esc(c.coppia)}">${logo(c.simbolo, c.logo)}<span><b>${esc(c.simbolo)}</b><small>${no.length ? esc(breve(no[0])) + (no.length > 1 ? `, +${no.length - 1}` : "") : `candidata, punteggio ${voto(punti)}`}</small></span>${linea(tracce.get(c.coppia))}
    <span>${c.prezzo ? cifra(c.prezzo) : "–"}<br>${pillola(variazione(c, intervallo))}</span></button></li>`).join("") || `<li class="vuota">${monete.length ? "Nessuna candidata adesso. È normale: i controlli sono severi." : "Sto cercando le prime monete."}</li>`;
}
/* In primo piano: l'ultima posizione aperta, altrimenti la moneta più vicina a superare i controlli. */
function osservata(aperte) {
  const o = aperte.toSorted((a, b) => b.aperta_ts - a.aperta_ts)[0], e = !o && (monete.find(x => !x.no.length) || monete[0]);
  return o ? { o, c: { ...viste.get(o.coppia), ...o, prezzo: o.ultimo_prezzo } } : e ? { e, c: e.c } : null;
}
function disegnaOsservata(x) {
  if (!x) return `<span class="riga"><span>In cerca</span><span>–</span></span><span class="riga muto"><span>Radar</span><span>aspetto i primi prezzi</span></span>`;
  const { o, c } = x, t = (tracce.get(c.coppia) || []).filter(y => y[0] > ora() - 900), W = Math.max(280, $("osserva").clientWidth), H = 170, l = o?.stato === "aperta" ? livelli(o) : null;
  const righe = l ? [["Take profit", l.obiettivo, "#3ecf95"], ["Ingresso", o.prezzo_entrata, "#9ba8ba"], ["Stop loss", l.stop, "#ff6b81"]].filter(r => r[1]) : [], v = [...t.map(y => y[1]), ...righe.map(r => r[1])];
  const testa = `<span class="riga"><span>${esc(c.simbolo)}</span><span>${c.prezzo ? numero(c, c.prezzo) : "–"}</span></span><span class="riga muto"><span>${o ? descrivi(o) : "Non ancora comprata"}</span>${o ? `<span class="${verso(valore(o) + guadagno(o))}">${segno(valore(o) + guadagno(o))}</span>` : `<span>${pct(c.var_1h || 0)} in un'ora</span>`}</span>`;
  if (t.length < 2) return testa + `<span class="vuota" style="display:block;border:0;padding:50px 0">Raccolgo i prezzi: servono pochi secondi.</span>`;
  const min = Math.min(...v), max = Math.max(...v), y = z => (max > min ? H - 14 - (H - 28) * (z - min) / (max - min) : H / 2).toFixed(1), t0 = t[0][0], tx = z => (W * (z - t0) / Math.max(60, t.at(-1)[0] - t0)).toFixed(1);
  const punti = t.map(z => `${tx(z[0])},${y(z[1])}`).join(" ");
  return testa + `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Prezzo di ${esc(c.simbolo)} negli ultimi minuti"><defs><linearGradient id="sfuma" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#74bbff" stop-opacity=".28"/><stop offset="1" stop-color="#74bbff" stop-opacity="0"/></linearGradient></defs>
    ${[.1, .37, .63, .9].map(k => `<path d="M0 ${H * k}H${W}" stroke="#1b2430"/>`).join("")}
    <polygon points="${tx(t0)},${H} ${punti} ${tx(t.at(-1)[0])},${H}" fill="url(#sfuma)"/>${righe.map(([n, p, col]) => `<path d="M0 ${y(p)}H${W}" stroke="${col}" stroke-dasharray="4 4"/>`).join("")}
    <polyline points="${punti}" fill="none" stroke="#74bbff" stroke-width="2" stroke-linejoin="round"/><circle cx="${tx(t.at(-1)[0])}" cy="${y(t.at(-1)[1])}" r="4" fill="#f1f5fb" stroke="#10151d" stroke-width="2"/>
    ${righe.filter(r => r[0] !== "Ingresso").map(([n, p]) => `<text x="0" y="${+y(p) + (n === "Stop loss" ? -5 : 13)}" stroke="#10151d" stroke-width="3" paint-order="stroke">${n} ${numero(c, p)}</text>`).join("")}</svg>`;
}
function spiegaOsservata(x) {
  if (!x) return "Sto leggendo le monete appena uscite e i cambi principali.";
  const { o, e } = x;
  if (o) return forex(o) ? `Aperta ${o.direzione > 0 ? "al rialzo" : "al ribasso"}: ${Forex.STRATEGIE[o.strategia]}.` : `Comprata perché ha superato tutti i controlli due volte di fila. Era ${Scuola.TIPI[o.tipo] || "in movimento"}.`;
  return e.no.length ? `Aspetto: ${Voce.motivo(e.no[0], e.c, regole().filtri, utili)}.` : "Supera tutti i controlli. Entro se li supera due volte di fila.";
}
/* Le quattro memecoin che si sono mosse di più negli ultimi 5 minuti, tutte sulla stessa scala. */
function confronto() {
  const da = ora() - 300, v = [...tracce].filter(([k]) => !cambi.has(k)).map(([k, t]) => { const u = t.filter(x => x[0] >= da); return { k, t: u.map(x => [x[0], 100 * (x[1] / u[0][1] - 1)]) }; }).filter(x => x.t.length > 5 && ora() - x.t.at(-1)[0] < 30 && viste.get(x.k)?.liquidita > 10000)
    .sort((a, b) => Math.abs(b.t.at(-1)[1]) - Math.abs(a.t.at(-1)[1])).slice(0, 4);
  if (!v.length) return `<li class="muto" style="display:block">Raccolgo i prezzi: serve circa mezzo minuto.</li>`;
  const tutti = v.flatMap(x => x.t.map(y => y[1])), min = Math.min(...tutti), max = Math.max(...tutti);
  return v.map(x => `<li><b>${esc(viste.get(x.k)?.simbolo || "?")}</b>${linea(x.t, 200, 32, min, max)}<span style="text-align:end">${pillola(x.t.at(-1)[1])}</span></li>`).join("");
}
function statistiche(chiuse) {
  const g = chiuse.map(guadagno), n = g.length, somma = v => v.reduce((a, x) => a + x, 0), vinte = g.filter(x => x > 0), perse = somma(g.filter(x => x < 0));
  let saldo = 0, picco = 0, calo = 0;
  for (const x of g) { saldo += x; picco = Math.max(picco, saldo); calo = Math.max(calo, picco - saldo); }
  return { g, n, calo, vinte: n ? `${(100 * vinte.length / n).toFixed(0)}%` : "–", voci: [["Risultato", n ? segno(somma(g)) : "–", somma(g)], ["Operazioni", n], ["In guadagno", n ? `${(100 * vinte.length / n).toFixed(0)}%` : "–"], ["Media", n ? segno(somma(g) / n) : "–", somma(g)],
    ["Fattore di profitto", vinte.length && perse ? (somma(vinte) / -perse).toFixed(2).replace(".", ",") : "–"], ["Calo massimo", n ? euro(calo) : "–"]] };
}
const griglia = v => v.map(([t, x, s]) => `<div><small>${t}</small><b class="${s ? verso(s) : ""}">${x}</b></div>`).join("");
const metro = (t, testo, quota, allerta) => `<li class="metro" style="--v:${Math.max(0, Math.min(100, 100 * quota)).toFixed(0)}%${allerta ? ";--c:var(--giuf)" : ""}"><span>${t}</span><b>${testo}</b></li>`;
const scelte = (v, attuale, d) => v.map(([k, t]) => `<button data-${d}="${k}" aria-pressed="${k === attuale}">${t}</button>`).join("");
const utili = { esc, euro, segno, pct, grande, orario, livelli, numero, mancano, fine };
const situazioneVoce = s => ({ monete, regole: regole(), cambi: [...cambi.values()], blocco: blocco(), aperte: s.aperte, gruppi: gruppi(), s, k: regole().capitale, veri: S.modo === "reale", conteggi: S.conteggi, u: utili });
const scrivi = (id, html) => { const e = $(id); if (e._html !== html) { e._html = html; e.innerHTML = html; } };  // ridisegna solo ciò che cambia
function disegna() {
  const s = situazione(), cap = capitale(), diff = s.patrimonio - cap, k = regole().capitale, investito = s.aperte.reduce((a, o) => a + valore(o), 0), st = statistiche(s.chiuse);
  const fermo = S.pausa || blocco(), guasto = /rispondono|Errore/.test(testoRicerca) || cieco;
  $("titoloconto").textContent = S.modo === "sim" ? "Simulazione" : "Soldi veri"; $("nomeconto").textContent = S.modo === "sim" ? "Portafoglio virtuale" : "Portafoglio vero";
  $("soldi").textContent = euro(s.patrimonio);
  const quota = 100 * diff / cap;
  scrivi("sotto", `<span class="gettone ${Math.abs(quota) < .005 ? "pari" : verso(diff)}">${pctCambio(quota)}</span><span>${segno(diff)} da ${euro(cap)}</span>`);
  $("cerca").textContent = testoRicerca; $("spia").textContent = fermo ? "In pausa" : guasto ? "Dati assenti" : "In diretta";
  $("stato").dataset.stato = fermo ? "fermo" : guasto ? "guasto" : "ok";
  $("msim").setAttribute("aria-pressed", S.modo === "sim"); $("mreale").setAttribute("aria-pressed", S.modo === "reale");
  scrivi("pausa", S.pausa ? icona("avvia") + "Riprendi" : icona("pausa") + "Pausa");
  scrivi("periodi", scelte(PERIODI, periodo, "p"));
  const h = S.storia[S.modo], punti = periodo && periodo <= 1800 ? [...h.filter(x => x[0] < (fini[S.modo][0]?.[0] ?? 1e12)), ...fini[S.modo]] : h;
  Grafici.conto(periodo ? punti.filter(x => x[0] >= ora() - periodo) : punti, s.patrimonio, cap, periodo);
  Grafici.aggiorna();
  scrivi("riassunto", griglia([["Disponibile", euro(s.cassa)], ["Operazioni chiuse", st.n], ["In guadagno", st.vinte], ["Calo massimo", euro(st.calo)]]));
  const guai = !navigator.onLine ? "Sei senza connessione: controlla a mano le posizioni aperte." : cieco ? "Non ricevo prezzi: controlla a mano le posizioni aperte."
    : !salvabile ? "Non riesco a salvare i dati: esci dalla navigazione privata." : "";
  $("avviso").hidden = !guai; $("avviso").textContent = guai;
  const vive = S.ops.filter(o => ["segnale", "aperta"].includes(o.stato) && (o.modo === S.modo || o.modo === "reale")).sort((a, b) => b.vendita_quota - a.vendita_quota || b.segnale_ts - a.segnale_ts);
  const q = vive.filter(o => o.modo === "reale" && (o.vendita_quota || o.stato === "segnale")).length;
  if (q > urgenti) { mostra("diretta"); setTimeout(() => scrollTo(0, $("schede").offsetTop - 70)); }  // l'ordine da eseguire va in cima
  urgenti = q;
  $("quanti").hidden = !q; $("quanti").textContent = q;
  if (sezione === "diretta") {
    if (!$("attive").contains(document.activeElement) || document.activeElement.tagName !== "INPUT")
      scrivi("attive", vive.map(o => o.modo === "reale" ? carta(o) : posizione(o)).join("") || `<div class="vuota">Nessuna posizione aperta. In simulazione il bot apre da solo appena arriva un segnale.</div>`);
    $("naperte").textContent = `${s.aperte.length}/${k.max_posizioni}`; $("nposizioni").textContent = `${euro(investito)} investiti`;
    const x = osservata(s.aperte);
    scrivi("osserva", disegnaOsservata(x)); $("osserva").dataset.coppia = x ? x.c.coppia : "";
    scrivi("tris", [["Prezzi seguiti", monete.length + [...cambi.values()].filter(v => v.prezzo).length], ["Idonee", monete.filter(e => !e.no.length).length], ["Importo", euro(k.puntata_eur)]].map(([a, b]) => `<div><small>${a}</small><b>${b}</b></div>`).join(""));
    scrivi("spiega", spiegaOsservata(x));
    scrivi("domande", scelte(Object.entries(Voce.DOMANDE), domanda, "q"));
    scrivi("risposta", Voce.risposta(domanda, situazioneVoce(s)));
    scrivi("confronto", confronto());
    const d = [...S.diario, ...(S.modo === "sim" ? robot.diario.filter(x => x[0] >= (S.botDa || 0)) : [])].sort((a, b) => b[0] - a[0]).slice(0, 25), ieri = ora() - 86400, rec = s.chiuse.filter(o => o.chiusa_ts > ieri);
    const netto = rec.reduce((a, o) => a + guadagno(o), 0), ICONE = { compra: "entra", guadagno: "si", perdita: "no", segnale: "onda", evita: "attesa", lezione: "scuola", vendi: "campana" };
    scrivi("conta1", `<span>${S.conteggi.scansioni} ${S.conteggi.scansioni === 1 ? "scansione" : "scansioni"}</span><span>${S.conteggi.quotazioni.toLocaleString("it-IT")} quotazioni</span>`);
    scrivi("conta2", `<span>Ingressi 24 h: ${rec.length + s.aperte.length}</span><span>Netto chiuso 24 h: <b class="${netto ? verso(netto) : ""}">${segno(netto)}</b></span>`);
    scrivi("diario", d.slice(0, 12).map(([ts, tipo, t, c]) => { const r = `${icona(ICONE[tipo] || "onda")}<span>${esc(t)}</span><time>${orario(ts)}</time>`; return `<li>${c ? `<button data-coppia="${esc(c)}">${r}</button>` : `<div>${r}</div>`}</li>`; }).join("") || `<li class="vuota">Qui compaiono segnali, ingressi, uscite e lezioni.</li>`);
  }
  if (sezione === "mercati") {
    scrivi("quale", scelte([["meme", "Memecoin"], ["forex", "Forex"]], quale, "m"));
    scrivi("intervalli", scelte(INTERVALLI, intervallo, "i"));
    $("ordini").hidden = quale === "forex";
    scrivi("ordini", scelte(Object.entries(ORDINI).map(([v, [t]]) => [v, t]), ordine, "o"));
    $("notamercato").textContent = quale === "forex" ? (Forex.aperto(ora()) ? (cambiOk ? `solo simulazione, prezzi delle ${orario(cambiOk)}` : "aspetto i prezzi") : "chiuso fino a domenica sera") : monete.length ? `${monete.length} monete esaminate` : "";
    scrivi("monete", elencoMonete());
  }
  if (sezione === "registro") {
    const v = s.chiuse.filter(o => filtro === "tutte" || forex(o) === (filtro === "forex")), t = statistiche(v), ult = t.g.slice(-40), alto = Math.max(...ult.map(Math.abs), .01), persi = Math.max(0, -s.oggiPnl);
    scrivi("filtro", scelte([["tutte", "Tutte"], ["meme", "Memecoin"], ["forex", "Forex"]], filtro, "f"));
    scrivi("numeri", griglia(t.voci));
    scrivi("perop", ult.length > 1 ? `<div class="sezione"><div class="titolo"><h2>Risultato per operazione</h2><small>${t.n > 40 ? "ultime 40" : "dalla prima all'ultima"}</small></div><div class="barre" role="img" aria-label="Guadagno o perdita di ogni operazione, valori nell'elenco">${ult.map(x => `<i class="${verso(x)}" style="--h:${(48 * Math.abs(x) / alto).toFixed(1)}%"></i>`).join("")}</div></div>` : "");
    $("nconcluse").textContent = t.n ? `${t.n > 100 ? "ultime 100 di " : ""}${t.n}` : "";
    scrivi("storico", v.slice().reverse().slice(0, 100).map(o => `<li><button class="moneta" data-coppia="${esc(o.coppia)}">${logo(o.simbolo, viste.get(o.coppia)?.logo)}<span><b>${esc(o.simbolo)}</b><small>${esc(o.motivo)}, ${tempo(o.chiusa_ts)}</small></span><span></span><span class="${verso(guadagno(o))}"><b>${segno(guadagno(o))}</b>${pctFine(100 * guadagno(o) / o.spesa)}</span>
      <em><span>${descrivi(o)}</span><span>Ingresso ${numero(o, o.prezzo_entrata)}</span><span>Uscita ${numero(o, o.ultimo_prezzo)}</span>${o.sl ? `<span>Stop loss ${numero(o, o.sl)}</span><span>Take profit ${numero(o, o.tp)}</span>` : ""}<span>Durata ${durata(o.chiusa_ts - o.aperta_ts)}</span>${o.motivo === "stop loss" && o.sl && !forex(o) ? `<span>${Voce.stop(o, utili)}</span>` : ""}</em></button></li>`).join("") || `<li class="vuota">Le operazioni concluse compaiono qui.</li>`);
    scrivi("limiti", metro("Posizioni aperte", `${s.aperte.length} su ${k.max_posizioni}`, s.aperte.length / k.max_posizioni) + metro("Operazioni di oggi", `${s.oggiN} su ${k.max_operazioni_giorno}`, s.oggiN / k.max_operazioni_giorno)
      + metro("Perdita di oggi", `${euro(persi)} su ${euro(k.perdita_max_giorno_eur)}`, persi / k.perdita_max_giorno_eur, true) + `<li><span>Stop definitivo agli acquisti</span><b>sotto ${euro(k.capitale_minimo_eur)}</b></li>`);
    const es = esame();
    $("nesame").textContent = `${es.filter(x => x[1]).length} su ${es.length}`;
    scrivi("esame", es.map(([t, ok, v]) => `<li><span class="riga">${icona(ok ? "si" : "attesa")}<span>${t[0].toUpperCase() + t.slice(1)}</span></span><b>${v}</b></li>`).join(""));
  }
  if (sezione === "scuola") scrivi("s-scuola", Voce.scuola({ gruppi: gruppi(), lezioni: [...S.lezioni, ...robot.lezioni].sort((a, b) => b[0] - a[0]), storico: robot.storico, u: utili }));
}
/* Tutto ciò che la scheda di una moneta deve mostrare adesso. */
const CONTROLLI = [["Età", eta, ["troppo giovane", "troppo vecchia"]], ["Liquidità", c => grande(c.liquidita), ["poca liquidità", "liquidità bassa rispetto alla cap"]], ["Capitalizzazione", c => grande(c.cap), ["capitalizzazione fuori range"]],
  ["Volume 1 ora", c => grande(c.vol_1h), ["pochi scambi", "volumi gonfiati"]], ["Equilibrio degli scambi", c => `${c.acquisti_1h + c.vendite_1h ? Math.round(100 * c.acquisti_1h / (c.acquisti_1h + c.vendite_1h)) : 0}% acquisti`, ["quasi solo acquisti"]],
  ["Movimento 5 minuti", c => pct(c.var_5m), ["movimento 5m fuori range"]], ["Movimento 1 ora", c => pct(c.var_1h), ["movimento 1h fuori range"]]];
function dettagli(coppia) {
  const o = S.ops.findLast(x => x.coppia === coppia && x.modo === S.modo && x.stato !== "annullata") || null;
  if (cambi.has(coppia)) return { c: cambi.get(coppia), op: o, controlli: [] };
  const e = monete.find(x => x.c.coppia === coppia), c = viste.get(coppia) || (o && { coppia, mint: o.mint, simbolo: o.simbolo, prezzo: o.ultimo_prezzo });
  if (!c || c.acquisti_1h === undefined) return { c, op: o, controlli: [] };
  const no = R.filtriMercato(c, regole(), ora()), controlli = CONTROLLI.map(([t, f, v]) => [t, f(c), !v.some(x => no.includes(x))]);
  const note = new Set(CONTROLLI.flatMap(x => x[2])), rischi = e?.no.filter(x => !note.has(x)) || [];
  controlli.push(["Controllo antitruffa", rischi.length ? rischi.map(breve).join(", ") : e && !e.no.length ? `superato, punteggio ${voto(e.punti)}` : "dopo gli altri filtri", rischi.length ? false : e && !e.no.length ? true : null]);
  return { c, op: o, controlli };
}
const apriGrafico = coppia => { if (dettagli(coppia).c) Grafici.apri(coppia); };
const alTocco = (id, d, f) => { $(id).onclick = e => { const b = e.target.closest(`[data-${d}]`); if (b) { f(b.dataset[d]); disegna(); } }; };
alTocco("periodi", "p", v => { periodo = +v; }); alTocco("intervalli", "i", v => { intervallo = +v; }); alTocco("ordini", "o", v => { ordine = v; });
alTocco("quale", "m", v => { quale = v; }); alTocco("filtro", "f", v => { filtro = v; }); alTocco("domande", "q", v => { domanda = v; });

/* ---------- comandi ---------- */
let sezione = "diretta";
function mostra(s) {
  sezione = s;
  for (const x of ["diretta", "mercati", "registro", "scuola"]) $("s-" + x).hidden = x !== s;
  for (const b of $("schede").children) b.dataset.s === s ? b.setAttribute("aria-current", "page") : b.removeAttribute("aria-current");
  const y = $("schede").offsetTop - 70; if (scrollY > y) scrollTo(0, y);
}
$("schede").onclick = e => { const b = e.target.closest("[data-s]"); if (b) { mostra(b.dataset.s); disegna(); } };
document.querySelector("main").addEventListener("click", e => { const vai = e.target.closest(".vai,.fondo"); if (vai) { mostra(vai.dataset.s); return disegna(); } const b = e.target.closest("[data-coppia]"); if (b?.dataset.coppia) apriGrafico(b.dataset.coppia); });
let conferma = null;
function chiedi(titolo, corpo, si, testo = "Conferma") {
  $("dt").textContent = titolo; $("dc").innerHTML = corpo; conferma = si || null; $("dno").hidden = !si; $("dsi").textContent = si ? testo : "Ho capito"; $("dsi").disabled = false; if (!$("dlg").open) $("dlg").showModal(); $("dlg").scrollTop = 0;
}
$("dno").onclick = () => $("dlg").close();
$("dsi").onclick = async () => { const f = conferma; if (!f) return $("dlg").close(); const r = f(); $("dsi").disabled = r instanceof Promise; const ok = await r; $("dsi").disabled = false; if (ok !== false && conferma === f) $("dlg").close(); salva(); disegna(); };
document.querySelector("header").onclick = e => { const b = e.target.closest("[data-apri]"); if (b) b.dataset.apri === "regole" ? chiedi("Le regole", Voce.regole(situazioneVoce(situazione()))) : impostaTelegram(); };
function impostaTelegram() {
  if (S.tg) return chiedi("Telegram è collegato", `<p>Ti scrivo quando c'è da comprare o vendere con i soldi veri, finché l'app è aperta.</p><label class="riga"><input type="checkbox" id="tgfinte" ${S.tg.finte ? "checked" : ""}>Avvisami anche delle operazioni simulate</label><label class="riga"><input type="checkbox" id="tgvia">Scollega Telegram</label>`,
    () => { if ($("tgvia").checked) S.tg = null; else S.tg.finte = $("tgfinte").checked; }, "Salva");
  chiedi("Avvisi su Telegram", `<ol><li>In Telegram cerca <b>@BotFather</b> e scrivi <b>/newbot</b>.</li><li>Scegli un nome: ti darà un codice lungo.</li><li>Apri il bot appena creato e premi <b>Avvia</b>.</li><li>Incolla qui il codice.</li></ol>
    <label for="tgcodice">Codice del bot</label><input id="tgcodice" type="password" autocomplete="off" autocapitalize="off" spellcheck="false"><p class="muto">Il codice resta su questo telefono. Non mandarlo a nessuno, nemmeno in chat.</p><p class="giu" id="tgesito" role="alert"></p>`, async () => {
    const codice = $("tgcodice").value.trim(), errore = t => { $("tgesito").textContent = t; return false; };
    if (!/^\d{5,}:[\w-]{30,}$/.test(codice)) return errore("Il codice non sembra completo. Copialo di nuovo da BotFather.");
    try {
      const chat = (await tg(codice, "getUpdates")).findLast(x => x.message?.chat?.type === "private")?.message.chat.id;
      if (!chat) return errore("Non trovo la chat. Apri il tuo bot in Telegram, premi Avvia e riprova.");
      await tg(codice, "sendMessage", { chat_id: chat, text: "supBot è collegato. Ti scrivo qui." });
      S.tg = { codice, chat, finte: false };
    } catch (e) { return errore(/Unauthorized|Not Found/.test(e.message) ? "Telegram non riconosce questo codice." : "Telegram non risponde. Riprova tra poco."); }
  }, "Collega");
}
const leggiEuro = t => { const v = Number(String(t).trim().replace(",", ".")); return String(t).trim() && Number.isFinite(v) && v >= 0 && v < 1e6 ? v : null; };
const cambia = modo => { S.modo = modo; inConferma.clear(); ricercaIn = 0; mostra("diretta"); };
$("msim").onclick = () => { cambia("sim"); salva(); disegna(); };
$("mreale").onclick = () => {
  if (S.modo === "reale") return;
  const ok = esame().every(r => r[1]);
  chiedi("Passi ai soldi veri?", `<p>${ok ? "La simulazione ha superato l'esame. Non garantisce nulla sul futuro." : "La simulazione non ha superato l'esame: non c'è ancora prova che queste regole guadagnino. Ti consiglio di aspettare."}</p>
    <p>Compri e vendi tu dal wallet. Io seguo le posizioni solo mentre questa pagina è aperta.</p><label for="cap">Euro arrivati nel wallet</label><input id="cap" inputmode="decimal" autocomplete="off" value="${String(S.capitale).replace(".", ",")}">`,
  () => { const v = leggiEuro($("cap").value); if (v === null || v < PUNTATA) { $("cap").focus(); return false; } if (v !== S.capitale) S.storia.reale = []; S.capitale = v; cambia("reale"); });
};
$("pausa").onclick = () => { S.pausa = !S.pausa; ricercaIn = 0; testoRicerca = S.pausa ? "In pausa." : "Ricerca in corso…"; salva(); disegna(); };
$("azzera").onclick = () => chiedi("Ricominci la simulazione?", "<p>Cancello le operazioni finte. Restano quelle vere e quello che il bot ha imparato.</p>", () => { S.ops = S.ops.filter(o => o.modo !== "sim"); S.storia.sim = []; fini.sim = []; S.diario = []; S.botDa = ora(); });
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
  for (const e of await Promise.allSettled([controlla(), seguiCambi()])) if (e.status === "rejected") console.error(e.reason);
  try { ripassa(); } catch (e) { console.error(e); }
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
  Grafici.prepara({ $, esc, euro, segno, pct: pctFine, pctCambio, numero, forex, grande, tempo, candele, dettagli, livelli, soglie, descrivi, variazione, INTERVALLI, logo, icona, eta, verso, valore, jupiter, prezzoAttuale: battito, copia: async t => { try { await navigator.clipboard.writeText(t); return true; } catch { return false; } } });
  mostra("diretta"); disegna(); caricaCambi().then(disegna); battito(); setInterval(battito, T.controllo_posizioni_sec * 1000); };
if (navigator.locks) navigator.locks.request("memebot", { ifAvailable: true }, l => {
  if (!l) { document.querySelector("main").innerHTML = "<h2>supBot è già aperto in un'altra scheda</h2><p>Chiudi questa oppure l'altra, poi ricarica.</p>"; return; }
  parti(); return new Promise(() => {});
}); else parti();
}

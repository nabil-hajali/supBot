"use strict";
{
const GT = "https://api.geckoterminal.com/api/v2/networks/solana", DS = "https://api.dexscreener.com", RC = "https://api.rugcheck.xyz/v1";
const QUOTE_OK = new Set(["So11111111111111111111111111111111111111112", "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB"]);
const T = CFG.tempi, PUNTATA = CFG.capitale.puntata_eur, CHIAVE = "memebot1", SPARITA = 600;
const $ = id => document.getElementById(id), ora = () => Date.now() / 1000, dormi = ms => new Promise(r => setTimeout(r, ms));
const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const euro = x => x.toFixed(2).replace(".", ",") + " €", segno = x => (x < 0 ? "−" : "+") + euro(Math.abs(x));
const pct = x => (x < 0 ? "−" : "+") + Math.abs(x).toFixed(0) + "%";
const cifra = x => (x >= 1 ? x.toFixed(4) : x.toFixed(Math.min(20, 3 - Math.floor(Math.log10(x > 0 ? x : 1e-9))))).replace(".", ","), prezzo = x => cifra(x) + " $";
const grande = x => (x >= 1e6 ? (x / 1e6).toFixed(2).replace(".", ",") + " mln" : x >= 1e3 ? Math.round(x / 1e3) + " mila" : Math.round(x || 0)) + " $";
const tempo = ts => new Date(ts * 1000).toLocaleString("it-IT", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/* ---------- stato salvato sul telefono ---------- */
const NUOVO = { modo: "sim", capitale: CFG.capitale.iniziale_eur, pausa: false, n: 0, ops: [], osservate: {}, storia: { sim: [], reale: [] } };
let S = structuredClone(NUOVO), salvabile = true;
try { S = { ...S, ...JSON.parse(localStorage.getItem(CHIAVE) || "{}") }; } catch { salvabile = false; }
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
  const h = p.attributes.transactions?.h1;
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
    for (const p of d.pairs || []) { const c = R.leggiCoppia(p); e.set(c.coppia, c); viste.set(c.coppia, c); }
  }
  return e;
}

/* Ultimi dati e prezzi visti di ogni moneta, per la lista e i grafici. */
const viste = new Map(), campioni = new Map();
function campiona(c) {
  viste.set(c.coppia, c);
  if (!c.prezzo) return;
  const v = campioni.get(c.coppia) || [];
  v.push(c.prezzo);
  campioni.set(c.coppia, v.slice(-60));
}
async function candele(c, tf) {
  const [unita, n] = { 60: ["minute", 1], 300: ["minute", 5], 900: ["minute", 15], 3600: ["hour", 1] }[tf];
  const d = await prendi(GT, `/pools/${c.coppia}/ohlcv/${unita}?aggregate=${n}&limit=300&currency=usd&token=${c.mint}`, 1500);
  return d?.data?.attributes?.ohlcv_list || null;
}

/* ---------- conti ---------- */
const valore = o => R.vendi(o.quantita, o.ultimo_prezzo, o.ultima_liquidita, CFG), guadagno = o => o.incassato - o.spesa;
const oggi = ts => new Date(ts * 1000).toDateString() === new Date().toDateString();
const capitale = () => S.modo === "reale" ? S.capitale : CFG.capitale.iniziale_eur;
function situazione() {
  const usate = S.ops.filter(o => o.modo === S.modo && ["aperta", "chiusa"].includes(o.stato));
  const aperte = usate.filter(o => o.stato === "aperta"), chiuse = usate.filter(o => o.stato === "chiusa");
  const cassa = capitale() + usate.reduce((a, o) => a + guadagno(o), 0);
  return { cassa, aperte, chiuse, patrimonio: cassa + aperte.reduce((a, o) => a + valore(o), 0),
    oggiN: usate.filter(o => oggi(o.aperta_ts)).length, oggiPnl: chiuse.filter(o => oggi(o.chiusa_ts)).reduce((a, o) => a + guadagno(o), 0) };
}
function blocco() {
  if (S.pausa) return "in pausa";
  const s = situazione(), n = S.ops.filter(o => o.modo === S.modo && o.stato === "segnale").length;
  return R.blocco(s.cassa - n * PUNTATA, s.patrimonio, s.aperte.length + n, s.oggiN + n, s.oggiPnl, CFG);
}
function esame() {
  const c = S.ops.filter(o => o.modo === "sim" && o.stato === "chiusa");
  const giorni = c.length ? (Math.max(...c.map(o => o.chiusa_ts)) - Math.min(...c.map(o => o.aperta_ts))) / 86400 : 0;
  return R.esame(c.map(guadagno), giorni, CFG);
}

/* Un punto al minuto; oltre 1500 punti dirada i più vecchi. */
function registraConto() {
  const h = S.storia[S.modo];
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
let monete = [], inConferma = new Map(), testoRicerca = "Prima ricerca in corso…", ricercaIn = 0, cercando = false;
async function cerca() {
  const no = blocco();
  if (no) { testoRicerca = `Niente nuovi acquisti: ${no}.`; inConferma.clear(); return; }
  const f = CFG.filtri, trovate = await scopri(), t = ora();
  for (const [m, creata] of trovate) if (creata && !S.osservate[m]) S.osservate[m] = creata;
  for (const [m, creata] of Object.entries(S.osservate)) if (creata < t - f.eta_max_ore * 3600) delete S.osservate[m];
  const mature = Object.entries(S.osservate).filter(e => e[1] <= t - f.eta_min_ore * 3600).sort((a, b) => b[1] - a[1]).slice(0, 600).map(e => e[0]);
  const coppie = await coppiePerMint([...new Set([...trovate.keys(), ...mature])]);
  for (const [m, c] of coppie) {
    campiona(c);
    if (t - c.creata > f.eta_min_ore * 3600 && (c.liquidita || 0) < f.liquidita_min_usd / 3) delete S.osservate[m];
    else if (c.creata && !S.osservate[m] && t - c.creata < f.eta_max_ore * 3600) S.osservate[m] = c.creata;
  }
  const esito = [...coppie.values()].map(c => ({ c, no: R.filtriMercato(c, CFG, ora()), punti: null })), buone = esito.filter(e => !e.no.length);
  if (buone.length) await traderUnici(buone.map(e => e.c.coppia));
  for (const e of buone) {
    const rep = await prendi(RC, `/tokens/${e.c.mint}/report`), rischio = rep?.mint ? R.leggiRischio(rep) : null, trader = unici.get(e.c.coppia)?.[1];
    e.no = R.filtriRischio(rischio, trader, CFG);
    if (!e.no.length) { e.punti = R.punteggio(e.c, rischio, trader); if (e.punti < f.punteggio_min) e.no = [`punteggio ${e.punti}`]; }
  }
  const peso = e => e.no.length + e.no.includes("troppo vecchia");
  monete = esito.sort((a, b) => peso(a) - peso(b) || (b.c.liquidita || 0) - (a.c.liquidita || 0)).slice(0, 30);
  const candidate = esito.filter(e => !e.no.length).sort((a, b) => b.punti - a.punti), prima = inConferma;
  inConferma = new Map();
  testoRicerca = esito.length ? `${esito.length} monete esaminate, ${candidate.length} candidate alle ${new Date().toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" })}`
    : "Le fonti dei dati non rispondono, riprovo tra poco.";
  for (const { c, punti } of candidate) {
    if (S.ops.some(o => o.modo === S.modo && o.mint === c.mint)) continue;
    if (!prima.has(c.mint)) inConferma.set(c.mint, c.prezzo);
    else if (c.prezzo >= prima.get(c.mint) * .95 && !blocco()) {
      S.ops.push({ id: ++S.n, modo: S.modo, mint: c.mint, coppia: c.coppia, simbolo: c.simbolo, segnale_ts: ora(), segnale_prezzo: c.prezzo, punteggio: punti,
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
  if (!vive.length) { ultimoOk = ora(); cieco = false; if (!nomi.size) return; }
  const p = await prezzi([...nomi]);
  if (!p) { cieco = ora() - ultimoOk > 60 && vive.some(o => o.stato === "aperta"); return; }
  ultimoOk = ora(); cieco = false;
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
    prezzo_entrata: c.prezzo, massimo: c.prezzo, ultimo_prezzo: c.prezzo, liquidita_entrata: c.liquidita || 0, ultima_liquidita: c.liquidita || 0 });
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
  $("attiva").textContent = blocca ? "Suono e schermo attivi" : "Suono attivo";
  if (!blocca) chiedi("Schermo", "<p>Questo telefono non mi lascia tenere acceso lo schermo. Mettilo su Mai in Impostazioni, Schermo e luminosità, Blocco automatico.</p>");
};

/* ---------- schermata ---------- */
const bozze = {};
let copiato = 0;
function carta(o) {
  const nome = esc(o.simbolo), veri = o.modo === "reale", link = `<button class="chiaro" data-a="grafico" data-id="${o.id}">Grafico</button>`;
  const ind = `<button class="chiaro" data-a="copia" data-id="${o.id}">${copiato === o.id ? "Copiato" : "Copia indirizzo"}</button>`;
  const campo = (k, v, testo) => `<label for="${k}${o.id}">${testo}</label><input id="${k}${o.id}" inputmode="decimal" autocomplete="off" value="${esc(bozze[k + o.id] ?? v.toFixed(2).replace(".", ","))}">`;
  if (o.stato === "segnale") {
    const resta = Math.max(0, Math.ceil((T.scadenza_segnale_sec - ora() + o.segnale_ts) / 60));
    return `<div class="carta"><div class="riga"><h3>Compra ${nome}</h3><span class="muto">punteggio ${o.punteggio}</span></div>
      <p>Con ${euro(PUNTATA)}, non sopra ${prezzo(o.segnale_prezzo * (1 + CFG.uscita.rincorsa_max_pct / 100))}. Ora ${prezzo(o.ultimo_prezzo)}.</p>
      <p class="muto">${veri ? `Valido ancora ${resta} min. Nel wallet incolla l'indirizzo, mai il nome.` : "Simulazione: compro da solo tra pochi secondi."}</p><code>${esc(o.mint)}</code>
      ${veri ? campo("c", PUNTATA, "Euro spesi davvero") : ""}<div class="tasti">${veri ? `<button data-a="comprato" data-id="${o.id}">Ho comprato</button><button class="chiaro" data-a="salto" data-id="${o.id}">Salto</button>` : ""}${ind}${link}</div></div>`;
  }
  const v = 100 * (o.ultimo_prezzo / o.prezzo_entrata - 1), q = o.vendita_quota, manuale = "m" + o.id in bozze;
  return `<div class="carta ${q ? "vendi" : ""}"><div class="riga"><h3>${q ? `Vendi ${q >= 1 ? "tutto" : "il " + 100 * q + "%"} di ` : ""}${nome}</h3><b class="${q ? "" : v < 0 ? "giu" : "su"}">${pct(v)}</b></div>
    <p>${q ? esc(o.vendita_motivo[0].toUpperCase() + o.vendita_motivo.slice(1)) + ". " : ""}Speso ${euro(o.spesa)}${o.incassato ? `, già incassato ${euro(o.incassato)}` : ""}, vale ora circa ${euro(valore(o))}.</p>
    <p class="muto">${veri ? "Soldi veri" : "Simulazione"}, aperta ${tempo(o.aperta_ts)}${q && !veri ? ". Vendo da solo tra pochi secondi" : ""}</p>
    ${veri && (q || manuale) ? campo("v", stima(o), "Euro incassati davvero") : ""}<div class="tasti">${veri ? q || manuale ? `<button data-a="venduto" data-id="${o.id}">Ho venduto</button>` : `<button class="chiaro" data-a="manuale" data-id="${o.id}">Ho già venduto</button>` : ""}${ind}${link}</div></div>`;
}
function disegna() {
  const s = situazione(), diff = s.patrimonio - capitale();
  $("soldi").textContent = euro(s.patrimonio);
  $("sotto").textContent = `${segno(diff)} da ${euro(capitale())}${S.modo === "sim" ? ", soldi finti" : ", soldi veri"}`;
  $("cerca").textContent = testoRicerca;
  $("msim").setAttribute("aria-pressed", S.modo === "sim"); $("mreale").setAttribute("aria-pressed", S.modo === "reale");
  $("pausa").textContent = S.pausa ? "Riprendi" : "Pausa";
  Grafici.conto(S.storia[S.modo], s.patrimonio, capitale());
  Grafici.aggiorna();
  const guai = !navigator.onLine ? "Sei senza connessione: controlla a mano le posizioni aperte." : cieco ? "Non ricevo prezzi: controlla a mano le posizioni aperte."
    : !salvabile ? "Non riesco a salvare i dati: esci dalla navigazione privata." : "";
  $("avviso").hidden = !guai; $("avviso").textContent = guai;
  const vive = S.ops.filter(o => ["segnale", "aperta"].includes(o.stato)).sort((a, b) => b.vendita_quota - a.vendita_quota || b.id - a.id);
  if (!$("attive").contains(document.activeElement) || document.activeElement.tagName !== "INPUT")
    $("attive").innerHTML = vive.map(carta).join("") || `<p class="muto">Niente. Quando una moneta supera tutti i filtri per due controlli di fila, la trovi qui.</p>`;
  const q = vive.filter(o => o.vendita_quota || (o.stato === "segnale" && o.modo === "reale")).length;
  $("quanti").hidden = !q; $("quanti").textContent = q;
  $("monete").innerHTML = monete.map(({ c, no, punti }) => `<li><button class="moneta" data-coppia="${esc(c.coppia)}"><span><b>${esc(c.simbolo)}</b><small>liquidità ${grande(c.liquidita)}</small></span>${linea(campioni.get(c.coppia))}
    <span>${c.prezzo ? cifra(c.prezzo) : "–"}<small class="${c.var_1h < 0 ? "giu" : "su"}">${pct(c.var_1h)} 1 ora</small></span>
    <span class="muto">${no.length ? "Scartata: " + esc(no.join(", ")) : `Candidata, punteggio ${punti}`}</span></button></li>`).join("") || `<li><span class="muto">Ancora nessuna.</span></li>`;
  const g = s.chiuse.map(guadagno), n = g.length, vinte = g.filter(x => x > 0).length;
  $("numeri").innerHTML = [["Operazioni chiuse", n], ["In guadagno", n ? `${vinte} su ${n}` : "–"], ["Media a operazione", n ? segno(g.reduce((a, x) => a + x, 0) / n) : "–"], ["Migliore", n ? segno(Math.max(...g)) : "–"],
    ["Peggiore", n ? segno(Math.min(...g)) : "–"], ["Oggi", segno(s.oggiPnl)]].map(([t, v]) => `<div><small>${t}</small><b>${v}</b></div>`).join("");
  $("esame").innerHTML = esame().map(([t, ok, v]) => `<li><span>${ok ? "✓" : "○"} ${t}</span><b class="${ok ? "su" : ""}">${v}</b></li>`).join("");
  $("storico").innerHTML = s.chiuse.slice().reverse().slice(0, 100).map(o => `<li><button class="moneta" data-coppia="${esc(o.coppia)}"><b>${esc(o.simbolo)}</b><span></span><b class="${guadagno(o) < 0 ? "giu" : "su"}">${segno(guadagno(o))}</b><span class="muto">${esc(o.motivo)}, ${tempo(o.chiusa_ts)}</span></button></li>`).join("") || `<li><span class="muto">Ancora nessuna.</span></li>`;
}

/* Andamento del prezzo da quando l'app è aperta. */
function linea(v) {
  if (!v || v.length < 2) return "<span></span>";
  const min = Math.min(...v), max = Math.max(...v), y = x => max > min ? 27 - 24 * (x - min) / (max - min) : 15;
  return `<svg viewBox="0 0 72 30" aria-hidden="true"><polyline points="${v.map((x, i) => `${(2 + 68 * i / (v.length - 1)).toFixed(1)},${y(x).toFixed(1)}`).join(" ")}" fill="none" stroke="${v.at(-1) < v[0] ? "#f0604a" : "#22a879"}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/></svg>`;
}
/* Tutto ciò che il foglio di una moneta deve mostrare adesso. */
function dettagli(coppia) {
  const mie = S.ops.filter(o => o.coppia === coppia && o.modo === S.modo), o = mie.findLast(x => x.stato !== "annullata") || null, e = monete.find(x => x.c.coppia === coppia);
  return { c: viste.get(coppia) || (o && { coppia, mint: o.mint, simbolo: o.simbolo, prezzo: o.ultimo_prezzo }), op: o, no: e?.no, punti: e?.punti };
}
const apriGrafico = coppia => { if (dettagli(coppia).c) Grafici.apri(coppia); };

/* ---------- comandi ---------- */
let sezione = "conto";
function mostra(s) {
  sezione = s;
  for (const x of ["conto", "mercato", "risultati"]) $("s-" + x).hidden = x !== s;
  for (const b of document.querySelectorAll("nav [data-s]")) b.dataset.s === s ? b.setAttribute("aria-current", "page") : b.removeAttribute("aria-current");
  scrollTo(0, 0);
}
document.querySelector("nav").onclick = e => { const b = e.target.closest("[data-s]"); if (b) mostra(b.dataset.s); };
document.querySelector("main").addEventListener("click", e => { const b = e.target.closest("[data-coppia]"); if (b) apriGrafico(b.dataset.coppia); });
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
$("azzera").onclick = () => chiedi("Ricominci la simulazione?", "<p>Cancello le operazioni finte. Quelle vere restano.</p>", () => { S.ops = S.ops.filter(o => o.modo !== "sim"); S.storia.sim = []; });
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

/* ---------- ciclo: posizioni ogni 10 secondi, ricerca ogni 60, solo a pagina visibile ---------- */
let avvio = ora(), occupato = false;
async function battito() {
  if (document.hidden || occupato) return;
  occupato = true;
  cercaVersione();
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
  Grafici.prepara({ $, esc, euro, segno, pct, cifra, prezzo, grande, tempo, candele, dettagli, valore, prezzoAttuale: battito, copia: async t => { try { await navigator.clipboard.writeText(t); return true; } catch { return false; } } });
  mostra("conto"); disegna(); battito(); setInterval(battito, T.controllo_posizioni_sec * 1000); };
if (navigator.locks) navigator.locks.request("memebot", { ifAvailable: true }, l => {
  if (!l) { document.querySelector("main").innerHTML = "<h2>Memebot è già aperto in un'altra scheda</h2><p>Chiudi questa oppure l'altra, poi ricarica.</p>"; return; }
  parti(); return new Promise(() => {});
}); else parti();
}

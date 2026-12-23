// Apre l'app pubblicata in un browser senza schermo e la lascia operare in simulazione. È la stessa app del telefono, non un secondo programma.
// Uso: node robot.js MINUTI CARTELLA_DATI FILE_OPERAZIONI [INDIRIZZO]
// Con MINUTI = 0 lavora senza scadenza: sul Mac lo tiene acceso robot_mac.sh.
// Se il file indicato da SUPBOT_COMANDO contiene "spento", conclude le operazioni aperte e si spegne.
// FILE_OPERAZIONI contiene operazioni, diario e apprendimento: l'app sul telefono lo legge. Se esiste, il robot riparte da lì.
const fs = require("fs");
const [, , minuti, cartella, uscita, indirizzo = "https://nabil-hajali.github.io/supBot/"] = process.argv;
const CHIUDI_MS = 17 * 60000;  // negli ultimi 17 minuti non apre più nulla: così le operazioni in corso si concludono
const CHIUSE = 800;  // operazioni concluse da pubblicare, oltre a quelle valide per l'esame che restano sempre
const ERRORI_MAX = 5;  // errori di fila prima di spegnersi: chi lo tiene acceso lo riavvia da capo
const entro = (p, ms) => { let t; return Promise.race([p, new Promise((_, no) => { t = setTimeout(() => no(new Error("la pagina non risponde")), ms); })]).finally(() => clearTimeout(t)); };
const spento = () => { try { return fs.readFileSync(process.env.SUPBOT_COMANDO, "utf8").trim() === "spento"; } catch { return false; } };
const registro = t => console.log(new Date().toISOString().slice(11, 19), t);

function esporta(S) {
  const tieni = o => { const { visto_ts, avviso_ts, definitiva, bot, ...x } = o; return o.stato === "chiusa" ? x : { ...x, ultimo_prezzo: o.prezzo_entrata }; };
  const ops = S.ops.filter(o => o.modo === "sim" && ["aperta", "chiusa"].includes(o.stato));
  const chiuse = ops.filter(o => o.stato === "chiusa"), recenti = new Set(chiuse.filter(o => o.valida === false).slice(-CHIUSE));
  return { operazioni: [...chiuse.filter(o => o.valida !== false || recenti.has(o)), ...ops.filter(o => o.stato === "aperta")].map(tieni), diario: S.diario.slice(0, 80), lezioni: S.lezioni.slice(0, 40), scuola: S.scuola, storico: S.storico || "" };
}

async function lavora() {
  const { chromium } = require("playwright");
  const prima = fs.existsSync(uscita) ? JSON.parse(fs.readFileSync(uscita, "utf8")) : {};
  const ops = prima.operazioni || [], n = Math.max(2e6, ...ops.map(o => o.id));
  const stato = { modo: "sim", n, ops, scuola: prima.scuola || {}, lezioni: prima.lezioni || [], diario: prima.diario || [], storico: prima.storico || "" };
  const c = await chromium.launchPersistentContext(cartella, { headless: true, locale: "it-IT", timezoneId: "Europe/Rome", viewport: { width: 393, height: 852 }, ...(process.env.HTTPS_PROXY && !indirizzo.includes("127.0.0.1") ? { proxy: { server: process.env.HTTPS_PROXY } } : {}) });
  let finito = false;
  c.on("close", () => { if (!finito) { registro("browser chiuso, mi spengo"); process.exit(1); } });
  const p = c.pages()[0] || await c.newPage();
  p.on("pageerror", e => registro("errore nella pagina: " + e));
  await p.addInitScript(s => { localStorage.memebot1 ??= JSON.stringify(s); }, stato);
  const apri = () => p.goto(`${indirizzo}?robot&v=${Date.now()}`, { waitUntil: "load", timeout: 60000 }).catch(e => registro("apertura non riuscita: " + e.message.split("\n")[0]));
  await apri();
  registro("robot avviato, versione " + await p.getAttribute("meta[name=versione]", "content").catch(() => "?"));
  const fine = +minuti ? Date.now() + minuti * 60000 : Infinity;
  let ultimo = "", riga = 0, errori = 0;
  while (Date.now() < fine) {
    await new Promise(r => setTimeout(r, 15000));
    try {
      const S = await entro(p.evaluate(() => JSON.parse(localStorage.memebot1)), 60000), chiudi = spento() || Date.now() > fine - CHIUDI_MS;
      if (S.pausa !== chiudi) { await p.click("#pausa"); registro(chiudi ? "niente nuove operazioni, concludo quelle aperte" : "riprendo"); }
      const t = JSON.stringify(esporta(S));
      if (t !== ultimo) { fs.writeFileSync(uscita + ".tmp", t); fs.renameSync(uscita + ".tmp", uscita); ultimo = t; }
      if (chiudi && S.pausa && !S.ripassi.length && !S.ops.some(o => ["segnale", "aperta"].includes(o.stato))) { registro("tutto concluso"); break; }
      if (Date.now() - riga > 120000) {
        riga = Date.now();
        const o = S.ops.filter(x => x.modo === "sim"), ch = o.filter(x => x.stato === "chiusa"), fx = ch.filter(x => x.mercato === "forex");
        registro(`${await p.textContent("#cerca")} | aperte ${o.filter(x => x.stato === "aperta").length}, chiuse ${ch.length} (forex ${fx.length}), conto ${await p.textContent("#soldi")}`);
      }
      if (await p.isVisible("#nuova")) { registro("nuova versione, ricarico"); await apri(); }
      errori = 0;
    } catch (e) {
      if (++errori >= ERRORI_MAX) throw e;
      registro("riapro la pagina: " + String(e.message).split("\n")[0]); await apri();
    }
  }
  finito = true;
  await c.close();
  registro("robot spento");
}
if (require.main === module) lavora().catch(e => { console.error(e); process.exit(1); });
module.exports = { esporta };

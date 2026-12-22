"use strict";
/* Forex e apprendimento. Solo calcoli: niente rete e niente schermo, così si possono provare anche fuori dal browser. */

/* ---------- forex ---------- */
const Forex = (() => {
  const F = CFG.forex;
  const valute = Object.keys(F.spread_pip).map(k => {
    const yen = k.endsWith("JPY"), pip = yen ? .01 : .0001;
    return { mercato: "forex", codice: k, coppia: "FX:" + k, mint: "", simbolo: k.slice(0, 3) + "/" + k.slice(3), decimali: yen ? 3 : 5, pip,
      spread: F.spread_pip[k] * pip, esposizione: F.margine_eur * (F.altre.includes(k) ? F.leva_altre : F.leva_principali) };
  });
  const di = coppia => valute.find(v => v.coppia === coppia);
  /* I cambi sono chiusi dal venerdì alle 22 alla domenica alle 22, ora di Londra. */
  const aperto = ts => { const d = new Date(ts * 1000), g = d.getUTCDay(), h = d.getUTCHours(); return !(g === 6 || (g === 5 && h >= 22) || (g === 0 && h < 22)); };

  const media = v => v.reduce((a, x) => a + x, 0) / v.length;
  const ema = (v, n) => { const k = 2 / (n + 1); return v.reduce((a, x) => a + k * (x - a), v[0]); };
  function rsi(v, n = 14) {
    let su = 0, giu = 0;
    for (let i = v.length - n; i < v.length; i++) { const d = v[i] - v[i - 1]; d > 0 ? su += d : giu -= d; }
    return su + giu ? 100 * su / (su + giu) : 50;
  }
  /* Movimento tipico in 15 minuti, come frazione del prezzo. `c` = chiusure al minuto. */
  function movimento(c) {
    const r = c.slice(-121).map((x, i, a) => i ? x / a[i - 1] - 1 : 0).slice(1);
    return Math.sqrt(media(r.map(x => x * x)) * 15);
  }
  const STRATEGIE = { tendenza: "segue la tendenza", ritorno: "scommette sul rientro dopo un eccesso", rottura: "segue la rottura di un massimo o minimo", falsa: "scommette contro la rottura" };
  /* `b` = candele chiuse da un minuto [ts, apertura, massimo, minimo, chiusura]. Restituisce [strategia, direzione]. */
  function segnali(b) {
    if (b.length < 65) return [];
    const u = b.slice(-65), c = u.map(x => x[4]), p = c.at(-1), prima = c.slice(0, -1), esito = [];
    const incrocio = v => Math.sign(ema(v.slice(-40), 9) - ema(v.slice(-40), 21)), ora = incrocio(c);
    if (ora && ora !== incrocio(prima) && Math.sign(p - c.at(-31)) === ora) esito.push(["tendenza", ora]);
    const v20 = c.slice(-20), m = media(v20), dev = Math.sqrt(media(v20.map(x => (x - m) ** 2))), z = dev ? (p - m) / dev : 0, forza = rsi(c);
    if (Math.abs(z) > 2.1 && (z > 0 ? forza > 68 : forza < 32)) esito.push(["ritorno", z > 0 ? -1 : 1]);
    const canale = u.slice(-31, -1), alto = Math.max(...canale.map(x => x[2])), basso = Math.min(...canale.map(x => x[3]));
    const rotta = p > alto ? 1 : p < basso ? -1 : 0;
    if (rotta) esito.push(["rottura", rotta], ["falsa", -rotta]);
    return esito;
  }
  function apri(v, prezzo, direzione, mov, uscita) {
    const u = CFG.apprendimento.forex[uscita], minimo = F.spread_minimi * v.spread, dist = k => Math.max(k * mov * prezzo, minimo);
    return { prezzo_entrata: prezzo, direzione, sl: prezzo - direzione * dist(u.stop), tp: prezzo + direzione * dist(u.obiettivo), esposizione: v.esposizione, spread: v.spread };
  }
  const guadagno = (o, p) => Math.max(-F.margine_eur, o.esposizione * (o.direzione * (p - o.prezzo_entrata) - o.spread) / o.prezzo_entrata);
  /* Prezzo e motivo di chiusura, oppure null. Se il prezzo salta oltre lo stop, si chiude al prezzo peggiore. */
  function uscita(o, p, ts) {
    const d = o.direzione, scivola = d * F.scivolamento_pip * (o.prezzo_entrata > 20 ? .01 : .0001);
    if (d * (p - o.sl) <= 0) return [(d > 0 ? Math.min(p, o.sl) : Math.max(p, o.sl)) - scivola, "stop loss"];
    if (d * (p - o.tp) >= 0) return [o.tp, "take profit"];
    if (ts - o.aperta_ts >= F.durata_max_min * 60) return [p, "tempo massimo"];
    return null;
  }
  /* Rigioca un'operazione su una traccia di prezzi [[ts, prezzo]]. */
  function rigioca(t, o) {
    for (const [ts, p] of t) { const e = uscita(o, p, ts); if (e) return guadagno(o, e[0]); }
    return null;
  }
  /* Tutte le operazioni che ogni strategia avrebbe fatto su candele passate. Nel dubbio dentro la candela conta prima il lato sfavorevole. */
  function storico(v, b) {
    const esito = [], ultimo = {};
    for (let i = 64; i < b.length - 17; i++) {
      const fino = b.slice(Math.max(0, i - 130), i + 1);
      for (const [s, d] of segnali(fino)) {
        if (b[i][0] - (ultimo[s] ?? -1e9) < F.durata_max_min * 60) continue;  // segnali vicini sono quasi lo stesso caso
        ultimo[s] = b[i][0];
        const mov = movimento(fino.map(x => x[4])), p = b[i][4], t0 = b[i][0] + 60;
        const t = b.slice(i + 1, i + 18).flatMap(([ts, a, h, l, c]) => [[ts, a], [ts + 20, d > 0 ? l : h], [ts + 40, d > 0 ? h : l], [ts + 60, c]]);
        for (const u of Object.keys(CFG.apprendimento.forex)) esito.push({ ts: t0, coppia: v.codice, s, u, g: rigioca(t, { ...apri(v, p, d, mov, u), aperta_ts: t0 }) });
      }
    }
    return esito.filter(x => x.g !== null);
  }
  return { valute, di, aperto, segnali, movimento, apri, guadagno, uscita, rigioca, storico, STRATEGIE };
})();

/* ---------- apprendimento ---------- */
const Scuola = (() => {
  const A = CFG.apprendimento;
  const TIPI = { spinta: "in salita", respiro: "in pausa dopo una salita", rimbalzo: "in ripresa dopo un calo", discesa: "in discesa" };
  const tipo = c => c.var_1h >= 0 ? (c.var_5m >= 0 ? "spinta" : "respiro") : (c.var_5m >= 0 ? "rimbalzo" : "discesa");
  /* c = casi visti, w = casi che contano ancora, m = media in euro, s = dispersione. I casi vecchi sbiadiscono. */
  function nota(q, chiave, x) {
    const a = q[chiave] ??= { c: 0, w: 0, m: 0, s: 0 }, d = x - a.m;
    a.c++; a.w = a.w * A.memoria + 1; a.m += d / a.w; a.s = a.s * A.memoria + d * (x - a.m);
  }
  function unisci(a, b) {
    if (!a || !b) return a || b;
    const w = a.w + b.w, d = b.m - a.m;
    return { c: a.c + b.c, w, m: a.m + d * b.w / w, s: a.s + b.s + d * d * a.w * b.w / w };
  }
  const errore = a => a && a.w > 2 ? Math.sqrt(a.s / (a.w - 1) / a.w) : Infinity;
  /* Voto prudente: media meno l'incertezza. Tetto: media più l'incertezza. */
  const voto = a => a ? a.m - errore(a) : -Infinity, tetto = a => a ? a.m + errore(a) : Infinity;
  /* La migliore tra le chiavi con abbastanza casi. Se nessuna ne ha, `base`. */
  function scegli(leggi, chiavi, base, minimo = A.casi_minimi) {
    const buone = chiavi.filter(k => leggi(k)?.w >= minimo);
    return buone.length ? buone.reduce((a, k) => voto(leggi(k)) > voto(leggi(a)) ? k : a) : base;
  }
  const conUscita = nome => ({ ...CFG, uscita: { ...CFG.uscita, ...A.meme[nome] } });
  /* Stesso motore delle operazioni vere, ritardo umano compreso, su una traccia [[ts, prezzo, liquidità]]. */
  function rigiocaMeme(t, o, nome) {
    const cfg = conUscita(nome), op = { prezzo_entrata: o.prezzo_entrata, liquidita_entrata: o.liquidita_entrata, aperta_ts: o.aperta_ts, massimo: o.prezzo_entrata, obiettivo_fatto: 0 };
    let q = R.compra(o.spesa, o.prezzo_entrata, o.liquidita_entrata, CFG), incasso = 0, quota = 0, da = 0;
    for (const [ts, p, l] of t) {
      op.massimo = Math.max(op.massimo, p);
      const s = R.decidiUscita(op, p, l, ts, cfg);
      if (s && s[0] > quota) { da ||= ts; quota = s[0]; }
      if (quota && ts - da >= CFG.tempi.ritardo_umano_sec) {
        incasso += R.vendi(q * quota, p, l, CFG); q *= 1 - quota;
        if (quota >= 1) return incasso - o.spesa;
        op.obiettivo_fatto = 1; quota = 0; da = 0;
      }
    }
    return null;
  }
  return { TIPI, tipo, nota, unisci, voto, tetto, errore, scegli, conUscita, rigiocaMeme };
})();
if (typeof module !== "undefined") module.exports = { Forex, Scuola };

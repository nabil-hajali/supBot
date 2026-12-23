"""Allenamento: registra il mercato dal vivo, opera in simulazione e confronta regole diverse sui dati registrati.

python allena.py registra --minuti 115
python allena.py esplora --minuti 100    (mentre registra è attivo: molte operazioni finte con filtri di mercato larghi)
python allena.py prova
python allena.py casi casi.json    (ogni ingresso possibile rigiocato con tutte le uscite, per istruire l'app)
python allena.py stop docs/operazioni.json    (quanto gli stop loss hanno perso oltre il previsto, e perché)
python allena.py esporta docs/operazioni.json    (le operazioni di `esplora`, per mostrarle nell'app)

La prova sceglie le regole sulla prima parte dei dati e le giudica sull'ultima, che non ha mai visto.
I filtri antitruffa non vengono mai allentati.
"""
import argparse
import bisect
import copy
import itertools
import json
import logging
import math
import sqlite3
import threading
import time
import tomllib
from dataclasses import asdict, replace
from pathlib import Path

import regole
from archivio import Archivio, Operazione
from avvisi import Avvisi
from fonti import DS, ErroreFonte, Http, Mercato, leggi_coppia
from motore import Motore

QUI = Path(__file__).parent
log = logging.getLogger("memebot")
FOTO = ("ts", "coppia", "mint", "simbolo", "creata", "prezzo", "liquidita", "cap", "vol_1h", "acquisti_1h", "vendite_1h", "var_5m", "var_1h",
        "vol_5m", "acquisti_5m", "vendite_5m")
PASSO_SEC, MAX_COPPIE = 15, 240


def apri(percorso):
    db = sqlite3.connect(percorso, timeout=30, isolation_level=None)
    db.execute("PRAGMA journal_mode=WAL")
    db.execute(f"CREATE TABLE IF NOT EXISTS foto ({', '.join(FOTO)})")
    db.execute("CREATE TABLE IF NOT EXISTS rischi (ts, mint, dati)")
    db.execute("CREATE TABLE IF NOT EXISTS trader (ts, coppia, compratori, venditori, unici)")
    return db


class MercatoRegistrato(Mercato):
    """Come Mercato, ma prende nota di ciò che legge. Una moneta vista resta seguita anche se crolla."""

    def __init__(self, percorso):
        super().__init__()
        self.db, self.seguite = apri(percorso), {}
        # riprende le monete dell'ultima ora se il registratore viene riavviato
        for coppia, mint in self.db.execute("SELECT DISTINCT coppia, mint FROM foto WHERE ts > ?", (time.time() - 3600,)):
            self.seguite[coppia] = mint

    def coppie_per_mint(self, mint):
        esito = super().coppie_per_mint(mint)
        for c in esito.values():
            if len(self.seguite) < MAX_COPPIE and (c["liquidita"] or 0) >= 8000 and time.time() - c["creata"] < 24 * 3600:
                self.seguite.setdefault(c["coppia"], c["mint"])
        return esito

    def _ricorda_unici(self, pools):
        super()._ricorda_unici(pools)
        nuovi = [(time.time(), p["attributes"]["address"], *self.unici[p["attributes"]["address"]][1])
                 for p in pools if p["attributes"]["address"] in self.unici]
        self.db.executemany("INSERT INTO trader VALUES (?,?,?,?,?)", nuovi)


def fotografa(percorso, mercato, fine):
    """Ogni 15 secondi salva prezzo, liquidità e scambi di tutte le monete seguite."""
    db, http = apri(percorso), Http()
    while not fine.is_set():
        giro, righe, coppie = time.monotonic(), [], list(mercato.seguite)
        for i in range(0, len(coppie), 30):
            try:
                d = http.get(f"{DS}/latest/dex/pairs/solana/{','.join(coppie[i:i + 30])}")
            except ErroreFonte as e:
                log.warning("foto saltata: %s", e)
                continue
            for p in d.get("pairs") or []:
                c, m5 = leggi_coppia(p), (p.get("txns") or {}).get("m5") or {}
                c.update(ts=time.time(), vol_5m=(p.get("volume") or {}).get("m5") or 0, acquisti_5m=m5.get("buys") or 0,
                         vendite_5m=m5.get("sells") or 0)
                righe.append([c[k] for k in FOTO])
        db.execute("BEGIN")
        db.executemany(f"INSERT INTO foto VALUES ({','.join('?' * len(FOTO))})", righe)
        db.execute("COMMIT")
        fine.wait(max(0, PASSO_SEC - (time.monotonic() - giro)))


def controlla_rischi(percorso, mercato, fine):
    """Un report antitruffa per ogni moneta seguita, rinnovato ogni 40 minuti."""
    db, fonte, fatti = apri(percorso), Mercato(), {}
    fonte.http.PAUSA = {**Http.PAUSA, "api.rugcheck.xyz": 2.5}
    while not fine.is_set():
        mancano = [m for m in list(mercato.seguite.values()) if time.time() - fatti.get(m, 0) > 2400]
        for mint in mancano[:10]:
            if fine.is_set():
                return
            r = fonte.rischio(mint)
            fatti[mint] = time.time() if r else time.time() - 2100  # se manca riprova dopo 5 minuti
            if r:
                db.execute("INSERT INTO rischi VALUES (?,?,?)", (time.time(), mint, json.dumps(r)))
        if not mancano:
            fine.wait(5)


def registra(minuti):
    logging.basicConfig(filename=QUI / "memebot.log", level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    cfg = tomllib.loads((QUI / "config.toml").read_text(encoding="utf-8"))
    del cfg["simulazione"]  # questo conto finto usa le regole severe dei soldi veri; quelle larghe le usa `esplora`
    dati, fine = QUI / "allenamento.db", threading.Event()
    mercato = MercatoRegistrato(dati)
    motore = Motore(cfg, Archivio(QUI / "memebot.db"), mercato, Avvisi(), "sim")
    fili = [threading.Thread(target=f, args=(dati, mercato, fine), daemon=True) for f in (fotografa, controlla_rischi)]
    for f in fili:
        f.start()
    try:
        motore.gira(minuti * 60)
    finally:
        fine.set()
        for f in fili:
            f.join(20)
    print("\n" + motore.riepilogo())


# ---------- esplorazione: tante operazioni finte, per raccogliere esperienza ----------
class MercatoDaDati:
    """Legge ciò che `registra` sta salvando: nessuna richiesta in più ai siti."""

    def __init__(self, percorso, orologio=time.time):
        self.db, self.ora = apri(percorso), orologio

    def _foto(self):
        ora = self.ora()
        righe = self.db.execute(f"SELECT {', '.join(FOTO)} FROM foto WHERE ts > ? AND ts <= ? ORDER BY ts", (ora - 60, ora)).fetchall()
        if not righe:
            raise ErroreFonte("la registrazione è ferma")
        esito = {}
        for riga_ in righe:
            f = dict(zip(FOTO, riga_))
            esito[f["coppia"]] = {**f, "url": f"https://dexscreener.com/solana/{f['coppia']}"}
        return esito

    def scopri(self):
        return {f["mint"]: f["creata"] for f in self._foto().values()}

    def coppie_per_mint(self, mint):
        return {f["mint"]: f for f in self._foto().values() if f["mint"] in mint}

    def prezzi(self, coppie):
        foto = self._foto()
        return {c: foto[c] for c in coppie if c in foto}

    def trader_unici(self, coppie):
        foto, esito = self._foto(), {}
        for c in coppie:
            r = self.db.execute("SELECT compratori, venditori, unici FROM trader WHERE coppia=? AND ts>? ORDER BY ts DESC LIMIT 1", (c, self.ora() - 900)).fetchone()
            if r or c in foto:
                esito[c] = r or stima_trader(foto[c])
        return esito

    def rischio(self, mint):
        r = self.db.execute("SELECT dati FROM rischi WHERE mint=? ORDER BY ts DESC LIMIT 1", (mint,)).fetchone()
        return json.loads(r[0]) if r else None


def stima_trader(f):
    """Stima prudente dagli scambi, quando il numero di trader unici non è disponibile."""
    return f["acquisti_1h"] * .45, f["vendite_1h"] * .45, (f["acquisti_1h"] + f["vendite_1h"]) * .35


def esplora(minuti):
    logging.basicConfig(filename=QUI / "esplora.log", level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    cfg = tomllib.loads((QUI / "config.toml").read_text(encoding="utf-8"))
    motore = Motore(cfg, Archivio(QUI / "esplora.db"), MercatoDaDati(QUI / "allenamento.db"), Avvisi(), "sim")
    motore.gira(minuti * 60)
    print("\n" + motore.riepilogo())


def esporta(percorso, archivio=None):
    """Scrive le operazioni finte per l'app, solo se ne è cambiata qualcuna. Restituisce True se ha scritto."""
    u = tomllib.loads((QUI / "config.toml").read_text(encoding="utf-8"))["uscita"]
    ops = []
    for o in (archivio or Archivio(QUI / "esplora.db")).operazioni("sim", "aperta", "chiusa")[-200:]:
        ops.append({**asdict(o), "id": 1_000_000 + o.id, "valida": False, "bot": True, "vendite": [[o.chiusa_ts, 1]] if o.chiusa_ts else [],
                    "sl": o.prezzo_entrata * (1 - u["stop_loss_pct"] / 100), "tp": o.prezzo_entrata * (1 + u["obiettivo_pct"] / 100)})
    percorso = Path(percorso)
    prima = json.loads(percorso.read_text(encoding="utf-8"))["operazioni"] if percorso.exists() else None
    firma = lambda v: [(o["id"], o["stato"], o["obiettivo_fatto"]) for o in v or []]
    if prima is not None and firma(prima) == firma(ops):
        return False
    percorso.write_text(json.dumps({"operazioni": ops}, ensure_ascii=False), encoding="utf-8")
    return True


def righe_stop(operazioni, cfg):
    """Per ogni stop loss chiuso sulle memecoin: livello, innesco, uscita (in % dall'ingresso) e perdita oltre il previsto in euro."""
    base, righe = Operazione("sim", "", "", "", 0, 0, 0), []
    for d in operazioni:
        if d.get("mercato") == "forex" or d["stato"] != "chiusa" or d["motivo"] != "stop loss":
            continue
        op = Operazione(**{k: d.get(k, v) for k, v in asdict(base).items()})
        var = lambda p: 100 * (p / op.prezzo_entrata - 1)
        # senza il prezzo dell'innesco resta solo l'eccesso totale: lo ricavo fingendo che la vendita sia stata immediata
        parti = regole.scomponi_stop(op, d["sl"], cfg)
        intero = parti or regole.scomponi_stop(replace(op, innesco_prezzo=op.ultimo_prezzo, innesco_liquidita=op.ultima_liquidita), d["sl"], cfg)
        righe.append({"simbolo": op.simbolo, "stop": var(d["sl"]), "innesco": var(op.innesco_prezzo) if op.innesco_prezzo else None, "uscita": var(op.ultimo_prezzo),
                      "risultato": op.guadagno, "oltre": intero[1] + intero[2] if intero else None, "crollo": parti and parti[1], "ritardo": parti and parti[2]})
    return righe


def mostra_stop(percorso):
    cfg = tomllib.loads((QUI / "config.toml").read_text(encoding="utf-8"))
    n = lambda x, f: "ignoto" if x is None else format(x, f)
    print(f"{'moneta':<16} {'stop':>7} {'innesco':>7} {'uscita':>7} {'esito €':>8} {'oltre €':>8} {'crollo €':>8} {'attesa €':>8}")
    for r in righe_stop(json.loads(Path(percorso).read_text(encoding="utf-8"))["operazioni"], cfg):
        print(f"{r['simbolo']:<16} {r['stop']:>+6.0f}% {n(r['innesco'], '+.0f'):>7} {r['uscita']:>+6.0f}% {r['risultato']:>+8.2f} "
              f"{n(r['oltre'], '+.2f'):>8} {n(r['crollo'], '+.2f'):>8} {n(r['ritardo'], '+.2f'):>8}")


# ---------- prova delle regole sui dati registrati ----------
class Dati:
    def __init__(self, percorso):
        db = sqlite3.connect(f"file:{percorso}?mode=ro", uri=True)
        self.foto, self.tempi, self.trader, self.rischi = {}, {}, {}, {}
        for riga in db.execute(f"SELECT {', '.join(FOTO)} FROM foto ORDER BY ts"):
            f = dict(zip(FOTO, riga))
            self.foto.setdefault(f["coppia"], []).append(f)
        self.tempi = {k: [f["ts"] for f in v] for k, v in self.foto.items()}
        for ts, coppia, *t in db.execute("SELECT * FROM trader ORDER BY ts"):
            self.trader.setdefault(coppia, []).append((ts, tuple(t)))
        for _, mint, d in db.execute("SELECT * FROM rischi ORDER BY ts DESC"):
            self.rischi[mint] = json.loads(d)  # resta il primo report, quello che si conosceva all'inizio
        self.inizio = min((t[0] for t in self.tempi.values()), default=0)
        self.fine = max((t[-1] for t in self.tempi.values()), default=0)

    def a(self, coppia, t):
        """Ultima foto nota all'istante t, al massimo di 40 secondi prima."""
        i = bisect.bisect_right(self.tempi[coppia], t) - 1
        return self.foto[coppia][i] if i >= 0 and t - self.tempi[coppia][i] <= 40 else None

    def trader_a(self, f):
        """Trader unici noti in quel momento, altrimenti una stima prudente dagli scambi."""
        noti = [x for ts, x in self.trader.get(f["coppia"], []) if f["ts"] - 900 <= ts <= f["ts"]]
        return noti[-1] if noti else stima_trader(f)


def rigioca(dati, coppia, t_segnale, prezzo_segnale, cfg):
    """Una sola operazione, con gli stessi ritardi e costi del motore. None se non si compra o se i dati finiscono prima."""
    t, k = cfg["tempi"], cfg["capitale"]
    i = bisect.bisect_left(dati.tempi[coppia], t_segnale + t["ritardo_umano_sec"])
    foto = dati.foto[coppia]
    if i >= len(foto) or foto[i]["ts"] - t_segnale > t["scadenza_segnale_sec"] or not foto[i]["prezzo"]:
        return None
    f = foto[i]
    if not -10 <= 100 * (f["prezzo"] / prezzo_segnale - 1) <= cfg["uscita"]["rincorsa_max_pct"]:
        return None
    op = Operazione("sim", f["mint"], coppia, f["simbolo"], t_segnale, prezzo_segnale, 0, "aperta", f["ts"], f["prezzo"], f["liquidita"] or 0,
                    k["puntata_eur"], regole.compra(k["puntata_eur"], f["prezzo"], f["liquidita"], cfg), massimo=f["prezzo"])
    for f in foto[i + 1:]:
        if not f["prezzo"]:
            continue
        op.massimo = max(op.massimo, f["prezzo"])
        scelta = regole.decidi_uscita(op, f["prezzo"], f["liquidita"], f["ts"], cfg)
        if scelta and scelta[0] > op.vendita_quota:
            op.vendita_ts = op.vendita_ts or f["ts"]
            op.vendita_quota, op.vendita_motivo = scelta
        if op.vendita_quota and f["ts"] - op.vendita_ts >= t["ritardo_umano_sec"]:
            op.incassato += regole.vendi(op.quantita * op.vendita_quota, f["prezzo"], f["liquidita"], cfg)
            op.quantita *= 1 - op.vendita_quota
            if op.vendita_quota >= 1:
                op.stato, op.chiusa_ts, op.motivo, op.ultimo_prezzo = "chiusa", f["ts"], op.vendita_motivo, f["prezzo"]
                return op
            op.obiettivo_fatto, op.vendita_quota, op.vendita_ts = 1, 0.0, 0.0
    return None


def ingressi(dati, cfg, da, a, attesa=1500):
    """Segnali che il bot avrebbe dato: filtri superati in due controlli di fila. Stessa moneta al massimo ogni 25 minuti."""
    esito, minimo = [], cfg["filtri"]["punteggio_min"]
    for coppia, foto in dati.foto.items():
        rischio, prima, libero = dati.rischi.get(foto[0]["mint"]), None, 0
        if rischio is None or regole.filtri_rischio(rischio, (1e9, 1e9, 1e9), cfg):
            continue
        t = da
        while t < a:
            f, buona = dati.a(coppia, t), False
            if f and t >= libero and not regole.filtri_mercato(f, cfg, t):
                trader = dati.trader_a(f)
                buona = not regole.filtri_rischio(rischio, trader, cfg) and regole.punteggio(f, rischio, trader) >= minimo
            if buona and prima and f["prezzo"] >= prima * .95:
                esito.append((coppia, t, f["prezzo"]))
                libero, buona = t + attesa, False
            prima = f["prezzo"] if buona else None
            t += cfg["tempi"]["ricerca_sec"]
    return esito


def tipo(f):
    """In che momento è la moneta: gli stessi quattro casi di Scuola.tipo in docs/scuola.js."""
    return ("spinta" if f["var_5m"] >= 0 else "respiro") if f["var_1h"] >= 0 else ("rimbalzo" if f["var_5m"] >= 0 else "discesa")


def casi(percorso, uscita):
    """Ogni ingresso possibile nei dati registrati, rigiocato con tutte le uscite di [apprendimento.meme]: [ora, tipo, moneta, {uscita: euro}]."""
    base = tomllib.loads((QUI / "config.toml").read_text(encoding="utf-8"))
    dati, cfg, esito = Dati(percorso), regole.per_modo(base, "sim"), []
    for coppia, t, p in ingressi(dati, cfg, dati.inizio, dati.fine, attesa=900):
        g = {n: rigioca(dati, coppia, t, p, con(cfg, {"uscita": u})) for n, u in base["apprendimento"]["meme"].items()}
        if all(g.values()):
            esito.append([t, tipo(dati.a(coppia, t)), dati.foto[coppia][0]["simbolo"], {n: o.guadagno for n, o in g.items()}])
    Path(uscita).write_text(json.dumps(sorted(esito)), encoding="utf-8")
    print(len(esito), "casi")


def valuta(dati, cfg, da, a):
    fine = cfg["uscita"]["durata_max_ore"] * 3600 + 180
    ops = [rigioca(dati, *s, cfg) for s in ingressi(dati, cfg, da, a - fine)]
    return [o for o in ops if o]


def voto(ops):
    """Media meno un errore standard: premia chi guadagna spesso, non chi ha avuto un colpo di fortuna."""
    g = [o.guadagno for o in ops]
    if len(g) < 8 or len({o.mint for o in ops}) < 5:
        return -math.inf
    m = sum(g) / len(g)
    return m - math.sqrt(sum((x - m) ** 2 for x in g) / (len(g) - 1) / len(g))


def riga(nome, ops):
    g = [o.guadagno for o in ops]
    if not g:
        return f"{nome:<34} nessuna operazione"
    return (f"{nome:<34} {len(g):>3} op su {len({o.mint for o in ops}):>2} monete, in guadagno {100 * sum(x > 0 for x in g) / len(g):>3.0f}%, "
            f"media {sum(g) / len(g):+.2f} €, totale {sum(g):+.2f} €, senza la migliore {sum(g) - max(g):+.2f} €")


def varianti(gruppo):
    if gruppo == "ingresso":
        for m5, h1, liq, p in itertools.product([(-5, 15), (0, 15), (3, 25), (-20, 0)], [(5, 150), (20, 300), (-50, 50), (-90, 1000)], [15000, 25000, 40000], [0, 45, 55]):
            yield {"filtri": dict(variazione_5m_min=m5[0], variazione_5m_max=m5[1], variazione_1h_min=h1[0], variazione_1h_max=h1[1], liquidita_min_usd=liq, punteggio_min=p)}
    else:
        for stop, (ob, quota), (da, tr) in itertools.product([8, 12, 18, 25], [(15, 1.0), (25, 1.0), (25, .5), (45, .5), (45, 1.0)], [(10, 8), (15, 12), (25, 25)]):
            yield {"uscita": dict(stop_loss_pct=stop, obiettivo_pct=ob, quota_obiettivo=quota, trailing_da_pct=da, trailing_pct=tr)}


def con(cfg, cambi):
    nuovo = copy.deepcopy(cfg)
    for parte, valori in cambi.items():
        nuovo[parte].update(valori)
    return nuovo


def prova(percorso, quota=.6):
    cfg, dati = tomllib.loads((QUI / "config.toml").read_text(encoding="utf-8")), Dati(percorso)
    meta = dati.inizio + quota * (dati.fine - dati.inizio)
    print(f"Dati: {(dati.fine - dati.inizio) / 60:.0f} minuti, {len(dati.foto)} monete, {len(dati.rischi)} con controllo antitruffa")
    migliore, provate = cfg, 0
    for gruppo in ("uscita", "ingresso", "uscita"):
        scelte = [con(migliore, v) for v in varianti(gruppo)]
        provate += len(scelte)
        migliore = max([migliore, *scelte], key=lambda c: voto(valuta(dati, c, dati.inizio, meta)))
    print(f"Combinazioni provate: {provate}\n")
    for nome, c in (("regole severe", cfg), ("regole larghe", regole.per_modo(cfg, "sim")), ("regole allenate", migliore)):
        print(riga(nome + ", allenamento", valuta(dati, c, dati.inizio, meta)))
        print(riga(nome + ", verifica", valuta(dati, c, meta, dati.fine)))
    diverse = {p: {k: v for k, v in migliore[p].items() if v != cfg[p][k]} for p in ("filtri", "uscita")}
    print("\nDifferenze:", json.dumps(diverse, ensure_ascii=False))
    return migliore


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__)
    sub = ap.add_subparsers(dest="cmd", required=True)
    r = sub.add_parser("registra", help="opera in simulazione e registra il mercato")
    r.add_argument("--minuti", type=float, default=115)
    e = sub.add_parser("esplora", help="molte operazioni finte con filtri di mercato larghi, mentre registra è attivo")
    e.add_argument("--minuti", type=float, default=100)
    p = sub.add_parser("prova", help="confronta regole diverse sui dati registrati")
    p.add_argument("--dati", default=QUI / "allenamento.db")
    x = sub.add_parser("esporta", help="scrive le operazioni di esplora in un file per l'app")
    x.add_argument("file")
    c = sub.add_parser("casi", help="ogni ingresso possibile rigiocato con tutte le uscite")
    c.add_argument("file")
    c.add_argument("--dati", default=QUI / "allenamento.db")
    s = sub.add_parser("stop", help="quanto gli stop loss hanno perso oltre il previsto")
    s.add_argument("file")
    args = ap.parse_args()
    if args.cmd == "stop":
        raise SystemExit(mostra_stop(args.file))
    if args.cmd == "casi":
        raise SystemExit(casi(args.dati, args.file))
    if args.cmd == "esporta":
        raise SystemExit(0 if esporta(args.file) else 3)
    prova(args.dati) if args.cmd == "prova" else {"registra": registra, "esplora": esplora}[args.cmd](args.minuti)

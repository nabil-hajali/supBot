"""Allenamento: registra il mercato dal vivo e intanto opera in simulazione (soldi finti).

python allena.py registra --minuti 115
"""
import argparse
import json
import logging
import sqlite3
import threading
import time
import tomllib
from pathlib import Path

from archivio import Archivio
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


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__)
    sub = ap.add_subparsers(dest="cmd", required=True)
    r = sub.add_parser("registra", help="opera in simulazione e registra il mercato")
    r.add_argument("--minuti", type=float, default=115)
    args = ap.parse_args()
    registra(args.minuti)

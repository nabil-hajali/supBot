"""Archivio SQLite: monete osservate e operazioni. Sopravvive ai riavvii."""
import sqlite3
import time
from contextlib import contextmanager
from dataclasses import asdict, dataclass, fields
from datetime import datetime


@dataclass
class Operazione:
    modo: str                     # "sim" o "reale"
    mint: str
    coppia: str
    simbolo: str
    segnale_ts: float
    segnale_prezzo: float
    punteggio: float
    stato: str = "segnale"        # segnale -> aperta -> chiusa, oppure annullata
    aperta_ts: float = 0.0
    prezzo_entrata: float = 0.0
    liquidita_entrata: float = 0.0
    spesa: float = 0.0
    quantita: float = 0.0
    incassato: float = 0.0
    massimo: float = 0.0
    obiettivo_fatto: int = 0
    ultimo_prezzo: float = 0.0
    ultima_liquidita: float = 0.0
    visto_ts: float = 0.0
    vendita_quota: float = 0.0    # > 0: vendita decisa ma non ancora eseguita
    vendita_motivo: str = ""
    vendita_ts: float = 0.0
    avviso_ts: float = 0.0
    innesco_ts: float = 0.0       # quando è scattata l'ultima regola di uscita, e a che prezzo e liquidità
    innesco_prezzo: float = 0.0
    innesco_liquidita: float = 0.0
    chiusa_ts: float = 0.0
    motivo: str = ""
    valida: int = 1               # conta per l'esame: passa anche i filtri severi dei soldi veri
    id: int | None = None

    @property
    def guadagno(self):
        return self.incassato - self.spesa


CAMPI = [f.name for f in fields(Operazione) if f.name != "id"]


class Archivio:
    def __init__(self, percorso):
        self.db = sqlite3.connect(percorso, timeout=15, isolation_level=None)
        self.db.row_factory = sqlite3.Row
        self.db.execute("PRAGMA journal_mode=WAL")
        self.db.execute(f"CREATE TABLE IF NOT EXISTS operazioni (id INTEGER PRIMARY KEY, {', '.join(CAMPI)})")
        presenti = [r["name"] for r in self.db.execute("PRAGMA table_info(operazioni)")]
        for nome, iniziale in (("valida", 1), ("innesco_ts", 0), ("innesco_prezzo", 0), ("innesco_liquidita", 0)):
            if nome not in presenti:  # archivio creato da una versione precedente
                self.db.execute(f"ALTER TABLE operazioni ADD COLUMN {nome} DEFAULT {iniziale}")
        self.db.execute("CREATE TABLE IF NOT EXISTS osservate (mint TEXT PRIMARY KEY, creata REAL)")
        self.db.execute("CREATE TABLE IF NOT EXISTS impostazioni (chiave TEXT PRIMARY KEY, valore TEXT)")

    def leggi(self, chiave, predefinito=None):
        r = self.db.execute("SELECT valore FROM impostazioni WHERE chiave=?", (chiave,)).fetchone()
        return r["valore"] if r else predefinito

    def scrivi(self, chiave, valore):
        self.db.execute("INSERT OR REPLACE INTO impostazioni VALUES (?, ?)", (chiave, str(valore)))

    @contextmanager
    def transazione(self):
        """Blocca le scritture altrui: il comando 'comprato' può girare insieme al bot."""
        self.db.execute("BEGIN IMMEDIATE")
        try:
            yield
        except BaseException:
            self.db.execute("ROLLBACK")
            raise
        self.db.execute("COMMIT")

    def salva(self, op):
        d = asdict(op)
        d.pop("id")
        if op.id is None:
            cur = self.db.execute(
                f"INSERT INTO operazioni ({', '.join(CAMPI)}) VALUES ({', '.join('?' * len(CAMPI))})", list(d.values()))
            op.id = cur.lastrowid
        else:
            self.db.execute(f"UPDATE operazioni SET {', '.join(c + '=?' for c in CAMPI)} WHERE id=?", [*d.values(), op.id])

    def operazioni(self, modo, *stati):
        q = "SELECT * FROM operazioni WHERE modo=?"
        if stati:
            q += f" AND stato IN ({', '.join('?' * len(stati))})"
        return [Operazione(**dict(r)) for r in self.db.execute(q + " ORDER BY id", [modo, *stati])]

    def gia_vista(self, modo, mint, da=0):
        """La moneta è in corso, oppure è stata segnalata o chiusa dopo l'istante `da`."""
        q = "SELECT 1 FROM operazioni WHERE modo=? AND mint=? AND (stato IN ('segnale', 'aperta') OR max(chiusa_ts, segnale_ts) >= ?)"
        return self.db.execute(q, (modo, mint, da)).fetchone() is not None

    def osserva(self, trovate):
        self.db.executemany("INSERT OR IGNORE INTO osservate VALUES (?, ?)", trovate.items())

    def da_controllare(self, eta_min_ore, eta_max_ore, limite=600):
        ora = time.time()
        self.db.execute("DELETE FROM osservate WHERE creata < ?", (ora - eta_max_ore * 3600,))
        q = "SELECT mint FROM osservate WHERE creata <= ? ORDER BY creata DESC LIMIT ?"
        return [r["mint"] for r in self.db.execute(q, (ora - eta_min_ore * 3600, limite))]

    def dimentica(self, mint):
        self.db.executemany("DELETE FROM osservate WHERE mint=?", [(m,) for m in mint])

    def situazione(self, modo, capitale, valore):
        """`valore(op)` = euro ottenibili vendendo ora tutta la posizione."""
        oggi = datetime.now().date()
        usate = self.operazioni(modo, "aperta", "chiusa")
        aperte = [o for o in usate if o.stato == "aperta"]
        chiuse = [o for o in usate if o.stato == "chiusa"]
        cassa = capitale + sum(o.guadagno for o in usate)
        return {
            "cassa": cassa,
            "patrimonio": cassa + sum(valore(o) for o in aperte),
            "aperte": aperte,
            "chiuse": chiuse,
            "oggi_n": sum(datetime.fromtimestamp(o.aperta_ts).date() == oggi for o in usate),
            "oggi_pnl": sum(o.guadagno for o in chiuse if datetime.fromtimestamp(o.chiusa_ts).date() == oggi),
        }

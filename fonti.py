"""Dati di mercato pubblici: GeckoTerminal, DexScreener, RugCheck. Nessuna chiave richiesta."""
import json
import logging
import time
import urllib.error
import urllib.request
from datetime import datetime

log = logging.getLogger("memebot")

GT = "https://api.geckoterminal.com/api/v2/networks/solana"
DS = "https://api.dexscreener.com"
RC = "https://api.rugcheck.xyz/v1"
SOL = "So11111111111111111111111111111111111111112"
QUOTE_OK = {
    SOL,
    "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",  # USDC
    "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB",  # USDT
}
ESTENSIONI_PERICOLOSE = ("nonTransferable", "transferFeeConfig", "permanentDelegate", "transferHook", "pausableConfig")
SISTEMA = "11111111111111111111111111111111"


class ErroreFonte(Exception):
    pass


class Http:
    """GET con pausa minima per host e stop temporaneo quando il sito chiede di rallentare."""

    PAUSA = {"api.geckoterminal.com": 6.0, "api.rugcheck.xyz": 1.0, "api.dexscreener.com": 0.25}

    def __init__(self):
        self.prossima = {}
        self.fermo_fino = {}
        self.rifiuti = {}

    def get(self, url):
        host = url.split("/")[2]
        ora = time.monotonic()
        if ora < self.fermo_fino.get(host, 0):
            raise ErroreFonte(f"{host} in pausa per troppe richieste")
        time.sleep(max(0, self.prossima.get(host, 0) - ora))
        self.prossima[host] = time.monotonic() + self.PAUSA.get(host, 0.5)
        req = urllib.request.Request(url, headers={"Accept": "application/json", "User-Agent": "memebot/1.0"})
        try:
            with urllib.request.urlopen(req, timeout=10) as r:
                dati = json.load(r)
                self.rifiuti[host] = 0
                return dati
        except urllib.error.HTTPError as e:
            if e.code == 429:  # pausa di 10, 20, 40, 80 secondi se insiste
                n = self.rifiuti[host] = self.rifiuti.get(host, 0) + 1
                self.fermo_fino[host] = time.monotonic() + min(80, 5 * 2 ** n)
            raise ErroreFonte(f"{host}: HTTP {e.code}") from e
        except (OSError, ValueError) as e:
            raise ErroreFonte(f"{host}: {e}") from e


def _num(x):
    try:
        return float(x)
    except (TypeError, ValueError):
        return None


def leggi_coppia(p):
    """Converte una coppia DexScreener nel formato usato dal bot."""
    tx, vol, var = p.get("txns") or {}, p.get("volume") or {}, p.get("priceChange") or {}
    h1 = tx.get("h1") or {}
    return {
        "mint": p["baseToken"]["address"],
        "simbolo": (p["baseToken"].get("symbol") or "?")[:16],
        "quote": p["quoteToken"]["address"],
        "coppia": p["pairAddress"],
        "dex": p.get("dexId"),
        "url": p.get("url"),
        "prezzo": _num(p.get("priceUsd")),
        "liquidita": _num((p.get("liquidity") or {}).get("usd")),
        "cap": _num(p.get("marketCap")) or _num(p.get("fdv")),
        "creata": (p.get("pairCreatedAt") or 0) / 1000,
        "vol_1h": _num(vol.get("h1")) or 0.0,
        "acquisti_1h": h1.get("buys") or 0,
        "vendite_1h": h1.get("sells") or 0,
        "var_5m": _num(var.get("m5")) or 0.0,
        "var_1h": _num(var.get("h1")) or 0.0,
    }


def leggi_rischio(r):
    """Estrae da un report RugCheck solo ciò che serve ai filtri."""
    mercati = r.get("markets") or []
    pool = {m.get("pubkey") for m in mercati} | {(m.get("liquidityAAccount") or {}).get("owner") for m in mercati}
    noti = {k for k, v in (r.get("knownAccounts") or {}).items() if (v or {}).get("type") in ("AMM", "LOCKER")}
    veri = [h for h in r.get("topHolders") or [] if h.get("owner") not in pool | noti]

    def usd(m):
        lp = m.get("lp") or {}
        return (lp.get("quoteUSD") or 0) + (lp.get("baseUSD") or 0)

    principale = max(mercati, key=usd, default=None)
    ext = r.get("token_extensions") or {}
    fornitura = (r.get("token") or {}).get("supply") or 0
    return {
        "truffa": bool(r.get("rugged")),
        "conio": r.get("mintAuthority") not in (None, "", SISTEMA),
        "congelamento": r.get("freezeAuthority") not in (None, "", SISTEMA),
        "estensioni": [k for k in ESTENSIONI_PERICOLOSE if ext.get(k)],
        "tassa": ((r.get("transferFee") or {}).get("pct") or 0) > 0,
        "pericoli": [x.get("name", "?") for x in r.get("risks") or [] if x.get("level") == "danger"],
        "lp_pct": ((principale or {}).get("lp") or {}).get("lpLockedPct") or 0.0,
        "detentori": r.get("totalHolders") or 0,
        "primi10_pct": sum(h.get("pct") or 0 for h in veri[:10]) if veri else None,
        "creatore_pct": 100 * (r.get("creatorBalance") or 0) / fornitura if fornitura else None,
        "insider": r.get("graphInsidersDetected") or 0,
    }


class Mercato:
    def __init__(self, http=None):
        self.http = http or Http()
        self.giro = 0
        self.unici = {}  # coppia -> (istante, (compratori, venditori, trader unici))

    def _ricorda_unici(self, pools):
        for p in pools:
            h = (p["attributes"].get("transactions") or {}).get("h1") or {}
            if h.get("unique_traders") is not None:
                self.unici[p["attributes"]["address"]] = (
                    time.monotonic(), (h.get("buyers") or 0, h.get("sellers") or 0, h["unique_traders"]))

    def _prova(self, url, vuoto):
        try:
            return self.http.get(url)
        except ErroreFonte as e:
            log.warning("fonte saltata: %s", e)
            return vuoto

    def scopri(self):
        """Indirizzi di monete da esaminare -> istante di creazione della pool (0 se ignoto)."""
        trovate = {}
        self.giro += 1
        durata, pagina = ("1h", 1) if self.giro % 2 else ("5m", 2)
        for coda in (f"trending_pools?duration={durata}&page=1", f"new_pools?page={pagina}"):
            pools = self._prova(f"{GT}/{coda}", {}).get("data") or []
            self._ricorda_unici(pools)
            for p in pools:
                rel = p["relationships"]
                if "new_pools" in coda and rel["dex"]["data"]["id"] == "pump-fun":
                    continue  # ancora sulla curva iniziale: non ha una vera liquidità
                mint = rel["base_token"]["data"]["id"].removeprefix("solana_")
                nata = p["attributes"].get("pool_created_at")
                trovate[mint] = datetime.fromisoformat(nata).timestamp() if nata else 0
        for coda in ("token-profiles/latest/v1", "token-boosts/latest/v1"):
            for t in self._prova(f"{DS}/{coda}", []):
                if t.get("chainId") == "solana":
                    trovate.setdefault(t["tokenAddress"], 0)
        return trovate

    def coppie_per_mint(self, mint):
        """Per ogni moneta la coppia SOL/USDC/USDT con più liquidità."""
        migliori = {}
        mint = list(mint)
        for i in range(0, len(mint), 30):
            for p in self._prova(f"{DS}/tokens/v1/solana/{','.join(mint[i:i + 30])}", []):
                c = leggi_coppia(p)
                if c["quote"] not in QUOTE_OK:
                    continue
                v = migliori.get(c["mint"])
                if v is None or (c["liquidita"] or 0) > (v["liquidita"] or 0):
                    migliori[c["mint"]] = c
        return migliori

    def prezzi(self, coppie):
        """Prezzo e liquidità attuali. Solleva ErroreFonte se il servizio non risponde."""
        esito = {}
        coppie = list(coppie)
        for i in range(0, len(coppie), 30):
            d = self.http.get(f"{DS}/latest/dex/pairs/solana/{','.join(coppie[i:i + 30])}")
            for p in d.get("pairs") or []:
                c = leggi_coppia(p)
                esito[c["coppia"]] = c
        return esito

    def trader_unici(self, coppie):
        """coppia -> (compratori, venditori, trader unici) nell'ultima ora. Dati vecchi al massimo 5 minuti."""
        coppie = list(coppie)
        limite = time.monotonic() - 300
        self.unici = {k: v for k, v in self.unici.items() if v[0] > limite}
        for tentativo in range(2):
            mancano = [c for c in coppie if c not in self.unici][:30]
            if not mancano:
                break
            if tentativo:
                time.sleep(11)  # supera la prima pausa per troppe richieste
            self._ricorda_unici(self._prova(f"{GT}/pools/multi/{','.join(mancano)}", {}).get("data") or [])
        return {c: self.unici[c][1] for c in coppie if c in self.unici}

    def rischio(self, mint):
        r = self._prova(f"{RC}/tokens/{mint}/report", None)
        return leggi_rischio(r) if r and r.get("mint") else None

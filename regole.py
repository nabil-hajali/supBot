"""Regole pure: filtri, punteggio, costi, uscita, limiti di rischio, esame. Nessun accesso a rete o disco."""
import math
import random


def per_modo(cfg, modo):
    """In simulazione valgono anche i valori di [simulazione]; con i soldi veri mai."""
    if modo != "sim" or "simulazione" not in cfg:
        return cfg
    return {**cfg, **{parte: {**cfg[parte], **valori} for parte, valori in cfg["simulazione"].items()}}


# ---------- ingresso ----------
def filtri_mercato(c, cfg, ora):
    """Motivi di scarto basati su prezzo, liquidità e scambi. Lista vuota = promossa."""
    f, no = cfg["filtri"], []
    eta = (ora - c["creata"]) / 3600 if c["creata"] else None
    liq, cap = c["liquidita"] or 0, c["cap"] or 0
    if eta is None or eta < f["eta_min_ore"]:
        no.append("troppo giovane")
    elif eta > f["eta_max_ore"]:
        no.append("troppo vecchia")
    if not c["prezzo"]:
        no.append("prezzo assente")
    if liq < f["liquidita_min_usd"]:
        no.append("poca liquidità")
    elif c["vol_1h"] / liq > f["volume_su_liquidita_max"]:
        no.append("volumi gonfiati")
    if not f["capitalizzazione_min_usd"] <= cap <= f["capitalizzazione_max_usd"]:
        no.append("capitalizzazione fuori range")
    elif liq / cap < f["liquidita_su_cap_min"]:
        no.append("liquidità bassa rispetto alla cap")
    if c["vol_1h"] < f["volume_1h_min_usd"] or c["acquisti_1h"] + c["vendite_1h"] < f["scambi_1h_min"]:
        no.append("pochi scambi")
    if c["vendite_1h"] < c["acquisti_1h"] * f["vendite_su_acquisti_min"]:
        no.append("quasi solo acquisti")
    if not f["variazione_5m_min"] <= c["var_5m"] <= f["variazione_5m_max"]:
        no.append("movimento 5m fuori range")
    if not f["variazione_1h_min"] <= c["var_1h"] <= f["variazione_1h_max"]:
        no.append("movimento 1h fuori range")
    return no


def filtri_rischio(r, trader, cfg):
    """Motivi di scarto basati su contratto e detentori. Se un dato manca, si scarta."""
    f, no = cfg["filtri"], []
    if r is None:
        return ["report di rischio assente"]
    if r["truffa"]:
        no.append("segnalata come truffa")
    if r["conio"]:
        no.append("si possono creare altri token")
    if r["congelamento"]:
        no.append("i token si possono congelare")
    if r["estensioni"] or r["tassa"]:
        no.append("contratto con trappole")
    if r["pericoli"]:
        no.append("RugCheck: " + ", ".join(r["pericoli"]))
    if r["lp_pct"] < f["lp_bloccata_min_pct"]:
        no.append("liquidità non bloccata")
    if r["detentori"] < f["detentori_min"]:
        no.append("pochi detentori")
    if r["primi10_pct"] is None or r["primi10_pct"] > f["primi10_max_pct"]:
        no.append("concentrata in poche mani")
    if r["creatore_pct"] is None or r["creatore_pct"] > f["creatore_max_pct"]:
        no.append("il creatore ne ha troppe")
    if trader is None:
        no.append("trader unici ignoti")
    elif trader[2] < f["trader_unici_1h_min"]:
        no.append("pochi trader unici")
    return no


def _01(x):
    return max(0.0, min(1.0, x))


def punteggio(c, r, trader):
    """0-100. È un ordinamento ragionato, non una probabilità di guadagno."""
    compratori, venditori, unici = trader
    pressione = _01((compratori / max(venditori, 1) - 0.8) / 0.8)
    ampiezza = _01((math.log10(max(unici, 1)) - 2) / 1.5)
    solidita = _01((c["liquidita"] / c["cap"]) / 0.25)
    v = c["var_1h"]
    slancio = _01(v / 40) if v <= 40 else _01((150 - v) / 110)
    distribuzione = _01((35 - r["primi10_pct"]) / 25)
    totale = 25 * pressione + 20 * ampiezza + 15 * solidita + 20 * slancio + 20 * distribuzione
    return round(max(0.0, totale - 10 * _01(r["insider"] / 50)), 1)


# ---------- costi ----------
def compra(eur, prezzo, liquidita, cfg):
    """Quantità di token ottenuta spendendo `eur`, costi compresi."""
    k = cfg["costi"]
    usd = max(0.0, eur - k["fisso_eur"]) * (1 - k["commissione_pct"] / 100) * (1 - k["slittamento_pct"] / 100) * k["eur_usd"]
    if not liquidita or not prezzo:
        return 0.0
    return usd / prezzo / (1 + usd / (liquidita / 2))


def vendi(quantita, prezzo, liquidita, cfg):
    """Euro incassati vendendo `quantita`, costi compresi. Senza liquidità non si incassa nulla."""
    k = cfg["costi"]
    if not liquidita or not prezzo or quantita <= 0:
        return 0.0
    usd = quantita * prezzo
    usd /= 1 + usd / (liquidita / 2)
    eur = usd / k["eur_usd"] * (1 - k["commissione_pct"] / 100) * (1 - k["slittamento_pct"] / 100)
    return max(0.0, eur - k["fisso_eur"])


# ---------- uscita ----------
def decidi_uscita(op, prezzo, liquidita, ora, cfg):
    """(quota da vendere sul residuo, motivo) oppure None. `op.massimo` deve essere già aggiornato."""
    u = cfg["uscita"]
    var = 100 * (prezzo / op.prezzo_entrata - 1)
    var_max = 100 * (op.massimo / op.prezzo_entrata - 1)
    ore = (ora - op.aperta_ts) / 3600
    if (liquidita or 0) < op.liquidita_entrata * (1 - u["fuga_liquidita_pct"] / 100):
        return 1.0, "liquidità in fuga"
    if var <= -u["stop_loss_pct"]:
        return 1.0, "stop loss"
    if var_max >= u["trailing_da_pct"] and prezzo <= op.massimo * (1 - u["trailing_pct"] / 100):
        return 1.0, "sceso dal massimo"
    if ore >= u["durata_max_ore"]:
        return 1.0, "tempo massimo"
    if ore >= u["stallo_ore"] and var < u["stallo_min_pct"] and not op.obiettivo_fatto:
        return 1.0, "non si muove"
    if var >= u["obiettivo_pct"] and not op.obiettivo_fatto:
        return u["quota_obiettivo"], "obiettivo raggiunto"
    return None


def scomponi_stop(op, stop, cfg):
    """Divide il risultato di uno stop loss in euro: (previsto allo stop, crollo oltre lo stop, ritardo della vendita).

    La somma è il risultato dell'operazione. None se l'uscita è un'altra o se manca il prezzo dell'innesco (operazioni vecchie).
    """
    if op.stato != "chiusa" or op.motivo != "stop loss" or op.obiettivo_fatto or not op.innesco_prezzo:
        return None
    q = compra(op.spesa, op.prezzo_entrata, op.liquidita_entrata, cfg)
    # in una pool a prodotto costante la liquidità in dollari segue la radice del prezzo
    previsto = vendi(q, stop, op.liquidita_entrata * math.sqrt(stop / op.prezzo_entrata), cfg)
    innesco = vendi(q, op.innesco_prezzo, op.innesco_liquidita, cfg)
    return previsto - op.spesa, innesco - previsto, op.incassato - innesco


# ---------- limiti ----------
def blocco_acquisti(cassa, patrimonio, aperte, oggi_n, oggi_pnl, cfg):
    """Motivo per cui non si può comprare adesso, oppure None."""
    c = cfg["capitale"]
    if patrimonio <= c["capitale_minimo_eur"]:
        return "capitale minimo raggiunto: esperimento finito"
    if oggi_pnl <= -c["perdita_max_giorno_eur"]:
        return "perdita massima di oggi raggiunta"
    if oggi_n >= c["max_operazioni_giorno"]:
        return "numero massimo di operazioni di oggi"
    if aperte >= c["max_posizioni"]:
        return "troppe posizioni aperte"
    if cassa < c["puntata_eur"]:
        return "cassa insufficiente"
    return None


# ---------- esame ----------
def fiducia(guadagni, prove=4000, seme=7):
    """% di ricampionamenti in cui il guadagno medio è positivo (bootstrap)."""
    if not guadagni:
        return 0.0
    rnd, n = random.Random(seme), len(guadagni)
    return 100 * sum(sum(rnd.choices(guadagni, k=n)) > 0 for _ in range(prove)) / prove


def esame(guadagni, giorni, cfg):
    """Lista di (criterio, superato, valore). I soldi veri hanno senso solo se sono tutti superati."""
    e, tot = cfg["esame"], sum(guadagni)
    senza_migliore = tot - max(guadagni, default=0)
    f = fiducia(guadagni)
    return [
        (f"almeno {e['operazioni_min']} operazioni chiuse", len(guadagni) >= e["operazioni_min"], str(len(guadagni))),
        (f"almeno {e['giorni_min']} giorni di prova", giorni >= e["giorni_min"], f"{giorni:.1f}"),
        ("guadagno totale positivo, costi inclusi", tot > 0, f"{tot:+.2f} €"),
        ("positivo anche senza l'operazione migliore", senza_migliore > 0, f"{senza_migliore:+.2f} €"),
        (f"fiducia statistica almeno {e['fiducia_min_pct']}%", f >= e["fiducia_min_pct"], f"{f:.0f}%"),
    ]

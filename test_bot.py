import copy
import json
import threading
import tomllib
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

import pytest

import regole
from archivio import Archivio, Operazione
from avvisi import Avvisi, Telegram
import fonti
from fonti import SOL, ErroreFonte, Mercato, leggi_rischio
from motore import Motore

COMPLETA = tomllib.loads((Path(__file__).parent / "config.toml").read_text(encoding="utf-8"))
CFG = {k: v for k, v in COMPLETA.items() if k != "simulazione"}  # regole severe, quelle dei soldi veri
T0 = 1_800_000_000.0

COPPIA = dict(mint="M", simbolo="TEST", quote=SOL, coppia="P", dex="pumpswap", url="http://x", prezzo=1.0, liquidita=40000.0,
              cap=200000.0, creata=T0 - 3 * 3600, vol_1h=60000.0, acquisti_1h=500, vendite_1h=350, var_5m=3.0, var_1h=40.0)
RISCHIO = dict(truffa=False, conio=False, congelamento=False, estensioni=[], tassa=False, pericoli=[], lp_pct=100.0,
               detentori=2000, primi10_pct=15.0, creatore_pct=0.0, insider=0)
TRADER = (400, 250, 550)


class FintoMercato:
    def __init__(self):
        self.c, self.giu, self.sparita = dict(COPPIA), False, False

    def scopri(self):
        return {"M": 0}

    def coppie_per_mint(self, mint):
        return {"M": dict(self.c)}

    def prezzi(self, coppie):
        if self.giu:
            raise ErroreFonte("giù")
        return {} if self.sparita else {"P": dict(self.c)}

    def trader_unici(self, coppie):
        return {p: TRADER for p in coppie}

    def rischio(self, mint):
        return dict(RISCHIO)


class Banco:
    def __init__(self, tmp_path, modo="sim", cfg=CFG):
        self.t, self.m, self.inviati = T0, FintoMercato(), []
        avvisi = Avvisi()
        avvisi.invia = lambda testo, bottoni=None: self.inviati.append((testo, bottoni))
        self.arc = Archivio(tmp_path / "t.db")
        self.b = Motore(copy.deepcopy(cfg), self.arc, self.m, avvisi, modo, orologio=lambda: self.t)

    def avanti(self, sec, prezzo=None, liq=None):
        self.t += sec
        if prezzo is not None:
            self.m.c["prezzo"] = prezzo
            self.m.c["liquidita"] = 40000 * prezzo ** 0.5 if liq is None else liq
        self.b.controlla()

    def op(self):
        return self.arc.operazioni(self.b.modo)[-1]

    def segnale(self):
        self.b.cerca()
        self.t += 60
        self.b.cerca()

    def compra(self):
        self.segnale()
        self.avanti(50)
        assert self.op().stato == "aperta"


@pytest.fixture
def banco(tmp_path):
    return Banco(tmp_path)


# ---------- filtri ----------
def test_moneta_sana_passa():
    assert regole.filtri_mercato(COPPIA, CFG, T0) == []
    assert regole.filtri_rischio(RISCHIO, TRADER, CFG) == []
    assert regole.punteggio(COPPIA, RISCHIO, TRADER) >= CFG["filtri"]["punteggio_min"]


@pytest.mark.parametrize("campo,valore,motivo", [
    ("creata", T0 - 600, "troppo giovane"), ("creata", 0, "troppo giovane"), ("creata", T0 - 86400, "troppo vecchia"),
    ("liquidita", None, "poca liquidità"), ("vol_1h", 40000 * 31, "volumi gonfiati"), ("cap", None, "capitalizzazione fuori range"),
    ("cap", 2_000_000.0, "liquidità bassa rispetto alla cap"), ("vol_1h", 100, "pochi scambi"),
    ("vendite_1h", 10, "quasi solo acquisti"), ("var_5m", 40, "movimento 5m fuori range"),
    ("var_1h", -99, "movimento 1h fuori range"), ("prezzo", None, "prezzo assente")])
def test_scarti_mercato(campo, valore, motivo):
    assert motivo in regole.filtri_mercato({**COPPIA, campo: valore}, CFG, T0)


@pytest.mark.parametrize("campo,valore", [
    ("truffa", True), ("conio", True), ("congelamento", True), ("estensioni", ["permanentDelegate"]), ("tassa", True),
    ("pericoli", ["x"]), ("lp_pct", 0), ("detentori", 10), ("primi10_pct", 60), ("primi10_pct", None), ("creatore_pct", 20)])
def test_scarti_rischio(campo, valore):
    assert len(regole.filtri_rischio({**RISCHIO, campo: valore}, TRADER, CFG)) == 1


def test_dati_mancanti_scartano():
    assert regole.filtri_rischio(None, TRADER, CFG)
    assert regole.filtri_rischio(RISCHIO, None, CFG)


def test_report_esclude_pool_e_locker_dai_detentori():
    h = lambda o, p: {"owner": o, "pct": p}
    r = leggi_rischio({"markets": [{"pubkey": "POOL", "lp": {"quoteUSD": 9, "lpLockedPct": 99}}, {"pubkey": "B", "lp": {"quoteUSD": 1, "lpLockedPct": 0}}],
                       "knownAccounts": {"LOCK": {"type": "LOCKER"}, "DEV": {"type": "CREATOR"}}, "token": {"supply": 1000}, "creatorBalance": 70,
                       "topHolders": [h("POOL", 40), h("LOCK", 20), h("DEV", 7), h("X", 3)], "token_extensions": {"transferFeeConfig": {"a": 1}}})
    assert (r["primi10_pct"], r["lp_pct"], r["creatore_pct"], r["estensioni"]) == (10, 99, 7.0, ["transferFeeConfig"])


# ---------- costi ----------
def test_andata_e_ritorno_costa_circa_8_per_cento():
    eur = regole.vendi(regole.compra(5, 1.0, 40000, CFG), 1.0, 40000, CFG)
    assert 4.5 < eur < 4.7


def test_senza_liquidita_non_si_incassa():
    assert regole.vendi(100, 1.0, 0, CFG) == 0 and regole.vendi(100, 1.0, None, CFG) == 0


# ---------- simulazione ----------
def test_serve_doppia_conferma_e_ritardo(banco):
    banco.b.cerca()
    assert not banco.arc.operazioni("sim")
    banco.t += 60
    banco.b.cerca()
    banco.avanti(10)
    assert banco.op().stato == "segnale"
    banco.avanti(40)
    assert banco.op().stato == "aperta"


def test_non_rincorre(banco):
    banco.segnale()
    banco.avanti(50, prezzo=1.2)
    assert banco.op().stato == "annullata" and banco.b.situazione()["cassa"] == 50


def test_stop_loss_eseguito_al_prezzo_dopo_il_ritardo(banco):
    banco.compra()
    banco.avanti(10, prezzo=0.74)
    assert banco.op().stato == "aperta"
    banco.avanti(50, prezzo=0.5)
    op = banco.op()
    assert op.stato == "chiusa" and op.motivo == "stop loss" and -2.8 < op.guadagno < -2.5


def test_crollo_totale_perde_solo_la_puntata(banco):
    banco.compra()
    banco.avanti(10, prezzo=0.01)
    banco.avanti(50)
    op = banco.op()
    assert op.motivo == "liquidità in fuga" and -5 <= op.guadagno < -4.9


def test_metà_a_obiettivo_poi_trailing(banco):
    banco.compra()
    banco.avanti(10, prezzo=1.5)
    banco.avanti(50)
    op = banco.op()
    assert op.stato == "aperta" and op.obiettivo_fatto and 3.3 < op.incassato < 3.6
    banco.avanti(10, prezzo=3.0)
    banco.avanti(10, prezzo=2.2)
    banco.avanti(50)
    op = banco.op()
    assert op.stato == "chiusa" and op.motivo == "sceso dal massimo" and 3.2 < op.guadagno < 3.7


def test_stallo(banco):
    banco.b.cfg["uscita"].update(stallo_ore=3, durata_max_ore=12)
    banco.compra()
    banco.avanti(3 * 3600 + 60, prezzo=1.02)
    banco.avanti(50)
    assert banco.op().motivo == "non si muove"


def test_chiude_dopo_15_minuti(banco):
    banco.compra()
    banco.avanti(14 * 60, prezzo=1.02)
    assert not banco.op().vendita_quota
    banco.avanti(61)
    banco.avanti(50)
    assert banco.op().stato == "chiusa" and banco.op().motivo == "tempo massimo"


def test_api_ferma_non_chiude_ma_avvisa_una_volta(banco):
    banco.compra()
    banco.m.giu = True
    for _ in range(100):
        banco.avanti(10)
    assert banco.op().stato == "aperta"
    assert sum("non ricevo prezzi" in t for t, _ in banco.inviati) == 1


def test_moneta_sparita_vale_zero(banco):
    banco.compra()
    banco.m.sparita = True
    banco.avanti(300)
    assert banco.op().stato == "aperta"
    banco.avanti(301)
    banco.avanti(50)
    assert banco.op().guadagno == -5


def test_mai_due_volte_la_stessa_moneta(banco):
    banco.compra()
    banco.avanti(10, prezzo=0.5)
    banco.avanti(50)
    banco.m.c = dict(COPPIA)
    banco.segnale()
    assert len(banco.arc.operazioni("sim")) == 1


def test_limiti():
    b = lambda cassa=50, patr=50, ap=0, n=0, pnl=0: regole.blocco_acquisti(cassa, patr, ap, n, pnl, CFG)
    assert b() is None
    assert all([b(cassa=4), b(patr=25), b(ap=3), b(n=8), b(pnl=-10)])


def test_riavvio_mantiene_le_posizioni(tmp_path):
    a = Banco(tmp_path)
    a.compra()
    b = Banco(tmp_path)
    b.t = a.t
    b.avanti(10, prezzo=0.6)
    b.avanti(50)
    assert b.op().stato == "chiusa"


# ---------- soldi veri ----------
def test_reale_non_fa_nulla_senza_conferma(tmp_path):
    x = Banco(tmp_path, "reale")
    x.segnale()
    x.avanti(200)
    assert x.op().stato == "segnale" and x.b.situazione()["cassa"] == 50
    x.avanti(200)
    assert x.op().stato == "annullata"


def test_reale_ciclo_completo(tmp_path):
    x = Banco(tmp_path, "reale")
    x.segnale()
    n = x.op().id
    assert "Registrata" in x.b.comando(f"/comprato {n} 5,00")
    assert "già aperta" in x.b.comando(f"comprato {n} 5")
    x.avanti(10, prezzo=1.5)
    assert "VENDI il 50%" in x.inviati[-1][0]
    inviati = len(x.inviati)
    x.avanti(10)
    assert len(x.inviati) == inviati
    x.avanti(120)
    assert len(x.inviati) == inviati + 1
    x.b.comando(f"venduto {n} 3.40")
    assert x.op().stato == "aperta" and x.op().obiettivo_fatto
    x.avanti(10, prezzo=0.7)
    assert "VENDI TUTTO" in x.inviati[-1][0]
    assert "risultato +0.00" in x.b.comando(f"venduto {n} 1.60")
    assert x.op().stato == "chiusa"


@pytest.mark.parametrize("testo", ["", "ciao", "comprato", "comprato x 5", "comprato 99 5", "venduto 1 nan", "venduto 1 -3", "salto"])
def test_comandi_sbagliati(tmp_path, testo):
    assert isinstance(Banco(tmp_path, "reale").b.comando(testo), str)


def test_doppio_tocco_non_vende_due_volte(tmp_path):
    x = Banco(tmp_path, "reale")
    x.segnale()
    n = x.op().id
    x.b.comando(f"comprato {n} 5")
    x.avanti(10, prezzo=1.5)
    bottone = x.inviati[-1][1][0][1]
    assert len(bottone.encode()) <= 64
    x.b.comando(bottone)
    assert "già registrata" in x.b.comando(bottone)
    assert x.op().stato == "aperta" and 3.3 < x.op().incassato < 3.6


def test_bottone_vecchio_non_vale_se_la_vendita_e_cambiata(tmp_path):
    x = Banco(tmp_path, "reale")
    x.segnale()
    n = x.op().id
    x.b.comando(f"comprato {n} 5")
    x.avanti(10, prezzo=1.5)
    vecchio = x.inviati[-1][1][0][1]
    x.avanti(10, prezzo=0.7)
    assert "più recente" in x.b.comando(vecchio) and x.op().incassato == 0
    x.b.comando(x.inviati[-1][1][0][1])
    assert x.op().stato == "chiusa"


# ---------- dal telefono ----------
def test_passaggio_al_reale(tmp_path):
    x = Banco(tmp_path)
    assert "per esempio" in x.b.comando("/reale")
    assert "Non superato" in x.b.comando("reale 47,50") and x.b.modo == "sim"
    assert "SOLDI VERI" in x.b.comando("reale 47,50 forza")
    assert (x.b.modo, x.arc.leggi("modo"), x.b.situazione()["cassa"]) == ("reale", "reale", 47.5)
    x.b.comando("simulazione")
    assert (x.b.modo, x.b.situazione()["cassa"]) == ("sim", 50)


def test_cambiare_modo_non_abbandona_le_posizioni_vere(tmp_path):
    x = Banco(tmp_path, "reale")
    x.segnale()
    x.b.comando(f"comprato {x.op().id} 5")
    x.b.comando("simulazione")
    x.avanti(10, prezzo=0.6)
    assert "VENDI TUTTO" in x.inviati[-1][0] and x.arc.operazioni("reale")[0].stato == "aperta"


def test_pausa(banco):
    banco.b.comando("pausa")
    banco.segnale()
    assert not banco.arc.operazioni("sim")
    banco.b.comando("riprendi")
    banco.segnale()
    assert banco.op().stato == "segnale"


def test_riepilogo_una_volta_al_giorno(banco):
    from datetime import datetime
    for ora in (datetime(2027, 1, 1, 8), datetime(2027, 1, 1, 9), datetime(2027, 1, 1, 15), datetime(2027, 1, 2, 10)):
        banco.b.buongiorno(ora)
    assert len(banco.inviati) == 2


def test_avvisa_se_le_fonti_tacciono(banco):
    banco.m.coppie_per_mint = lambda mint: {}
    for _ in range(40):
        banco.b.cerca()
    assert sum("fonti" in t for t, _ in banco.inviati) == 1


# ---------- esame ----------
def test_esame():
    ok = lambda g, giorni: [r[1] for r in regole.esame(g, giorni, CFG)]
    assert ok([], 0) == [False] * 5
    assert all(ok([1.0, -0.5] * 25, 8))
    assert ok([-1.0] * 49 + [60.0], 8)[2:4] == [True, False]   # un solo colpo fortunato non basta


# ---------- telegram ----------
def test_telegram_solo_dalla_mia_chat(capsys):
    ricevuti = []

    class H(BaseHTTPRequestHandler):
        def do_POST(self):
            d = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            ricevuti.append((self.path, d))
            msg = lambda c, t: {"message": {"chat": {"id": c}, "text": t}}
            r = [{"update_id": 5, **msg(1, "stato")}, {"update_id": 6, **msg(2, "venduto 1 0")},
                 {"update_id": 7, "callback_query": {"id": "q", "data": "salto 3", **msg(1, "")}}] if "getUpdates" in self.path else {}
            corpo = json.dumps({"ok": True, "result": r}).encode()
            self.send_response(200)
            self.end_headers()
            self.wfile.write(corpo)

        def log_message(self, *a):
            pass

    srv = HTTPServer(("127.0.0.1", 0), H)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    tg = Telegram("TOK", 1, f"http://127.0.0.1:{srv.server_port}")
    assert tg.leggi() == ["stato", "salto 3"] and tg.offset == 8
    Avvisi(tg).invia("ciao", [("a", "b")])
    assert ricevuti[-1][1]["reply_markup"]["inline_keyboard"][0][0]["callback_data"] == "b"
    srv.shutdown()


def test_errore_telegram_non_mostra_il_token(caplog):
    assert Telegram("SEGRETO", 1, "http://127.0.0.1:1").chiama("getMe") is None
    assert "SEGRETO" not in caplog.text and caplog.text


# ---------- fonti ----------
def pool(indirizzo, unici):
    return {"attributes": {"address": indirizzo, "transactions": {"h1": {"buyers": 1, "sellers": 1, "unique_traders": unici}}}}


def test_trader_unici_riprova_e_poi_usa_la_memoria(monkeypatch):
    monkeypatch.setattr(fonti.time, "sleep", lambda s: None)

    class H:
        n = 0

        def get(self, url):
            self.n += 1
            if self.n == 1:
                raise ErroreFonte("429")
            return {"data": [pool("A", 9)]}

    m = Mercato(H())
    assert m.trader_unici(["A"]) == {"A": (1, 1, 9)} and m.http.n == 2
    assert m.trader_unici(["A"]) == {"A": (1, 1, 9)} and m.http.n == 2


def test_fonti_tutte_giu_non_bloccano(monkeypatch):
    monkeypatch.setattr(fonti.time, "sleep", lambda s: None)

    class Giu:
        def get(self, url):
            raise ErroreFonte("giù")

    m = Mercato(Giu())
    assert m.scopri() == {} and m.coppie_per_mint(["x"]) == {} and m.trader_unici(["x"]) == {} and m.rischio("x") is None


def test_abbinamento_solo_col_codice(monkeypatch):
    tg = Telegram("T")
    arrivi = [[{"update_id": 1, "message": {"chat": {"id": 9, "type": "private"}, "text": "ciao"}}],
              [{"update_id": 2, "message": {"chat": {"id": 7, "type": "private"}, "text": "123456"}}]]
    monkeypatch.setattr("avvisi.time.sleep", lambda s: None)
    monkeypatch.setattr(tg, "chiama", lambda metodo, **d: arrivi.pop(0) if metodo == "getUpdates" else {})
    assert tg.abbina("123456") and tg.chat_id == 7


def test_simulazione_larga_soldi_veri_severi(tmp_path):
    banco = Banco(tmp_path, cfg=COMPLETA)
    assert banco.b.situazione()["patrimonio"] == 1000
    banco.m.c["var_1h"] = -30.0  # fuori dai filtri severi, dentro quelli larghi
    banco.compra()
    assert not banco.op().valida and banco.op().spesa == 5
    banco.avanti(16 * 60)
    banco.avanti(50)
    assert banco.op().stato == "chiusa" and banco.b.esame()[0][2] == "0"
    banco.segnale()
    assert len(banco.arc.operazioni("sim")) == 1  # niente riacquisto prima di un'ora
    banco.t += 3600
    banco.segnale()
    assert len(banco.arc.operazioni("sim")) == 2
    banco.b.cambia_modo("reale")
    banco.segnale()
    assert not banco.arc.operazioni("reale") and banco.b.cfg["capitale"]["max_posizioni"] == 3


def test_operazione_severa_vale_per_esame(tmp_path):
    banco = Banco(tmp_path, cfg=COMPLETA)
    banco.compra()
    assert banco.op().valida


def test_simulazione_non_allenta_i_controlli_antitruffa():
    vietati = {"eta_min_ore", "liquidita_min_usd", "lp_bloccata_min_pct", "primi10_max_pct", "creatore_max_pct", "detentori_min", "trader_unici_1h_min"}
    assert not vietati & set(COMPLETA["simulazione"]["filtri"])
    assert "puntata_eur" not in COMPLETA["simulazione"]["capitale"]


# ---------- stop loss: quanto pesa il crollo e quanto l'attesa ----------
def chiudi_con_stop(banco, innesco, uscita):
    banco.compra()
    banco.avanti(5, prezzo=innesco)
    banco.avanti(50, prezzo=uscita)
    op = banco.op()
    assert op.stato == "chiusa" and op.motivo == "stop loss"
    return op, regole.scomponi_stop(op, 0.75, CFG)


def test_stop_senza_salto_ne_ritardo_costa_il_previsto(banco):
    op, (previsto, crollo, ritardo) = chiudi_con_stop(banco, 0.75, 0.75)
    assert crollo == pytest.approx(0) and ritardo == pytest.approx(0) and previsto == pytest.approx(op.guadagno)


def test_stop_saltato_da_un_crollo(banco):
    op, (previsto, crollo, ritardo) = chiudi_con_stop(banco, 0.40, 0.38)
    assert (op.innesco_prezzo, op.innesco_ts) == (0.40, op.chiusa_ts - 50)
    assert crollo < -1.4 and -0.2 < ritardo < 0
    assert previsto + crollo + ritardo == pytest.approx(op.guadagno)


def test_stop_perso_nell_attesa(banco):
    op, (previsto, crollo, ritardo) = chiudi_con_stop(banco, 0.74, 0.38)
    assert -0.1 < crollo < 0 and ritardo < -1.4


def test_scomposizione_assente_se_non_si_puo_calcolare(banco):
    op, _ = chiudi_con_stop(banco, 0.74, 0.7)
    op.innesco_prezzo = 0
    assert regole.scomponi_stop(op, 0.75, CFG) is None
    op.innesco_prezzo, op.motivo = 0.74, "tempo massimo"
    assert regole.scomponi_stop(op, 0.75, CFG) is None


def test_archivio_vecchio_si_aggiorna(tmp_path):
    import sqlite3
    from archivio import CAMPI
    db = sqlite3.connect(tmp_path / "t.db")
    db.execute(f"CREATE TABLE operazioni (id INTEGER PRIMARY KEY, {', '.join(c for c in CAMPI if not c.startswith('innesco'))})")
    vecchia = {k: v for k, v in vars(Operazione("sim", "VECCHIA", "", "", 0, 0, 0, stato="chiusa")).items() if k != "id" and not k.startswith("innesco")}
    db.execute(f"INSERT INTO operazioni ({', '.join(vecchia)}) VALUES ({', '.join('?' * len(vecchia))})", list(vecchia.values()))
    db.commit()
    db.close()
    banco = Banco(tmp_path)
    assert banco.arc.operazioni("sim")[0].innesco_prezzo == 0
    banco.compra()
    banco.avanti(5, prezzo=0.7)
    assert banco.op().innesco_prezzo == 0.7


def test_caso_sweeny_del_22_dicembre():
    """Dati veri. Alle 20:56:20, quando lo stop è scattato, il prezzo era già al massimo 0,00018417 (-61%): vendere subito non salvava la puntata."""
    op = Operazione("sim", "", "", "SWEENY", 0, 0, 0, stato="chiusa", motivo="stop loss", spesa=5, prezzo_entrata=.0004693, liquidita_entrata=46345.64,
                    incassato=1.4128795549968898, innesco_prezzo=.00018417, innesco_liquidita=46345.64 * (.00018417 / .0004693) ** .5)
    previsto, crollo, ritardo = regole.scomponi_stop(op, .000431756, CFG)
    assert previsto == pytest.approx(-.77, abs=.01) and crollo == pytest.approx(-2.45, abs=.01) and ritardo == pytest.approx(-.36, abs=.01)

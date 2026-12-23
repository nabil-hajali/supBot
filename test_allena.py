"""La prova sui dati registrati deve dare lo stesso risultato del motore dal vivo."""
import random

import pytest

import allena
from test_bot import CFG, COMPLETA, COPPIA, RISCHIO, T0, Banco


def crea_dati(tmp_path, prezzi, passo=5):
    db = allena.apri(tmp_path / "a.db")
    for i, p in enumerate(prezzi):
        f = {**COPPIA, "prezzo": p, "liquidita": 40000 * p ** .5, "ts": T0 + i * passo, "vol_5m": 0, "acquisti_5m": 0, "vendite_5m": 0}
        db.execute(f"INSERT INTO foto VALUES ({','.join('?' * len(allena.FOTO))})", [f[k] for k in allena.FOTO])
    db.execute("INSERT INTO rischi VALUES (?,?,?)", (T0, COPPIA["mint"], allena.json.dumps(RISCHIO)))
    return allena.Dati(tmp_path / "a.db")


@pytest.mark.parametrize("seme", range(12))
def test_come_il_motore(tmp_path, seme):
    r, prezzi = random.Random(seme), [1.0] * 13
    for _ in range(300):
        prezzi.append(prezzi[-1] * (1 + r.gauss(.001, .03)))
    banco = Banco(tmp_path)
    banco.m.c.update(prezzo=1.0)
    banco.b.cerca()
    for i, p in enumerate(prezzi[1:], 1):
        banco.avanti(5, prezzo=p)
        if i == 12:
            banco.b.cerca()
    vero = banco.op()
    dati = crea_dati(tmp_path, prezzi)
    finto = allena.rigioca(dati, COPPIA["coppia"], T0 + 60, 1.0, CFG)
    if vero.stato == "annullata":
        assert finto is None
    else:
        assert vero.stato == "chiusa"
        assert (finto.motivo, finto.chiusa_ts) == (vero.motivo, vero.chiusa_ts)
        assert finto.incassato == pytest.approx(vero.incassato)


def test_non_sbircia_il_futuro(tmp_path):
    dati = crea_dati(tmp_path, [1.0, 2.0, 3.0])
    assert dati.a(COPPIA["coppia"], T0 + 7)["prezzo"] == 2.0
    assert dati.a(COPPIA["coppia"], T0 - 1) is None and dati.a(COPPIA["coppia"], T0 + 100) is None


def test_esplora_legge_i_dati_registrati(tmp_path):
    crea_dati(tmp_path, [1.0] * 40)
    banco = Banco(tmp_path, cfg=COMPLETA)
    banco.b.mercato = allena.MercatoDaDati(tmp_path / "a.db", orologio=lambda: banco.t)
    banco.t = T0 + 10
    banco.segnale()
    banco.avanti(50)
    assert banco.op().stato == "aperta" and banco.op().prezzo_entrata == 1.0
    with pytest.raises(allena.ErroreFonte):
        banco.t += 3600
        banco.b.mercato.prezzi([COPPIA["coppia"]])



def test_esporta_solo_quando_cambia(tmp_path):
    banco = Banco(tmp_path)
    banco.compra()
    f = tmp_path / "o.json"
    assert allena.esporta(f, banco.arc) and not allena.esporta(f, banco.arc)
    o = allena.json.loads(f.read_text())["operazioni"][0]
    assert o["id"] == 1_000_001 and o["stato"] == "aperta" and o["sl"] < o["prezzo_entrata"] < o["tp"] and not o["valida"]
    banco.avanti(16 * 60)
    banco.avanti(50)
    assert allena.esporta(f, banco.arc)
    assert allena.json.loads(f.read_text())["operazioni"][0]["stato"] == "chiusa"


def test_righe_stop():
    vecchia = dict(simbolo="A", stato="chiusa", motivo="stop loss", spesa=5, incassato=1.41, prezzo_entrata=1.0, liquidita_entrata=46000, ultimo_prezzo=.315, ultima_liquidita=25500, sl=.92, mercato="meme")
    nuova = {**vecchia, "innesco_prezzo": .39, "innesco_liquidita": 28700}
    altre = [{**vecchia, "mercato": "forex"}, {**vecchia, "motivo": "tempo massimo"}, {**vecchia, "stato": "aperta"}]
    a, b = allena.righe_stop([vecchia, nuova, *altre], CFG)
    assert a["innesco"] is None and a["crollo"] is None and a["oltre"] == pytest.approx(b["oltre"]) and a["oltre"] < -2.5
    assert b["crollo"] + b["ritardo"] == pytest.approx(b["oltre"]) and b["crollo"] < b["ritardo"] < 0

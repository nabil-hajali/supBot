"""Forex e apprendimento (docs/scuola.js): conti, livelli e scelte."""
import json
import re
import shutil
import subprocess
from pathlib import Path

import pytest

import allena
from test_allena import crea_dati
from test_bot import CFG, COPPIA, T0

QUI = Path(__file__).parent
JS = re.search(r'<script id="regole">(.*?)</script>', (QUI / "docs/index.html").read_text(encoding="utf-8"), re.S).group(1) + (QUI / "docs/scuola.js").read_text(encoding="utf-8")
pytestmark = pytest.mark.skipif(not shutil.which("node"), reason="serve node")


def js(codice, dati=None):
    r = subprocess.run(["node", "-e", JS + "\nconst D = JSON.parse(require('fs').readFileSync(0, 'utf8'));\nconsole.log(JSON.stringify((() => {" + codice + "})()))"],
                       input=json.dumps(dati), capture_output=True, text=True)
    assert r.returncode == 0, r.stderr
    return json.loads(r.stdout)


def test_conti_forex():
    r = js("""const v = Forex.di("FX:EURUSD"), o = { ...Forex.apri(v, 1.1, 1, .0005, "pari"), aperta_ts: 0 }, c = { ...Forex.apri(v, 1.1, -1, .0005, "pari"), aperta_ts: 0 };
      return { esp: v.esposizione, fermo: Forex.guadagno(o, 1.1), su: Forex.guadagno(o, 1.111), giu: Forex.guadagno(c, 1.111), crollo: Forex.guadagno(o, .5), sl: o.sl, tp: o.tp,
        stop: Forex.uscita(o, 1.0, 10), presa: Forex.uscita(o, 1.2, 10), tempo: Forex.uscita(o, 1.1, 900), niente: Forex.uscita(o, 1.1, 10), corta: Forex.uscita(c, 1.2, 10) }""")
    assert r["esp"] == 150
    assert r["fermo"] == pytest.approx(-150 * .0001 / 1.1)          # lo spread si paga subito
    assert r["su"] == pytest.approx(150 * (.011 - .0001) / 1.1) and r["giu"] == pytest.approx(150 * (-.011 - .0001) / 1.1)
    assert r["crollo"] == -5                                        # mai più del margine
    assert r["sl"] == pytest.approx(1.1 - .00055) and r["tp"] == pytest.approx(1.1 + .00055)
    assert r["stop"][1] == "stop loss" and r["stop"][0] < 1.0       # il salto si paga
    assert r["presa"] == [r["tp"], "take profit"] and r["tempo"][1] == "tempo massimo" and r["niente"] is None
    assert r["corta"][1] == "stop loss" and r["corta"][0] > 1.2


def test_orari_forex():
    # venerdì 18/12/2026 21:59 e 22:01, sabato, domenica 21:59 e 22:01 UTC
    v = js("return D.map(Forex.aperto)", [1797631140, 1797631260, 1797681600, 1797803940, 1797804060])
    assert v == [True, False, False, False, True]


def test_segnali_forex():
    fermo = [[i * 60, 1.1, 1.1001, 1.0999, 1.1 + .00001 * (i % 2)] for i in range(80)]
    salto = fermo + [[80 * 60, 1.1, 1.103, 1.1, 1.103]]
    r = js("return D.map(b => Forex.segnali(b))", [fermo, salto, salto[:30]])
    assert r[0] == [] and r[2] == []
    assert ["rottura", 1] in r[1] and ["falsa", -1] in r[1] and ["ritorno", -1] in r[1]


def test_storico_non_usa_il_futuro():
    """Cambiare le candele successive alla chiusura non cambia le operazioni già concluse."""
    import random
    r, p, b = random.Random(3), 1.1, []
    for i in range(400):
        a, p = p, p * (1 + r.gauss(0, .0002))
        b.append([i * 60, a, max(a, p) * 1.00005, min(a, p) * .99995, p])
    x = js("const v = Forex.di('FX:EURUSD'); return [Forex.storico(v, D), Forex.storico(v, D.slice(0, 300))]", b)
    assert len(x[1]) > 20 and x[0][:len(x[1])] == x[1]


def test_scuola_impara_e_dimentica():
    r = js("""const q = {}, leggi = k => q[k], K = ["a", "b"];
      const prima = Scuola.scegli(leggi, K, "a"); for (let i = 0; i < 40; i++) { Scuola.nota(q, "a", -1 + i % 2 * .2); Scuola.nota(q, "b", .5 + i % 2 * .2); }
      const dopo = Scuola.scegli(leggi, K, "a"), m = q.b.m; for (let i = 0; i < 400; i++) { Scuola.nota(q, "b", -3 + i % 2 * .2); }
      const x = {}, y = {}, z = {}; [1, 2, 3, 4, 9].forEach((v, i) => { Scuola.nota(z, "k", v); }); return { prima, dopo, m, poi: Scuola.scegli(leggi, K, "a"), casi: q.b.c }""")
    assert r["prima"] == "a" and r["dopo"] == "b" and r["m"] == pytest.approx(.6, abs=.02) and r["poi"] == "a" and r["casi"] == 440


def test_unisci_somma_le_esperienze():
    r = js("""const v = [1, 2, 3, 4, 9, -2, 5], m = CFG.apprendimento.memoria; CFG.apprendimento.memoria = 1; const a = {}, b = {}, t = {};
      v.forEach((x, i) => { Scuola.nota(i < 3 ? a : b, "k", x); Scuola.nota(t, "k", x); }); return [Scuola.unisci(a.k, b.k), t.k]""")
    for k in "cwms":
        assert r[0][k] == pytest.approx(r[1][k])


@pytest.mark.parametrize("seme", range(6))
def test_rigioca_come_python(tmp_path, seme):
    """La stessa operazione rigiocata in JavaScript e in Python dà lo stesso risultato, con ogni uscita."""
    import random
    r, prezzi = random.Random(seme), [1.0] * 13
    for _ in range(260):
        prezzi.append(prezzi[-1] * (1 + r.gauss(.001, .03)))
    dati, uscite = crea_dati(tmp_path, prezzi), allena.tomllib.loads((QUI / "config.toml").read_text(encoding="utf-8"))["apprendimento"]["meme"]
    foto = dati.foto[COPPIA["coppia"]]
    t0 = T0 + 45
    ingresso = next(f for f in foto if f["ts"] >= t0)
    traccia = [[f["ts"], f["prezzo"], f["liquidita"]] for f in foto if f["ts"] > ingresso["ts"]]
    o = dict(prezzo_entrata=ingresso["prezzo"], liquidita_entrata=ingresso["liquidita"], aperta_ts=ingresso["ts"], spesa=5)
    trovati = js("return D[2].map(u => Scuola.rigiocaMeme(D[0], D[1], u))", [traccia, o, list(uscite)])
    for nome, g in zip(uscite, trovati):
        atteso = allena.rigioca(dati, COPPIA["coppia"], T0, ingresso["prezzo"], allena.con(CFG, {"uscita": uscite[nome]}))
        assert g == pytest.approx(atteso.guadagno), nome

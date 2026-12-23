"""Le regole del sito (JavaScript) devono dare gli stessi risultati di quelle del bot (Python)."""
import json
import random
import re
import shutil
import subprocess
import tomllib
from pathlib import Path
from types import SimpleNamespace

import pytest

import fonti
import regole

QUI = Path(__file__).parent
CFG = tomllib.loads((QUI / "config.toml").read_text(encoding="utf-8"))
PAGINA = (QUI / "docs/index.html").read_text(encoding="utf-8")
JS = re.search(r'<script id="regole">(.*?)</script>', PAGINA, re.S).group(1)


def test_stessa_configurazione():
    assert json.loads(re.search(r"/\*CONFIG\*/(.*?);\n", PAGINA).group(1)) == CFG


@pytest.mark.skipif(not shutil.which("node"), reason="serve node")
def test_stesse_decisioni():
    r = random.Random(1)
    u = r.uniform
    casi = []
    for _ in range(3000):
        c = dict(prezzo=r.choice([None, 1e-5, 2.0]), liquidita=r.choice([None, 0, u(5e3, 1e5)]), cap=r.choice([None, u(1e4, 5e6)]), creata=r.choice([0, 1e6 - u(0, 15 * 3600)]),
                 vol_1h=u(0, 2e6), acquisti_1h=r.randint(0, 900), vendite_1h=r.randint(0, 900), var_5m=u(-20, 40), var_1h=u(-50, 200))
        k = dict(truffa=r.random() < .1, conio=r.random() < .1, congelamento=False, estensioni=[], tassa=False, pericoli=r.choice([[], ["x"]]), lp_pct=u(70, 100),
                 detentori=r.randint(100, 3000), primi10_pct=r.choice([None, u(0, 50)]), creatore_pct=u(0, 8), insider=r.randint(0, 80))
        op = dict(prezzo_entrata=1.0, massimo=u(1, 2), aperta_ts=1e6 - u(0, 1.1 * 3600 * CFG["uscita"]["durata_max_ore"]), liquidita_entrata=4e4, obiettivo_fatto=r.randint(0, 1))
        casi.append(dict(c=c, k=k, t=r.choice([None, [r.randint(0, 900), r.randint(0, 900), r.randint(0, 2000)]]), op=op, p=u(.5, 2), l=r.choice([None, u(1e4, 6e4)]),
                         b=[u(0, 60), u(20, 60), r.randint(0, 4), r.randint(0, 9), u(-12, 5)]))
    prog = JS + """
    const casi = JSON.parse(require("fs").readFileSync(0, "utf8"));
    console.log(JSON.stringify(casi.map(({c, k, t, op, p, l, b}) => [R.filtriMercato(c, CFG, 1e6), R.filtriRischio(k, t, CFG),
      c.liquidita && c.cap && k.primi10_pct !== null && t ? R.punteggio(c, k, t) : null, R.decidiUscita(op, p, l, 1e6, CFG), R.blocco(...b, CFG),
      R.vendi(R.compra(5, p, l, CFG), p * 1.1, l, CFG)])));"""
    js = json.loads(subprocess.run(["node", "-e", prog], input=json.dumps(casi), capture_output=True, text=True, check=True).stdout)
    promosse = 0
    for x, (m, ri, pu, us, bl, ve) in zip(casi, js):
        c, k, t = x["c"], x["k"], x["t"]
        assert m == regole.filtri_mercato(c, CFG, 1e6)
        assert ri == regole.filtri_rischio(k, t, CFG)
        promosse += not ri
        if pu is not None:
            assert pu == pytest.approx(regole.punteggio(c, k, t), abs=0.11)
        esce = regole.decidi_uscita(SimpleNamespace(**x["op"]), x["p"], x["l"], 1e6, CFG)
        assert us == (list(esce) if esce else None)
        assert bl == regole.blocco_acquisti(*x["b"], CFG)
        assert ve == pytest.approx(regole.vendi(regole.compra(5, x["p"], x["l"], CFG), x["p"] * 1.1, x["l"], CFG))
    assert promosse > 20


@pytest.mark.skipif(not shutil.which("node"), reason="serve node")
def test_stessa_lettura_dei_report():
    rep = {"rugged": False, "mintAuthority": "ABC", "freezeAuthority": None, "risks": [{"name": "a", "level": "danger"}, {"name": "b", "level": "warn"}],
           "markets": [{"pubkey": "P", "liquidityAAccount": {"owner": "Q"}, "lp": {"quoteUSD": 5, "baseUSD": 5, "lpLockedPct": 90}}, {"pubkey": "Z", "lp": None}],
           "knownAccounts": {"L": {"type": "LOCKER"}, "D": {"type": "CREATOR"}}, "topHolders": [{"owner": o, "pct": p} for o, p in (("P", 30), ("L", 20), ("D", 4), ("X", 2))],
           "token": {"supply": 200}, "creatorBalance": 8, "token_extensions": {"permanentDelegate": "x"}, "totalHolders": 5, "graphInsidersDetected": 3}
    out = subprocess.run(["node", "-e", JS + "console.log(JSON.stringify(R.leggiRischio(JSON.parse(process.argv[1]))))", json.dumps(rep)], capture_output=True, text=True, check=True)
    assert json.loads(out.stdout) == fonti.leggi_rischio(rep)


@pytest.mark.skipif(not shutil.which("node"), reason="serve node")
def test_stessa_scomposizione_dello_stop():
    r, casi = random.Random(5), []
    for _ in range(300):
        inn, usc = r.uniform(.05, .92), r.uniform(.05, 1)
        casi.append(dict(stato="chiusa", motivo=r.choice(["stop loss"] * 5 + ["tempo massimo"]), obiettivo_fatto=0, spesa=5, incassato=r.uniform(0, 5), prezzo_entrata=1.0, liquidita_entrata=r.uniform(1e4, 1e5),
                         ultimo_prezzo=usc, innesco_prezzo=r.choice([0, inn, inn]), innesco_liquidita=r.uniform(5e3, 5e4), sl=.92))
    voce = (QUI / "docs/voce.js").read_text(encoding="utf-8")
    prog = JS + voce + """
    const u = { pct: x => x.toFixed(0) + "%", segno: x => x.toFixed(2) };
    console.log(JSON.stringify(JSON.parse(require("fs").readFileSync(0, "utf8")).map(o => [R.scomponiStop(o, o.sl, CFG), Voce.stop(o, u)])));"""
    js = json.loads(subprocess.run(["node", "-e", prog], input=json.dumps(casi), capture_output=True, text=True, check=True).stdout)
    for o, (parti, testo) in zip(casi, js):
        atteso = regole.scomponi_stop(SimpleNamespace(**o), o["sl"], CFG)
        assert parti == (pytest.approx(list(atteso)) if atteso else None)
        assert testo.startswith("Stop a -8%") and ("scattato" in testo) == bool(o["innesco_prezzo"]) and ("crollo" in testo) == bool(atteso)

"""robot.js: quali operazioni finiscono nel file letto dall'app."""
import json
import shutil
import subprocess
from pathlib import Path

import pytest

QUI = Path(__file__).parent


@pytest.mark.skipif(not shutil.which("node"), reason="serve node")
def test_le_operazioni_valide_restano_sempre():
    base = {"modo": "sim", "stato": "chiusa", "valida": False}
    ops = [{**base, "id": i, "valida": i in (0, 5)} for i in range(1000)] + [{**base, "id": 1000, "stato": "aperta", "prezzo_entrata": 2}, {**base, "id": 1001, "modo": "reale"}]
    prog = "const { esporta } = require('./robot.js'); console.log(JSON.stringify(esporta(JSON.parse(require('fs').readFileSync(0, 'utf8')))))"
    r = subprocess.run(["node", "-e", prog], cwd=QUI, input=json.dumps({"ops": ops, "diario": [], "lezioni": [], "scuola": {}}), capture_output=True, text=True, check=True)
    assert [o["id"] for o in json.loads(r.stdout)["operazioni"]] == [0, 5, *range(200, 1001)]

"""Riunisce il bot in un solo script da incollare come "script di avvio" di un server Debian o Ubuntu recente."""
from pathlib import Path

QUI = Path(__file__).resolve().parent
CODICE = ["bot.py", "motore.py", "regole.py", "fonti.py", "archivio.py", "avvisi.py"]
FINE = "FINE_FILE_MEMEBOT"

TESTA = r"""#!/bin/bash
# Memebot: installa il bot e lo tiene sempre acceso. Si può rieseguire senza perdere i dati.
TOKEN='INCOLLA_QUI_IL_TOKEN'
CODICE='CODICE_DI_ABBINAMENTO'
set -euo pipefail
D=/opt/memebot
[[ $TOKEN =~ ^[0-9]+:[A-Za-z0-9_-]{30,}$ ]] || { echo "Memebot: token Telegram mancante o sbagliato" >&2; exit 1; }
[[ $CODICE =~ ^[0-9]{6}$ ]] || { echo "Memebot: codice di abbinamento mancante" >&2; exit 1; }
python3 -c 'import sys; sys.exit(sys.version_info < (3, 11))' || { echo "Memebot: serve Python 3.11 o più recente" >&2; exit 1; }
id memebot >/dev/null 2>&1 || useradd --system --home-dir "$D" --shell /usr/sbin/nologin memebot
mkdir -p "$D"
"""

CODA = r"""
if ! grep -qsF "telegram_token = \"$TOKEN\"" "$D/segreti.toml"; then
  (umask 077; printf 'telegram_token = "%s"\ncodice = "%s"\n' "$TOKEN" "$CODICE" > "$D/segreti.toml")
fi
chown -R memebot: "$D"
cat > /etc/systemd/system/memebot.service <<'UNITA'
[Unit]
Description=Memebot
Wants=network-online.target
After=network-online.target

[Service]
User=memebot
WorkingDirectory=/opt/memebot
Environment=TZ=Europe/Rome PYTHONDONTWRITEBYTECODE=1
ExecStart=/usr/bin/python3 /opt/memebot/bot.py avvia
Restart=always
RestartSec=10
NoNewPrivileges=yes
ProtectSystem=strict
ProtectHome=yes
PrivateTmp=yes
ReadWritePaths=/opt/memebot

[Install]
WantedBy=multi-user.target
UNITA
systemctl daemon-reload
systemctl enable memebot
systemctl restart memebot
echo "Memebot: installato"
"""


def crea():
    parti = [TESTA]
    for nome in CODICE + ["config.toml"]:
        testo = (QUI / nome).read_text(encoding="utf-8")
        assert FINE not in testo and testo.endswith("\n")
        prima = '[ -f "$D/config.toml" ] || ' if nome == "config.toml" else ""
        parti.append(f"{prima}cat > \"$D/{nome}\" <<'{FINE}'\n{testo}{FINE}\n")
    return "".join(parti) + CODA


if __name__ == "__main__":
    (QUI / "installa_server.sh").write_text(crea(), encoding="utf-8")
    print("Creato installa_server.sh")

"""Bot memecoin: trova monete giovani e dice quando entrare e uscire. Non tocca mai il tuo wallet."""
import argparse
import logging
import secrets
import sys
import tomllib
from logging.handlers import RotatingFileHandler
from pathlib import Path

from archivio import Archivio
from avvisi import Avvisi, Telegram
from fonti import Mercato
from motore import Motore

QUI = Path(__file__).resolve().parent


def carica(nome):
    p = QUI / nome
    return tomllib.loads(p.read_text(encoding="utf-8")) if p.exists() else {}


def salva_segreti(token, chat):
    file = QUI / "segreti.toml"
    file.touch(mode=0o600)
    file.write_text(f'telegram_token = "{token}"\ntelegram_chat = {chat}\n', encoding="utf-8")


def configura_telegram():
    print("1. Su Telegram apri @BotFather, scrivi /newbot e segui le istruzioni.")
    token = input("2. Incolla qui il token che ti ha dato: ").strip()
    tg = Telegram(token)
    io = tg.chiama("getMe")
    if not io:
        sys.exit("Token non valido oppure Telegram non raggiungibile.")
    codice = f"{secrets.randbelow(10 ** 6):06d}"
    print(f"3. Apri https://t.me/{io['username']} e scrivi questo codice: {codice}\n   Aspetto fino a 3 minuti...")
    if not tg.abbina(codice, 180):
        sys.exit("Codice non ricevuto. Riprova.")
    salva_segreti(token, tg.chat_id)
    print("Fatto: Telegram collegato.")


def collega_telegram():
    """Telegram da segreti.toml. Su un server appena installato aspetta il codice dal telefono."""
    segreti = carica("segreti.toml")
    if not segreti:
        return None
    tg = Telegram(segreti["telegram_token"], segreti.get("telegram_chat"))
    if tg.chat_id is None:
        print("Aspetto il codice di abbinamento su Telegram...", flush=True)
        tg.abbina(segreti["codice"])
        salva_segreti(segreti["telegram_token"], tg.chat_id)
    return tg


def main():
    for s in (sys.stdout, sys.stderr):
        s.reconfigure(encoding="utf-8", errors="replace")
    ap = argparse.ArgumentParser(description=__doc__)
    sub = ap.add_subparsers(dest="cmd", required=True)
    sub.add_parser("cerca", help="un solo giro di ricerca: mostra cosa scarta e perché")
    a = sub.add_parser("avvia", help="avvia il bot nell'ultimo modo usato (all'inizio: simulazione)")
    a.add_argument("--reale", action="store_true", help="segnali per soldi veri: compri e vendi tu")
    a.add_argument("--sim", action="store_true", help="torna ai soldi finti")
    a.add_argument("--forza", action="store_true", help="salta l'esame della simulazione")
    a.add_argument("--minuti", type=float, help="si ferma da solo dopo questi minuti")
    r = sub.add_parser("report", help="risultati ed esame")
    r.add_argument("--reale", action="store_true")
    sub.add_parser("telegram", help="collega gli avvisi Telegram")
    for nome in ("comprato", "venduto"):
        p = sub.add_parser(nome, help=f"registra che hai {nome} davvero")
        p.add_argument("numero")
        p.add_argument("euro")
    args = ap.parse_args()

    registro = RotatingFileHandler(QUI / "memebot.log", maxBytes=2_000_000, backupCount=2, encoding="utf-8")
    logging.basicConfig(handlers=[registro], level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    if args.cmd == "telegram":
        return configura_telegram()

    arc = Archivio(QUI / "memebot.db")
    modo = "reale" if getattr(args, "reale", False) else "sim"
    if args.cmd == "avvia" and not args.reale and not args.sim:
        modo = arc.leggi("modo", "sim")
    motore = Motore(carica("config.toml"), arc, Mercato(), Avvisi(), modo)

    if args.cmd in ("comprato", "venduto"):
        print(motore.comando(f"{args.cmd} {args.numero} {args.euro}"))
    elif args.cmd == "report":
        print(motore.riepilogo())
        for o in motore.arc.operazioni(motore.modo, "chiusa"):
            print(f"  n.{o.id:<4} {o.simbolo:<16} {o.guadagno:+6.2f} €  {o.motivo}")
        print("\n" + motore.testo_esame()[0])
    elif args.cmd == "cerca":
        esito = sorted(motore.analizza(), key=lambda e: (len(e["no"]), -(e["c"]["liquidita"] or 0)))
        for e in esito[:25]:
            c = e["c"]
            print(f"{c['simbolo']:<16} liq {c['liquidita'] or 0:>9,.0f} $  1h {c['var_1h']:>+7.0f}%  "
                  + ("CANDIDATA, punteggio " + str(e["punti"]) if not e["no"] else "scartata: " + "; ".join(e["no"])))
        print(f"\nEsaminate {len(esito)}, candidate {sum(not e['no'] for e in esito)}.")
    else:
        if args.reale:
            testo, superato = motore.testo_esame()
            print(testo)
            if not superato and not args.forza:
                sys.exit("Modalità reale bloccata. Se vuoi procedere lo stesso, aggiungi --forza.")
        motore.cambia_modo(modo)
        tg = motore.avvisi.telegram = collega_telegram()
        if tg:
            tg.prepara_menu()
        motore.avvisi.invia("▶️ Bot avviato\n" + motore.riepilogo())
        try:
            motore.gira(args.minuti * 60 if args.minuti else None)
        except KeyboardInterrupt:
            pass
        print("\n" + motore.riepilogo())
        if motore.vive("aperta"):
            print("Attenzione: ci sono posizioni aperte e a bot spento nessuno le controlla.")


if __name__ == "__main__":
    main()

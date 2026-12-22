#!/bin/bash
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
cat > "$D/bot.py" <<'FINE_FILE_MEMEBOT'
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
FINE_FILE_MEMEBOT
cat > "$D/motore.py" <<'FINE_FILE_MEMEBOT'
"""Il ciclo del bot: cerca monete, apre e chiude posizioni (simulate) o dà istruzioni (reali)."""
import logging
import time
from datetime import datetime

import regole
from archivio import Operazione
from fonti import ErroreFonte

log = logging.getLogger("memebot")
SPARITA_SEC = 600
GIRI_VUOTI = 15
MODI = ("sim", "reale")
AIUTO = ("Comandi:\nstato, report, pausa, riprendi\nreale EURO: passa ai soldi veri con quel capitale\nsimulazione: torna ai soldi finti\n"
         "comprato NUMERO EURO, venduto NUMERO EURO, salto NUMERO")


def eur(x):
    return f"{x:.2f} €"


def prz(x):
    return f"{x:.10f}".rstrip("0").rstrip(".") + " $"


class Motore:
    def __init__(self, cfg, archivio, mercato, avvisi, modo, orologio=time.time):
        self.base, self.cfg = cfg, regole.per_modo(cfg, modo)
        self.arc, self.mercato, self.avvisi = archivio, mercato, avvisi
        self.rischi = {}           # mint -> (istante, report): in simulazione vale 10 minuti
        self.modo, self.ora = modo, orologio
        self.in_conferma = {}      # mint -> prezzo al primo passaggio dei filtri
        self.ultimo_blocco = None
        self.ultimo_ok = orologio()
        self.cieco = False
        self.vuoti = 0             # ricerche di fila senza alcuna moneta
        self.ultima_ricerca = "nessuna ricerca ancora"

    # ---------- situazione ----------
    def valore(self, op):
        return regole.vendi(op.quantita, op.ultimo_prezzo, op.ultima_liquidita, self.cfg)

    def capitale(self):
        iniziale = self.cfg["capitale"]["iniziale_eur"]
        return float(self.arc.leggi("capitale_reale", iniziale)) if self.modo == "reale" else iniziale

    def situazione(self):
        return self.arc.situazione(self.modo, self.capitale(), self.valore)

    def vive(self, *stati):
        """Operazioni in corso di entrambi i modi: cambiare modo non abbandona ciò che è aperto."""
        return [o for m in MODI for o in self.arc.operazioni(m, *stati)]

    def blocco(self):
        if self.arc.leggi("pausa") == "1":
            return "bot in pausa, scrivi riprendi per ripartire"
        s = self.situazione()
        attesa = self.arc.operazioni(self.modo, "segnale")
        impegnato = len(attesa) * self.cfg["capitale"]["puntata_eur"]
        return regole.blocco_acquisti(s["cassa"] - impegnato, s["patrimonio"], len(s["aperte"]) + len(attesa),
                                      s["oggi_n"] + len(attesa), s["oggi_pnl"], self.cfg)

    # ---------- ricerca ----------
    def analizza(self):
        """Tutte le monete osservate con l'elenco dei motivi di scarto (vuoto = candidata)."""
        f, ora = self.cfg["filtri"], self.ora()
        trovate = self.mercato.scopri()
        self.arc.osserva({m: t for m, t in trovate.items() if t})
        coppie = self.mercato.coppie_per_mint(set(trovate) | set(self.arc.da_controllare(f["eta_min_ore"], f["eta_max_ore"])))
        self.arc.osserva({m: c["creata"] for m, c in coppie.items() if c["creata"]})
        self.arc.dimentica(m for m, c in coppie.items()
                           if ora - c["creata"] > f["eta_min_ore"] * 3600 and (c["liquidita"] or 0) < f["liquidita_min_usd"] / 3)
        esito = [{"c": c, "no": regole.filtri_mercato(c, self.cfg, ora), "punti": None} for c in coppie.values()]
        buone = [e for e in esito if not e["no"]]
        unici = self.mercato.trader_unici(e["c"]["coppia"] for e in buone)
        for e in buone:
            c = e["c"]
            rischio, trader = self.rischio(c["mint"]), unici.get(c["coppia"])
            e["no"] = regole.filtri_rischio(rischio, trader, self.cfg)
            if not e["no"]:
                e["punti"] = regole.punteggio(c, rischio, trader)
                if e["punti"] < f["punteggio_min"]:
                    e["no"] = [f"punteggio {e['punti']}"]
                e["valida"] = not regole.filtri_mercato(c, self.base, ora) and e["punti"] >= self.base["filtri"]["punteggio_min"]
        return esito

    def rischio(self, mint):
        ts, r = self.rischi.get(mint, (0, None))
        if self.modo != "sim" or self.ora() - ts > 600:
            r = self.mercato.rischio(mint)
            if r:
                self.rischi[mint] = (self.ora(), r)
        return r

    def cerca(self):
        blocco = self.blocco()
        if blocco != self.ultimo_blocco:
            self.ultimo_blocco = blocco
            if blocco:
                self.avvisi.invia(f"⏸ Niente nuovi acquisti: {blocco}.")
        if blocco:
            self.in_conferma = {}
            return
        esito = self.analizza()
        candidate = sorted((e for e in esito if not e["no"]), key=lambda e: -e["punti"])
        log.info("esaminate %d monete, candidate: %s", len(esito), [e["c"]["simbolo"] for e in candidate])
        print(f"{time.strftime('%H:%M:%S')} esaminate {len(esito)} monete, candidate {len(candidate)}", flush=True)
        self.ultima_ricerca = f"{len(esito)} monete, {len(candidate)} candidate alle {time.strftime('%H:%M')}"
        self.vuoti = 0 if esito else self.vuoti + 1
        if self.vuoti == GIRI_VUOTI:
            self.avvisi.invia("⚠️ Da un po' le fonti dei dati non rispondono: per ora non trovo monete.")
        prima, self.in_conferma = self.in_conferma, {}
        for e in candidate:
            c = e["c"]
            if self.arc.gia_vista(self.modo, c["mint"], self.ora() - self.cfg["capitale"]["riacquisto_ore"] * 3600):
                continue
            if c["prezzo"] < prima.get(c["mint"], float("inf")) * 0.95 and c["mint"] in prima:
                continue  # scesa oltre il 5% tra i due controlli: riparte da capo
            if c["mint"] not in prima:
                self.in_conferma[c["mint"]] = c["prezzo"]
            elif not self.blocco():
                self.segnala(c, e["punti"], e["valida"] and not self.arc.gia_vista(self.modo, c["mint"]))

    def segnala(self, c, punti, valida=True):
        op = Operazione(modo=self.modo, mint=c["mint"], coppia=c["coppia"], simbolo=c["simbolo"],
                        segnale_ts=self.ora(), segnale_prezzo=c["prezzo"], punteggio=punti, valida=int(valida))
        self.arc.salva(op)
        u, puntata = self.cfg["uscita"], self.cfg["capitale"]["puntata_eur"]
        testo = (f"🟢 COMPRA {c['simbolo']} con {eur(puntata)}  (punteggio {punti}/100)\n"
                 f"Prezzo {prz(c['prezzo'])}, non comprare sopra {prz(c['prezzo'] * (1 + u['rincorsa_max_pct'] / 100))}\n"
                 f"Liquidità {c['liquidita']:,.0f} $, cap {c['cap']:,.0f} $, età {(self.ora() - c['creata']) / 3600:.1f} ore\n"
                 f"Piano: metà a +{u['obiettivo_pct']}%, stop a -{u['stop_loss_pct']}%\n"
                 f"Indirizzo: {c['mint']}\n{c['url']}")
        if self.modo == "sim":
            self.avvisi.invia("[SIMULAZIONE] " + testo)
        else:
            minuti = self.cfg["tempi"]["scadenza_segnale_sec"] // 60
            self.avvisi.invia(f"{testo}\nValido {minuti} minuti. Fatto? Conferma qui o con: comprato {op.id} {puntata:g}",
                              [("✅ Comprato", f"comprato {op.id} {puntata:g}"), ("❌ Salto", f"salto {op.id}")])

    # ---------- posizioni ----------
    def controlla(self):
        """Aggiorna segnali e posizioni aperte con i prezzi attuali."""
        vive = self.vive("segnale", "aperta")
        if not vive:
            self.ultimo_ok = self.ora()
            return
        try:
            prezzi = self.mercato.prezzi({o.coppia for o in vive})
        except ErroreFonte as e:
            log.warning("prezzi non disponibili: %s", e)
            if not self.cieco and self.ora() - self.ultimo_ok > 180 and any(o.stato == "aperta" for o in vive):
                self.cieco = True
                self.avvisi.invia("⚠️ Da oltre 3 minuti non ricevo prezzi: controlla a mano le posizioni aperte.")
            return
        self.ultimo_ok, self.cieco = self.ora(), False
        messaggi = []
        with self.arc.transazione():
            for op in self.vive("segnale", "aperta"):
                c = prezzi.get(op.coppia)
                passo = self.passo_segnale if op.stato == "segnale" else self.passo_aperta
                m = passo(op, c)
                self.arc.salva(op)
                if m:
                    messaggi.append(m)
        for m in messaggi:
            self.avvisi.invia(*m)

    def passo_segnale(self, op, c):
        t, attesa = self.cfg["tempi"], self.ora() - op.segnale_ts
        if attesa > t["scadenza_segnale_sec"]:
            op.stato, op.motivo = "annullata", "segnale scaduto"
            return (f"⌛ Segnale {op.simbolo} scaduto: non comprare più.",) if op.modo == "reale" else None
        if op.modo == "reale" or attesa < t["ritardo_umano_sec"] or not c or not c["prezzo"]:
            return None
        var = 100 * (c["prezzo"] / op.segnale_prezzo - 1)
        if not -10 <= var <= self.cfg["uscita"]["rincorsa_max_pct"]:
            op.stato, op.motivo = "annullata", f"prezzo mosso del {var:+.0f}% prima dell'acquisto"
            return (f"[SIMULAZIONE] {op.simbolo} saltata: {op.motivo}.",)
        self.apri(op, self.cfg["capitale"]["puntata_eur"], c)
        return (f"[SIMULAZIONE] Comprata {op.simbolo} a {prz(op.prezzo_entrata)} per {eur(op.spesa)}.",)

    def apri(self, op, spesa, c):
        op.stato, op.aperta_ts, op.visto_ts = "aperta", self.ora(), self.ora()
        op.spesa = spesa
        op.quantita = regole.compra(spesa, c["prezzo"], c["liquidita"], self.cfg)
        op.prezzo_entrata = op.massimo = op.ultimo_prezzo = c["prezzo"]
        op.liquidita_entrata = op.ultima_liquidita = c["liquidita"] or 0

    def passo_aperta(self, op, c):
        ora = self.ora()
        if c and c["prezzo"]:
            op.ultimo_prezzo, op.ultima_liquidita, op.visto_ts = c["prezzo"], c["liquidita"] or 0, ora
            op.massimo = max(op.massimo, c["prezzo"])
            scelta = regole.decidi_uscita(op, c["prezzo"], c["liquidita"], ora, self.cfg)
        elif ora - op.visto_ts > SPARITA_SEC:
            op.ultima_liquidita = 0  # coppia sparita dal mercato: vale zero
            scelta = (1.0, "moneta sparita")
        else:
            return None
        nuova = False
        if scelta and scelta[0] > op.vendita_quota:
            nuova = True
            if not op.vendita_quota:
                op.vendita_ts = ora
            op.vendita_quota, op.vendita_motivo = scelta
        if not op.vendita_quota:
            return None
        if op.modo == "sim":
            if ora - op.vendita_ts < self.cfg["tempi"]["ritardo_umano_sec"]:
                return None
            incasso = regole.vendi(op.quantita * op.vendita_quota, op.ultimo_prezzo, op.ultima_liquidita, self.cfg)
            return ("[SIMULAZIONE] " + self.registra_vendita(op, incasso),)
        if not nuova and ora - op.avviso_ts < self.cfg["tempi"]["ripeti_avviso_vendita_sec"]:
            return None
        op.avviso_ts = ora
        quanto = "TUTTO" if op.vendita_quota >= 1 else f"il {op.vendita_quota:.0%}"
        stima = regole.vendi(op.quantita * op.vendita_quota, op.ultimo_prezzo, op.ultima_liquidita, self.cfg)
        return (f"🔴 VENDI {quanto} di {op.simbolo}: {op.vendita_motivo}\n"
                f"Prezzo {prz(op.ultimo_prezzo)} ({100 * (op.ultimo_prezzo / op.prezzo_entrata - 1):+.0f}%), incasso stimato {eur(stima)}\n"
                f"Indirizzo: {op.mint}\nFatto? Conferma con l'incasso vero: venduto {op.id} {stima:.2f}",
                [(f"✅ Venduto a circa {stima:.2f} €", f"venduto {op.id} {stima:.2f} {self.chiave(op)}")])

    @staticmethod
    def chiave(op):
        """Identifica un avviso di vendita: un secondo tocco sullo stesso bottone non registra due vendite."""
        return f"{op.vendita_ts:.0f}/{op.vendita_quota:g}"

    def registra_vendita(self, op, incasso):
        quota = op.vendita_quota or 1.0
        motivo = op.vendita_motivo or "vendita manuale"
        op.incassato += incasso
        op.quantita *= 1 - quota
        op.vendita_quota, op.vendita_motivo, op.vendita_ts = 0.0, "", 0.0
        if quota < 1:
            op.obiettivo_fatto = 1
            return f"Venduta parte di {op.simbolo} per {eur(incasso)} ({motivo}). Il resto continua."
        op.stato, op.chiusa_ts, op.motivo, op.quantita = "chiusa", self.ora(), motivo, 0.0
        return f"Chiusa {op.simbolo}: {motivo}. Speso {eur(op.spesa)}, incassato {eur(op.incassato)}, risultato {op.guadagno:+.2f} €."

    # ---------- comandi ----------
    def comando(self, testo):
        """Esegue un comando scritto da te. Restituisce la risposta."""
        parti = testo.strip().lstrip("/").replace(",", ".").split()
        nome = parti[0].lower() if parti else ""
        if nome in ("stato", "start"):
            return self.riepilogo()
        if nome == "report":
            return self.riepilogo() + "\n\n" + self.testo_esame()[0]
        if nome in ("pausa", "riprendi"):
            self.arc.scrivi("pausa", int(nome == "pausa"))
            return ("In pausa: niente nuovi acquisti, ma continuo a seguire le posizioni aperte." if nome == "pausa"
                    else "Riparto a cercare.")
        if nome == "simulazione":
            self.cambia_modo("sim")
            return "Ora uso soldi finti. Le posizioni vere ancora aperte continuo a seguirle."
        if nome == "reale":
            return self.passa_al_reale(parti[1:])
        if nome not in ("comprato", "venduto", "salto"):
            return AIUTO
        try:
            numero = int(parti[1])
            importo = float(parti[2]) if nome != "salto" else 0.0
            if not 0 <= importo < 1e6:
                raise ValueError
        except (IndexError, ValueError):
            return f"Scrivi così: {nome} NUMERO" + ("" if nome == "salto" else " EURO")
        coppia = next((o.coppia for o in self.arc.operazioni("reale") if o.id == numero), None)
        if coppia is None:
            return f"Non trovo l'operazione reale numero {numero}."
        c = None
        if nome == "comprato":
            if not importo:
                return "L'importo speso deve essere maggiore di zero."
            try:
                c = self.mercato.prezzi([coppia]).get(coppia)
            except ErroreFonte:
                pass
            if not c or not c["prezzo"] or not c["liquidita"]:
                return "Non riesco a leggere il prezzo adesso, riprova tra qualche secondo."
        with self.arc.transazione():
            op = next(o for o in self.arc.operazioni("reale") if o.id == numero)
            if nome == "venduto":
                if op.stato != "aperta":
                    return f"{op.simbolo} non è una posizione aperta."
                if len(parti) > 3 and parti[3] != self.chiave(op):
                    return f"Questa vendita di {op.simbolo} è già registrata o superata da un avviso più recente."
                risposta = self.registra_vendita(op, importo)
            elif op.stato not in ("segnale", "annullata") or (nome == "salto" and op.stato == "annullata"):
                return f"{op.simbolo} è già {op.stato}."
            elif nome == "salto":
                op.stato, op.motivo = "annullata", "saltata da te"
                risposta = f"Ok, {op.simbolo} saltata."
            else:
                self.apri(op, importo, c)
                op.motivo = ""
                risposta = f"Registrata {op.simbolo} per {eur(importo)}. Ti avviso io quando uscire."
            self.arc.salva(op)
        return risposta

    def cambia_modo(self, modo):
        self.modo, self.in_conferma, self.ultimo_blocco = modo, {}, None
        self.cfg = regole.per_modo(self.base, modo)
        self.arc.scrivi("modo", modo)

    def passa_al_reale(self, parti):
        try:
            capitale = float(parti[0])
            if not self.cfg["capitale"]["puntata_eur"] <= capitale < 1e6:
                raise ValueError
        except (IndexError, ValueError):
            return "Scrivi reale seguito dagli euro arrivati nel wallet, per esempio: reale 47.50"
        testo, superato = self.testo_esame()
        if not superato and "forza" not in [p.lower() for p in parti[1:]]:
            return f"{testo}\n\nTi consiglio di aspettare. Per procedere lo stesso: reale {parti[0]} forza"
        self.arc.scrivi("capitale_reale", capitale)
        self.cambia_modo("reale")
        return f"Da ora i segnali sono per SOLDI VERI, capitale {eur(capitale)}. Compri e vendi tu, io ti avviso."

    # ---------- testi ----------
    def riepilogo(self):
        s = self.situazione()
        iniziale = self.capitale()
        righe = [f"{'SIMULAZIONE' if self.modo == 'sim' else 'SOLDI VERI'}: {eur(s['patrimonio'])} "
                 f"({s['patrimonio'] - iniziale:+.2f} € da {eur(iniziale)}), cassa {eur(s['cassa'])}"]
        for o in s["aperte"]:
            righe.append(f"  aperta n.{o.id} {o.simbolo}: {100 * (o.ultimo_prezzo / o.prezzo_entrata - 1):+.0f}%, "
                         f"vale {eur(self.valore(o))}")
        chiuse = s["chiuse"]
        if chiuse:
            vinte = sum(o.guadagno > 0 for o in chiuse)
            righe.append(f"Chiuse {len(chiuse)}, in guadagno {vinte} ({100 * vinte / len(chiuse):.0f}%), "
                         f"media {sum(o.guadagno for o in chiuse) / len(chiuse):+.2f} € a operazione")
        altre = [o for o in self.vive("aperta") if o.modo != self.modo]
        if altre:
            righe.append(f"Inoltre {len(altre)} aperte in {'soldi veri' if self.modo == 'sim' else 'simulazione'}")
        righe.append(f"Ultima ricerca: {self.ultima_ricerca}")
        if self.arc.leggi("pausa") == "1":
            righe.append("In pausa: niente nuovi acquisti.")
        return "\n".join(righe)

    def esame(self):
        ops = [o for o in self.arc.operazioni("sim", "chiusa") if o.valida]
        giorni = (max(o.chiusa_ts for o in ops) - min(o.aperta_ts for o in ops)) / 86400 if ops else 0
        return regole.esame([o.guadagno for o in ops], giorni, self.cfg)

    def testo_esame(self):
        righe = self.esame()
        superato = all(ok for _, ok, _ in righe)
        testo = ["Esame prima dei soldi veri:"] + [f"{'✅' if ok else '⬜'} {criterio}: {valore}" for criterio, ok, valore in righe]
        return "\n".join(testo + ["Superato." if superato else "Non superato: resta in simulazione."]), superato

    def buongiorno(self, adesso=None):
        """Un riepilogo al giorno dalle 9: se non arriva, il bot è spento."""
        adesso = adesso or datetime.now()
        oggi = adesso.date().isoformat()
        if adesso.hour >= 9 and self.arc.leggi("riepilogo") != oggi:
            self.arc.scrivi("riepilogo", oggi)
            self.avvisi.invia("☀️ Riepilogo di oggi\n" + self.riepilogo())

    # ---------- ciclo ----------
    def gira(self, durata=None):
        t, inizio, prossima = self.cfg["tempi"], time.monotonic(), 0.0
        while durata is None or time.monotonic() - inizio < durata:
            giro = time.monotonic()
            try:
                for testo in self.avvisi.comandi():
                    self.avvisi.invia(self.comando(testo))
                self.controlla()
                self.buongiorno()
                if giro >= prossima:
                    prossima = giro + t["ricerca_sec"]
                    self.cerca()
            except Exception:  # una risposta imprevista non deve lasciare le posizioni senza controllo
                log.exception("errore nel ciclo")
                print("Errore nel ciclo, dettagli in memebot.log. Continuo.", flush=True)
            time.sleep(max(0, t["controllo_posizioni_sec"] - (time.monotonic() - giro)))
FINE_FILE_MEMEBOT
cat > "$D/regole.py" <<'FINE_FILE_MEMEBOT'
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
FINE_FILE_MEMEBOT
cat > "$D/fonti.py" <<'FINE_FILE_MEMEBOT'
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
FINE_FILE_MEMEBOT
cat > "$D/archivio.py" <<'FINE_FILE_MEMEBOT'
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
        if "valida" not in [r["name"] for r in self.db.execute("PRAGMA table_info(operazioni)")]:
            self.db.execute("ALTER TABLE operazioni ADD COLUMN valida DEFAULT 1")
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
FINE_FILE_MEMEBOT
cat > "$D/avvisi.py" <<'FINE_FILE_MEMEBOT'
"""Avvisi: sempre a schermo, e su Telegram se configurato."""
import json
import logging
import time
import urllib.error
import urllib.request

log = logging.getLogger("memebot")

MENU = [
    ("stato", "Come sta andando e cosa è aperto"),
    ("report", "Risultati ed esame della simulazione"),
    ("pausa", "Ferma i nuovi acquisti"),
    ("riprendi", "Riparte dopo una pausa"),
    ("reale", "Passa ai soldi veri: reale EURO"),
    ("simulazione", "Torna ai soldi finti"),
    ("aiuto", "Tutti i comandi"),
]


class Telegram:
    def __init__(self, token, chat_id=None, base="https://api.telegram.org"):
        self.url = f"{base}/bot{token}/"
        self.chat_id = chat_id
        self.offset = 0

    def chiama(self, metodo, **dati):
        """Risposta di Telegram, oppure None. L'errore non riporta mai l'URL, che contiene il token."""
        req = urllib.request.Request(self.url + metodo, json.dumps(dati).encode(), {"Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=10) as r:
                return json.load(r).get("result")
        except urllib.error.HTTPError as e:
            log.warning("Telegram %s: HTTP %s", metodo, e.code)
        except (OSError, ValueError) as e:
            log.warning("Telegram %s: %s", metodo, type(e).__name__)
        return None

    def invia(self, testo, bottoni=None):
        dati = {"chat_id": self.chat_id, "text": testo, "link_preview_options": {"is_disabled": True}}
        if bottoni:
            dati["reply_markup"] = {"inline_keyboard": [[{"text": t, "callback_data": d} for t, d in bottoni]]}
        return self.chiama("sendMessage", **dati)

    def leggi(self):
        """Comandi arrivati, solo dalla chat configurata."""
        comandi = []
        for u in self.chiama("getUpdates", offset=self.offset, timeout=0) or []:
            self.offset = u["update_id"] + 1
            q = u.get("callback_query")
            m = (q or u).get("message") or {}
            if q:
                self.chiama("answerCallbackQuery", callback_query_id=q["id"])
            if str((m.get("chat") or {}).get("id")) == str(self.chat_id):
                comandi.append(q["data"] if q else m.get("text", ""))
        return comandi


    def abbina(self, codice, secondi=None):
        """Aspetta che dal tuo telefono arrivi il codice: solo quella chat potrà comandare il bot."""
        fine = None if secondi is None else time.monotonic() + secondi
        while fine is None or time.monotonic() < fine:
            for u in self.chiama("getUpdates", offset=self.offset, timeout=5) or []:
                self.offset = u["update_id"] + 1
                m = u.get("message") or {}
                chat = m.get("chat") or {}
                if chat.get("type") == "private" and (m.get("text") or "").strip() == codice:
                    self.chat_id = chat["id"]
                    self.invia("Collegato. Qui riceverai i segnali.")
                    return True
            time.sleep(2)
        return False

    def prepara_menu(self):
        self.chiama("setMyCommands", commands=[{"command": c, "description": d} for c, d in MENU])


class Avvisi:
    def __init__(self, telegram=None):
        self.telegram = telegram

    def invia(self, testo, bottoni=None):
        print("\n" + testo + "\n", flush=True)
        log.info("avviso: %s", testo.replace("\n", " | "))
        if self.telegram:
            self.telegram.invia(testo, bottoni)

    def comandi(self):
        return self.telegram.leggi() if self.telegram else []
FINE_FILE_MEMEBOT
[ -f "$D/config.toml" ] || cat > "$D/config.toml" <<'FINE_FILE_MEMEBOT'
# Tutte le regole del bot. Modifica i numeri qui, non nel codice, poi riavvia.

[capitale]
iniziale_eur = 50.0
puntata_eur = 5.0            # quanto rischi su ogni moneta
max_posizioni = 3            # monete aperte insieme
max_operazioni_giorno = 8
perdita_max_giorno_eur = 10  # oltre questa perdita, stop fino a domani
capitale_minimo_eur = 25     # sotto questa cifra il bot smette di comprare: esperimento finito
riacquisto_ore = 8760        # la stessa moneta non si ricompra

[costi]                      # stime prudenti, usate nella simulazione
commissione_pct = 2.1        # per ogni operazione: circa 1,2% PumpSwap + 0,85% app wallet
slittamento_pct = 1.0        # differenza tra prezzo visto e prezzo ottenuto
fisso_eur = 0.05             # costo di rete per operazione
eur_usd = 1.15               # approssimato: serve solo a stimare l'effetto sul prezzo

[tempi]
controllo_posizioni_sec = 5
ricerca_sec = 60
ritardo_umano_sec = 45       # in simulazione compra/vende dopo questo ritardo, come faresti tu a mano
scadenza_segnale_sec = 300   # un segnale di acquisto reale vale 5 minuti
ripeti_avviso_vendita_sec = 120

[filtri]
eta_min_ore = 1.0            # nella prima ora c'è il grosso delle truffe
eta_max_ore = 12.0
liquidita_min_usd = 15000
capitalizzazione_min_usd = 40000
capitalizzazione_max_usd = 3000000
liquidita_su_cap_min = 0.05
volume_1h_min_usd = 15000
volume_su_liquidita_max = 30 # oltre: scambi probabilmente gonfiati
scambi_1h_min = 150
vendite_su_acquisti_min = 0.35   # quasi solo acquisti = forse non si riesce a vendere, o scambi finti
trader_unici_1h_min = 100
variazione_5m_min = -5
variazione_5m_max = 15       # non inseguire una candela già partita
variazione_1h_min = 5
variazione_1h_max = 150
lp_bloccata_min_pct = 85
primi10_max_pct = 30
creatore_max_pct = 5
detentori_min = 300
punteggio_min = 55

[uscita]
stop_loss_pct = 25           # vendi tutto a -25%
obiettivo_pct = 45           # a +45% vendi metà...
quota_obiettivo = 0.5
trailing_da_pct = 25         # ...e da un massimo di +25% in su
trailing_pct = 25            # vendi se scende del 25% dal massimo
stallo_ore = 0.25            # uguale alla durata massima = regola spenta
stallo_min_pct = 10
durata_max_ore = 0.25        # 15 minuti, poi vende comunque
fuga_liquidita_pct = 40      # liquidità -40% dall'ingresso: esci subito
rincorsa_max_pct = 8         # se dal segnale è già salita più di così, non comprare

# In simulazione si fanno molte più operazioni, per imparare in fretta: conto finto più grande e filtri di mercato larghi.
# La puntata e i controlli antitruffa restano uguali. L'esame conta solo le operazioni che passano anche i filtri severi.
[simulazione.capitale]
iniziale_eur = 1000.0
max_posizioni = 40
max_operazioni_giorno = 500
perdita_max_giorno_eur = 200
capitale_minimo_eur = 500
riacquisto_ore = 0.5

[simulazione.filtri]
eta_max_ore = 24.0
capitalizzazione_max_usd = 20000000
liquidita_su_cap_min = 0.02
volume_1h_min_usd = 5000
scambi_1h_min = 60
variazione_5m_min = -20
variazione_5m_max = 40
variazione_1h_min = -60
variazione_1h_max = 400
punteggio_min = 0

[esame]                      # la simulazione deve superarlo prima dei soldi veri
operazioni_min = 40
giorni_min = 7
fiducia_min_pct = 80

# ---------- forex: solo in simulazione ----------
[forex]
margine_eur = 5.0            # quanto si impegna per ogni operazione
leva_principali = 30         # massimo per i privati in Europa sulle coppie principali...
leva_altre = 20              # ...e sulle altre
durata_max_min = 15
scivolamento_pip = 0.2       # differenza tra livello di stop e prezzo ottenuto
spread_minimi = 3            # stop e obiettivo distano almeno 3 volte lo spread
altre = ["AUDUSD"]

[forex.spread_pip]           # spread tipici di un conto normale, un po' prudenti. Solo coppie con molti scambi su Kraken: lo yen non ne ha
EURUSD = 1.0
GBPUSD = 1.6
USDCHF = 2.1
USDCAD = 2.0
AUDUSD = 1.2
EURGBP = 1.6
EURCHF = 2.2

# ---------- apprendimento: uscite messe a confronto dopo ogni operazione ----------
[apprendimento]
memoria = 0.995              # quanto pesano i casi vecchi: 0.995 = contano soprattutto gli ultimi 200
casi_minimi = 12             # sotto questi casi resta la regola di partenza
casi_soldi_veri = 60         # con i soldi veri servono più prove, e in guadagno

[apprendimento.meme.classica]   # quella di partenza, uguale a [uscita]
[apprendimento.meme.lontana]
stop_loss_pct = 15
obiettivo_pct = 60
quota_obiettivo = 1.0
trailing_da_pct = 30
trailing_pct = 15
[apprendimento.meme.media]
stop_loss_pct = 18
obiettivo_pct = 35
quota_obiettivo = 1.0
trailing_da_pct = 20
trailing_pct = 12
[apprendimento.meme.vicina]
stop_loss_pct = 12
obiettivo_pct = 25
quota_obiettivo = 1.0
trailing_da_pct = 15
trailing_pct = 10
[apprendimento.meme.paziente]
stop_loss_pct = 25
obiettivo_pct = 25
quota_obiettivo = 1.0
trailing_da_pct = 25
trailing_pct = 25
[apprendimento.meme.rapida]
stop_loss_pct = 12
obiettivo_pct = 15
quota_obiettivo = 1.0
trailing_da_pct = 15
trailing_pct = 10
[apprendimento.meme.prudente]
stop_loss_pct = 8
obiettivo_pct = 20
quota_obiettivo = 1.0
trailing_da_pct = 12
trailing_pct = 8

[apprendimento.forex.pari]      # distanze in multipli del movimento tipico di 15 minuti
stop = 1.0
obiettivo = 1.0
[apprendimento.forex.ampia]
stop = 1.0
obiettivo = 2.0
[apprendimento.forex.stretta]
stop = 0.6
obiettivo = 1.2
[apprendimento.forex.sicura]
stop = 1.5
obiettivo = 0.7
FINE_FILE_MEMEBOT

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

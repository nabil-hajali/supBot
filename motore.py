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
                 f"Piano: metà a +{u['obiettivo_pct']}%, avviso di vendita a -{u['stop_loss_pct']}% (non garantito: in un crollo puoi perdere tutto)\n"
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
            op.innesco_ts, op.innesco_prezzo, op.innesco_liquidita = ora, op.ultimo_prezzo, op.ultima_liquidita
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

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

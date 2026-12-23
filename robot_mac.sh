#!/bin/bash
# Tiene acceso il robot dell'app su un Mac: lo riavvia se si ferma e pubblica i risultati ogni 15 minuti.
# Uso: bash ~/supBot-robot/robot_mac.sh avvia | stato | ferma
# Si comanda anche a distanza: scrivi "spento" o "acceso" in comando_robot.txt su GitHub, il robot lo legge ogni minuto.
# Il Mac deve restare acceso, in carica, online e col coperchio aperto. Lo schermo può spegnersi.
# Nessuna password: per pubblicare usa una chiave creata qui, che vale solo per questa repository.
set -uo pipefail
D="$(cd "$(dirname "$0")" && pwd)"
DATI="$D/dati"; OPERAZIONI="$DATI/operazioni.json"; REGISTRO="$DATI/robot.log"; CHIAVE="$DATI/chiave"
export SUPBOT_COMANDO="$DATI/comando"   # ultimo comando letto da GitHub
REPO="nabil-hajali/supBot"
NOME="it.supbot.robot"; PLIST="$HOME/Library/LaunchAgents/$NOME.plist"; SERVIZIO="gui/$(id -u)"
OGNI="${SUPBOT_OGNI:-900}"   # secondi tra una pubblicazione e l'altra
NODE_VERSIONE="latest-v24.x"

errore() { echo "supBot: $*" >&2; exit 1; }

trova_node() {
  NODE="$DATI/node/bin/node"
  [ -x "$NODE" ] || NODE="$(command -v node || true)"
  [ -n "$NODE" ] && [ "$("$NODE" -p 'process.versions.node.split(".")[0] >= 20' 2>/dev/null)" = true ]
}

installa_node() {
  local arch base somme riga archivio="$DATI/node.tar.gz"
  case "$(uname -m)" in arm64) arch=arm64 ;; x86_64) arch=x64 ;; *) errore "processore non riconosciuto" ;; esac
  base="https://nodejs.org/dist/$NODE_VERSIONE"
  echo "Scarico Node da nodejs.org..."
  somme="$(curl -fsSL "$base/SHASUMS256.txt")" || errore "nodejs.org non risponde, riprova"
  riga="$(printf '%s\n' "$somme" | grep "darwin-$arch.tar.gz$")" || errore "versione di Node non trovata"
  curl -fL# "$base/${riga##* }" -o "$archivio" || errore "download di Node non riuscito, riprova"
  [ "$(shasum -a 256 "$archivio" | cut -d' ' -f1)" = "${riga%% *}" ] || errore "il file di Node è danneggiato, riprova"
  mkdir -p "$DATI/node"
  tar -xzf "$archivio" -C "$DATI/node" --strip-components 1 || errore "installazione di Node non riuscita"
}

puo_pubblicare() { git -C "$D" push -q --dry-run origin HEAD:refs/heads/prova-robot 2>/dev/null; }

prepara_chiave() {
  [ -f "$CHIAVE" ] || ssh-keygen -q -t ed25519 -N "" -C "robot supBot" -f "$CHIAVE" || errore "creazione della chiave non riuscita"
  git -C "$D" remote set-url --push origin "git@github.com:$REPO.git"
  git -C "$D" config core.sshCommand "ssh -i '$CHIAVE' -o IdentitiesOnly=yes -o BatchMode=yes -o ConnectTimeout=20 -o StrictHostKeyChecking=accept-new"
  puo_pubblicare && return
  pbcopy < "$CHIAVE.pub"
  echo
  echo "Un solo passaggio a mano: dai al robot il permesso di aggiornare la repository."
  echo "  1. Nella pagina di GitHub che si apre, in Title scrivi: robot Mac"
  echo "  2. In Key incolla con Cmd+V (la chiave è già copiata)"
  echo "  3. Spunta \"Allow write access\", poi premi \"Add key\""
  open "https://github.com/$REPO/settings/keys/new"
  while true; do
    read -r -p "Fatto? Premi Invio qui. " || errore "interrotto: rilancia lo stesso comando"
    puo_pubblicare && return
    echo "GitHub non accetta ancora la chiave. Controlla di aver spuntato \"Allow write access\"."
  done
}

avvia() {
  [ "$(uname)" = Darwin ] || errore "questo script è per Mac"
  mkdir -p "$DATI" "$(dirname "$PLIST")"
  prepara_chiave
  trova_node || { installa_node; trova_node || errore "Node non funziona su questo Mac"; }
  export PATH="$(dirname "$NODE"):$PATH"
  echo "Installo il browser del robot..."
  npm install --prefix "$D" --no-save --no-package-lock --no-audit --no-fund --loglevel=error playwright@1 || errore "installazione di Playwright non riuscita"
  "$NODE" "$D/node_modules/playwright/cli.js" install --only-shell chromium || errore "installazione del browser non riuscita"
  cat > "$PLIST" <<FINE
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$NOME</string>
  <key>ProgramArguments</key><array><string>/usr/bin/caffeinate</string><string>-is</string><string>/bin/bash</string><string>$D/robot_mac.sh</string><string>lavora</string></array>
  <key>EnvironmentVariables</key><dict><key>PATH</key><string>$PATH</string></dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>30</integer>
  <key>StandardOutPath</key><string>$REGISTRO</string>
  <key>StandardErrorPath</key><string>$REGISTRO</string>
</dict></plist>
FINE
  spegni
  launchctl enable "$SERVIZIO/$NOME"
  launchctl bootstrap "$SERVIZIO" "$PLIST" || errore "avvio non riuscito, rilancia lo stesso comando"
  echo
  echo "Robot acceso. Riparte da solo se si ferma e quando rientri nel Mac dopo un riavvio."
  echo "Tieni il Mac in carica, online e col coperchio aperto."
  echo "Controllare: bash \"$D/robot_mac.sh\" stato"
  echo "Spegnere:    bash \"$D/robot_mac.sh\" ferma"
}

spegni() {
  launchctl bootout "$SERVIZIO/$NOME" 2>/dev/null || return 0
  for _ in $(seq 30); do launchctl print "$SERVIZIO/$NOME" >/dev/null 2>&1 || return 0; sleep 1; done
}

# Prima si allinea a GitHub, poi mette sopra solo il file delle operazioni: così non cancella modifiche fatte altrove.
pubblica() {
  [ -s "$OPERAZIONI" ] || return 0
  git -C "$D" fetch -q origin main && git -C "$D" reset -q --hard origin/main || { echo "GitHub non raggiungibile, riprovo dopo"; return 0; }
  cp "$OPERAZIONI" "$D/docs/operazioni.json"
  git -C "$D" add docs/operazioni.json
  git -C "$D" diff --cached --quiet && return 0
  git -C "$D" -c user.name="robot supBot" -c user.email="robot@supbot.invalid" -c commit.gpgsign=false commit -q -m "Aggiorna le operazioni simulate"
  git -C "$D" push -q origin HEAD:refs/heads/main && echo "$(date '+%d/%m %H:%M') pubblicato" || echo "pubblicazione non riuscita, riprovo dopo"
}

# Senza rete resta valido l'ultimo comando letto.
leggi_comando() {
  local c
  git -C "$D" fetch -q origin main 2>/dev/null || return 0
  c="$(git -C "$D" show origin/main:comando_robot.txt 2>/dev/null | tr -d '[:space:]')"
  case "$c" in acceso|spento) ;; *) return 0 ;; esac
  [ "$c" = "$(cat "$SUPBOT_COMANDO" 2>/dev/null)" ] && return 0
  echo "$c" > "$SUPBOT_COMANDO"
  echo "$(date '+%d/%m %H:%M') comando da GitHub: $c"
}

# Lo chiama il Mac, non tu. Se il robot si ferma esce anche questo, e il Mac lo riavvia.
lavora() {
  export GIT_TERMINAL_PROMPT=0
  mkdir -p "$DATI"
  trova_node || errore "Node non trovato: rilancia robot_mac.sh avvia"
  [ -s "$OPERAZIONI" ] || cp "$D/docs/operazioni.json" "$OPERAZIONI"
  local prossima=$(( $(date +%s) + OGNI )) controllo=0
  robot=""
  trap '[ -n "$robot" ] && kill $robot 2>/dev/null && wait $robot; exit 0' TERM INT
  while true; do
    if [ "$(date +%s)" -ge "$controllo" ]; then leggi_comando; controllo=$(( $(date +%s) + 60 )); fi
    if [ -n "$robot" ]; then
      if ! kill -0 $robot 2>/dev/null; then
        wait $robot; local esito=$?
        robot=""; pubblica
        [ $esito = 0 ] || { echo "il robot si è fermato, il Mac lo riavvia"; exit 1; }
      elif [ "$(date +%s)" -ge "$prossima" ]; then pubblica; prossima=$(( $(date +%s) + OGNI )); fi
    elif [ "$(cat "$SUPBOT_COMANDO" 2>/dev/null)" != spento ]; then
      "$NODE" "$D/robot.js" 0 "$DATI/browser" "$OPERAZIONI" ${SUPBOT_INDIRIZZO:+"$SUPBOT_INDIRIZZO"} &
      robot=$!
    fi
    sleep 5 & wait $!
  done
}

stato() {
  if launchctl print "$SERVIZIO/$NOME" 2>/dev/null | grep "state = running" >/dev/null; then
    if [ "$(cat "$SUPBOT_COMANDO" 2>/dev/null)" = spento ]; then echo "Robot in pausa da GitHub: conclude le operazioni aperte e aspetta."; else echo "Robot acceso."; fi
  else echo "Robot spento."; fi
  [ -f "$REGISTRO" ] && { echo "Ultime righe:"; tail -n 8 "$REGISTRO"; }
  return 0
}

ferma() {
  launchctl disable "$SERVIZIO/$NOME"   # altrimenti ripartirebbe al prossimo accesso
  spegni
  pubblica
  echo "Robot spento. Per riaccenderlo: bash \"$D/robot_mac.sh\" avvia"
}

main() {
  case "${1:-}" in
    avvia|stato|ferma|lavora) "$1" ;;
    *) echo "Uso: bash robot_mac.sh avvia | stato | ferma"; exit 1 ;;
  esac
}
# Tutto sta in funzioni e si esce qui: l'aggiornamento da GitHub può riscrivere questo file mentre lavora.
main "$@"; exit

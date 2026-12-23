#!/bin/bash
# Mentre robot.js è acceso, invia al sito le operazioni che scrive. Al massimo ogni 6 minuti: GitHub Pages accetta circa 10 pubblicazioni l'ora.
# Uso: ./pubblica.sh FILE_OPERAZIONI CARTELLA_CLONE    (un clone della repo usato solo per questo)
F=$1; C=$2; fermo=0
while :; do
  git -C "$C" fetch -q origin main && git -C "$C" reset -q --hard origin/main
  if [ -s "$F" ] && ! cmp -s "$F" "$C/docs/operazioni.json"; then
    cp "$F" "$C/docs/operazioni.json"; git -C "$C" add docs/operazioni.json; git -C "$C" commit -q -m "Aggiorna le operazioni simulate"
    git -C "$C" push -q origin HEAD:main && echo "$(date +%T) inviate" || echo "$(date +%T) invio non riuscito"
  fi
  [ $fermo -ge 1 ] && { echo "$(date +%T) robot spento, smetto"; exit; }
  pgrep -f "node robot.js" >/dev/null || { fermo=1; sleep 5; continue; }
  sleep 370
done

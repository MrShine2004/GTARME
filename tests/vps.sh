#!/usr/bin/env bash
# Release and rollback test. No network or Docker daemon required.
set -euo pipefail
script="$PWD/scripts/vps.sh"
export HOME="$(mktemp -d)"
cd "$HOME"
mkdir -p fixture/dist
echo test >fixture/serve-lan.cjs
echo page >fixture/dist/index.html
echo map >fixture/dist/test.json
echo district >fixture/dist/district-data.js
tar czf full.tar.gz -C fixture .
tar czf code.tar.gz -C fixture serve-lan.cjs dist/index.html dist/district-data.js
flock() { :; }
docker() {
  local name
  case "$1" in
    info|image|logs|ps) return 0 ;;
    container) test -f "$HOME/$3" ;;
    inspect)
      case "$3" in
        *Running*) echo true ;;
        *release*) cat "$HOME/$4" ;;
        *) echo "$HOME/.gta7mp" ;;
      esac ;;
    run)
      if [[ "$2" == --rm ]]; then return 0; fi
      for name in "$@"; do
        if [[ "$name" == org.gta7mp.release=* ]]; then echo "${name#*=}" >"$HOME/gta7mp"; fi
      done
      [[ "${FAIL:-0}" == 0 ]] ;;
    rename) mv "$HOME/$2" "$HOME/$3" ;;
    rm) rm "$HOME/${!#}" ;;
    stop|start) echo "$1" >>"$HOME/actions" ;;
    exec) test -s "$(cat "$HOME/gta7mp")/app/dist/test.json" ;;
    *) exit 99 ;;
  esac
}
export -f docker flock
deploy() { bash "$script" deploy 127.0.0.1 18080 "$(printf '%064d' 1)"; }
deploy <full.tar.gz
first=$(cat gta7mp)
echo persistent >.gta7mp/saves/test
deploy <code.tar.gz
second=$(cat gta7mp)
[[ "$second" != "$first" && "$(cat "$second/app/dist/test.json")" == map ]]
if FAIL=1 deploy <code.tar.gz; then exit 1; fi
[[ "$(cat gta7mp)" == "$second" && "$(tail -1 actions)" == start ]]
[[ "$(cat .gta7mp/saves/test)" == persistent ]]
echo "Full deploy, incremental deploy, rollback and save isolation OK"

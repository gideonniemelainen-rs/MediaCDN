#!/usr/bin/env bash
# Starts everything the app needs for local development and stops it again on Ctrl-C:
#   db        Postgres (docker compose, pipeline/compose.yaml)      :5432
#   origin    packaged media + simulated live (tools/serve-origin)  :8788
#   pipeline  upload + auth API (pipeline/bin/serve.mjs)            :8790
#   web       Vite dev server                                       :5173
#   lab       Caddy, the h1/h2/h3 TLS listeners (infra/local/)      :8441-8443
#   chrome    a Chrome that trusts the lab certificate and forces h3 (tools/chrome-lab.sh), opened on the app
# A service whose port is already listening is left alone and reused, so it is safe to run twice.
# The lab needs `brew install caddy mkcert`; without them it is skipped with a note, and the rest still runs.
# Usage: scripts/dev.sh [--stop-db] [--no-origin] [--no-lab] [--no-chrome]
#   --stop-db    also stop the db container on exit (default: leave it running, its data is kept)
#   --no-origin  skip the media origin (e.g. you only use S3 or the CDN)
#   --no-lab     skip Caddy and the lab Chrome (the h1/h2/h3 players then fail; Playback over the plain origin still works)
#   --no-chrome  start Caddy but do not open the lab Chrome (a fresh profile each time, so it asks you to sign in again)
set -euo pipefail

root=$(cd "$(dirname "$0")/.." && pwd)
cd "$root"

stop_db=0
want_origin=1
want_lab=1
want_chrome=1
for arg in "$@"; do
  case "$arg" in
    --stop-db) stop_db=1 ;;
    --no-origin) want_origin=0 ;;
    --no-lab) want_lab=0; want_chrome=0 ;;
    --no-chrome) want_chrome=0 ;;
    -h|--help) sed -n '2,15p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "unknown option: $arg (try --help)" >&2; exit 2 ;;
  esac
done

listening() { lsof -nP -iTCP:"$1" -sTCP:LISTEN -t >/dev/null 2>&1; }
# Waits up to $2 seconds for something to listen on port $1.
wait_listening() { local n=$(($2 * 4)); while [ "$n" -gt 0 ]; do listening "$1" && return 0; sleep 0.25; n=$((n - 1)); done; return 1; }
need() { command -v "$1" >/dev/null || { echo "$1 not found: $2" >&2; exit 1; }; }

need node "install Node 24 or newer"
need npm "install Node 24 or newer"
need docker "install Docker (or Rancher Desktop), the database runs in a container"
docker info >/dev/null 2>&1 || { echo "docker is installed but not running: start it and try again" >&2; exit 1; }

pids=()
names=()

cleanup() {
  trap - INT TERM EXIT
  echo
  local i
  for i in ${pids[@]+"${!pids[@]}"}; do
    kill "${pids[$i]}" 2>/dev/null && echo "stopped ${names[$i]}"
  done
  if [ "$stop_db" = 1 ]; then
    docker compose -f pipeline/compose.yaml stop db >/dev/null && echo "stopped db"
  fi
  exit 0
}
trap cleanup INT TERM EXIT

# Runs a command in the background with every output line prefixed by the service name.
start() {
  local name=$1 port=$2
  shift 2
  if listening "$port"; then
    echo "$name: already listening on :$port, reusing it"
    return
  fi
  "$@" > >(while IFS= read -r line; do printf '[%s] %s\n' "$name" "$line"; done) 2>&1 &
  pids+=("$!")
  names+=("$name")
}

# 1. Database. --wait blocks until the container's healthcheck passes, so the pipeline server can connect.
echo "db: starting Postgres"
docker compose -f pipeline/compose.yaml up -d --wait db >/dev/null

# 2. Dependencies, only when missing.
[ -d pipeline/node_modules ] || { echo "installing pipeline dependencies"; (cd pipeline && npm install --no-audit --no-fund >/dev/null); }
[ -d web/node_modules ] || { echo "installing web dependencies"; (cd web && npm install --no-audit --no-fund >/dev/null); }

# 3. Services. Vite is started from its own binary (not through npm) so that stopping it really stops it.
[ "$want_origin" = 1 ] && start origin 8788 node tools/serve-origin.mjs
start pipeline 8790 node pipeline/bin/serve.mjs
start web 5173 bash -c 'cd web && exec ./node_modules/.bin/vite'

# 4. The lab: Caddy's TLS listeners for h1, h2 and h3, and a Chrome that trusts their certificate. Optional: a missing tool is a
# note, not an error, because the rest of the app does not need it.
lab_note=""
chrome_note=""
if [ "$want_lab" = 1 ]; then
  if ! command -v caddy >/dev/null; then
    lab_note="caddy is not installed (brew install caddy mkcert), so the h1/h2/h3 players will fail with Shaka error 1002"
  elif [ ! -f infra/local/localhost.pem ] && ! { command -v mkcert >/dev/null && bash tools/lab-certs.sh >/dev/null; }; then
    lab_note="no lab certificate and mkcert is not installed (brew install mkcert, then bash tools/lab-certs.sh)"
  else
    start lab 8442 caddy run --config infra/local/Caddyfile --adapter caddyfile
    wait_listening 8442 5 || lab_note="caddy did not start listening; see the [lab] lines above"
  fi
  if [ "$want_chrome" = 1 ] && [ -z "$lab_note" ]; then
    chrome_bin=${CHROME:-"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"}
    if [ ! -x "$chrome_bin" ] || [ ! -f infra/local/localhost.spki ]; then
      chrome_note="not opened (Chrome not found at the usual place, or no lab certificate): bash tools/chrome-lab.sh"
    elif pgrep -f 'user-data-dir=.*chrome-lab\.' >/dev/null; then
      chrome_note="a lab Chrome is already open"
    else
      wait_listening 5173 30 || true
      # Not tracked like the services: closing the window must not stop dev.sh, and stopping dev.sh leaves your window alone.
      nohup bash tools/chrome-lab.sh >/dev/null 2>&1 &
      chrome_note="opened (fresh profile: sign in as admin / admin)"
    fi
  fi
fi

echo
echo "  app        http://localhost:5173        (sign in as admin / admin on first run)"
echo "  upload     http://localhost:5173/upload/"
echo "  origin     http://localhost:8788"
echo "  pipeline   http://127.0.0.1:8790/api/pipeline/health"
if [ "$want_lab" = 0 ]; then
  echo "  lab        skipped (--no-lab): the h1/h2/h3 players will fail with Shaka error 1002"
elif [ -n "$lab_note" ]; then
  echo "  lab        $lab_note"
else
  echo "  lab        Caddy listening on 8441-8443 (h1 / h2 / h3)"
  if [ -n "$chrome_note" ]; then
    echo "  chrome     $chrome_note"
  elif [ "$want_chrome" = 0 ]; then
    echo "  chrome     use the lab Chrome for the h1/h2/h3 players (it trusts the certificate): bash tools/chrome-lab.sh"
  fi
fi
if [ "$(uname)" = "Darwin" ]; then
  if [ -f "$HOME/.mediacdn-shaperd.json" ] && nc -z 127.0.0.1 "$(python3 -c 'import json,os;print(json.load(open(os.path.expanduser("~/.mediacdn-shaperd.json")))["port"])' 2>/dev/null || echo 8791)" 2>/dev/null; then
    echo "  network    helper running (Player -> network)"
  else
    echo "  network    helper not running; to shape the network from the Player, in another terminal: sudo node tools/shaperd.mjs"
  fi
fi
echo "  Ctrl-C stops what this script started."
echo

# Run until a service dies (a startup failure, such as the pipeline server refusing to start, ends the script).
while :; do
  for i in ${pids[@]+"${!pids[@]}"}; do
    if ! kill -0 "${pids[$i]}" 2>/dev/null; then
      echo "${names[$i]} exited, stopping the rest" >&2
      exit 1
    fi
  done
  [ ${#pids[@]} -gt 0 ] || { echo "everything was already running, nothing to do"; exit 0; }
  sleep 1
done

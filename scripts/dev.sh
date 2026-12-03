#!/usr/bin/env zsh
# Runs the API (127.0.0.1:4331) and the web app (127.0.0.1:4330) together.
# Settings come from .env (copy .env.example; it needs a running matrioshka-brain).
set -e
cd "${0:A:h}/.."
root=$PWD

(cd server && cargo build --release)
(cd web && [ -d node_modules ] || npm install)

run_api() {
  if [ -f "$root/.env" ]; then
    set -a; source "$root/.env"; set +a
  fi
  exec "$root/server/target/release/murmuration-server" "$@"
}

run_api &
api=$!
trap 'kill $api 2>/dev/null' EXIT INT TERM
cd web && npx vite --clearScreen false

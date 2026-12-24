#!/bin/bash
# Installs the Dot Robots URDF editor on this device and starts it at every boot:
#
#   ./install.sh
#
#   --local        only for browsers on this device (there's no login, so by default anyone on its network can use it)
#   --no-service   only install and build it, without starting it at boot
#
# For Debian, Ubuntu and Raspberry Pi OS. The editor runs from this folder, as you.
# To update: git pull && ./install.sh. That keeps your changes to the service and the list of open robots.
set -euo pipefail

UNIT=/etc/systemd/system/dot-urdf-editor.service

fail() { echo "$*" >&2; exit 1; }

main() {
  local service=1 loopback=
  for arg in "$@"; do
    case $arg in
      --local) loopback=1 ;;
      --no-service) service= ;;
      -h | --help) sed -n '2,/^set/{/^#/s/^# \{0,1\}//p}' "$0"; return ;;
      *) fail "Unknown option: $arg (see ./install.sh --help)" ;;
    esac
  done
  [ "$(id -u)" -ne 0 ] || fail "Run this without sudo, as the user the editor should run as. It asks for sudo when it needs it."
  cd "$(dirname "${BASH_SOURCE[0]}")"
  [ -w . ] || fail "$PWD isn't yours to write in. Clone the repo into your home folder and run it there."

  install_packages
  build
  if [ -n "$service" ]; then
    install_service "$loopback"
  else
    echo "Done. Start it with: cd '$PWD' && python3 server/urdf_editor_server.py"
  fi
}

install_packages() {
  local missing=()
  command -v python3 > /dev/null || missing+=(python3)
  command -v curl > /dev/null || missing+=(curl ca-certificates)
  command -v xz > /dev/null || missing+=(xz-utils)
  [ ${#missing[@]} -gt 0 ] || return 0
  echo "=== Packages: ${missing[*]} ==="
  command -v apt-get > /dev/null || fail "Install these first: ${missing[*]}"
  sudo apt-get update
  sudo DEBIAN_FRONTEND=noninteractive apt-get install -y "${missing[@]}" < /dev/null
}

# What Vite needs
node_is_new_enough() {
  command -v npm > /dev/null && node -e 'const [a, b] = process.versions.node.split(".").map(Number); process.exit((a === 20 && b >= 19) || (a === 22 && b >= 12) || a > 22 ? 0 : 1)' 2> /dev/null
}

build() {
  if ! node_is_new_enough; then
    # Only for the build, and gone after it: Debian's and Ubuntu's own is often too old.
    echo "=== Node.js, to build the editor ==="
    local arch url=https://nodejs.org/dist/latest-v22.x file
    case $(dpkg --print-architecture) in
      amd64) arch=x64 ;;
      arm64) arch=arm64 ;;
      armhf) arch=armv7l ;;
      *) fail "There's no Node.js download for this device: install Node.js 22.12 or newer, then run this again." ;;
    esac
    tmp=$(mktemp -d -p /var/tmp) # not /tmp: that's in memory on Raspberry Pi OS
    trap 'rm -rf "$tmp"' EXIT
    curl -fsSL --retry 3 -o "$tmp/SHASUMS256.txt" "$url/SHASUMS256.txt"
    file=$(grep -o "node-v[0-9.]*-linux-$arch\.tar\.xz" "$tmp/SHASUMS256.txt")
    curl -fL --retry 3 -o "$tmp/$file" "$url/$file"
    (cd "$tmp" && sha256sum --check --ignore-missing --quiet SHASUMS256.txt)
    mkdir "$tmp/node"
    tar -xJf "$tmp/$file" -C "$tmp/node" --strip-components=1
    PATH=$tmp/node/bin:$PATH
  fi
  echo "=== Building ==="
  npm ci --no-audit --no-fund
  npm run build
}

install_service() {
  command -v systemctl > /dev/null || fail "The editor is built, but this device has no systemd to start it at boot."
  echo "=== Service ==="
  local from=server/dot-urdf-editor.service host="" dir new
  if [ -f "$UNIT" ]; then
    from=$UNIT # what's been changed in it stays
  elif ! grep -qs '127\.0\.0\.1:8083' /etc/nginx/conf.d/*.conf; then
    host=0.0.0.0 # no home page of dot-robots/setup or portal here to pass it on, behind its sign-in
  fi
  [ -z "$1" ] || host=127.0.0.1
  dir=${PWD//%/%%}                               # % is special to systemd,
  dir=$(printf %s "$dir" | sed 's/[\\&|]/\\&/g') # and these to sed
  new=$(sed -e "s|^User=.*|User=$(id -un)|" -e "s|^WorkingDirectory=.*|WorkingDirectory=$dir|" \
    ${host:+-e "/^ExecStart=/s/--host [^ ']*/--host $host/"} "$from")
  printf '%s\n' "$new" | sudo tee "$UNIT" > /dev/null
  sudo chmod 644 "$UNIT"
  sudo systemctl daemon-reload
  sudo systemctl enable dot-urdf-editor
  sudo systemctl restart dot-urdf-editor

  local start port
  start=$(grep '^ExecStart=' "$UNIT")
  port=$(grep -oP -- '--port \K[0-9]+' <<< "$start" || echo 8081)
  for _ in $(seq 30); do
    if systemctl is-active -q dot-urdf-editor && curl -fs -o /dev/null "http://127.0.0.1:$port/api/info"; then
      echo
      if [[ $start != *"--host 127.0.0.1"* ]]; then
        echo "Done. Open http://$(hostname).local:$port or http://$(hostname -I | cut -d' ' -f1):$port"
        echo "There's no login: anyone on this network can open and save robots with it. To keep it to this device: ./install.sh --local"
      elif grep -qs "127\.0\.0\.1:$port" /etc/nginx/conf.d/*.conf; then
        echo "Done. Open http://$(hostname).local/urdf-editor/"
      else
        echo "Done. Open http://localhost:$port on this device."
      fi
      return
    fi
    sleep 1
  done
  journalctl -u dot-urdf-editor -n 20 --no-pager >&2 || true
  fail "It's installed, but it didn't start: see above."
}

main "$@"

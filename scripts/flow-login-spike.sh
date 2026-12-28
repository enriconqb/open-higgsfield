#!/usr/bin/env bash
# Google Flow login spike: a plain Chrome on the server, seen through noVNC over an SSH tunnel.
# A person signs in. This script never reads or types a Google password.
set -euo pipefail

SPIKE_USER=flowspike
SPIKE_HOME=/home/$SPIKE_USER
PROFILE=$SPIKE_HOME/chrome-profile
VNC_PASSWORD_FILE=$SPIKE_HOME/vnc-password
PACKAGES_FILE=$SPIKE_HOME/installed-packages
SCREEN=:77
VNC_PORT=5977
WEB_PORT=6077
MEMORY=${FLOW_SPIKE_MEMORY:-2G}
FLOW_URL=https://flow.google.com/
CHROME_DEB=https://dl.google.com/linux/direct/google-chrome-stable_current_amd64.deb
PREFIX=flow-spike
UNITS=(chrome web vnc wm display)

say() { printf '%s\n' "$@"; }
die() { printf 'GAGAL: %s\n' "$*" >&2; exit 1; }

need_root() { [ "$(id -u)" -eq 0 ] || die "jalankan dengan sudo."; }
need_install() {
  id "$SPIKE_USER" >/dev/null 2>&1 && command -v google-chrome-stable >/dev/null ||
    die "belum terpasang. Jalankan: sudo bash $0 install"
}

as_user() { runuser -u "$SPIKE_USER" -- env HOME="$SPIKE_HOME" "$@"; }
active() { systemctl is-active --quiet "$PREFIX-$1.service"; }

confirm() {
  local answer
  read -r -p "$1 Ketik $2 untuk lanjut: " answer
  [ "$answer" = "$2" ] || die "dibatalkan."
}

wait_for() {
  local label=$1 _
  shift
  for _ in $(seq 1 40); do
    if "$@" >/dev/null 2>&1; then return 0; fi
    sleep 0.25
  done
  die "$label tidak siap. Lihat: journalctl -u '$PREFIX-*' -n 50"
}

listening() { [ -n "$(ss -Hltn "sport = :$1")" ]; }

# Both ports must be reachable from this machine only.
assert_local_only() {
  local port address
  for port in "$VNC_PORT" "$WEB_PORT"; do
    while read -r _ _ _ address _; do
      case "$address" in
        "" | 127.0.0.1:* | "[::1]:"*) ;;
        *)
          stop_units
          die "port $port terbuka di $address. Semua proses spike sudah dimatikan."
          ;;
      esac
    done < <(ss -Hltn "sport = :$port")
  done
}

run_unit() {
  local name=$1
  shift
  local properties=()
  while [ "$1" != -- ]; do
    properties+=("--property=$1")
    shift
  done
  shift
  systemd-run --quiet --collect --unit="$PREFIX-$name" \
    --uid="$SPIKE_USER" --gid="$SPIKE_USER" --working-directory="$SPIKE_HOME" \
    --setenv=HOME="$SPIKE_HOME" --setenv=DISPLAY="$SCREEN" --setenv=XAUTHORITY="$SPIKE_HOME/.Xauthority" \
    "${properties[@]}" -- "$@"
}

start_chrome() {
  run_unit chrome KillMode=mixed TimeoutStopSec=20 MemoryMax="$MEMORY" -- \
    google-chrome-stable --user-data-dir="$PROFILE" --no-first-run --no-default-browser-check \
    --password-store=basic --window-position=0,0 --window-size=1366,850 "$FLOW_URL"
  sleep 3
  active chrome || die "Chrome langsung berhenti. Lihat: journalctl -u $PREFIX-chrome -n 50"
}

stop_units() {
  local unit
  for unit in "${UNITS[@]}"; do
    if active "$unit"; then systemctl stop "$PREFIX-$unit.service"; fi
  done
}

cmd_install() {
  need_root
  [ "$(dpkg --print-architecture)" = amd64 ] || die "Chrome untuk Linux di skrip ini hanya untuk amd64."
  export DEBIAN_FRONTEND=noninteractive NEEDRESTART_MODE=l

  local work plan
  work=$(mktemp -d)
  # shellcheck disable=SC2064
  trap "rm -rf '$work'" EXIT
  chmod 755 "$work"

  local packages=(xvfb xauth openbox x11vnc novnc websockify)
  apt-get update -q
  if ! command -v google-chrome-stable >/dev/null; then
    say "Mengunduh Chrome dari dl.google.com..."
    curl -fsSL --proto '=https' -o "$work/chrome.deb" "$CHROME_DEB"
    chmod 644 "$work/chrome.deb"
    packages+=("$work/chrome.deb")
  fi

  plan=$(apt-get install -s --no-install-recommends --no-upgrade "${packages[@]}")
  say "" "Paket yang akan dipasang:"
  awk '/^Inst /{print "  " $2}' <<<"$plan"
  if grep -q '^Remv ' <<<"$plan"; then
    grep '^Remv ' <<<"$plan" >&2
    die "apt ingin menghapus paket di atas. Tidak ada yang diubah."
  fi
  if grep -qE '^Inst (nodejs|libnode[0-9]*|nginx[^ ]*|mysql[^ ]*|mariadb[^ ]*) ' <<<"$plan"; then
    die "apt ingin menyentuh Node, nginx, atau database. Tidak ada yang diubah."
  fi
  if grep -qE '^Inst [^ ]+ \[' <<<"$plan"; then
    grep -E '^Inst [^ ]+ \[' <<<"$plan" >&2
    die "apt ingin meng-upgrade paket yang sudah ada. Tidak ada yang diubah."
  fi
  if grep -q '^Inst ' <<<"$plan"; then
    confirm "Pasang paket di atas di server ini?" PASANG
    apt-get install -y --no-install-recommends --no-upgrade "${packages[@]}"
  fi

  id "$SPIKE_USER" >/dev/null 2>&1 || useradd --create-home --home-dir "$SPIKE_HOME" --shell /usr/sbin/nologin "$SPIKE_USER"
  chmod 700 "$SPIKE_HOME"
  awk '/^Inst /{print $2}' <<<"$plan" >>"$PACKAGES_FILE"
  say "" "Selesai. Lanjut: sudo bash $0 start"
}

cmd_start() {
  need_root
  need_install
  if active display; then die "sudah berjalan. Pakai: status, restart-chrome, atau stop."; fi
  local port
  for port in "$VNC_PORT" "$WEB_PORT"; do
    if listening "$port"; then die "port $port dipakai program lain."; fi
  done
  trap stop_units EXIT

  (umask 077 && openssl rand -hex 4 >"$VNC_PASSWORD_FILE")
  chown "$SPIKE_USER:$SPIKE_USER" "$VNC_PASSWORD_FILE"
  as_user rm -f "$SPIKE_HOME/.Xauthority"
  as_user xauth -q -f "$SPIKE_HOME/.Xauthority" add "$SCREEN" . "$(openssl rand -hex 16)"

  run_unit display -- Xvfb "$SCREEN" -screen 0 1366x850x24 -nolisten tcp -auth "$SPIKE_HOME/.Xauthority"
  wait_for "Layar virtual" test -S "/tmp/.X11-unix/X${SCREEN#:}"
  run_unit wm -- openbox
  run_unit vnc -- x11vnc -display "$SCREEN" -auth "$SPIKE_HOME/.Xauthority" -localhost -no6 \
    -rfbport "$VNC_PORT" -passwdfile "$VNC_PASSWORD_FILE" -forever -noxdamage -quiet
  wait_for "VNC" listening "$VNC_PORT"
  run_unit web -- websockify --web=/usr/share/novnc "127.0.0.1:$WEB_PORT" "127.0.0.1:$VNC_PORT"
  wait_for "noVNC" listening "$WEB_PORT"
  assert_local_only
  start_chrome
  trap - EXIT

  say "Berjalan. Port hanya terbuka di dalam server." ""
  say "1. Di komputermu, buka tunnel dan biarkan terminalnya terbuka:"
  say "   ssh -N -L $WEB_PORT:127.0.0.1:$WEB_PORT USER@SERVER"
  say "2. Buka: http://localhost:$WEB_PORT/vnc.html?resize=scale"
  say "3. Password layar: $(cat "$VNC_PASSWORD_FILE")"
  say "" "Kalau sudah selesai: sudo bash $0 stop"
}

cmd_restart_chrome() {
  need_root
  need_install
  active display || die "belum berjalan. Jalankan: sudo bash $0 start"
  if active chrome; then systemctl stop "$PREFIX-chrome.service"; fi
  start_chrome
  say "Chrome dibuka ulang dengan profil yang sama. Cek apakah akun masih login."
}

cmd_status() {
  need_root
  local unit
  for unit in "${UNITS[@]}"; do
    if active "$unit"; then say "$unit: jalan"; else say "$unit: mati"; fi
  done
  assert_local_only
  if listening "$WEB_PORT"; then say "Port: hanya 127.0.0.1"; fi
}

cmd_stop() {
  need_root
  stop_units
  say "Berhenti. Sesi Google masih tersimpan di $PROFILE."
}

cmd_clean() {
  need_root
  id "$SPIKE_USER" >/dev/null 2>&1 || die "tidak ada yang perlu dihapus."
  confirm "Hapus user $SPIKE_USER beserta sesi Google di $SPIKE_HOME? Tidak bisa dibatalkan." HAPUS
  local packages
  packages=$(sort -u "$PACKAGES_FILE" 2>/dev/null | tr '\n' ' ' || true)
  stop_units
  userdel --remove "$SPIKE_USER"
  say "User dan sesi dihapus."
  if [ -n "${packages// /}" ]; then
    say "Paket masih terpasang. Tinjau dulu sebelum menghapus:" "  sudo apt-get remove $packages"
  fi
  say "Cabut juga sesi server ini di https://myaccount.google.com/device-activity"
}

case "${1:-}" in
  install) cmd_install ;;
  start) cmd_start ;;
  restart-chrome) cmd_restart_chrome ;;
  status) cmd_status ;;
  stop) cmd_stop ;;
  clean) cmd_clean ;;
  *) say "Pakai: sudo bash $0 install | start | restart-chrome | status | stop | clean"; exit 1 ;;
esac

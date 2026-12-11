#!/usr/bin/env bash
# Firewall the Parallax seed node container (Proxmox VE firewall), as root on
# the Proxmox host:
#
#   bash firewall-proxmox-lxc.sh 104
#
# Rules:
#   in   UDP 49737 (the mesh) only; replies to its own traffic pass (conntrack)
#   out  DNS to the container's resolvers, then nothing to private networks
#        (10/8, 172.16/12, 192.168/16, 169.254/16, 100.64/10, fc00::/7);
#        the internet is allowed
# So the node reaches the DHT and the Nostr relays, and a compromise of it
# cannot reach your LAN: not the Proxmox host, not the router's admin page.
#
# The Proxmox firewall only applies once it is enabled at datacenter level.
# This script never turns that on by itself (it also starts filtering the
# host); it tells you when it is off. ENABLE_DATACENTER_FIREWALL=1 turns it on.
set -euo pipefail

CTID="${1:-${CTID:-}}"
SEED_PORT="${SEED_PORT:-49737}"
die() { echo "Error: $*" >&2; exit 1; }

[ "$(id -u)" -eq 0 ] || die "run as root on the Proxmox host"
command -v pct >/dev/null || die "pct not found: run this on the Proxmox VE host"
[ -n "$CTID" ] || die "usage: $0 <ctid>"
pct status "$CTID" >/dev/null 2>&1 || die "no container $CTID"

echo "==> Resolvers of container $CTID"
RESOLVERS="$(pct exec "$CTID" -- awk '/^nameserver/ {print $2}' /etc/resolv.conf | sort -u)"
[ -n "$RESOLVERS" ] || die "container $CTID has no nameserver in /etc/resolv.conf"
echo "$RESOLVERS" | sed 's/^/    /'

FW_FILE="/etc/pve/firewall/${CTID}.fw"
echo "==> Writing $FW_FILE"
{
  echo "[OPTIONS]"
  echo "enable: 1"
  echo "dhcp: 1"
  echo "ndp: 1"
  echo "policy_in: DROP"
  echo "policy_out: ACCEPT"
  echo
  echo "[RULES]"
  echo "IN ACCEPT -p udp -dport ${SEED_PORT} -log nolog # Parallax mesh (Hyperswarm)"
  for ns in $RESOLVERS; do
    echo "OUT ACCEPT -d ${ns} -p udp -dport 53 -log nolog # DNS"
    echo "OUT ACCEPT -d ${ns} -p tcp -dport 53 -log nolog # DNS"
  done
  for net in 10.0.0.0/8 172.16.0.0/12 192.168.0.0/16 169.254.0.0/16 100.64.0.0/10 fc00::/7; do
    echo "OUT DROP -d ${net} -log nolog # no access to private networks"
  done
} >"$FW_FILE"

echo "==> Turning the firewall on for net0"
NET0="$(pct config "$CTID" | sed -n 's/^net0: //p')"
[ -n "$NET0" ] || die "container $CTID has no net0"
case "$NET0" in
  *firewall=1*) ;;
  *firewall=0*) pct set "$CTID" --net0 "${NET0/firewall=0/firewall=1}" ;;
  *) pct set "$CTID" --net0 "${NET0},firewall=1" ;;
esac

DC_ENABLED="$(pvesh get /cluster/firewall/options --output-format json | grep -o '"enable":[ ]*1' || true)"
if [ -z "$DC_ENABLED" ]; then
  if [ "${ENABLE_DATACENTER_FIREWALL:-0}" = "1" ]; then
    echo "==> Enabling the datacenter firewall"
    pvesh set /cluster/firewall/options --enable 1
    DC_ENABLED=1
  else
    echo
    echo "WARNING: the datacenter firewall is OFF, so these rules are not applied yet."
    echo "  Enabling it also filters the Proxmox host itself. Proxmox keeps the web UI"
    echo "  (8006) and SSH open to its local network, but if you reach the host from"
    echo "  another network (VPN, Tailscale...), add an allow rule for it first."
    echo "  Then: Datacenter > Firewall > Options > Firewall: Yes"
    echo "  or rerun with ENABLE_DATACENTER_FIREWALL=1."
  fi
fi

if [ -n "$DC_ENABLED" ]; then
  echo "==> Applying"
  # Firewalled guest NICs go through a fwbr<ctid>i0 bridge. Turning the
  # firewall on for a running container only takes effect once its NIC is
  # recreated: restart it when that bridge is missing.
  if ! ip link show "fwbr${CTID}i0" >/dev/null 2>&1; then
    echo "    restarting container $CTID to attach its NIC to the firewall bridge"
    pct reboot "$CTID"
    for _ in $(seq 1 30); do
      pct exec "$CTID" -- getent hosts github.com >/dev/null 2>&1 && break
      sleep 2
    done
  fi
  # pve-firewall recompiles rules every few seconds.
  pve-firewall compile >/dev/null 2>&1 || true
  systemctl restart pve-firewall 2>/dev/null || true

  echo "==> Checking from inside the container"
  HOST_IP="$(ip -4 route get 1.1.1.1 | awk '{for (i = 1; i < NF; i++) if ($i == "src") print $(i + 1)}')"
  blocked=""
  for _ in $(seq 1 15); do
    if ! pct exec "$CTID" -- timeout 3 bash -c "</dev/tcp/${HOST_IP}/8006" 2>/dev/null; then
      blocked=1
      break
    fi
    sleep 2
  done
  if [ -z "$blocked" ]; then
    echo "FAIL: the container can still reach the Proxmox host (${HOST_IP}:8006) after 30 s"
    echo "  Diagnostics:"
    echo "    pve-firewall status:  $(pve-firewall status 2>&1 | head -1)"
    echo "    net0:                 $(pct config "$CTID" | sed -n 's/^net0: //p')"
    echo "    firewall bridge:      $(ip -br link show "fwbr${CTID}i0" 2>&1 | head -1)"
    echo "    rules for ${CTID}:        $(iptables-save 2>/dev/null | grep -c "veth${CTID}i0") iptables lines,"\
      "$(nft list ruleset 2>/dev/null | grep -c "veth${CTID}i0") nftables lines"
    exit 1
  fi
  echo "    ok: Proxmox host ${HOST_IP}:8006 unreachable"
  if pct exec "$CTID" -- timeout 8 bash -c '</dev/tcp/github.com/443' 2>/dev/null; then
    echo "    ok: internet reachable (github.com:443)"
  else
    echo "FAIL: the container cannot reach the internet"
    exit 1
  fi
  if pct exec "$CTID" -- systemctl is-active --quiet parallax-seed; then
    echo "    ok: parallax-seed running"
  else
    echo "FAIL: parallax-seed is not running after the restart"
    exit 1
  fi
fi
echo "Done."

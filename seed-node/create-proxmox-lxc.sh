#!/usr/bin/env bash
# Create a Proxmox LXC for the Parallax seed node and install the node in it.
# Run as root on the Proxmox host:
#
#   SEED_CELLS=u0dt,u0dw bash create-proxmox-lxc.sh
#   # or: SEED_BBOX=3.0,46.5,4.5,47.5 bash create-proxmox-lxc.sh
#   # or straight from GitHub:
#   curl -fsSL https://raw.githubusercontent.com/YiffyC/parallaxmaps/<branch>/seed-node/create-proxmox-lxc.sh \
#     | SEED_CELLS=u0dt,u0dw PARALLAX_BRANCH=<branch> bash
#
# Every setting has a default and can be overridden from the environment:
#   CTID            container id            (next free id)
#   CT_HOSTNAME     hostname                (parallax-seed)
#   CT_STORAGE      root disk storage       (local-lvm)
#   CT_TEMPLATE_STORAGE  template storage   (local)
#   CT_DISK_GB      root disk size          (4)
#   CT_MEMORY_MB    memory                  (512)
#   CT_CORES        cores                   (1)
#   CT_BRIDGE       network bridge          (vmbr0)
#   CT_IP           ip=dhcp or 192.168.1.50/24 (dhcp)
#   CT_GATEWAY      gateway, with a static CT_IP
#   SEED_CELLS / SEED_BBOX   the area to serve (one is required)
#   PARALLAX_REPO / PARALLAX_BRANCH          code to install (main)
set -euo pipefail

CTID="${CTID:-}"
CT_HOSTNAME="${CT_HOSTNAME:-parallax-seed}"
CT_STORAGE="${CT_STORAGE:-local-lvm}"
CT_TEMPLATE_STORAGE="${CT_TEMPLATE_STORAGE:-local}"
CT_DISK_GB="${CT_DISK_GB:-4}"
CT_MEMORY_MB="${CT_MEMORY_MB:-512}"
CT_CORES="${CT_CORES:-1}"
CT_BRIDGE="${CT_BRIDGE:-vmbr0}"
CT_IP="${CT_IP:-dhcp}"
CT_GATEWAY="${CT_GATEWAY:-}"
SEED_CELLS="${SEED_CELLS:-}"
SEED_BBOX="${SEED_BBOX:-}"
PARALLAX_REPO="${PARALLAX_REPO:-https://github.com/YiffyC/parallaxmaps.git}"
PARALLAX_BRANCH="${PARALLAX_BRANCH:-main}"

die() { echo "Error: $*" >&2; exit 1; }

[ "$(id -u)" -eq 0 ] || die "run as root on the Proxmox host"
command -v pct >/dev/null || die "pct not found: this script runs on a Proxmox VE host"
[ -n "$SEED_CELLS$SEED_BBOX" ] || die "set SEED_CELLS (geohash4 cells) or SEED_BBOX (minLon,minLat,maxLon,maxLat)"

CTID="${CTID:-$(pvesh get /cluster/nextid)}"
pct status "$CTID" >/dev/null 2>&1 && die "container $CTID already exists (set CTID)"

echo "==> Debian 12 template"
pveam update >/dev/null
TEMPLATE="$(pveam available --section system | awk '/debian-12-standard/ {print $2}' | sort -V | tail -1)"
[ -n "$TEMPLATE" ] || die "no debian-12-standard template in 'pveam available'"
if ! pveam list "$CT_TEMPLATE_STORAGE" | grep -q "$TEMPLATE"; then
  pveam download "$CT_TEMPLATE_STORAGE" "$TEMPLATE"
fi

NET="name=eth0,bridge=${CT_BRIDGE},ip=${CT_IP}"
if [ "$CT_IP" != "dhcp" ]; then
  [ -n "$CT_GATEWAY" ] || die "a static CT_IP needs CT_GATEWAY"
  NET="${NET},gw=${CT_GATEWAY}"
fi

echo "==> Container $CTID ($CT_HOSTNAME)"
# Unprivileged; nesting lets Debian 12's systemd run its sandboxing.
pct create "$CTID" "${CT_TEMPLATE_STORAGE}:vztmpl/${TEMPLATE}" \
  --hostname "$CT_HOSTNAME" \
  --unprivileged 1 \
  --features nesting=1 \
  --cores "$CT_CORES" \
  --memory "$CT_MEMORY_MB" \
  --swap 256 \
  --rootfs "${CT_STORAGE}:${CT_DISK_GB}" \
  --net0 "$NET" \
  --onboot 1 \
  --description "Parallax traffic mesh seed node (UDP 49737)"
pct start "$CTID"

echo "==> Waiting for the network"
for _ in $(seq 1 60); do
  if pct exec "$CTID" -- getent hosts deb.debian.org >/dev/null 2>&1; then break; fi
  sleep 2
done
pct exec "$CTID" -- getent hosts deb.debian.org >/dev/null 2>&1 || die "container $CTID has no network"

echo "==> Configuration"
{
  echo "# Parallax seed node configuration (see seed.env.example in the repo)."
  if [ -n "$SEED_CELLS" ]; then echo "SEED_CELLS=$SEED_CELLS"; else echo "SEED_BBOX=$SEED_BBOX"; fi
  echo "SEED_DATA=/var/lib/parallax-seed/state.json"
  echo "SEED_PORT=49737"
  echo "SEED_STATUS=127.0.0.1:8787"
} >"/tmp/parallax-seed-$CTID.env"
pct push "$CTID" "/tmp/parallax-seed-$CTID.env" /etc/parallax-seed.env --perms 644
rm -f "/tmp/parallax-seed-$CTID.env"

echo "==> Installing the seed node"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]:-.}")" 2>/dev/null && pwd || echo .)"
# A sibling script, or (piped from curl) the same branch's copy on GitHub.
fetch_script() {
  local name="$1" out="$2"
  if [ -f "$SCRIPT_DIR/$name" ]; then
    cp "$SCRIPT_DIR/$name" "$out"
  else
    local raw="${PARALLAX_REPO%.git}"
    raw="${raw/github.com/raw.githubusercontent.com}/${PARALLAX_BRANCH}/seed-node/${name}"
    curl -fsSL "$raw" -o "$out"
  fi
}
fetch_script install-lxc.sh "/tmp/install-lxc-$CTID.sh"
pct push "$CTID" "/tmp/install-lxc-$CTID.sh" /root/install-lxc.sh --perms 755
rm -f "/tmp/install-lxc-$CTID.sh"
pct exec "$CTID" -- env PARALLAX_REPO="$PARALLAX_REPO" PARALLAX_BRANCH="$PARALLAX_BRANCH" \
  bash /root/install-lxc.sh

IP="$(pct exec "$CTID" -- hostname -I | awk '{print $1}')"

echo "==> Firewall"
fetch_script firewall-proxmox-lxc.sh "/tmp/firewall-lxc-$CTID.sh"
bash "/tmp/firewall-lxc-$CTID.sh" "$CTID"
rm -f "/tmp/firewall-lxc-$CTID.sh"
echo
echo "Done: container $CTID ($CT_HOSTNAME) at ${IP:-?}"
echo "  Status:  pct exec $CTID -- curl -s http://127.0.0.1:8787"
echo "  Logs:    pct exec $CTID -- journalctl -u parallax-seed -f"
echo "  Router:  forward UDP 49737 to ${IP:-the container} for direct reachability."
if [ "$CT_IP" = "dhcp" ]; then
  echo "  Tip:     reserve ${IP:-this address} in your DHCP server so the forward keeps working."
fi

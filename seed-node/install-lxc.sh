#!/usr/bin/env bash
# Install or update the Parallax seed node in a Debian/Ubuntu LXC, as root:
#   curl -fsSL https://raw.githubusercontent.com/YiffyC/parallaxmaps/<branch>/seed-node/install-lxc.sh | bash
# or, from a checkout:  sudo bash seed-node/install-lxc.sh
# Env: PARALLAX_REPO (default https://github.com/YiffyC/parallaxmaps.git),
#      PARALLAX_BRANCH (default main).
set -euo pipefail

REPO="${PARALLAX_REPO:-https://github.com/YiffyC/parallaxmaps.git}"
BRANCH="${PARALLAX_BRANCH:-main}"
DIR=/opt/parallax
ENV_FILE=/etc/parallax-seed.env

[ "$(id -u)" -eq 0 ] || { echo "Run as root." >&2; exit 1; }

echo "==> Packages"
apt-get update -qq
apt-get install -y -qq ca-certificates curl git unattended-upgrades >/dev/null
# Debian security updates, applied daily.
printf 'APT::Periodic::Update-Package-Lists "1";\nAPT::Periodic::Unattended-Upgrade "1";\n' \
  >/etc/apt/apt.conf.d/20auto-upgrades
if ! command -v node >/dev/null || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 22 ]; then
  echo "==> Node.js 22"
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash - >/dev/null
  apt-get install -y -qq nodejs >/dev/null
fi

echo "==> User"
id parallax >/dev/null 2>&1 || useradd --system --home-dir /var/lib/parallax-seed --shell /usr/sbin/nologin parallax

echo "==> Code ($BRANCH)"
if [ -d "$DIR/.git" ]; then
  git -C "$DIR" fetch --depth 1 origin "$BRANCH"
  git -C "$DIR" checkout -q -B "$BRANCH" FETCH_HEAD
else
  # Only the two folders the node needs: seed-node and backend (shared aggregator).
  git clone -q --depth 1 --branch "$BRANCH" --filter=blob:none --sparse "$REPO" "$DIR"
  git -C "$DIR" sparse-checkout set --no-cone /seed-node/ /backend/probe-aggregator.js /backend/package.json
fi
(cd "$DIR/seed-node" && npm ci --omit=dev --no-audit --no-fund >/dev/null)

echo "==> Configuration"
if [ ! -f "$ENV_FILE" ]; then
  cp "$DIR/seed-node/seed.env.example" "$ENV_FILE"
  echo "    Created $ENV_FILE: set SEED_CELLS (or SEED_BBOX) to your area, then:"
  echo "    systemctl restart parallax-seed"
fi
install -d -o parallax -g parallax /var/lib/parallax-seed

echo "==> Service"
install -m 644 "$DIR/seed-node/parallax-seed.service" /etc/systemd/system/parallax-seed.service
systemctl daemon-reload
systemctl enable --now parallax-seed >/dev/null
systemctl restart parallax-seed
sleep 3
systemctl --no-pager --lines 5 status parallax-seed || true
echo
echo "Status:  curl -s http://127.0.0.1:8787"
echo "Logs:    journalctl -u parallax-seed -f"
echo "Router:  forward UDP ${SEED_PORT:-49737} to this container for direct reachability."

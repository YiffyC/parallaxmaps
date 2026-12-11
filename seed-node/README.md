# Parallax seed node

An always-on peer of the traffic mesh, for a home server (Proxmox LXC or any
Debian/Ubuntu box). While the app has few users, a report only reaches phones
listening at that moment; this node keeps every incident and its "still there"
/ "gone" votes for its cells until they expire (2 h at most), and hands them to
every phone that connects.

What it does:

- Announces itself on the geohash4 topics of its area (`SEED_CELLS` or
  `SEED_BBOX`), as a server.
- Verifies each incident and vote signature (`envelopes.js`, contract-tested
  against the app's own signing code in `__tests__/unit/seedNodeEnvelopes.test.ts`),
  stores them, forwards new ones to the other phones, and resends what it holds
  on every connection and every 5 minutes.
- Reads incident events from Nostr relays: with fewer than 3 mesh peers, phones
  publish incidents there, so this is how the node learns about them.
- Aggregates probes with the app's aggregator (`backend/probe-aggregator.js`)
  for its status page. It never relays probes.

It does not publish anything to Nostr, answer condition or tile requests, or
issue tokens.

## Create the container and install (Proxmox host, as root)

`create-proxmox-lxc.sh` creates an unprivileged Debian 12 container (1 core,
512 MB, 4 GB, DHCP on `vmbr0`, started on boot), writes the configuration and
runs `install-lxc.sh` inside it:

```bash
curl -fsSL https://raw.githubusercontent.com/YiffyC/parallaxmaps/main/seed-node/create-proxmox-lxc.sh \
  | SEED_CELLS=u0dt,u0dw bash
```

Every setting can be overridden from the environment (`CTID`, `CT_STORAGE`,
`CT_BRIDGE`, `CT_IP=192.168.1.50/24` with `CT_GATEWAY`, `PARALLAX_BRANCH`…):
see the top of the script.

## Install in an existing container (as root)

```bash
curl -fsSL https://raw.githubusercontent.com/YiffyC/parallaxmaps/main/seed-node/install-lxc.sh | PARALLAX_BRANCH=main bash
nano /etc/parallax-seed.env        # set SEED_CELLS or SEED_BBOX
systemctl restart parallax-seed
curl -s http://127.0.0.1:8787      # status
journalctl -u parallax-seed -f     # logs
```

Re-running the script updates the code and keeps the configuration. A
Debian 12 or Ubuntu 24.04 container with 256 MB of RAM is enough.

Forward **UDP 49737** (`SEED_PORT`) from the router to the container: phones
then reach the node directly. Without it, Hyperswarm's hole punching works
behind most home routers, but not all.

To find your cells: geohash4 cells are about 39 × 20 km. Either list them
(`SEED_CELLS=u0dt,u0dw`) or give a box (`SEED_BBOX=minLon,minLat,maxLon,maxLat`,
200 cells at most).

## Security

- **Firewall** (`firewall-proxmox-lxc.sh <ctid>`, run by the create script):
  inbound only UDP 49737; outbound DNS to the container's resolvers, nothing
  to private networks (your LAN, the Proxmox host, the router's admin page),
  the internet allowed. The Proxmox firewall must be enabled at datacenter
  level for it to apply: the script says so when it is off, and checks from
  inside the container that the host is unreachable when it is on.
- **Container**: unprivileged, the node runs as the `parallax` user under
  systemd sandboxing (read-only system, writes only `/var/lib/parallax-seed`),
  Debian security updates applied daily.
- **Inputs** (`limits.js`): messages over 16 KB, more than 600 messages per
  connection in 5 min, or more than 8 connections per IP get the connection
  dropped; one report per key per minute and 30 new incidents per cell per
  5 min; every incident and vote signature is verified before it is stored or
  forwarded. The smoke test covers these.
- **Exposure**: the node's public IP is announced on the DHT with its cells.
  Anyone can link that IP to the project and the area. A small VPS avoids
  exposing a home connection.

For an existing container: `bash firewall-proxmox-lxc.sh <ctid>`.

## Privacy

The node sees the IP address of every phone that connects to it, and which
cells they ask for. It is your machine, but say so in the privacy policy. It
stores no IP addresses: only incidents and votes (throwaway keys), for 2 h.

## Test

```bash
cd seed-node && npm install && npm run smoke
```

The smoke test runs the node on a local DHT testnet (nothing reaches the public
DHT or the relays) with two fake phones signing like the app.

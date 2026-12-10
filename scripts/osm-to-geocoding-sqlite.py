#!/usr/bin/env python3
"""Build a pack's geocoding database from a clipped OSM extract.

Writes the schema the app imports (`src/services/database/init.ts`) plus the
`region_id` column the region cascade delete needs, then fills it from the PBF:

  - nodes carrying `addr:street` (an address) or a `name` + `amenity` (a place);
  - ways carrying `addr:street` or `name` + `building`, at their first node;
  - `addr:interpolation` ranges expanded into intermediate numbers, which the
    app labels and de-ranks. It also interpolates at query time for the gaps
    this misses (`src/services/search/addressInterpolation.ts`);
  - `place=city/town/village/hamlet/suburb` nodes as `city` rows (search kind
    `locality`), so a village with no addresses is still found offline. Their
    postcodes (communes only: city/town/village) come from the node's own tags, else from La Poste's official
    list (`--postcodes`, France), else the most common postcode of nearby
    addresses; several postcodes are space-separated ("75001 75002").

Usage:
  python3 scripts/osm-to-geocoding-sqlite.py <input.osm.pbf> <output.db> [region_id]
      [--postcodes laposte_hexasmal.csv]

Requires `osmium` (pyosmium).

The DDL lives here, not inline in the workflow, so `packSchemaDrift.test.ts` can
execute it and catch drift. It was inline in `build-region-data.yml`, which is
exactly why it could omit the `text` column the importer selects — every CI-built
pack then failed to import on device, silently, because pack import is
best-effort by design. The table now carries `text` and the FTS index is
populated from it, so the packed schema and the app schema agree.
"""

import csv
import re
import sys
import unicodedata
from collections import Counter, defaultdict

try:
    import osmium
except ImportError:  # pragma: no cover - CI installs osmium
    sys.stderr.write("pyosmium is required: pip install osmium\n")
    raise

# Kept in sync with `geocoding_data` in src/services/database/init.ts; the
# drift test executes both and compares. `text` is what the importer reads to
# rebuild ITS index, so a pack without it cannot be imported at all.
PACK_GEOCODING_SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS geocoding_data (
    id INTEGER PRIMARY KEY,
    text TEXT NOT NULL,
    type TEXT NOT NULL,
    housenumber TEXT,
    street TEXT,
    city TEXT,
    state TEXT,
    postcode TEXT,
    country TEXT,
    lat REAL NOT NULL,
    lng REAL NOT NULL,
    region_id TEXT
);

CREATE VIRTUAL TABLE IF NOT EXISTS geocoding_entries USING fts5(
    text, type, housenumber, street, city, state, postcode, country,
    content='geocoding_data', content_rowid='id'
);
"""

# `addr:interpolation` mode -> step between house numbers.
INTERP_STEP = {"all": 1, "odd": 2, "even": 2}


def interpolate_range(start_number, end_number, step, limit=200):
    """Numbers strictly between the endpoints, preserving the way's direction.

    Mirrors `interpolateRange` in src/services/search/addressInterpolation.ts.
    """
    lo, hi = sorted((start_number, end_number))
    out, n = [], lo + step
    while n < hi and len(out) < limit:
        out.append(n)
        n += step
    return out if start_number <= end_number else list(reversed(out))


def compose_text(housenumber, street, city):
    """The searchable line for one row ("12 High St, Springfield")."""
    parts = []
    if housenumber:
        parts.append(str(housenumber))
    if street:
        parts.append(str(street))
    head = " ".join(parts)
    if city:
        return f"{head}, {city}" if head else str(city)
    return head


# `place=*` values indexed as localities. `locality`/`isolated_dwelling` are
# left out: mostly unpopulated names (fields, crossroads) that crowd results.
PLACE_KINDS = {"city", "town", "village", "hamlet", "suburb"}
# Kinds that are communes in their own right and get an inferred postcode.
COMMUNE_KINDS = {"city", "town", "village"}

# Address postcodes are bucketed on a 0.1° grid to tell which département a
# place sits in when La Poste lists the same commune name in several.
GRID = 10


def grid_key(lat, lng):
    return (int(lat * GRID // 1), int(lng * GRID // 1))


def normalize_commune(name):
    """La Poste spelling: upper case, no accents, "ST"/"STE" for Saint(e)."""
    text = unicodedata.normalize("NFD", name)
    text = "".join(c for c in text if unicodedata.category(c) != "Mn").upper()
    text = re.sub(r"[^A-Z0-9]+", " ", text).strip()
    text = re.sub(r"\bSAINTE\b", "STE", text)
    text = re.sub(r"\bSAINT\b", "ST", text)
    return text


def load_laposte(path):
    """`by_insee` and `by_name` -> sorted postcodes, from La Poste's hexasmal CSV."""
    by_insee, by_name = defaultdict(set), defaultdict(set)
    with open(path, encoding="latin-1", newline="") as f:
        for row in csv.reader(f, delimiter=";"):
            if len(row) < 3 or not row[0] or row[0].startswith("#"):
                continue
            insee, name, postcode = row[0].strip(), row[1].strip(), row[2].strip()
            if not re.fullmatch(r"\d{5}", postcode):
                continue
            by_insee[insee].add(postcode)
            by_name[normalize_commune(name)].add(postcode)
    return by_insee, by_name


def department(postcode):
    return postcode[:3] if postcode.startswith("97") else postcode[:2]


class Handler(osmium.SimpleHandler):
    def __init__(self, db, region_id):
        super().__init__()
        self.db = db
        self.region_id = region_id
        self.count = 0
        self.batch = []
        self.flushed = 0
        # Address node id -> housenumber, so an `addr:interpolation` way can
        # resolve the numbers at its two endpoints.
        self.addr_numbers = {}
        # place=* nodes, resolved and written after the scan (postcodes need
        # every address seen first).
        self.places = []
        # grid cell -> Counter of address postcodes, for postcode inference.
        self.grid_postcodes = defaultdict(Counter)

    def flush(self):
        if not self.batch:
            return
        self.db.executemany(
            "INSERT INTO geocoding_data "
            "(text,type,housenumber,street,city,state,postcode,country,lat,lng,region_id) "
            "VALUES (?,?,?,?,?,?,?,?,?,?,?)",
            self.batch,
        )
        # Only the rows just written: ids are ascending, so the slice below
        # cannot reach a row that was already indexed.
        self.db.executemany(
            "INSERT INTO geocoding_entries(rowid,text,type,housenumber,street,city,state,postcode,country) "
            "SELECT id,text,type,housenumber,street,city,state,postcode,country "
            "FROM geocoding_data ORDER BY id DESC LIMIT ?",
            [(len(self.batch),)],
        )
        self.flushed += len(self.batch)
        self.batch = []
        self.db.commit()

    def _add(self, tags, lat, lng, kind=None):
        street = tags.get("addr:street")
        name = tags.get("name")
        if not street and not name:
            return
        housenumber = tags.get("addr:housenumber")
        city = tags.get("addr:city") or tags.get("addr:suburb")
        postcode = tags.get("addr:postcode")
        if postcode and street:
            self.grid_postcodes[grid_key(lat, lng)][postcode.strip()] += 1
        self.batch.append(
            (
                compose_text(housenumber, street or name, city),
                kind or ("address" if street else "place"),
                housenumber,
                street or name,
                city,
                tags.get("addr:state"),
                tags.get("addr:postcode"),
                tags.get("addr:country"),
                lat,
                lng,
                self.region_id,
            )
        )
        self.count += 1
        if len(self.batch) >= 5000:
            self.flush()

    def node(self, n):
        tags = n.tags
        if tags.get("place") in PLACE_KINDS and tags.get("name"):
            self.places.append(
                {
                    "name": tags["name"],
                    "kind": tags["place"],
                    "lat": n.location.lat,
                    "lng": n.location.lon,
                    "postcode": tags.get("addr:postcode") or tags.get("postal_code"),
                    "insee": tags.get("ref:INSEE"),
                    "state": tags.get("addr:state"),
                    "country": tags.get("addr:country"),
                }
            )
            return
        if tags.get("addr:housenumber"):
            self.addr_numbers[n.id] = tags["addr:housenumber"]
        if tags.get("addr:street") or (tags.get("name") and tags.get("amenity")):
            self._add(tags, n.location.lat, n.location.lon)

    def way(self, w):
        tags = w.tags
        interp = (tags.get("addr:interpolation") or "").lower()
        if interp in INTERP_STEP and len(w.nodes) >= 2:
            self._interpolate(w, INTERP_STEP[interp])
        if tags.get("addr:street") or (tags.get("name") and tags.get("building")):
            try:
                self._add(tags, w.nodes[0].lat, w.nodes[0].lon)
            except Exception:
                # A way with no located nodes is not an address worth failing over.
                pass

    def _interpolate(self, w, step):
        try:
            first, last = w.nodes[0], w.nodes[-1]
            start = self.addr_numbers.get(first.ref)
            end = self.addr_numbers.get(last.ref)
            if not start or not end:
                return
            start_number, end_number = int(start), int(end)
        except (AttributeError, TypeError, ValueError):
            return
        span = end_number - start_number
        if span == 0:
            return
        tags = w.tags
        city = tags.get("addr:city") or tags.get("addr:suburb")
        street = tags.get("addr:street")
        for number in interpolate_range(start_number, end_number, step):
            t = (number - start_number) / span
            self.batch.append(
                (
                    compose_text(number, street, city),
                    "address_interpolated",
                    str(number),
                    street,
                    city,
                    tags.get("addr:state"),
                    tags.get("addr:postcode"),
                    tags.get("addr:country"),
                    first.lat + (last.lat - first.lat) * t,
                    first.lon + (last.lon - first.lon) * t,
                    self.region_id,
                )
            )
            self.count += 1
            if len(self.batch) >= 5000:
                self.flush()


    def nearby_postcodes(self, lat, lng, rings=2):
        """Address postcodes counted in the grid cells around a point."""
        row, col = grid_key(lat, lng)
        counts = Counter()
        for dr in range(-rings, rings + 1):
            for dc in range(-rings, rings + 1):
                counts.update(self.grid_postcodes.get((row + dr, col + dc), {}))
        return counts

    def resolve_postcode(self, place, laposte):
        """Postcode(s) for one place node, best source first."""
        if place["postcode"]:
            return " ".join(p.strip() for p in re.split(r"[;,]", place["postcode"]) if p.strip())
        # Hamlets and suburbs share their commune's postcode: inferring it
        # would list dozens of them for a postcode search ("58170").
        if place["kind"] not in COMMUNE_KINDS:
            return None
        nearby = self.nearby_postcodes(place["lat"], place["lng"])
        if laposte:
            by_insee, by_name = laposte
            codes = by_insee.get(place["insee"] or "")
            if not codes:
                candidates = by_name.get(normalize_commune(place["name"]), set())
                departments = {department(p) for p in candidates}
                if len(departments) > 1:
                    # Same name in several départements: keep the one the
                    # surrounding addresses belong to.
                    local = Counter()
                    for code, n in nearby.items():
                        local[department(code)] += n
                    best = next((d for d, _ in local.most_common() if d in departments), None)
                    candidates = {p for p in candidates if department(p) == best} if best else set()
                codes = candidates
            if codes:
                return " ".join(sorted(codes))
        if nearby:
            return nearby.most_common(1)[0][0]
        return None

    def add_places(self, laposte):
        """Write the collected place nodes as `city` rows."""
        for place in self.places:
            self.batch.append(
                (
                    place["name"],
                    "city",
                    None,
                    None,
                    place["name"],
                    place["state"],
                    self.resolve_postcode(place, laposte),
                    place["country"],
                    place["lat"],
                    place["lng"],
                    self.region_id,
                )
            )
            self.count += 1
            if len(self.batch) >= 5000:
                self.flush()


def build(pbf_path, db_path, region_id=None, postcodes_path=None):
    import sqlite3

    db = sqlite3.connect(db_path)
    db.execute("PRAGMA journal_mode=WAL")
    db.executescript(PACK_GEOCODING_SCHEMA_SQL)

    handler = Handler(db, region_id)
    handler.apply_file(pbf_path, locations=True)
    handler.flush()
    handler.add_places(load_laposte(postcodes_path) if postcodes_path else None)
    handler.flush()
    db.execute("INSERT INTO geocoding_entries(geocoding_entries) VALUES('optimize')")
    db.commit()
    db.close()
    return handler.count


def main():
    args = sys.argv[1:]
    postcodes_path = None
    if "--postcodes" in args:
        i = args.index("--postcodes")
        postcodes_path = args[i + 1] if i + 1 < len(args) else None
        del args[i : i + 2]
    if len(args) < 2:
        sys.stderr.write(
            "Usage: osm-to-geocoding-sqlite.py <input.osm.pbf> <output.db> [region_id]"
            " [--postcodes laposte_hexasmal.csv]\n"
        )
        return 2
    pbf_path, db_path = args[0], args[1]
    region_id = args[2] if len(args) > 2 else None
    count = build(pbf_path, db_path, region_id, postcodes_path)
    print(f"Indexed {count} entries.")
    return 0


if __name__ == "__main__":
    sys.exit(main())

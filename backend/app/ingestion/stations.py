"""Monitoring-station metadata from the Hungarian Air Quality Network (OLM / HungaroMet).

Station coordinates are published on the OLM station-network page as a JSON array embedded
in the HTML (``window.Met.markers.stationNetwork`` and ``manualStationNetwork``). The page is
public and requires no captcha. A snapshot taken from the same page ships with the repository
and is used if the page cannot be reached.
"""
from __future__ import annotations

import json
import logging
import re
from datetime import date
from pathlib import Path

from sqlalchemy.orm import Session

from app.core.timeutil import utcnow
from app.ingestion.http import HttpClient
from app.models.entities import Station

log = logging.getLogger(__name__)

OLM_STATION_PAGE = "https://legszennyezettseg.met.hu/levegominoseg/informacio/allomashalozat"
SNAPSHOT_FILE = "olm_stations_debrecen.json"
CITY = "Debrecen"

# Link between OLM stations and EEA station codes.
# HU0023A is the only Debrecen station in the EEA Air Quality Download Service (city filter
# "Debrecen"). It is matched to OLM "Debrecen Kalotaszeg tér" because (1) that is the only
# Debrecen OLM automatic station flagged for international reporting (intserv = 1) and (2) both
# report O3 and PM2.5, which the other Debrecen station (Hajnal u.) does not measure.
OLM_TO_EEA = {25: "HU0023A"}

STATION_TYPE_EN = {
    "városi háttér": "Urban background",
    "városi közlekedési": "Urban traffic",
    "városi ipari": "Urban industrial",
    "elővárosi háttér": "Suburban background",
    "vidéki háttér": "Rural background",
}

_SUBSCRIPTS = str.maketrans("₀₁₂₃₄₅₆₇₈₉ₓ", "0123456789x")


def _extract_array(html: str, var_name: str) -> list[dict]:
    m = re.search(rf"window\.Met\.markers\.{var_name}\s*=\s*\[", html)
    if not m:
        return []
    decoder = json.JSONDecoder()
    arr, _ = decoder.raw_decode(html[m.end() - 1 :])
    return arr if isinstance(arr, list) else []


def _pollutants_from_html(elnac: str | None) -> list[str]:
    if not elnac:
        return []
    text = elnac.translate(_SUBSCRIPTS).upper().replace("PM2,5", "PM2.5")
    mapping = {"PM2.5": "pm25", "PM10": "pm10", "NO2": "no2", "NOX": "nox", "SO2": "so2", "CO": "co", "O3": "o3", "NO": "no", "BTEX": "btex"}
    out = []
    for token in [t.strip() for t in text.split(",")]:
        if token in mapping:
            out.append(mapping[token])
    return out


def parse_station_page(html: str, city: str = CITY) -> list[dict]:
    """Return normalized station records for ``city`` from the OLM station page HTML."""
    records: list[dict] = []
    for network_var, network in (("stationNetwork", "automatic"), ("manualStationNetwork", "manual")):
        for item in _extract_array(html, network_var):
            name = str(item.get("station", ""))
            item_city = item.get("city") or (name if network == "manual" else None)
            if item_city != city and not name.startswith(city):
                continue
            try:
                lat, lon = float(item["latitude"]), float(item["longitude"])
            except (KeyError, TypeError, ValueError):
                continue
            records.append(
                {
                    "olm_id": int(item["staid"]),
                    "network": network,
                    "name": name if network == "automatic" else f"{name} ({item.get('staloc', '').strip()})",
                    "location": item.get("staloc"),
                    "latitude": lat,
                    "longitude": lon,
                    "station_type_hu": item.get("tpname"),
                    "pollutants": _pollutants_from_html(item.get("elnac_html")),
                    "international": item.get("intserv"),
                    "competent_authority": item.get("competent"),
                }
            )
    return records


def load_snapshot(reference_dir: Path) -> dict:
    return json.loads((reference_dir / SNAPSHOT_FILE).read_text(encoding="utf-8"))


def fetch_station_records(client: HttpClient, reference_dir: Path) -> tuple[list[dict], str]:
    """Fetch live station metadata; fall back to the bundled snapshot. Returns (records, origin)."""
    try:
        resp = client.get(OLM_STATION_PAGE)
        resp.raise_for_status()
        records = parse_station_page(resp.text)
        if records:
            return records, f"live:{OLM_STATION_PAGE}"
        log.warning("OLM station page parsed but no %s stations found; using snapshot", CITY)
    except Exception as exc:  # noqa: BLE001 - any failure falls back to snapshot
        log.warning("OLM station page unavailable (%s); using bundled snapshot", exc)
    snap = load_snapshot(reference_dir)
    return snap["stations"], f"snapshot:{snap['retrieved']}"


def station_id_for(record: dict) -> str:
    if record["network"] == "automatic" and record["olm_id"] in OLM_TO_EEA:
        return OLM_TO_EEA[record["olm_id"]]
    prefix = "OLM-A" if record["network"] == "automatic" else "OLM-M"
    return f"{prefix}{record['olm_id']}"


def upsert_stations(session: Session, records: list[dict], origin: str) -> list[Station]:
    out = []
    automatic_coords = {
        (round(r["latitude"], 5), round(r["longitude"], 5)): station_id_for(r)
        for r in records
        if r["network"] == "automatic"
    }
    colocated_notes: dict[str, list[str]] = {}
    for rec in records:
        key = (round(rec["latitude"], 5), round(rec["longitude"], 5))
        if rec["network"] == "manual" and key in automatic_coords:
            colocated_notes.setdefault(automatic_coords[key], []).append(
                f"Co-located OLM manual sampling site (OLM id {rec['olm_id']})."
            )
    for rec in records:
        key = (round(rec["latitude"], 5), round(rec["longitude"], 5))
        if rec["network"] == "manual" and key in automatic_coords:
            continue
        sid = station_id_for(rec)
        eea_code = OLM_TO_EEA.get(rec["olm_id"]) if rec["network"] == "automatic" else None
        st = session.get(Station, sid) or Station(id=sid)
        st.name = rec["name"]
        st.network = "OLM automatic network" if rec["network"] == "automatic" else "OLM manual network"
        st.station_type = STATION_TYPE_EN.get(rec.get("station_type_hu") or "", rec.get("station_type_hu")) or (
            "Manual sampling site" if rec["network"] == "manual" else None
        )
        st.latitude = rec["latitude"]
        st.longitude = rec["longitude"]
        st.coordinate_source = f"HungaroMet OLM station network ({origin})"
        st.eea_station_code = eea_code
        st.olm_station_id = rec["olm_id"]
        st.pollutants_listed = rec.get("pollutants", [])
        st.is_demo = False
        if eea_code:
            st.data_access = "eea"
            st.notes = (
                "Measurements ingested from the EEA Air Quality Download Service "
                f"(station code {eea_code})."
            )
        else:
            st.data_access = "none"
            st.notes = (
                "Official station with verified coordinates. No programmatic measurement access was "
                "found: it is not published in the EEA Debrecen dataset and the OLM portal only serves "
                "data through an interactive form protected by reCAPTCHA."
            )
        if sid in colocated_notes:
            st.notes = f"{st.notes} {' '.join(colocated_notes[sid])}"
        st.updated_at = utcnow()
        session.add(st)
        out.append(st)
    session.flush()
    return out


def write_snapshot(records: list[dict], path: Path) -> None:
    payload = {
        "source": OLM_STATION_PAGE,
        "organization": "HungaroMet Hungarian Meteorological Service - Hungarian Air Quality Network (OLM)",
        "retrieved": date.today().isoformat(),
        "stations": records,
    }
    path.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")

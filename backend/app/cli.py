"""Command-line entry points.

    python -m app.cli sync        # initial import (if empty) or incremental update + analysis
    python -m app.cli sync --full # force a full historical re-import
    python -m app.cli analyse     # re-run data-quality and anomaly analysis only
    python -m app.cli demo        # build the isolated synthetic demonstration database
    python -m app.cli refresh-stations  # maintainers: update the bundled OLM station snapshot
"""
from __future__ import annotations

import argparse
import json
import sys

from app.core.config import get_settings
from app.core.logging import configure_logging
from app.database.session import create_all, init_engine


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="dei")
    sub = parser.add_subparsers(dest="cmd", required=True)
    p_sync = sub.add_parser("sync")
    p_sync.add_argument("--full", action="store_true")
    sub.add_parser("analyse")
    sub.add_parser("demo")
    sub.add_parser("refresh-stations")
    args = parser.parse_args(argv)

    settings = get_settings()
    configure_logging(settings.log_level)
    if args.cmd == "refresh-stations":
        return _refresh_station_snapshot(settings)
    if args.cmd == "demo" and not settings.demo_mode:
        print("Set DEI_DEMO_MODE=true to build the demonstration database.", file=sys.stderr)
        return 2
    init_engine(settings.resolved_database_url)
    create_all()

    from app.services.analysis import run_analysis

    if args.cmd == "sync":
        if settings.demo_mode:
            print("Demo mode does not ingest external data.", file=sys.stderr)
            return 2
        from app.ingestion.pipeline import STATE, run_sync

        run_sync(settings, initial=True if args.full else None, after=run_analysis)
        return 1 if STATE.last_error else 0
    if args.cmd == "analyse":
        details = run_analysis()
        print(json.dumps(details, indent=1, default=str)[:20000])
        return 0
    if args.cmd == "demo":
        from app.ingestion.demo import build_demo_dataset

        build_demo_dataset()
        run_analysis()
        return 0
    return 1


def _refresh_station_snapshot(settings) -> int:
    """Fetch the live OLM station page and overwrite the bundled fallback snapshot (no snapshot fallback here)."""
    from app.ingestion import stations
    from app.ingestion.http import HttpClient

    with HttpClient(timeout=settings.http_timeout_seconds, retries=settings.http_retries) as client:
        resp = client.get(stations.OLM_STATION_PAGE)
        resp.raise_for_status()
        records = stations.parse_station_page(resp.text)
    if not records:
        print("No Debrecen stations found on the live page; snapshot left unchanged.", file=sys.stderr)
        return 1
    target = settings.reference_dir / stations.SNAPSHOT_FILE
    stations.write_snapshot(records, target)
    print(f"Wrote {len(records)} station records to {target}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

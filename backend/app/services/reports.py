"""Environmental reports: CSV exports and a PDF report built from stored analytical results."""
from __future__ import annotations

import csv
import io
from datetime import datetime, timedelta

import pandas as pd
from fastapi import HTTPException
from reportlab.graphics.charts.lineplots import LinePlot
from reportlab.graphics.shapes import Drawing, String
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.platypus import KeepTogether, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.analytics.aggregation import aggregate
from app.analytics.stats import expected_count, summary_stats
from app.analytics import weather_relations as wr
from app.core.pollutants import POLLUTANTS, PRIMARY_POLLUTANTS
from app.core.timeutil import to_iso_z, utcnow
from app.ml.classify import CATEGORIES
from app.models.entities import AnomalyEvent, Observation, QualityIssue, Station
from app.quality.engine import assess_series
from app.services.analysis import load_series, load_weather
from app.services.common import num, valid_series
from app.services.quality import ISSUE_LABELS

MAX_REPORT_DAYS = 366 * 3

SOURCES = [
    ("EEA Air Quality Download Service (E1a verified, E2a up-to-date)", "https://eeadmz1-downloads-api-appservice.azurewebsites.net"),
    ("HungaroMet OLM station network metadata", "https://legszennyezettseg.met.hu/levegominoseg/informacio/allomashalozat"),
    ("Open-Meteo historical weather (ERA5) and recent analysis", "https://open-meteo.com"),
    ("Copernicus Atmosphere Monitoring Service - European air-quality ensemble (via Open-Meteo)", "https://atmosphere.copernicus.eu"),
]
LIMITATIONS = [
    "Only one Debrecen monitoring station (Kalotaszeg tér, EEA code HU0023A) publishes measurements through an accessible interface; "
    "the city-wide situation cannot be inferred from one urban-background site.",
    "Current-year data (E2a) are unverified near-real-time values and may change when officially validated.",
    "Weather values are gridded model/reanalysis estimates for the station location, not on-site measurements.",
    "Anomaly detections are unverified statistical findings. They do not identify causes and are not regulatory violations.",
    "Reference values (EU/WHO) are shown for context; exceedance counts here are not formal compliance assessments.",
]


def _validate(session: Session, station_ids: list[str], start: datetime, end: datetime) -> list[Station]:
    if start >= end:
        raise HTTPException(status_code=422, detail="start must be before end")
    if (end - start).days > MAX_REPORT_DAYS:
        raise HTTPException(status_code=422, detail=f"Report period may not exceed {MAX_REPORT_DAYS} days")
    stations = []
    for sid in station_ids:
        st = session.get(Station, sid)
        if st is None:
            raise HTTPException(status_code=404, detail=f"Unknown station '{sid}'")
        if st.data_access != "none":
            stations.append(st)
    if not stations:
        raise HTTPException(status_code=422, detail="None of the selected stations has accessible measurements")
    return stations


def build_report_data(session: Session, station_ids: list[str], pollutants: list[str], start: datetime, end: datetime) -> dict:
    stations = _validate(session, station_ids, start, end)
    pollutants = [p for p in pollutants if p in POLLUTANTS and POLLUTANTS[p].primary] or PRIMARY_POLLUTANTS
    s0, s1 = pd.Timestamp(start), pd.Timestamp(end)
    rows, monthly, anomalies, issues, weather_ctx = [], {}, [], [], []
    for st in stations:
        available = {p for (p,) in session.execute(select(Observation.pollutant).where(Observation.station_id == st.id).distinct())}
        weather = load_weather(session, st.id, start, end + timedelta(hours=1))
        for p in pollutants:
            info = POLLUTANTS[p]
            if p not in available:
                rows.append({"station": st.name, "station_id": st.id, "pollutant": info.display, "unit": info.unit, "interval": "-",
                             "available": False})
                continue
            interval = "hour"
            df = load_series(session, st.id, p, "hour", start, end)
            if df.empty:
                df = load_series(session, st.id, p, "day", start, end)
                interval = "day"
            if df.empty:
                rows.append({"station": st.name, "station_id": st.id, "pollutant": info.display, "unit": info.unit, "interval": "-",
                             "available": False})
                continue
            s = valid_series(df)
            stats = summary_stats(s, expected_count(s0, s1, interval))
            q = assess_series(df, p, start, end, interval)
            n_anom = dict(session.execute(select(AnomalyEvent.category, func.count(AnomalyEvent.id)).where(
                AnomalyEvent.station_id == st.id, AnomalyEvent.pollutant == p, AnomalyEvent.ts_start >= start,
                AnomalyEvent.ts_start < end).group_by(AnomalyEvent.category)).all())
            rows.append({"station": st.name, "station_id": st.id, "pollutant": info.display, "code": p, "unit": info.unit,
                         "interval": interval, "available": True, **stats, "quality_score": q.score, "quality_grade": q.metrics["grade"],
                         "completeness_pct": q.metrics["completeness_pct"],
                         **{f"anomalies_{k}": int(n_anom.get(k, 0)) for k in "ABCD"}})
            m = aggregate(s, interval, "month", s0, s1)
            monthly[f"{st.id}:{p}"] = {"label": f"{info.display} ({info.unit})", "points": [(r.ts_utc, r.value) for r in m.itertuples()]}
            if interval == "hour" and not weather.empty:
                joined = wr.join_weather(s, weather)
                for var in ("wind_speed_ms", "temperature_c", "precipitation_mm", "relative_humidity"):
                    c = wr.correlation(joined[var], joined["value"])
                    if c.get("spearman_rho") is not None:
                        weather_ctx.append({"station": st.name, "pollutant": info.display, "variable": wr.WEATHER_VARS[var][0],
                                            "rho": c["spearman_rho"], "n": c["n"], "strength": c["strength"]})
        evs = session.scalars(select(AnomalyEvent).where(AnomalyEvent.station_id == st.id, AnomalyEvent.pollutant.in_(pollutants),
                                                         AnomalyEvent.ts_start >= start, AnomalyEvent.ts_start < end)
                              .order_by(AnomalyEvent.anomaly_score.desc())).all()
        anomalies += [{"station": st.name, "id": e.id, "pollutant": POLLUTANTS[e.pollutant].display, "unit": e.unit,
                       "ts_peak": to_iso_z(e.ts_peak), "n_hours": e.n_hours, "peak_value": num(e.peak_value, 2),
                       "baseline": num(e.baseline, 2), "robust_z": num(e.robust_z, 1), "category": e.category,
                       "category_label": CATEGORIES[e.category], "confidence": e.confidence, "methods": "+".join(e.methods),
                       "explanation": e.explanation} for e in evs]
        iss = session.execute(select(QualityIssue.pollutant, QualityIssue.issue_type, func.count(QualityIssue.id), func.sum(QualityIssue.n_points))
                              .where(QualityIssue.station_id == st.id, QualityIssue.pollutant.in_(pollutants),
                                     QualityIssue.ts_end >= start, QualityIssue.ts_start < end)
                              .group_by(QualityIssue.pollutant, QualityIssue.issue_type)).all()
        issues += [{"station": st.name, "pollutant": POLLUTANTS[p].display, "issue": ISSUE_LABELS.get(t, t), "issue_type": t,
                    "occurrences": int(n), "points": int(pts or 0)} for p, t, n, pts in iss]
        if not weather.empty:
            w = weather
            weather_ctx.insert(0, {"station": st.name, "summary": True,
                                   "mean_temperature_c": num(w["temperature_c"].mean(), 1), "mean_wind_speed_ms": num(w["wind_speed_ms"].mean(), 2),
                                   "total_precipitation_mm": num(w["precipitation_mm"].sum(), 1),
                                   "mean_relative_humidity": num(w["relative_humidity"].mean(), 1)})
    return {"generated_at": to_iso_z(utcnow()), "start": to_iso_z(start), "end": to_iso_z(end),
            "stations": [{"id": s.id, "name": s.name, "type": s.station_type, "lat": s.latitude, "lon": s.longitude} for s in stations],
            "summary": rows, "monthly": monthly, "anomalies": anomalies, "quality": issues, "weather": weather_ctx,
            "sources": SOURCES, "limitations": LIMITATIONS}


def csv_export(session: Session, kind: str, station_ids: list[str], pollutants: list[str], start: datetime, end: datetime) -> str:
    buf = io.StringIO()
    w = csv.writer(buf)
    gen = to_iso_z(utcnow())
    w.writerow([f"# Debrecen Industrial Environmental Intelligence - {kind} export"])
    w.writerow([f"# Generated {gen}; period {to_iso_z(start)} to {to_iso_z(end)} (UTC, end exclusive)"])
    w.writerow(["# Sources: " + "; ".join(f"{n} <{u}>" for n, u in SOURCES)])
    if kind == "observations":
        stations = _validate(session, station_ids, start, end)
        pols = [p for p in pollutants if p in POLLUTANTS] or list(POLLUTANTS)
        w.writerow(["# Values in canonical units; is_valid reflects provider validity flags. Invalid values are exported but must not be used as measurements."])
        w.writerow(["station_id", "pollutant", "interval", "ts_start_utc", "value", "unit", "is_valid", "validity_flag", "verification_flag", "source"])
        q = select(Observation).where(Observation.station_id.in_([s.id for s in stations]), Observation.pollutant.in_(pols),
                                      Observation.ts_utc >= start, Observation.ts_utc < end).order_by(
            Observation.station_id, Observation.pollutant, Observation.interval, Observation.ts_utc)
        for o in session.scalars(q).yield_per(5000):
            w.writerow([o.station_id, o.pollutant, o.interval, to_iso_z(o.ts_utc), "" if o.value is None else round(o.value, 4), o.unit,
                        int(o.is_valid), o.validity, o.verification, o.source])
        return buf.getvalue()
    data = build_report_data(session, station_ids, pollutants, start, end)
    if kind == "summary":
        cols = ["station", "station_id", "pollutant", "unit", "interval", "available", "n_valid", "n_expected", "missing_pct", "mean",
                "median", "min", "max", "std", "p05", "p25", "p75", "p95", "p98", "completeness_pct", "quality_score", "quality_grade",
                "anomalies_A", "anomalies_B", "anomalies_C", "anomalies_D"]
        w.writerow(cols)
        for r in data["summary"]:
            w.writerow([r.get(c, "") if r.get(c) is not None else "" for c in cols])
    elif kind == "anomalies":
        w.writerow(["# Categories: " + "; ".join(f"{k} = {v}" for k, v in CATEGORIES.items()) + ". Detections are unverified statistical findings."])
        cols = ["id", "station", "pollutant", "unit", "ts_peak", "n_hours", "peak_value", "baseline", "robust_z", "category",
                "category_label", "confidence", "methods", "explanation"]
        w.writerow(cols)
        for r in data["anomalies"]:
            w.writerow([r.get(c, "") for c in cols])
    elif kind == "quality":
        cols = ["station", "pollutant", "issue", "issue_type", "occurrences", "points"]
        w.writerow(cols)
        for r in data["quality"]:
            w.writerow([r.get(c, "") for c in cols])
    else:
        raise HTTPException(status_code=422, detail="kind must be one of summary, observations, anomalies, quality")
    return buf.getvalue()


# ----------------------------------------------------------------------------- PDF
NAVY = colors.HexColor("#0f1f3a")
SLATE = colors.HexColor("#475569")
LIGHT = colors.HexColor("#e2e8f0")
# The built-in PDF fonts lack Unicode subscripts; render NO₂ as NO2 etc.
_SUB = str.maketrans("₀₁₂₃₄₅₆₇₈₉ₓ", "0123456789x")


def _t(text) -> str:
    return "" if text is None else str(text).translate(_SUB)


def _p(text, style) -> Paragraph:
    return Paragraph(_t(text), style)


SERIES_COLORS = [colors.HexColor(c) for c in ("#2563eb", "#0d9488", "#d97706", "#7c3aed", "#dc2626", "#16a34a")]


def _table(data: list[list], col_widths=None, font_size=7.5) -> Table:
    t = Table([[_t(c) for c in row] for row in data], colWidths=col_widths, repeatRows=1)
    t.setStyle(TableStyle([
        ("FONT", (0, 0), (-1, -1), "Helvetica", font_size),
        ("FONT", (0, 0), (-1, 0), "Helvetica-Bold", font_size),
        ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
        ("BACKGROUND", (0, 0), (-1, 0), NAVY),
        ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor("#f8fafc")]),
        ("GRID", (0, 0), (-1, -1), 0.25, LIGHT),
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("LEFTPADDING", (0, 0), (-1, -1), 3), ("RIGHTPADDING", (0, 0), (-1, -1), 3),
    ]))
    return t


def _trend_chart(series: dict, width=170 * mm, height=55 * mm) -> Drawing | None:
    d = Drawing(width, height)
    lp = LinePlot()
    lp.x, lp.y, lp.width, lp.height = 30, 20, width - 40, height - 35
    data, names = [], []
    for item in series.values():
        pts = [(pd.Timestamp(t).timestamp() / 86400.0, float(v)) for t, v in item["points"] if v is not None and pd.notna(v)]
        if len(pts) >= 2:
            data.append(pts)
            names.append(_t(item["label"]))
    if not data:
        return None
    lp.data = data
    for i in range(len(data)):
        lp.lines[i].strokeColor = SERIES_COLORS[i % len(SERIES_COLORS)]
        lp.lines[i].strokeWidth = 1.2
    lp.xValueAxis.labelTextFormat = lambda x: pd.Timestamp(x * 86400, unit="s").strftime("%Y-%m")
    lp.xValueAxis.labels.fontSize = 6
    lp.yValueAxis.labels.fontSize = 6
    lp.xValueAxis.visibleGrid = False
    lp.yValueAxis.gridStrokeColor = LIGHT
    lp.yValueAxis.visibleGrid = True
    d.add(lp)
    x = 30
    for i, n in enumerate(names):
        d.add(String(x, height - 8, "■ " + n, fontSize=6.5, fillColor=SERIES_COLORS[i % len(SERIES_COLORS)]))
        x += 7 + len(n) * 3.4
    return d


def pdf_report(session: Session, station_ids: list[str], pollutants: list[str], start: datetime, end: datetime) -> bytes:
    data = build_report_data(session, station_ids, pollutants, start, end)
    buf = io.BytesIO()
    doc = SimpleDocTemplate(buf, pagesize=A4, leftMargin=18 * mm, rightMargin=18 * mm, topMargin=16 * mm, bottomMargin=16 * mm,
                            title="Environmental report - Debrecen", author="Debrecen Industrial Environmental Intelligence")
    ss = getSampleStyleSheet()
    h1 = ParagraphStyle("h1", parent=ss["Heading1"], fontSize=16, textColor=NAVY, spaceAfter=4)
    h2 = ParagraphStyle("h2", parent=ss["Heading2"], fontSize=11.5, textColor=NAVY, spaceBefore=10, spaceAfter=4)
    body = ParagraphStyle("b", parent=ss["BodyText"], fontSize=8.5, leading=11.5, textColor=colors.HexColor("#1e293b"))
    small = ParagraphStyle("s", parent=body, fontSize=7.2, leading=9.5, textColor=SLATE)
    story = [
        _p("Air-Quality Report — Debrecen", h1),
        _p(f"Period: <b>{data['start'][:10]}</b> to <b>{(pd.Timestamp(data['end'][:19]) - pd.Timedelta(seconds=1)).strftime('%Y-%m-%d')}</b> (UTC) · "
                  f"Generated {data['generated_at']}", small),
        _p("Stations: " + "; ".join(f"{s['name']} ({s['id']}, {s['type'] or 'n/a'}, {s['lat']:.5f} N {s['lon']:.5f} E)" for s in data["stations"]), small),
        Spacer(1, 6),
        _p("1. Pollutant summary", h2),
    ]
    head = ["Pollutant", "Interval", "Valid n", "Missing %", "Mean", "Median", "P95", "Max", "Quality", "A", "B", "D"]
    rows = [head]
    for r in data["summary"]:
        if not r["available"]:
            rows.append([f"{r['pollutant']} ({r['unit']})", "—", "no data", "", "", "", "", "", "", "", "", ""])
            continue
        rows.append([f"{r['pollutant']} ({r['unit']})", r["interval"], r["n_valid"], r["missing_pct"], r["mean"], r["median"], r["p95"], r["max"],
                     f"{r['quality_score']} ({r['quality_grade']})", r["anomalies_A"], r["anomalies_B"], r["anomalies_D"]])
    story += [_table([[("" if c is None else str(c)) for c in row] for row in rows]),
              _p("A = potential environmental anomaly, B = potential sensor/measurement anomaly, D = unusual but potentially valid. "
                        "Daily-interval rows are reference-method daily means.", small)]
    story.append(_p("2. Historical trend (monthly means, ≥ 75 % coverage)", h2))
    groups: dict[str, dict] = {}
    for key, item in data["monthly"].items():
        unit = item["label"].split("(")[-1]
        groups.setdefault(unit, {})[key] = item
    for unit, items in groups.items():
        chart = _trend_chart(items)
        if chart:
            story.append(chart)
    story.append(_p("3. Detected anomalies", h2))
    if data["anomalies"]:
        counts = pd.Series([a["category"] for a in data["anomalies"]]).value_counts().to_dict()
        story.append(_p("Events by category: " + ", ".join(f"{CATEGORIES[k]}: {counts.get(k, 0)}" for k in "ABCD"), body))
        top = [["Peak (UTC)", "Pollutant", "Peak", "Baseline", "z", "Hours", "Category", "Confidence"]]
        for a in data["anomalies"][:20]:
            top.append([a["ts_peak"][:16].replace("T", " "), a["pollutant"], f"{a['peak_value']} {a['unit']}", a["baseline"], a["robust_z"],
                        a["n_hours"], a["category"], a["confidence"]])
        story += [Spacer(1, 3), _table([[("" if c is None else str(c)) for c in row] for row in top]),
                  _p("Top 20 events by anomaly score. Detections are unverified statistical findings; they do not identify causes "
                            "and are not regulatory violations.", small)]
        for a in data["anomalies"][:3]:
            story.append(_p(f"<b>{a['ts_peak'][:16].replace('T', ' ')} · {a['pollutant']} · {a['category_label']}</b> — {a['explanation']}", small))
    else:
        story.append(_p("No anomaly events were detected for the selected period and pollutants.", body))
    story.append(_p("4. Data-quality findings", h2))
    if data["quality"]:
        q = [["Pollutant", "Issue", "Occurrences", "Records affected"]] + [[r["pollutant"], r["issue"], r["occurrences"], r["points"]] for r in data["quality"]]
        story.append(_table([[str(c) for c in row] for row in q]))
    else:
        story.append(_p("No data-quality issues were recorded in this period.", body))
    story.append(_p("5. Weather context", h2))
    summ = [w for w in data["weather"] if w.get("summary")]
    for w in summ:
        story.append(_p(f"{w['station']}: mean temperature {w['mean_temperature_c']} °C, mean wind speed {w['mean_wind_speed_ms']} m/s, "
                               f"total precipitation {w['total_precipitation_mm']} mm, mean relative humidity {w['mean_relative_humidity']} %.", body))
    corr = [w for w in data["weather"] if not w.get("summary")]
    if corr:
        t = [["Pollutant", "Weather variable", "Spearman ρ", "n", "Interpretation"]] + [[c["pollutant"], c["variable"], c["rho"], c["n"], c["strength"]] for c in corr]
        story += [_table([[str(x) for x in row] for row in t]),
                  _p("Correlations describe association only and do not establish causation. Weather values are modelled estimates.", small)]
    story.append(KeepTogether([_p("6. Methodological limitations", h2)] + [_p("• " + l, small) for l in data["limitations"]]))
    story.append(_p("7. Sources", h2))
    for n, u in data["sources"]:
        story.append(_p(f"{n} — {u}", small))

    def _footer(canvas, _doc):
        canvas.saveState()
        canvas.setFont("Helvetica", 6.5)
        canvas.setFillColor(SLATE)
        canvas.drawString(18 * mm, 9 * mm, f"Debrecen Industrial Environmental Intelligence · generated {data['generated_at']}")
        canvas.drawRightString(A4[0] - 18 * mm, 9 * mm, f"Page {canvas.getPageNumber()}")
        canvas.restoreState()

    doc.build(story, onFirstPage=_footer, onLaterPages=_footer)
    return buf.getvalue()

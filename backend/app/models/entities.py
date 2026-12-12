"""SQLAlchemy ORM models."""
from __future__ import annotations

from datetime import datetime

from sqlalchemy import (
    JSON,
    Boolean,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.core.timeutil import utcnow
from app.database.session import Base


class Station(Base):
    __tablename__ = "stations"

    id: Mapped[str] = mapped_column(String(32), primary_key=True)
    name: Mapped[str] = mapped_column(String(128))
    network: Mapped[str] = mapped_column(String(64))
    station_type: Mapped[str | None] = mapped_column(String(64))
    latitude: Mapped[float] = mapped_column(Float)
    longitude: Mapped[float] = mapped_column(Float)
    coordinate_source: Mapped[str] = mapped_column(String(256))
    eea_station_code: Mapped[str | None] = mapped_column(String(16))
    olm_station_id: Mapped[int | None] = mapped_column(Integer)
    # "eea" = measurements ingested from EEA; "none" = no programmatic access found
    data_access: Mapped[str] = mapped_column(String(16), default="none")
    pollutants_listed: Mapped[list] = mapped_column(JSON, default=list)
    notes: Mapped[str | None] = mapped_column(Text)
    is_demo: Mapped[bool] = mapped_column(Boolean, default=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class Observation(Base):
    __tablename__ = "observations"
    __table_args__ = (
        UniqueConstraint("station_id", "pollutant", "interval", "ts_utc", name="uq_observation"),
        Index("ix_obs_series", "station_id", "pollutant", "interval", "ts_utc"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    station_id: Mapped[str] = mapped_column(String(32), ForeignKey("stations.id"))
    pollutant: Mapped[str] = mapped_column(String(8))
    interval: Mapped[str] = mapped_column(String(4))  # "hour" | "day"
    ts_utc: Mapped[datetime] = mapped_column(DateTime)  # start of averaging interval, UTC
    value: Mapped[float | None] = mapped_column(Float)  # canonical unit
    unit: Mapped[str] = mapped_column(String(16))
    raw_value: Mapped[float | None] = mapped_column(Float)
    raw_unit: Mapped[str | None] = mapped_column(String(16))
    validity: Mapped[int | None] = mapped_column(Integer)
    verification: Mapped[int | None] = mapped_column(Integer)
    is_valid: Mapped[bool] = mapped_column(Boolean, default=True)
    source: Mapped[str] = mapped_column(String(32))
    ingested_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class WeatherObservation(Base):
    __tablename__ = "weather"
    __table_args__ = (UniqueConstraint("location_id", "ts_utc", name="uq_weather"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    location_id: Mapped[str] = mapped_column(String(32), index=True)
    ts_utc: Mapped[datetime] = mapped_column(DateTime, index=True)  # valid time (end of hour for sums)
    temperature_c: Mapped[float | None] = mapped_column(Float)
    relative_humidity: Mapped[float | None] = mapped_column(Float)
    wind_speed_ms: Mapped[float | None] = mapped_column(Float)
    wind_direction_deg: Mapped[float | None] = mapped_column(Float)
    pressure_hpa: Mapped[float | None] = mapped_column(Float)
    precipitation_mm: Mapped[float | None] = mapped_column(Float)
    boundary_layer_m: Mapped[float | None] = mapped_column(Float)
    source: Mapped[str] = mapped_column(String(48))


class ModelEstimate(Base):
    """Copernicus CAMS European model values. Never observations."""

    __tablename__ = "model_estimates"
    __table_args__ = (UniqueConstraint("location_id", "pollutant", "ts_utc", name="uq_model"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    location_id: Mapped[str] = mapped_column(String(32), index=True)
    pollutant: Mapped[str] = mapped_column(String(8))
    ts_utc: Mapped[datetime] = mapped_column(DateTime, index=True)
    value: Mapped[float | None] = mapped_column(Float)
    unit: Mapped[str] = mapped_column(String(16))
    is_forecast: Mapped[bool] = mapped_column(Boolean, default=False)
    source: Mapped[str] = mapped_column(String(48))
    retrieved_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class SyncRun(Base):
    __tablename__ = "sync_runs"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    source: Mapped[str] = mapped_column(String(48), index=True)
    started_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    finished_at: Mapped[datetime | None] = mapped_column(DateTime)
    status: Mapped[str] = mapped_column(String(16), default="running")
    fetched: Mapped[int] = mapped_column(Integer, default=0)
    inserted: Mapped[int] = mapped_column(Integer, default=0)
    updated: Mapped[int] = mapped_column(Integer, default=0)
    duplicates: Mapped[int] = mapped_column(Integer, default=0)
    conflicting_duplicates: Mapped[int] = mapped_column(Integer, default=0)
    invalid: Mapped[int] = mapped_column(Integer, default=0)
    message: Mapped[str | None] = mapped_column(Text)


class SourceStatus(Base):
    __tablename__ = "source_status"

    source: Mapped[str] = mapped_column(String(48), primary_key=True)
    name: Mapped[str] = mapped_column(String(128))
    last_attempt: Mapped[datetime | None] = mapped_column(DateTime)
    last_success: Mapped[datetime | None] = mapped_column(DateTime)
    status: Mapped[str] = mapped_column(String(16), default="unknown")
    message: Mapped[str | None] = mapped_column(Text)


class QualityIssue(Base):
    __tablename__ = "quality_issues"
    __table_args__ = (Index("ix_qi_series", "station_id", "pollutant", "ts_start"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    station_id: Mapped[str] = mapped_column(String(32))
    pollutant: Mapped[str] = mapped_column(String(8))
    interval: Mapped[str] = mapped_column(String(4), default="hour")
    issue_type: Mapped[str] = mapped_column(String(32), index=True)
    severity: Mapped[str] = mapped_column(String(8))
    ts_start: Mapped[datetime] = mapped_column(DateTime)
    ts_end: Mapped[datetime] = mapped_column(DateTime)
    n_points: Mapped[int] = mapped_column(Integer, default=1)
    value: Mapped[float | None] = mapped_column(Float)
    detail: Mapped[str] = mapped_column(Text)
    run_id: Mapped[int | None] = mapped_column(Integer)


class QualitySnapshot(Base):
    __tablename__ = "quality_snapshots"
    __table_args__ = (Index("ix_qs_series", "station_id", "pollutant", "scope", "period_start"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    station_id: Mapped[str] = mapped_column(String(32))
    pollutant: Mapped[str] = mapped_column(String(8))
    scope: Mapped[str] = mapped_column(String(16))  # "month" | "last30d" | "overall"
    period_start: Mapped[datetime] = mapped_column(DateTime)
    period_end: Mapped[datetime] = mapped_column(DateTime)
    metrics: Mapped[dict] = mapped_column(JSON)
    score: Mapped[float | None] = mapped_column(Float)
    run_id: Mapped[int | None] = mapped_column(Integer)


class AnomalyEvent(Base):
    __tablename__ = "anomaly_events"
    __table_args__ = (Index("ix_anom_series", "station_id", "pollutant", "ts_start"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    station_id: Mapped[str] = mapped_column(String(32))
    pollutant: Mapped[str] = mapped_column(String(8))
    ts_start: Mapped[datetime] = mapped_column(DateTime)
    ts_end: Mapped[datetime] = mapped_column(DateTime)
    ts_peak: Mapped[datetime] = mapped_column(DateTime)
    n_hours: Mapped[int] = mapped_column(Integer)
    peak_value: Mapped[float] = mapped_column(Float)
    unit: Mapped[str] = mapped_column(String(16))
    baseline: Mapped[float | None] = mapped_column(Float)
    robust_z: Mapped[float | None] = mapped_column(Float)
    ml_score: Mapped[float | None] = mapped_column(Float)
    anomaly_score: Mapped[float] = mapped_column(Float)
    methods: Mapped[list] = mapped_column(JSON)
    category: Mapped[str] = mapped_column(String(2), index=True)
    confidence: Mapped[str] = mapped_column(String(8))
    confidence_points: Mapped[int] = mapped_column(Integer)
    confidence_criteria: Mapped[list] = mapped_column(JSON)
    quality_context: Mapped[dict] = mapped_column(JSON)
    weather_context: Mapped[dict | None] = mapped_column(JSON)
    explanation: Mapped[str] = mapped_column(Text)
    run_id: Mapped[int | None] = mapped_column(Integer)


class AnalysisRun(Base):
    __tablename__ = "analysis_runs"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    started_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    finished_at: Mapped[datetime | None] = mapped_column(DateTime)
    status: Mapped[str] = mapped_column(String(16), default="running")
    details: Mapped[dict] = mapped_column(JSON, default=dict)
    message: Mapped[str | None] = mapped_column(Text)

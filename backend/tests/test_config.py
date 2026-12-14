"""Configuration parsing from environment variables."""
from app.core.config import Settings


def test_cors_origins_comma_separated(monkeypatch):
    monkeypatch.setenv("DEI_CORS_ORIGINS", "http://a.example, http://b.example")
    assert Settings().cors_origins == ["http://a.example", "http://b.example"]


def test_cors_origins_json(monkeypatch):
    monkeypatch.setenv("DEI_CORS_ORIGINS", '["http://c.example"]')
    assert Settings().cors_origins == ["http://c.example"]


def test_demo_mode_uses_isolated_database(tmp_path):
    real = Settings(data_dir=tmp_path).resolved_database_url
    demo = Settings(data_dir=tmp_path, demo_mode=True).resolved_database_url
    assert real != demo and "demo" in demo and "processed" in real


def test_explicit_database_url_wins(tmp_path):
    assert Settings(data_dir=tmp_path, database_url="postgresql+psycopg://u:p@db/dei").resolved_database_url.startswith("postgresql")

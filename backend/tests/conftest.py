import numpy as np
import pandas as pd
import pytest

from app.database.session import create_all, init_engine


@pytest.fixture()
def engine(tmp_path):
    eng = init_engine(f"sqlite:///{(tmp_path / 'test.sqlite').as_posix()}")
    create_all()
    yield eng
    eng.dispose()


def hourly_frame(values, start="2024-01-01", valid=None, validity=None) -> pd.DataFrame:
    idx = pd.date_range(start, periods=len(values), freq="h")
    v = np.asarray(values, dtype=float)
    valid = np.ones(len(v), dtype=bool) if valid is None else np.asarray(valid)
    validity = np.where(valid, 1, -1) if validity is None else np.asarray(validity)
    return pd.DataFrame({"ts_utc": idx, "value": v, "is_valid": valid & ~np.isnan(v), "validity": validity, "verification": 1})


@pytest.fixture()
def rng():
    return np.random.default_rng(0)

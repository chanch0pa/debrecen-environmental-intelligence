# syntax=docker/dockerfile:1

# ---- Stage 1: build the React frontend -------------------------------------
FROM node:22-alpine AS frontend
WORKDIR /build/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
RUN npm run build

# ---- Stage 2: Python runtime serving API + static frontend -----------------
FROM python:3.12-slim AS runtime
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    DEI_DATA_DIR=/var/lib/dei

WORKDIR /app
COPY backend/requirements.txt backend/requirements.txt
RUN pip install -r backend/requirements.txt

COPY backend/app backend/app
COPY data/reference data/reference
COPY --from=frontend /build/frontend/dist frontend/dist

# Unprivileged user; the database lives on a volume owned by that user.
RUN useradd --system --uid 10001 --home-dir /nonexistent --shell /usr/sbin/nologin dei \
    && mkdir -p /var/lib/dei \
    && chown -R dei:dei /var/lib/dei
USER dei
VOLUME ["/var/lib/dei"]

EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
    CMD python -c "import urllib.request,sys; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:8000/api/health', timeout=4).status == 200 else 1)"

CMD ["python", "-m", "uvicorn", "app.main:create_app", "--factory", "--app-dir", "/app/backend", \
     "--host", "0.0.0.0", "--port", "8000", "--proxy-headers"]
